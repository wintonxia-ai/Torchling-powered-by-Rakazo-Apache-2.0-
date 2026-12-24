import { createHash } from "node:crypto";
import { inspectContent } from "@rakazo/adapters/doc-engine";
import type { OfficeCallback, OfficeCollabProvider } from "@rakazo/contracts/doc-engine";
import type { OfficeReceiptClient } from "@rakazo/db/doc-engine";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import type { OfficeRoomState } from "./office-collab.js";
import { applyOfficeCallback } from "./office-collab.js";

export type OfficePrivateDeps = {
  provider: OfficeCollabProvider;
  receipts?: OfficeReceiptClient;
  persist?: (state: OfficeRoomState, cb: OfficeCallback, bytes?: Buffer) => Promise<void>;
  privateOrigin?: string;
  allowedHosts: readonly string[];
  allowedPorts: readonly string[];
  lookupRoom: (documentKey: string) => OfficeRoomState | undefined;
  lookupDownload: (opaque: string) => OfficeRoomState | undefined;
  readFile: (state: OfficeRoomState) => Promise<Buffer>;
  pullFile: (url: string, state: OfficeRoomState) => Promise<Buffer>;
  authorize: (
    state: OfficeRoomState,
    callback: OfficeCallback,
  ) => Promise<{
    ticketValid: boolean;
    aclOk: boolean;
    globalEpoch: number;
    userEpoch: number;
    actorRef: string;
  }>;
};

function parseHostHeader(host: string) {
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    const hostname = end > 0 ? host.slice(1, end) : host;
    const port = end > 0 && host[end + 1] === ":" ? host.slice(end + 2) : "";
    return { hostname, port };
  }
  const colon = host.lastIndexOf(":");
  if (colon > -1 && host.indexOf(":") === colon)
    return { hostname: host.slice(0, colon), port: host.slice(colon + 1) };
  return { hostname: host, port: "" };
}

function sourceAllowed(req: Request, deps: OfficePrivateDeps) {
  const host = req.headers.get("host") ?? "";
  const { hostname, port: rawPort } = parseHostHeader(host);
  requireDoc(!new URL(req.url).search && !req.headers.has("origin"));
  const protocol = new URL(deps.privateOrigin ?? req.url).protocol;
  const port = rawPort || (protocol === "https:" ? "443" : "80");
  requireDoc(deps.allowedHosts.includes(hostname), "OFFICE_PRIVATE_SOURCE", 403);
  requireDoc(deps.allowedPorts.includes(port), "OFFICE_PRIVATE_SOURCE", 403);
}

function fail(c: Context, error: unknown) {
  if (error instanceof DocError) return c.json({ ok: false, code: error.code }, error.status);
  return c.json({ ok: false, code: "OFFICE_PRIVATE" }, 403);
}

function memberEpochOk(state: OfficeRoomState, userEpoch: number) {
  return [...state.members.values()].some(
    (member) => !member.revoked && member.userEpoch === userEpoch,
  );
}

export function mountOfficePrivate(app: Hono, deps: OfficePrivateDeps) {
  app.post("/callback", requestBodyLimit(1024 * 1024), async (c) => {
    try {
      sourceAllowed(c.req.raw, deps);
      requireDoc(!c.req.header("cookie"), "COOKIE_FORBIDDEN_ON_STREAM", 400);
      let callback: OfficeCallback;
      try {
        callback = await deps.provider.verifyCallback(c.req.raw);
      } catch {
        throw new DocError("OFFICE_CALLBACK", 403);
      }
      const state = deps.lookupRoom(callback.documentKey);
      requireDoc(state, "OFFICE_ROOM", 404);
      requireDoc(state.phase === "active" || state.phase === "draining", "OFFICE_ROOM_SEALED", 409);
      requireDoc(!state.ticketsRevoked, "TICKET_REVOKED", 403);
      const auth = await deps.authorize(state, callback);
      requireDoc(auth.ticketValid && auth.aclOk, "TICKET_REVOKED", 403);
      requireDoc(auth.globalEpoch === state.binding.globalEpoch, "TICKET_REVOKED", 403);
      requireDoc(memberEpochOk(state, auth.userEpoch), "TICKET_REVOKED", 403);
      let bytes: Buffer | undefined;
      if (callback.kind === "snapshot" || callback.kind === "final") {
        bytes = await deps.pullFile(callback.downloadUrl, state);
        requireDoc(bytes.length > 0, "OFFICE_DOWNLOAD", 415);
        try {
          const inspected = inspectContent(state.fileName, bytes);
          requireDoc(inspected.mime === state.mime, "MAGIC_MISMATCH", 415);
        } catch (error) {
          if (error instanceof DocError) throw error;
          throw new DocError("MAGIC_MISMATCH", 415);
        }
        requireDoc(createHash("sha256").update(bytes).digest("hex").length === 64);
      }
      if (deps.persist) {
        await deps.persist(state, callback, bytes);
        return c.json({ error: 0 });
      }
      const result = await applyOfficeCallback({
        room: state.binding,
        callback,
        bytes,
        receipts: deps.receipts,
        actorRef: auth.actorRef,
        ticketValid: auth.ticketValid,
        aclOk: auth.aclOk,
        globalEpoch: auth.globalEpoch,
        userEpoch: auth.userEpoch,
      });
      return c.json({ error: result.error });
    } catch (error) {
      return fail(c, error);
    }
  });
  app.get("/DownloadFile/:opaque", async (c) => {
    try {
      sourceAllowed(c.req.raw, deps);
      requireDoc(!c.req.header("cookie") && !c.req.header("origin"));
      const opaque = c.req.param("opaque");
      requireDoc(/^[A-Za-z0-9_-]{16,128}$/.test(opaque), "OFFICE_DOWNLOAD", 404);
      try {
        const request = deps.privateOrigin
          ? new Request(new URL(`/DownloadFile/${opaque}`, deps.privateOrigin), {
              headers: c.req.raw.headers,
            })
          : c.req.raw;
        await deps.provider.verifyDownload(request, opaque);
      } catch {
        throw new DocError("OFFICE_JWT", 403);
      }
      const located = deps.lookupDownload(opaque);
      requireDoc(located, "OFFICE_DOWNLOAD", 404);
      requireDoc(
        located.phase === "active" || located.phase === "draining",
        "OFFICE_ROOM_SEALED",
        409,
      );
      requireDoc(!located.ticketsRevoked, "TICKET_REVOKED", 403);
      const bytes = await deps.readFile(located);
      requireDoc(bytes.subarray(0, 2).toString("hex") === "504b", "MAGIC_MISMATCH", 415);
      c.header("Content-Type", located.mime);
      c.header("Cache-Control", "private, no-store");
      return c.body(new Uint8Array(bytes));
    } catch (error) {
      return fail(c, error);
    }
  });
}
