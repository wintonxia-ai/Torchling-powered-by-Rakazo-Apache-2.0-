import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  docTools,
  exportDocx,
  localManaged,
  officeJwtSecrets,
  publish,
  signOfficeJwt,
} from "@rakazo/adapters/doc-engine";
import type { CollabPort, RoomBinding } from "@rakazo/contracts/doc-engine";
import type { Pool } from "@rakazo/db";
import { createPool } from "@rakazo/db";
import type { DocActor, MediaConfig } from "@rakazo/db/doc-engine";
import {
  commitRevision,
  docPool,
  engineTx,
  fenceSource,
  openTicket,
  registerAsset,
  verifyStream,
  withRoom,
} from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assembleCollab,
  collabFactories,
} from "../../torchling/stage-a-composition/collab-runtime.js";
import { handleSharedFiles } from "../company-bot-files.js";
import { chatFiles } from "../governance/chat-files.js";
import { executePrimitive } from "./ai-primitives.js";
import { collabInternal } from "./collab-internal.js";
import type { Docs } from "./index.js";
import {
  canSubscribe,
  mountTorchlingDocuments,
  purgeExpired,
  redactDocumentPath,
  syncProjection,
} from "./index.js";
import { officeRoomState, resetOfficeRooms } from "./office-collab.js";
import { resetOfficeShadow } from "./office-shadow.js";
import { chatAssets, publicBotEntries, save } from "./revisions-and-stream.js";
import { catchUp } from "./revocation-sync.js";

const origin = "http://app.localhost:34001";
const media: MediaConfig = {
  origin: "http://doc-stream.localhost:34002",
  mainOrigin: origin,
  secret: randomBytes(32).toString("hex"),
};
it("rejects a stream host differing only by port", () => {
  expect(() => verifyStream("invalid", { ...media, origin: "http://app.localhost:34002" })).toThrow(
    "INVALID_STREAM_ORIGIN",
  );
});
const url = process.env.DOC_TEST_ADMIN_URL;
describe.runIf(!!url)("document API with isolated roles", () => {
  const app = new Hono(),
    http = new Hono(),
    org = randomUUID(),
    sessionId = randomUUID(),
    userId = randomUUID(),
    memberId = randomUUID(),
    botId = randomUUID(),
    space = randomUUID();
  const actor: DocActor = { org, userId, sessionId, memberId, actorType: "human" };
  const events = vi.fn(),
    access = vi.fn();
  let admin: Pool, d: Docs, root: string, stop: () => void;
  const run = {
    runId: randomUUID(),
    run: { userId },
    attempt: { id: randomUUID() },
    bot: { id: botId },
    abortController: new AbortController(),
    runtimeAbortController: new AbortController(),
  };
  const bot: DocActor = {
    ...actor,
    actorType: "bot",
    botId,
    workId: randomUUID(),
    runId: run.runId,
    attemptId: run.attempt.id,
  };
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1" || !new URL(url).pathname.startsWith("/doc"))
      throw Error("Disposable local fixture required");
    admin = createPool(url);
    root = await mkdtemp(join(tmpdir(), "doc-api-"));
    d = {
      pool: docPool(),
      sourcePool: createPool(url.replace(new URL(url).username, "rakazo_app")),
      origin,
      org,
      store: localManaged(root),
      media,
      sessionFor: async () => ({ actor: { userId }, sessionId }),
      resolveRun: async () => bot,
      push: events,
      streamAccess: access,
    };
    await admin.query(
      'insert into public.organization(id,name,slug,"createdAt") values($1,$1,$1,now())',
      [org],
    );
    await admin.query(
      'insert into public."user"(id,name,email,"updatedAt") values($1,$1,$2,now())',
      [userId, `${userId}@example.invalid`],
    );
    await admin.query("insert into public.member values($1,$2,$3,'member',now())", [
      memberId,
      org,
      userId,
    ]);
    await admin.query(
      `insert into public.session(id,"userId","activeOrganizationId",token,"updatedAt","expiresAt") values($1,$2,$3,$1,now(),now()+interval '1 hour')`,
      [sessionId, userId, org],
    );
    await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
      space,
      org,
    ]);
    await admin.query(
      `insert into public.bots(id,"spaceId","userId",name,color,"updatedAt") values($1,$2,$3,'Bot','red',now())`,
      [botId, space, userId],
    );
    d.collab = { ports: {}, admit: () => true, freezeWrites: () => false };
    stop = mountTorchlingDocuments(app, d, http);
  });
  afterAll(async () => {
    stop?.();
    await Promise.all([admin?.end(), d?.pool.end(), d?.sourcePool?.end()]);
    if (root) await rm(root, { recursive: true, force: true });
  });
  async function seed(
    name = "report.md",
    bytes = Buffer.from("# Title\nA\nSecret"),
    as = actor,
    customer = false,
  ) {
    const id = randomUUID(),
      namespace = "torchling-attachments" as const;
    const p = await publish(d.store, { name, bytes, org, namespace, docId: id });
    const rev = await registerAsset(
      d.pool,
      as,
      {
        id,
        namespace,
        name,
        ownerKind: "private_disk",
        ownerId: userId,
        sourceKind: "native_upload",
        ...(customer
          ? { customer_id: randomUUID(), customerExpiresAt: new Date(Date.now() + 60000) }
          : {}),
      },
      p,
      async () => ({ layer: "private_owner", perm: "edit" }),
    );
    return { id, base: { baseRevisionId: rev.revisionId, baseEtag: rev.etag }, key: p.key };
  }
  const post = (path: string, body: unknown, token?: string) =>
    app.request(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  const route = (id: string) => `/api/v1/torchling/documents/${id}`;
  async function integrated() {
    const stop = new AbortController();
    const key = () => randomBytes(32).toString("hex");
    const env = {
      DOC_COLLAB_ENABLED: "1",
      DOC_NATIVE_RPC_URL: "https://native.example",
      DOC_COLLAB_CONTROL_KEY: key(),
      DOC_NATIVE_RPC_KEY: key(),
      DOC_OFFICE_RPC_KEY: key(),
      DOC_OFFICE_KEY_SECRET: key(),
      DOC_OFFICE_PRIVATE_ORIGIN: "https://private.example",
      DOC_OFFICE_SERVER_ORIGIN: "https://editor.example",
      RAKAZO_DOCUMENT_ORIGIN: "https://host.example",
      DOCUMENT_OFFICE_JWT_SECRET: key(),
    };
    const gate = join(root, "gate.json");
    await writeFile(gate, JSON.stringify({ at: Date.now(), level: "open" }));
    const bytes = exportDocx(["text"]);
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (init?.method === "GET")
        return new Response(new Uint8Array(bytes), {
          headers: { "content-length": String(bytes.length) },
        });
      return String(input).endsWith("/freeze")
        ? new Response(null, { status: 204 })
        : Response.json({ error: 0 });
    });
    const factories = collabFactories(env, stop.signal, transport)!;
    const services = d.collab!;
    const previous = { ...services };
    const { app: priv, ports } = assembleCollab(d, {
      factories,
      keys: { yjs: env.DOC_NATIVE_RPC_KEY, office: env.DOC_OFFICE_RPC_KEY },
      gate,
      privatePort: 8178,
    });
    Object.assign(services, d.collab);
    const dispose = () => {
      Object.assign(
        services,
        {
          bootstrap: undefined,
          officeIds: undefined,
          officeConfig: undefined,
          native: undefined,
          resolveCredential: undefined,
        },
        previous,
      );
      d.collab = services;
      resetOfficeRooms();
      resetOfficeShadow();
      stop.abort();
    };
    const rpc = (path: string, body: unknown, secret: string) =>
      priv.request(`https://private.example${path}`, {
        method: "POST",
        headers: {
          host: "private.example",
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const open = async (id: string) => {
      const { ticket } = await (await post(`${route(id)}/tickets`, { mode: "edit" })).json();
      expect(ticket.collab).toBeTruthy();
      const res = await post(ticket.collab.sessionUrl, {}, ticket.scopeToken);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const session = await res.json();
      expect(session.token).toHaveLength(43);
      expect(session.token === ticket.scopeToken).toBe(false);
      expect(Date.parse(session.expiresAt)).toBeLessThan(Date.parse(ticket.expiresAt));
      expect(Object.keys(session.collab).sort()).toEqual([
        "capabilities",
        "engine",
        "expiresAt",
        "limits",
        "mode",
        "sessionUrl",
      ]);
      expect(JSON.stringify(session).includes("private.example")).toBe(false);
      return { ticket, session };
    };
    return { dispose, ports, rpc, env, transport, open, bytes, priv };
  }
  it("redeems a human session once on the private native RPC and fences the same binding on CAS and revoke", async () => {
    const { open, rpc, env, dispose, transport, ports } = await integrated();
    try {
      const make = async () =>
        seed(
          "file.native",
          Buffer.from(JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })),
        );
      const { id } = await make();
      const { ticket, session } = await open(id);
      const path = ticket.collab.sessionUrl;
      expect(
        (
          await app.request(path, {
            method: "POST",
            headers: {
              origin,
              "content-type": "application/json",
              authorization: `Bearer ${ticket.scopeToken}`,
            },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await app.request(path, {
            method: "POST",
            body: "{}",
            headers: {
              origin: "https://other.example",
              "content-type": "application/json",
              authorization: `Bearer ${ticket.scopeToken}`,
            },
          })
        ).status,
      ).toBe(403);
      const url = "/internal/doc-collab/yjs/";
      const auth = { roomId: session.roomId, credential: session.token };
      expect((await post(`${url}authenticate`, auth)).status).toBe(404);
      expect((await rpc(`${url}authenticate`, auth, env.DOC_OFFICE_RPC_KEY)).status).toBe(403);
      const call = (op: string, body: unknown) => rpc(url + op, body, env.DOC_NATIVE_RPC_KEY);
      const { binding } = await (await call("authenticate", auth)).json();
      expect(binding?.userId).toBe(userId);
      expect((await call("authenticate", auth)).status).toBe(403);
      expect((await call("verify", { binding: { ...binding, userId: "other" } })).status).toBe(403);
      const next = await (await call("load", { binding })).json();
      expect(next.stateSeq).toBe(0);
      expect(await (await call("cas", { binding, next })).json()).toEqual({ stateSeq: 1 });
      expect((await call("cas", { binding, next })).status).toBe(403);
      expect(await ports.yjs?.checkpoint(binding)).toMatchObject({ kind: "published" });
      expect((await call("verify", { binding })).status).toBe(403);
      const other = await make();
      await open(other.id);
      await syncProjection(d, actor, other.id, async () => null);
      const calls = transport.mock.calls.filter(([url]) => String(url).endsWith("/freeze"));
      expect(calls).toHaveLength(2);
      expect(JSON.parse(String(calls[1]?.[1]?.body)).event).toMatchObject({
        kind: "revoke_read",
        targetUserId: userId,
        newUserAclEpoch: 2,
      });
    } finally {
      dispose();
    }
  });
  it.each(["docx", "native"])(
    "retires only the old %s generation on refresh and denies its unused proof",
    async (ext) => {
      const { open, ports, rpc, env, dispose, bytes } = await integrated();
      try {
        const { id } = await seed(
          `file.${ext}`,
          ext === "docx" ? bytes : Buffer.from('{"type":"doc","content":[{"type":"paragraph"}]}'),
        );
        const { session } = await open(id);
        const office = ext === "docx";
        const port = office ? ports.office! : ports.yjs!;
        const room = { org, docId: id, roomId: session.roomId };
        await port.revoke(room, {
          kind: "refresh",
          type: "acl.revoked",
          topic: "acl",
          docId: id,
          newGlobalAclEpoch: 2,
          clientDirective: "freeze_readonly_and_reissue_read_ticket",
        });
        const replacement = await open(id);
        expect(replacement.session.roomId).not.toBe(session.roomId);
        expect(
          (
            await rpc(
              office ? "/internal/collab/office" : "/internal/doc-collab/yjs/authenticate",
              { roomId: session.roomId, credential: session.token },
              office ? env.DOC_OFFICE_RPC_KEY : env.DOC_NATIVE_RPC_KEY,
            )
          ).status,
        ).toBe(403);
        await syncProjection(d, actor, id, async () => null);
        if (office)
          expect(officeRoomState({ ...room, roomId: replacement.session.roomId })?.phase).toBe(
            "revoked",
          );
      } finally {
        dispose();
      }
    },
  );
  it.each(["final", "review"])(
    "redeems Office only in private and commits the signed %s with a durable receipt",
    async (mode) => {
      const { open, rpc, env, ports, dispose, bytes, priv } = await integrated();
      try {
        const { id } = await seed("test.docx", bytes);
        const { session, ticket } = await open(id);
        const redeem = { roomId: session.roomId, credential: session.token };
        const host = "/internal/collab/office";
        expect((await app.request("/office-host")).status).toBe(404);
        expect((await priv.request("/office-host")).status).toBe(403);
        const page = await priv.request("/office-host", {
          headers: { authorization: `Bearer ${env.DOC_OFFICE_RPC_KEY}` },
        });
        expect(page.status).toBe(200);
        const html = await page.text();
        expect(html).toContain("DocsAPI.DocEditor");
        expect(
          html.includes(env.DOC_OFFICE_RPC_KEY) ||
            html.includes(session.token) ||
            html.includes("private.example"),
        ).toBe(false);
        expect((await post(host, redeem)).status).toBe(404);
        expect((await post("/callback", {})).status).toBe(404);
        const cfg = await (await rpc(host, redeem, env.DOC_OFFICE_RPC_KEY)).json();
        expect(typeof cfg.token).toBe("string");
        expect((await rpc(host, redeem, env.DOC_OFFICE_RPC_KEY)).status).toBe(403);
        const secrets = officeJwtSecrets(env);
        const target = new URL(cfg.document.url);
        const signed = await signOfficeJwt("outbox", { url: target.href }, secrets);
        const download = await priv.request(`http://private.example${target.pathname}`, {
          headers: { host: target.host, authorization: `Bearer ${signed}` },
        });
        expect(download.status).toBe(200);
        expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true);
        expect((await app.request(target.pathname)).status).toBe(404);
        const documentKey = cfg.document.key;
        const participantId = cfg.editorConfig.user.id;
        const state = officeRoomState({ org, docId: id, roomId: session.roomId })!;
        const callback = async (status: number, extra: Record<string, unknown> = {}) => {
          const body = { key: documentKey, status, users: [participantId], ...extra };
          return rpc("/callback", body, await signOfficeJwt("outbox", { payload: body }, secrets));
        };
        const url = "https://editor.example/cache/files/file.docx";
        expect((await callback(2, { url, users: ["unknown"] })).status).toBe(403);
        if (mode === "final") {
          expect((await callback(2, { url })).status).toBe(200);
        } else {
          const pending = await ports.office!.checkpoint(state.binding);
          if (pending.kind !== "pending") throw Error("EXPECTED_PENDING");
          expect((await callback(6, { url, userdata: pending.requestId })).status).toBe(200);
          const proposal = await rpc(
            "/internal/doc-collab/office/candidate",
            {
              documentKey,
              participantId,
              parentSha256: state.snapshotSha256,
              parentText: "text",
              candidateText: "changed",
              bytes: exportDocx(["changed"]).toString("base64"),
            },
            env.DOC_OFFICE_RPC_KEY,
          );
          expect(proposal.status).toBe(200);
          const branch = await proposal.json();
          const review = (confirm: boolean) =>
            post(`${route(id)}/collab/shadow`, { id: branch.id, confirm }, ticket.scopeToken);
          expect((await review(true)).status).toBe(409);
          expect((await callback(4)).status).toBe(200);
          expect(await (await review(false)).json()).toMatchObject({
            closed: true,
            expired: false,
            candidateText: "changed",
          });
          expect((await review(true)).status).toBe(200);
        }
        const rows = await admin.query(
          `select r.kind,r.decision from torchling_governance.a_doc_office_receipts r
        join torchling_governance.a_doc_assets a on a.id=r.doc_id and a.org=r.org and a.current_revision_id=r.committed_revision_id
        where r.org=$1 and r.doc_id=$2`,
          [org, id],
        );
        expect(rows.rows).toEqual([
          { kind: mode === "final" ? "final" : "candidate", decision: "accepted" },
        ]);
      } finally {
        dispose();
      }
    },
  );
  const selection = { kind: "text_lines", startLine: 2, endLine: 2 };
  it("A1 A3 returns the frozen nested revision and line hunks alongside compatibility fields", async () => {
    const { id, base } = await seed();
    const path = route(id);
    const { patchId } = await (
      await post(`${path}/ai/propose-patch`, {
        ...base,
        rationale: "edit",
        ops: [{ op: "replace_lines", anchor: selection, beforeText: "A", afterText: "B" }],
      })
    ).json();
    const result = await (
      await post(`${path}/ai/apply-patch`, { ...base, patchId, mode: "human_accept" })
    ).json();
    expect(result).toMatchObject({
      revisionNo: 2,
      newRevision: {
        revisionId: result.revisionId,
        parentRevisionId: base.baseRevisionId,
        revisionNo: 2,
        etag: result.etag,
      },
    });
    expect(
      await (
        await post(`${path}/ai/diff-revisions`, {
          fromRevisionId: base.baseRevisionId,
          toRevisionId: result.revisionId,
        })
      ).json(),
    ).toMatchObject({
      fromRevisionNo: 1,
      toRevisionNo: 2,
      changes: [{ line: 2 }],
      hunks: [{ anchor: selection, removed: ["A"], added: ["B"] }],
    });
  });
  it("A2 A5 lists only same-conversation proposals and rejects without advancing the head", async () => {
    const { id, base } = await seed();
    const path = route(id);
    const proposal = {
      ...base,
      rationale: "edit",
      ops: [{ op: "replace_lines", anchor: selection, beforeText: "A", afterText: "B" }],
    };
    const create = async () =>
      (await (await post(`${path}/ai/propose-patch`, proposal)).json()).patchId;
    const other = await create();
    await admin.query(
      "update torchling_governance.a_doc_ai_patches set conversation_id='other' where id=$1",
      [other],
    );
    const patchId = await create();
    const list = async () => (await app.request(`${path}/patches?status=proposed`)).json();
    expect(await list()).toMatchObject({ patches: [{ ...proposal, patchId }] });
    expect((await post(`${path}/patches/${other}/reject`, {})).status).toBe(403);
    expect(await (await post(`${path}/patches/${patchId}/reject`, {})).json()).toMatchObject({
      appliedRevisionId: null,
      currentRevisionNo: 1,
      currentRevisionId: base.baseRevisionId,
      mainRevisionMutated: false,
    });
    expect(await list()).toEqual({ ok: true, patches: [] });
  });
  it("joins a verified room, persists by CAS, and refuses legacy saves and stale RPCs after revocation", async () => {
    const { id, base } = await seed("sample.native", Buffer.from('{"type":"doc","content":[]}'));
    const services = d.collab!;
    let binding: RoomBinding | undefined;
    const revoke = vi.fn(async () => {});
    const port: CollabPort = {
      engine: "yjs",
      async open(b) {
        binding = b;
        return {
          engine: "yjs",
          mode: "edit",
          capabilities: ["view", "edit", "export_original"],
          sessionUrl: "/api/v1/torchling/documents/wrong/collab/session",
          limits: { maxDocumentBytes: 10000 },
          expiresAt: b.expiresAt,
          secret: "must not appear",
        };
      },
      close: async () => {},
      freeze: async () => {},
      revoke,
      checkpoint: async () => ({ kind: "pending", requestId: "pending" }),
    };
    services.ports.yjs = port;
    services.seedNative = async () => ({ update: Buffer.from([0, 0]), vector: Buffer.from([0]) });
    services.validateState = async () => {};
    services.resolveCredential = async () => {
      if (!binding) throw Error("no binding");
      return binding;
    };
    const key = randomBytes(32).toString("hex");
    const internal = collabInternal(d, services, { yjs: key });
    const persist = () =>
      internal.request("/internal/collab/yjs", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          credential: "a".repeat(32),
          operation: { action: "persist", seq: 0, update: "AAA=", vector: "AA==" },
        }),
      });
    try {
      const response = await (await post(`${route(id)}/tickets`, { mode: "edit" })).json();
      expect(response.code).toBeUndefined();
      expect(response).toMatchObject({ ok: true });
      const t = response.ticket;
      const path = `${route(id)}/collab/session`;
      expect(t.saveUrl).toBeUndefined();
      expect(t.collab.sessionUrl).toBe(path);
      expect((await post(path, { org }, t.scopeToken)).status).toBe(400);
      expect((await post(path, {})).status).toBe(403);
      const result = await (await post(path, {}, t.scopeToken)).json();
      expect(result).toMatchObject({ ok: true, collab: { engine: "yjs", sessionUrl: path } });
      expect(JSON.stringify(result)).not.toContain("secret");
      expect(result.collab.expiresAt < t.expiresAt).toBe(true);
      expect(await (await persist()).json()).toEqual({ ok: true, seq: 1 });
      expect((await persist()).status).toBe(403);
      await expect(
        save(d, { org, token: t.scopeToken }, id, {
          ...base,
          contentType: "text/plain",
          bodyUtf8: "x",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await syncProjection(d, actor, id, async () => null);
      expect(revoke).toHaveBeenCalledOnce();
      expect((await persist()).status).toBe(403);
      expect((await post(path, {}, t.scopeToken)).status).toBe(403);
    } finally {
      delete services.ports.yjs;
    }
  });
  it("fences five legacy paths during Office exclusivity and publishes exactly once under a live binding", async () => {
    const { id, base } = await seed("sample.docx", exportDocx(["first"]));
    let bound: RoomBinding | undefined;
    const services = d.collab!;
    services.ports.office = {
      engine: "office",
      async open(b) {
        bound = b;
        return {
          engine: "office",
          mode: "edit",
          sessionUrl: `/api/v1/torchling/documents/${id}/collab/session`,
          expiresAt: b.expiresAt,
          capabilities: ["view", "edit"],
          limits: { maxDocumentBytes: 536870912 },
        };
      },
      revoke: async () => {},
      freeze: async () => {},
      close: async () => {},
      checkpoint: async () => ({ kind: "pending", requestId: "test" }),
    };
    try {
      const path = route(id);
      const t = (await (await post(`${path}/tickets`, {})).json()).ticket;
      expect(t.collab.engine).toBe("office");
      expect(t.wopiEligible).toBe(false);
      expect((await post(t.collab.sessionUrl, {}, t.scopeToken)).status).toBe(200);
      if (!bound) throw Error("expected binding");
      const b: RoomBinding = bound;
      const pub = await publish(d.store, {
        org,
        docId: id,
        namespace: "torchling-attachments",
        name: "sample.docx",
        bytes: exportDocx(["second"]),
      });
      for (const channel of ["wopi", "range", "save", "restore", "ai_apply"] as const) {
        await expect(
          withRoom(d.pool, "office", b, true, (doc) =>
            commitRevision(
              doc,
              base,
              pub,
              channel === "restore"
                ? "restored"
                : channel === "ai_apply"
                  ? "ai_patch_applied"
                  : "saved",
              "",
              undefined,
              channel === "wopi" || channel === "range" ? { channel } : undefined,
            ),
          ),
        ).rejects.toMatchObject({ code: "COLLAB_EXCLUSIVE", status: 409 });
      }
      const publishHead = (binding: RoomBinding) =>
        withRoom(d.pool, "office", binding, true, (doc) =>
          commitRevision(doc, base, pub, "saved", "", undefined, { channel: "office", binding }),
        );
      await expect(publishHead({ ...b, roomId: randomUUID() })).rejects.toMatchObject({
        status: 409,
      });
      await expect(publishHead({ ...b, userEpoch: b.userEpoch + 1 })).rejects.toMatchObject({
        status: 403,
      });
      await expect(publishHead(b)).resolves.toMatchObject({ revisionNo: 2 });
      await expect(publishHead(b)).rejects.toMatchObject({ status: 403 });
      const history = (await (await post(`${path}/tickets`, { revisionId: t.revisionId })).json())
        .ticket;
      expect(history.derivedPerm).toBe("read");
      expect(history.collab).toBeUndefined();
    } finally {
      delete services.ports.office;
    }
  });
  it("A4 caps ticket and renewal and rejects unbound context", async () => {
    const { id } = await seed();
    const path = route(id);
    const issue = async (mode: string) => (await post(`${path}/tickets`, { mode })).json();
    const r = await issue("read");
    expect(r).toMatchObject({
      security_state: "verified",
      ticket: { derivedPerm: "read", canAiPropose: false },
    });
    expect(r.ticket).not.toHaveProperty("security_state");
    expect(
      await (await post(`${path}/stream-ticket`, { ticketId: r.ticket.ticketId })).json(),
    ).toMatchObject({ ticket: { derivedPerm: "read" } });
    expect(await issue("comment")).toMatchObject({ ticket: { derivedPerm: "comment" } });
    for (const body of [{ botId }, { conversationId: "other" }])
      expect((await post(`${path}/tickets`, body)).status).toBe(403);
    await syncProjection(d, actor, id, async () => ({ layer: "private_owner", perm: "read" }));
    expect(await issue("edit")).toMatchObject({ ticket: { derivedPerm: "read" } });
  });
  it("A5 resolves a local registered URL and blanks revoked views", async () => {
    const { id } = await seed();
    const url = `/api/files/${id}`;
    await admin.query("update torchling_governance.a_doc_assets set legacy_ref=$2 where id=$1", [
      id,
      url,
    ]);
    const path = "/api/v1/torchling/documents/resolve-legacy";
    expect(await (await post(path, { url })).json()).toEqual({ ok: true, docId: id });
    expect((await post(path, { url, botId })).status).toBe(403);
    expect((await post(path, { url: "https://remote.invalid/file" })).status).toBe(400);
    const t = await openTicket(d.pool, actor, id);
    await syncProjection(d, actor, id, async () => null);
    expect(events).toHaveBeenCalledWith(
      t.wsRevokeChannel.topic,
      expect.objectContaining({ clientDirective: "purge_and_blank_immediately" }),
    );
    for (const sub of ["/patches", "/references"])
      expect((await app.request(route(id) + sub)).status).toBe(403);
  });
  it("A6 returns only owned live bookmarks", async () => {
    const { id, base } = await seed();
    const list = async () => (await app.request(`${route(id)}/references`)).json();
    expect(await list()).toEqual({ ok: true, references: [] });
    for (const creator of [userId, "other"])
      await admin.query(
        "insert into torchling_governance.a_doc_references(id,org,doc_id,pinned_revision_id,target_kind,target_id,relation_kind,created_by,created_member_snapshot_id,created_member_id) values(gen_random_uuid(),$1,$2,$3,'private_bookmark',$4,'bookmark',$4,$5,$5)",
        [org, id, base.baseRevisionId, creator, memberId],
      );
    expect(await list()).toMatchObject({
      references: [{ label: userId, kindLabel: "private_bookmark", revisionNo: 1 }],
    });
  });
  it("A6 limits offline responses to the authorized selection and never commits drafts", async () => {
    const { id, base } = await seed();
    const path = `${route(id)}/ai/assist`;
    const call = (action: string) => post(path, { ...base, action, anchor: selection });
    for (const action of ["summarize", "annotate", "rewrite", "check"]) {
      const reply = await (await call(action)).json();
      expect(reply).toMatchObject({ ok: true, offline: true, action, mainRevisionMutated: false });
      expect(JSON.stringify(reply)).not.toContain("Secret");
      if (action === "rewrite")
        expect(reply.proposal).toMatchObject({
          ...base,
          ops: [{ beforeText: "A", afterText: "A." }],
        });
    }
    expect((await openTicket(d.pool, actor, id)).revisionNo).toBe(1);
    expect(
      (await post(path, { ...base, action: "check", anchor: { ...selection, endLine: 999 } }))
        .status,
    ).toBe(400);
    await syncProjection(d, actor, id, async () => ({ layer: "private_owner", perm: "read" }));
    expect((await call("rewrite")).status).toBe(403);
    expect((await call("summarize")).status).toBe(200);
  });
  it("serves exact 206 bytes on a different host and rejects cookies before signature checks", async () => {
    const bytes = Buffer.from("\x00\x00\x00\x10ftypisom0000mdatdata0000moov");
    const { id } = await seed("a.mp4", bytes);
    const ticket = await openTicket(d.pool, actor, id, undefined, media);
    const path = ticket.mediaStreamUrl ?? "";
    expect(redactDocumentPath(path)).toBe(`${media.origin}/doc-stream/[REDACTED_STREAM_TOKEN]`);
    const headers = { Range: "bytes=8-11" };
    expect((await http.request(path, { headers: { ...headers, Cookie: "x=y" } })).status).toBe(400);
    expect((await http.request(`${path}x`, { headers })).status).toBe(403);
    const response = await http.request(path, { headers });
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("isom");
    expect(access).toHaveBeenLastCalledWith("/doc-stream/[REDACTED_STREAM_TOKEN]");
    const source = await d.sourcePool?.connect();
    if (!source) throw Error("no source");
    try {
      await source.query("begin");
      await fenceSource(source, org, [["user_all", userId]], userId);
      await source.query("commit");
    } finally {
      source.release();
    }
    const next = await http.request(path, { headers });
    expect(next.status).toBe(403);
    expect((await next.arrayBuffer()).byteLength).toBe(0);
    const auth = { Authorization: `Bearer ${ticket.scopeToken}` };
    for (const url of [ticket.contentUrl, `${ticket.contentUrl.split("/content")[0]}/thumbnail`])
      expect((await app.request(url, { headers: auth })).status).toBe(403);
    expect(
      (
        await post(
          ticket.saveUrl ?? "",
          {
            baseRevisionId: ticket.revisionId,
            baseEtag: ticket.etag,
            contentType: "application/octet-stream",
            bodyBase64: bytes.toString("base64"),
          },
          ticket.scopeToken,
        )
      ).status,
    ).toBe(403);
  });

  it("replays a paused source projection from its current sequence without reusing an old ticket", async () => {
    const { id } = await seed();
    const old = await openTicket(d.pool, actor, id);
    const tx = await d.sourcePool?.connect();
    if (!tx) throw Error("source");
    try {
      await tx.query("begin");
      await fenceSource(tx, org, [["role_subject", userId]], userId);
      await tx.query("rollback");
      expect((await openTicket(d.pool, actor, id)).globalAclEpoch).toBe(old.globalAclEpoch);
      await tx.query("begin");
      await fenceSource(tx, org, [["role_subject", userId]], userId);
      await tx.query("commit");
    } finally {
      tx.release();
    }
    await expect(openTicket(d.pool, actor, id)).rejects.toMatchObject({
      code: "SOURCE_FENCE_STALE",
    });
    const authority = async () => ({ layer: "private_owner", perm: "comment" as const });
    expect(await catchUp(d, authority)).toBeGreaterThan(0);
    expect(await catchUp(d, authority)).toBe(0);
    const fresh = await openTicket(d.pool, actor, id);
    expect(fresh.derivedPerm).toBe("comment");
    expect(fresh.globalAclEpoch).toBe(old.globalAclEpoch + 1);
    expect(
      (
        await app.request(old.contentUrl, {
          headers: { Authorization: `Bearer ${old.scopeToken}` },
        })
      ).status,
    ).toBe(403);
  });
  it("allows PDF regions only as external annotation records with normalized bounds", async () => {
    const { id, base, key } = await seed("reference.pdf", Buffer.from("%PDF-1.7\n%%EOF"));
    const ticket = await openTicket(d.pool, actor, id);
    const region = {
      kind: "pdf_region",
      unit: "normalized_page_0_1",
      rotation: 90,
      page: 1,
      rects: [{ x: 0.2, y: 0.1, w: 0.4, h: 0.3 }],
    };
    const body = { anchor: region, revisionId: base.baseRevisionId, bodyMd: "review" };
    const unchanged = await d.store.read(key);
    expect((await post(ticket.annotationsUrl, body, ticket.scopeToken)).status).toBe(201);
    const invalid = { ...body, anchor: { ...region, rects: [{ x: 0.9, y: 0, w: 0.4, h: 0.3 }] } };
    expect((await post(ticket.annotationsUrl, invalid, ticket.scopeToken)).status).toBe(400);
    expect(await d.store.read(key)).toEqual(unchanged);
    expect((await openTicket(d.pool, actor, id)).revisionNo).toBe(1);
  });
  it("creates an immutable third revision when restoring an old one", async () => {
    const { id, base } = await seed();
    const ticket = await openTicket(d.pool, actor, id);
    await save(d, { org, token: ticket.scopeToken }, id, {
      ...base,
      bodyUtf8: "new",
      contentType: "text/markdown",
    });
    const head = await openTicket(d.pool, actor, id);
    const pinned = await openTicket(d.pool, actor, id, base.baseRevisionId);
    expect(pinned.saveUrl).toBeUndefined();
    const result = await post(
      `${head.saveUrl}/${pinned.revisionId}/restore`,
      { baseRevisionId: head.revisionId, baseEtag: head.etag },
      head.scopeToken,
    );
    expect(await result.json()).toMatchObject({ revisionNo: 3 });
    const fresh = await openTicket(d.pool, actor, id);
    expect(
      await (
        await app.request(fresh.contentUrl, {
          headers: { Authorization: `Bearer ${fresh.scopeToken}` },
        })
      ).text(),
    ).toBe("# Title\nA\nSecret");
  });
  it("applies a Bot edit only after both preflight and commit-time policy checks", async () => {
    const { id, base } = await seed("direct.md", Buffer.from("before"), bot);
    const policy = vi.fn(async () => ({
      taskBound: true,
      explicitDocumentWrite: true,
      actorAndBotOrRole: true,
      allowed: true,
      approvalRequired: false,
      submittedOrApproved: false,
    }));
    const v = {
      ...base,
      mode: "bot_direct",
      botId,
      workId: bot.workId,
      attemptId: bot.attemptId,
      rationale: "review",
      ops: [
        {
          op: "replace_lines",
          anchor: { kind: "text_lines", startLine: 1, endLine: 1 },
          beforeText: "before",
          afterText: "after",
        },
      ],
    };
    expect(
      await executePrimitive({ ...d, directPolicy: policy }, bot, id, "doc_apply_patch", v),
    ).toMatchObject({ revisionNo: 2 });
    expect(policy).toHaveBeenCalledTimes(2);
    await expect(
      executePrimitive({ ...d, directPolicy: policy }, bot, id, "doc_apply_patch", v),
    ).rejects.toMatchObject({ status: 409, code: "DOC_REVISION_CONFLICT" });
  });
  it.each(["md", "markdown", "tsx", "jsx", "native"])(
    "prevents active content and returns the full authorized 409 three-way conflict for %s",
    async (ext) => {
      const { id, base } = await seed(`sample.${ext}`);
      const issued = await post(`/api/v1/torchling/documents/${id}/tickets`, {});
      expect(issued.status).toBe(200);
      const { ticket } = await issued.json();
      const v = { ...base, contentType: "text/markdown" };
      expect(
        (await post(ticket.saveUrl, { ...v, bodyUtf8: "<svg onload=alert(1)>" }, ticket.scopeToken))
          .status,
      ).toBe(415);
      expect((await post(ticket.saveUrl, { ...v, bodyUtf8: "B" }, ticket.scopeToken)).status).toBe(
        200,
      );
      const conflict = await post(ticket.saveUrl, { ...v, bodyUtf8: "C" }, ticket.scopeToken);
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({
        baseRevision: { revisionNo: 1, etag: base.baseEtag },
        currentRevision: { revisionNo: 2 },
        threeWayDiff: [{ baseText: "# Title\nA\nSecret", currentText: "B", proposedText: "C" }],
      });
    },
  );
  it("invalidates both epochs on downgrade and rejects stale subscriptions and duplicate replay", async () => {
    const { id } = await seed();
    const old = await openTicket(d.pool, actor, id);
    const { topic, subscriptionToken } = old.wsRevokeChannel;
    expect((await canSubscribe(d, actor, id, old.ticketId, subscriptionToken)).topic).toBe(topic);
    const authority = async () => ({ perm: "read" as const, layer: "private_owner" });
    expect(await syncProjection(d, actor, id, authority)).toEqual({
      globalAclEpoch: 2,
      userAclEpoch: 2,
    });
    expect(events).toHaveBeenCalledWith(
      topic,
      expect.objectContaining({ type: "acl.revoked", kind: "downgrade_readonly" }),
    );
    expect(await syncProjection(d, actor, id, authority)).toBeNull();
    await expect(canSubscribe(d, actor, id, old.ticketId, subscriptionToken)).rejects.toMatchObject(
      { status: 403 },
    );
    const ticket = await openTicket(d.pool, actor, id);
    expect(ticket.saveUrl).toBeUndefined();
    await expect(
      save(d, { org, token: old.scopeToken }, id, {
        baseRevisionId: old.revisionId,
        baseEtag: old.etag,
        bodyUtf8: "x",
        contentType: "text/markdown",
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("keeps comment proposals off the head and only accepts original operations once", async () => {
    const { id, base } = await seed();
    const anchor = { kind: "text_lines", startLine: 2, endLine: 2 };
    const proposal = await executePrimitive(d, actor, id, "doc_propose_patch", {
      ...base,
      rationale: "change",
      ops: [{ op: "replace_lines", anchor, beforeText: "A", afterText: "B" }],
    });
    expect(proposal).toMatchObject({ mainRevisionMutated: false });
    if (!("patchId" in proposal)) throw Error("missing proposal");
    const request = { ...base, patchId: proposal.patchId, mode: "human_accept" };
    await expect(executePrimitive(d, actor, id, "doc_apply_patch", request)).resolves.toMatchObject(
      { revisionNo: 2 },
    );
    await expect(executePrimitive(d, actor, id, "doc_apply_patch", request)).rejects.toMatchObject({
      status: 409,
    });
    expect(await executePrimitive(d, actor, id, "doc_read_range", { anchor })).toMatchObject({
      untrustedContent: true,
      text: "B",
    });
  });
  it("routes a Bot runtime into the real engine, logs forbidden acceptance and recall", async () => {
    const { id, base } = await seed("bot.md", Buffer.from("First\nSecond"), bot);
    const anchor = { kind: "text_lines", startLine: 1, endLine: 1 };
    const call = (name: keyof typeof docTools, args: Record<string, unknown>) =>
      docTools[name](
        run as unknown as Parameters<typeof docTools.doc_outline>[0],
        {
          args: { ...args, docId: id },
          finish: (result: unknown) => result,
        } as unknown as Parameters<typeof docTools.doc_outline>[1],
      );
    expect(await call("doc_outline", {})).toMatchObject({ ok: true, lineCount: 2 });
    expect(await call("doc_read_range", { anchor })).toMatchObject({ text: "First" });
    expect(
      await call("doc_diff_revisions", {
        fromRevisionId: base.baseRevisionId,
        toRevisionId: base.baseRevisionId,
      }),
    ).toMatchObject({ changes: [] });
    const changes = {
      ...base,
      rationale: "update",
      ops: [{ op: "replace_lines", anchor, beforeText: "First", afterText: "Updated" }],
    };
    expect(await call("doc_propose_patch", changes)).toMatchObject({ status: "proposed" });
    expect(await call("doc_apply_patch", { mode: "human_accept" })).toMatchObject({
      status: 403,
      code: "HUMAN_ONLY_ACTION",
    });
    expect(
      await call("doc_apply_patch", {
        ...changes,
        mode: "bot_direct",
        botId,
        workId: bot.workId,
        attemptId: bot.attemptId,
      }),
    ).toMatchObject({ status: 403, code: "BOT_DIRECT_WRITE_DENIED" });
    run.abortController.abort();
    expect(await call("doc_propose_patch", changes)).toMatchObject({
      status: 409,
      code: "MESSAGE_RECALLED",
    });
    await engineTx(d.pool, org, async (tx) => {
      expect(
        (
          await tx.query(
            "select 1 from a_doc_block_events where doc_id=$1 and reason_code='HUMAN_ONLY_ACTION'",
            [id],
          )
        ).rowCount,
      ).toBe(1);
      expect(
        (
          await tx.query(
            "select 1 from a_doc_audit_events where doc_id=$1 and action='run_aborted_message_recalled'",
            [id],
          )
        ).rowCount,
      ).toBe(1);
    });
  });

  it("publishes a Bot file into the native store without writing a legacy bytea row and withdraws it", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const api = new Hono();
    api.post("/files", (c) =>
      handleSharedFiles(c, admin, botId, userId, true, undefined, sessionId),
    );
    api.delete("/files/:file", (c) =>
      handleSharedFiles(c, admin, botId, userId, true, undefined, sessionId),
    );
    const result = await api.request("/files", {
      method: "POST",
      headers: { "x-file-name": "todo.txt" },
      body: "new bytes",
    });
    expect(result.status).toBe(201);
    const { id } = await result.json();
    const owner = { ...actor, botId };
    const items = await publicBotEntries(d, owner, botId, id);
    expect((await items[0]?.read(0, 9))?.toString()).toBe("new bytes");
    expect(
      (
        await admin.query("select 1 from torchling_governance.public_bot_files where bot=$1", [
          botId,
        ])
      ).rowCount,
    ).toBe(0);
    expect((await api.request(`/files/${id}`, { method: "DELETE" })).status).toBe(200);
    expect(await publicBotEntries(d, owner, botId, id)).toEqual([]);
    await expect(openTicket(d.pool, owner, id)).rejects.toMatchObject({ status: 403 });
  });
  it("keeps a private Bot upload out of the shared catalog and denies a different conversation", async () => {
    const api = new Hono(),
      conversationId = randomUUID(),
      id = randomUUID();
    api.post("/private", (c) =>
      chatFiles(c, admin, org, space, userId, botId, "bot", sessionId, conversationId),
    );
    const result = await api.request("/private", {
      method: "POST",
      headers: { "x-file-name": "private.txt", "x-request-id": id },
      body: "private",
    });
    expect(result.status).toBe(201);
    const opened = await openTicket(d.pool, { ...actor, botId, conversationId }, id);
    expect(opened.derivedPerm).toBe("edit");
    expect(
      await chatAssets(d, { ...actor, botId, conversationId }, botId, conversationId, id),
    ).toMatchObject([{ docId: id, revisionId: opened.revisionId, botId, conversationId }]);
    await expect(
      openTicket(d.pool, { ...actor, botId, conversationId: randomUUID() }, id),
    ).rejects.toMatchObject({ status: 403 });
    expect(await publicBotEntries(d, { ...actor, botId }, botId, id)).toEqual([]);
    expect(
      (await admin.query("select 1 from torchling_governance.chat_uploads where id=$1", [id]))
        .rowCount,
    ).toBe(0);
  });
  it("physically removes expired objects and redacts database columns irreversibly", async () => {
    const { id, key } = await seed("expired.md", Buffer.from("private"), actor, true);
    await admin.query(
      "update torchling_governance.a_doc_assets set customer_expires_at=now()-interval '1 second' where id=$1",
      [id],
    );
    await expect(openTicket(d.pool, actor, id)).rejects.toMatchObject({ status: 403 });
    expect(await purgeExpired(d)).toBe(1);
    await expect(d.store.read(key)).rejects.toThrow();
    expect(await purgeExpired(d)).toBe(0);
    const row = (
      await admin.query(
        "select a.file_name,r.storage_key,r.id from torchling_governance.a_doc_assets a join torchling_governance.a_doc_revisions r on r.doc_id=a.id where a.id=$1",
        [id],
      )
    ).rows[0];
    expect(row.file_name).toBe("[PURGED_EXPIRED]");
    expect(row.storage_key).toBe(`purged://${row.id}`);
  });
});
