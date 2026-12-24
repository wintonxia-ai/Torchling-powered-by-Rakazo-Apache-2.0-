import { fileMime } from "@rakazo/adapters/doc-engine";
import type {
  CollabDescriptor,
  CollabEngine,
  CollabPort,
  DocumentOpenTicket,
  RoomBinding,
} from "@rakazo/contracts/doc-engine";
import type { Asset, TicketRow, YSeed } from "@rakazo/db/doc-engine";
import {
  authorize,
  joinRoom,
  previewOnly,
  requireDoc,
  sheetLimit,
  withRoom,
  withTicket,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import { boundActor, docId, docs, jsonBody, session } from "./acl-and-tickets.js";
import { readBytes } from "./revisions-and-stream.js";

export interface CollabServices {
  officeIds?: (ticket: TicketRow, roomId: string) => { key: string; participant: string };
  bootstrap?: (
    engine: CollabEngine,
    b: RoomBinding,
  ) => { token: string; hostUrl?: string; origin?: string };

  native?: import("../../doc-collab/room.js").NativeApi;
  officeConfig?: (b: RoomBinding) => Promise<Readonly<Record<string, unknown>>>;
  ports: Partial<Record<CollabEngine, CollabPort>>;
  admit: (engine: CollabEngine, bytes: number) => boolean;
  freezeWrites: () => boolean;
  // Track A's canonical schema converter is deliberately required before first open.
  seedNative?: (bytes: Buffer) => Promise<YSeed>;
  validateState?: (state: YSeed) => Promise<void>;
  // Track-specific transports resolve the opaque, short-lived first-frame credential here.
  resolveCredential?: (engine: CollabEngine, credential: string) => Promise<RoomBinding>;
}
const maxNative = 8 * 1024 * 1024;
export function chooseEngine(
  ext: string,
  mime: string,
  owner: string,
  bytes: number,
): CollabEngine | undefined {
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 1 ||
    fileMime(`source.${ext}`) !== mime ||
    ["enterprise_standard", "ai_org_charter", "work_delivery", "work_order"].includes(owner)
  )
    return;
  if (/^(native|torchdoc|tldoc|torchling)$/.test(ext) && bytes <= maxNative) return "yjs";
  if (/^(docx|xlsx|pptx)$/.test(ext) && bytes <= (ext === "xlsx" ? sheetLimit : 536870912))
    return "office";
}

export function blockedByService(c: CollabServices, asset: Asset) {
  const size = Number(asset.size_bytes);
  const engine = chooseEngine(asset.ext, asset.detected_mime, asset.owner_kind, size);
  return !!engine && !!c.ports[engine] && (c.freezeWrites() || !c.admit(engine, size));
}

function descriptor(
  engine: CollabEngine,
  docId: string,
  ext: string,
  permission: RoomBinding["derivedPerm"],
  download: boolean,
  expiresAt: string,
  raw?: CollabDescriptor,
): CollabDescriptor {
  const mode = permission === "read" ? "readonly" : permission;
  const maximum = engine === "yjs" ? maxNative : ext === "xlsx" ? sheetLimit : 536870912;
  const limits: {
    maxDocumentBytes: number;
    maxParticipants?: number;
    maxFrameBytes?: number;
    maxAwarenessBytes?: number;
  } = { maxDocumentBytes: maximum };
  const allowed: CollabDescriptor["capabilities"][number][] = ["view", "presence"];
  if (permission !== "read") allowed.push("comment");
  if (permission === "edit") allowed.push("edit", "track_changes");
  if (download) allowed.push("export_original");
  if (raw) {
    requireDoc(
      raw.engine === engine &&
        raw.mode === mode &&
        raw.capabilities.includes("view") &&
        (permission !== "edit" || raw.capabilities.includes("edit")) &&
        Date.parse(raw.expiresAt) > Date.now(),
      "INVALID_COLLAB_DESCRIPTOR",
      409,
    );
    for (const k of [
      "maxDocumentBytes",
      "maxParticipants",
      "maxFrameBytes",
      "maxAwarenessBytes",
    ] as const) {
      const v = raw.limits[k];
      if (v === undefined) continue;
      requireDoc(Number.isSafeInteger(v) && v > 0, "INVALID_COLLAB_DESCRIPTOR", 409);
      limits[k] = k === "maxDocumentBytes" ? Math.min(maximum, v) : v;
    }
    expiresAt = new Date(Math.min(Date.parse(expiresAt), Date.parse(raw.expiresAt))).toISOString();
  }
  return {
    engine,
    mode,
    capabilities: allowed.filter((v) => !raw || raw.capabilities.includes(v)),
    sessionUrl: `/api/v1/torchling/documents/${z.uuid().parse(docId)}/collab/session`,
    limits,
    expiresAt,
  };
}

export function describeTicket(d: Docs, t: DocumentOpenTicket, pinned = false) {
  const engine = chooseEngine(t.ext, t.detectedMime, t.sourceLabel, t.sizeBytes);
  if (!engine || pinned || t.isPinnedHistoricalRevision || !d.collab?.ports[engine]) return t;
  if (!d.collab.admit(engine, t.sizeBytes) || d.collab.freezeWrites())
    return {
      ...t,
      ...(t.ext === "xlsx" ? { sheetPreview: true } : {}),
      saveUrl: undefined,
      derivedPerm: "read" as const,
      canAiPropose: false,
    };
  return {
    ...t,
    saveUrl: undefined,
    collab: descriptor(
      engine,
      t.docId,
      t.ext,
      t.derivedPerm,
      t.canDownload,
      new Date(Date.parse(t.expiresAt) - 1000).toISOString(),
    ),
  };
}

export async function collabActor(c: import("hono").Context, d: Docs, shadow = false) {
  const id = docId(c);
  requireDoc(
    /^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") ?? ""),
    "INVALID_DOC_INPUT",
    400,
  );
  const input = z
    .strictObject({
      botId: z.string().min(1).max(160).optional(),
      conversationId: z.string().min(1).max(160).optional(),
      ...(shadow ? { id: z.uuid(), confirm: z.boolean() } : {}),
    })
    .parse(await jsonBody(c));
  const { actor } = await boundActor(d, await session(c, d), id, input);
  const token = /^Bearer ([\w-]{43})$/.exec(c.req.header("authorization") ?? "")?.[1];
  requireDoc(token && !new URL(c.req.url).search);
  return { id, actor, input, proof: { org: d.org, token } };
}
export function mountCollabSession(app: Hono, d: Docs) {
  app.post(`${docs}/:docId/collab/session`, async (c) => {
    const services = d.collab;
    requireDoc(services, "COLLAB_DISABLED", 409);
    const { id, actor, proof } = await collabActor(c, d);
    const checked = await withTicket(d.pool, proof, id, "read", async (doc, t, r) => {
      const { asset } = doc;
      requireDoc(
        t.user_id === actor.userId &&
          t.member_id === actor.memberId &&
          t.session_id === actor.sessionId &&
          t.bot_id === (actor.botId ?? null) &&
          t.conversation_id === (actor.conversationId ?? null) &&
          r.id === asset.current_revision_id,
      );
      const engine = chooseEngine(
        asset.ext,
        asset.detected_mime,
        asset.owner_kind,
        Number(r.size_bytes),
      );
      const port = engine && services.ports[engine];
      requireDoc(
        engine &&
          port &&
          port.engine === engine &&
          !previewOnly(asset) &&
          services.admit(engine, Number(r.size_bytes)),
        "COLLAB_UNAVAILABLE",
        409,
      );
      const initialized =
        engine === "office" ||
        !!(
          await doc.tx.query(
            "select 1 from a_doc_collab_rooms where org=$1 and doc_id=$2 and base_revision_id=$3 and engine='yjs' limit 1",
            [d.org, id, r.id],
          )
        ).rowCount;
      return { engine, port, r, initialized, ext: asset.ext };
    });
    let seed: YSeed | undefined;
    if (!checked.initialized) {
      requireDoc(services.seedNative, "COLLAB_DISABLED", 409);
      seed = await services.seedNative(await readBytes(d, checked.r));
    }
    const b = await withTicket(d.pool, proof, id, "read", (doc, t) =>
      joinRoom(
        doc,
        t,
        checked.engine,
        seed,
        services.officeIds && ((roomId) => services.officeIds!(t, roomId)),
      ),
    );
    // Never call the sidecar under the document lock. A concurrent revoke wins.
    const raw = await checked.port.open(Object.freeze(b));
    const collab = await withRoom(d.pool, checked.engine, b, false, async (doc) => {
      const result = descriptor(
        checked.engine,
        id,
        checked.ext,
        b.derivedPerm,
        (await authorize(doc, b.derivedPerm)).can_download,
        b.expiresAt,
        raw,
      );
      requireDoc(
        Number(checked.r.size_bytes) <= result.limits.maxDocumentBytes,
        "COLLAB_LIMIT",
        409,
      );
      return result;
    });
    c.header("Cache-Control", "no-store");
    const launch = services.bootstrap?.(checked.engine, b);
    if (!launch) return c.json({ ok: true, collab });
    // Credentials belong only to this authenticated, non-cacheable exchange.
    return c.json({
      ok: true,
      collab,
      roomId: b.roomId,
      expiresAt: collab.expiresAt,
      token: launch.token,
      ...(checked.engine === "office" ? { hostUrl: launch.hostUrl, origin: launch.origin } : {}),
    });
  });
}
