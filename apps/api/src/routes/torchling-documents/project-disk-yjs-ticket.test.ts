import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileMime } from "@rakazo/adapters/doc-engine";
import type { CollabDescriptor, CollabPort, RoomBinding } from "@rakazo/contracts/doc-engine";
import type { Asset, DocActor, Revision, TicketRow } from "@rakazo/db/doc-engine";
import { DocError, requireDoc, ticketPermission } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedNative, snapshot } from "../../doc-collab/schema.js";
import type { Docs } from "./acl-and-tickets.js";
import { docs, mountAcl, wrapCollabTickets } from "./acl-and-tickets.js";
import { mountCollabSession } from "./collab-session.js";

const org = "org_project_disk_yjs";
const origin = "https://torchling.test";
const docId = randomUUID();
const rev1 = randomUUID();
const rev2 = randomUUID();
const projectId = randomUUID();
const fileSpaceId = randomUUID();
const manager = {
  userId: "user-manager",
  memberId: "member-manager",
  sessionId: "sess-manager",
};
const reader = {
  userId: "user-reader",
  memberId: "member-reader",
  sessionId: "sess-reader",
};
const outsider = {
  userId: "user-outsider",
  memberId: "member-outsider",
  sessionId: "sess-outsider",
};

const initialTorchdoc = Buffer.from(
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "500kW协同方案" }],
      },
      { type: "paragraph" },
    ],
  }),
);

type GrantState = {
  effective_perm: "read" | "comment" | "edit";
  can_download: boolean;
  can_share: boolean;
  can_delete: boolean;
  can_promote: boolean;
  source_layer: string;
};

const state = {
  activeUser: manager,
  asset: null as unknown as Asset,
  revisions: new Map<string, Revision>(),
  grants: new Map<string, GrantState>(),
  tickets: new Map<string, TicketRow & { rawToken: string }>(),
  rooms: new Map<string, { roomId: string; engine: string; baseRevisionId: string }>(),
};

const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");

function resetFixture(ext: string, currentRevisionId = rev1) {
  const mime = fileMime(`sample.${ext}`) ?? "text/plain";
  const bytes = ext === "docx" ? Buffer.from("PK\x03\x04dummy-docx") : initialTorchdoc;
  const contentSha = sha(bytes);
  state.activeUser = manager;
  state.asset = {
    id: docId,
    org,
    namespace: "torchling-attachments",
    space_id: null,
    source_project_id: projectId,
    source_group_id: null,
    customer_id: null,
    source_file_space_id: fileSpaceId,
    file_name: `500kW协同.${ext}`,
    detected_mime: mime,
    size_bytes: String(bytes.length),
    sha256: contentSha,
    ext,
    current_revision_id: currentRevisionId,
    current_revision_no: currentRevisionId === rev2 ? 2 : 1,
    current_etag: `rev-${currentRevisionId === rev2 ? 2 : 1}-${contentSha.slice(0, 24)}`,
    owner_kind: "project_disk",
    owner_object_id: projectId,
    source_kind: "file_space_entry",
    legacy_ref: randomUUID(),
    created_member_id: manager.memberId,
    created_by: manager.userId,
    bot_id: null,
    conversation_id: null,
    customer_expires_at: null,
  };
  state.revisions = new Map([
    [
      rev1,
      {
        id: rev1,
        revision_no: 1,
        etag: `rev-1-${contentSha.slice(0, 24)}`,
        created_at: new Date(),
        size_bytes: String(bytes.length),
        content_sha256: contentSha,
        actor_type: "human",
        actor_id: manager.userId,
        storage_backend: "local_managed",
        storage_key: `key/${rev1}`,
        outline_json: null,
      },
    ],
    [
      rev2,
      {
        id: rev2,
        revision_no: 2,
        etag: `rev-2-${contentSha.slice(0, 24)}`,
        created_at: new Date(),
        size_bytes: String(bytes.length),
        content_sha256: contentSha,
        actor_type: "human",
        actor_id: manager.userId,
        storage_backend: "local_managed",
        storage_key: `key/${rev2}`,
        outline_json: null,
      },
    ],
  ]);
  state.grants = new Map<string, GrantState>([
    [
      manager.userId,
      {
        effective_perm: "edit",
        can_download: true,
        can_share: false,
        can_delete: true,
        can_promote: false,
        source_layer: "file_space_acl",
      },
    ],
    [
      reader.userId,
      {
        effective_perm: "read",
        can_download: true,
        can_share: false,
        can_delete: false,
        can_promote: false,
        source_layer: "file_space_acl",
      },
    ],
  ]);
  state.tickets.clear();
  state.rooms.clear();
}

vi.mock("@rakazo/db/doc-engine", async (original) => {
  const real = await original<typeof import("@rakazo/db/doc-engine")>();
  return {
    ...real,
    engineTx: async (_pool: unknown, _org: string, work: (tx: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string, args: unknown[]) => {
          if (sql.includes("from public.member")) {
            const uid = args[1];
            const found = [manager, reader, outsider].find((u) => u.userId === uid);
            return { rows: found ? [{ id: found.memberId }] : [], rowCount: found ? 1 : 0 };
          }
          if (sql.includes("from a_doc_collab_rooms")) {
            const existing = state.rooms.get(String(args[1]));
            return { rows: existing ? [{ 1: 1 }] : [], rowCount: existing ? 1 : 0 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    authorize: async (d: { a: DocActor }, need: "read" | "comment" | "edit" = "read") => {
      const grant = state.grants.get(d.a.userId);
      requireDoc(grant);
      requireDoc(
        real.rank[grant.effective_perm] >= real.rank[need],
        need === "comment" ? "COMMENT_FORBIDDEN_ON_READ" : "WRITE_DOWNGRADED_READONLY",
      );
      return grant;
    },
    openTicket: async (
      _pool: unknown,
      a: DocActor,
      id: string,
      revisionId?: string,
      _media?: unknown,
      mode?: "read" | "comment" | "edit",
    ) => {
      requireDoc(id === state.asset.id);
      const grant = state.grants.get(a.userId);
      requireDoc(grant);
      const r = state.revisions.get(revisionId ?? state.asset.current_revision_id);
      requireDoc(r);
      const pinned = r.id !== state.asset.current_revision_id;
      const perm = ticketPermission(state.asset, pinned, grant.effective_perm, mode);
      const ticketId = randomUUID();
      const scopeToken = randomBytes(32).toString("base64url");
      const expires = new Date(Date.now() + 900_000);
      const row: TicketRow & { rawToken: string } = {
        id: ticketId,
        org: a.org,
        doc_id: id,
        user_id: a.userId,
        member_id: a.memberId,
        session_id: a.sessionId,
        bot_id: a.botId ?? null,
        conversation_id: a.conversationId ?? null,
        token_hash: sha(scopeToken),
        channel_kind: "api_bearer",
        derived_perm: perm,
        bound_revision_id: r.id,
        bound_etag: r.etag,
        bound_global_epoch: "1",
        bound_user_epoch: "1",
        expires_at: expires,
        rawToken: scopeToken,
      };
      state.tickets.set(row.token_hash, row);
      const base = `/api/v1/torchling/doc-stream/${id}`;
      return {
        ticketId,
        docId: id,
        revisionId: r.id,
        revisionNo: r.revision_no,
        etag: r.etag,
        fileName: state.asset.file_name,
        ext: state.asset.ext,
        detectedMime: state.asset.detected_mime,
        sizeBytes: Number(r.size_bytes),
        namespace: state.asset.namespace,
        sourceLabel: state.asset.owner_kind,
        isPinnedHistoricalRevision: pinned,
        derivedPerm: perm,
        canDownload: grant.can_download,
        canShare: grant.can_share,
        canDelete: !pinned && grant.can_delete,
        canPromote: !pinned && grant.can_promote,
        canConvertNative: false,
        canAiPropose: perm !== "read",
        scopeToken,
        globalAclEpoch: 1,
        userAclEpoch: 1,
        expiresAt: expires.toISOString(),
        contentUrl: `${base}/content?rev=${r.id}`,
        ...(perm === "edit" ? { saveUrl: `${base}/revisions` } : {}),
        annotationsUrl: `${base}/annotations`,
        wsRevokeChannel: {
          topic: ["doc.acl", a.org, id, a.userId, a.sessionId].join(":"),
          subscriptionToken: randomBytes(32).toString("base64url"),
        },
        wopiEligible: false,
      };
    },
    withTicket: async (
      _pool: unknown,
      proof: { org: string; token: string },
      id: string | undefined,
      need: "read" | "comment" | "edit",
      work: (d: unknown, t: TicketRow, r: Revision) => Promise<unknown>,
    ) => {
      const t = state.tickets.get(sha(proof.token));
      requireDoc(t && (!id || id === t.doc_id) && real.rank[t.derived_perm] >= real.rank[need]);
      const grant = state.grants.get(t.user_id);
      requireDoc(grant && real.rank[grant.effective_perm] >= real.rank[t.derived_perm]);
      const r = state.revisions.get(t.bound_revision_id);
      requireDoc(r && r.etag === t.bound_etag);
      const tx = {
        query: async () => ({
          rows: state.rooms.has(t.doc_id) ? [{ 1: 1 }] : [],
          rowCount: state.rooms.has(t.doc_id) ? 1 : 0,
        }),
      };
      const locked = {
        tx,
        a: {
          org: t.org,
          userId: t.user_id,
          memberId: t.member_id,
          sessionId: t.session_id,
          actorType: "human" as const,
        },
        asset: state.asset,
        tickets: [t],
        global: 1,
        personal: 1,
      };
      return work(locked, t, r);
    },
    joinRoom: async (
      d: { a: DocActor; asset: Asset },
      t: TicketRow,
      engine: "yjs" | "office",
      seed?: { update: Buffer; vector: Buffer },
    ): Promise<RoomBinding> => {
      requireDoc(d.asset.current_revision_id === t.bound_revision_id);
      if (engine === "yjs" && !state.rooms.has(d.asset.id)) {
        requireDoc(seed?.update.length && seed.vector.length, "NO_VALID_Y_STATE", 409);
      }
      const existing = state.rooms.get(d.asset.id);
      const roomId = existing?.roomId ?? randomUUID();
      if (!existing) {
        state.rooms.set(d.asset.id, { roomId, engine, baseRevisionId: t.bound_revision_id });
      }
      return {
        org: d.a.org,
        docId: d.asset.id,
        roomId,
        ticketId: t.id,
        userId: d.a.userId,
        memberId: d.a.memberId,
        sessionId: d.a.sessionId,
        baseRevisionId: t.bound_revision_id,
        baseEtag: t.bound_etag,
        globalEpoch: 1,
        userEpoch: 1,
        derivedPerm: t.derived_perm,
        expiresAt: new Date(Date.now() + 240_000).toISOString(),
      };
    },
    withRoom: async (
      _pool: unknown,
      _engine: "yjs" | "office",
      b: RoomBinding,
      _edit: boolean,
      work: (doc: unknown, room: unknown) => Promise<unknown>,
    ) => {
      const grant = state.grants.get(b.userId);
      requireDoc(grant);
      return work({ a: { ...b, actorType: "human" }, asset: state.asset }, { room_id: b.roomId });
    },
  };
});

function createTestApp() {
  const yjsPort: CollabPort = {
    engine: "yjs",
    async open(b): Promise<CollabDescriptor> {
      const mode = b.derivedPerm === "read" ? "readonly" : b.derivedPerm;
      return {
        engine: "yjs",
        mode,
        capabilities:
          mode === "edit"
            ? ["view", "comment", "edit", "presence"]
            : mode === "comment"
              ? ["view", "comment", "presence"]
              : ["view", "presence"],
        sessionUrl: `/api/v1/torchling/documents/${b.docId}/collab/session`,
        limits: { maxDocumentBytes: 8 * 1024 * 1024, maxParticipants: 16 },
        expiresAt: b.expiresAt,
      };
    },
    freeze: vi.fn(),
    close: vi.fn(),
    checkpoint: vi.fn(),
    revoke: vi.fn(),
  };
  const d = {
    org,
    origin,
    pool: {} as Docs["pool"],
    store: {
      backend: "local_managed" as const,
      read: async () => initialTorchdoc,
      put: vi.fn(),
      remove: vi.fn(),
      exists: vi.fn(),
    },
    sessionFor: async () => ({
      sessionId: state.activeUser.sessionId,
      actor: { userId: state.activeUser.userId, spaceId: projectId },
    }),
    collab: {
      // Only Yjs enabled (mirrors DOC_COLLAB_ENABLED=1, DOC_OFFICE_COLLAB_ENABLED=0).
      ports: { yjs: yjsPort },
      admit: () => true,
      freezeWrites: () => false,
      async seedNative(bytes: Buffer) {
        const doc = seedNative(bytes);
        try {
          const s = snapshot(doc, 0, 1);
          return { update: Buffer.from(s.update), vector: Buffer.from(s.vector) };
        } finally {
          doc.destroy();
        }
      },
      bootstrap: () => ({ token: randomBytes(32).toString("base64url") }),
    },
  } as unknown as Docs;

  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof DocError) return c.json(e.details ?? { ok: false, code: e.code }, e.status);
    return c.json({ ok: false, code: "DOCUMENT_UNAVAILABLE" }, 503);
  });
  wrapCollabTickets(app, d);
  mountAcl(app, d);
  mountCollabSession(app, d);
  return app;
}

const postJson = (app: Hono, path: string, body: unknown, token?: string) =>
  app.request(path, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

describe("project_disk native Yjs ticket & collab/session", () => {
  beforeEach(() => {
    resetFixture("torchdoc", rev1);
  });

  it.each(["torchdoc", "native", "tldoc", "torchling"] as const)(
    "issues derivedPerm=edit and Yjs collab descriptor when project_disk manage member opens current revision of .%s",
    async (ext) => {
      resetFixture(ext, rev1);
      const app = createTestApp();

      // Micro-disk FilePane passes preview.revisionId (the current revision id) on open.
      const res = await postJson(app, `${docs}/${docId}/tickets`, { revisionId: rev1 });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        ok: true,
        security_state: "verified",
        ticket: {
          docId,
          ext,
          sourceLabel: "project_disk",
          revisionId: rev1,
          isPinnedHistoricalRevision: false,
          derivedPerm: "edit",
          wopiEligible: false,
          collab: {
            engine: "yjs",
            mode: "edit",
            sessionUrl: `${docs}/${docId}/collab/session`,
          },
        },
      });
      expect(body.ticket.saveUrl).toBeUndefined();
      expect(body.ticket.collab.capabilities).toEqual(expect.arrayContaining(["view", "edit"]));

      // Direct collab/session without ticket Bearer proof must stay 403 DOC_ACCESS_REVOKED.
      const unauthCollab = await postJson(app, `${docs}/${docId}/collab/session`, {});
      expect(unauthCollab.status).toBe(403);
      expect(await unauthCollab.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });

      // Authenticated collab/session with ticket scopeToken succeeds and bootstraps Yjs room.
      const collabRes = await postJson(
        app,
        body.ticket.collab.sessionUrl,
        {},
        body.ticket.scopeToken,
      );
      expect(collabRes.status).toBe(200);
      const collabBody = await collabRes.json();
      expect(collabBody).toMatchObject({
        ok: true,
        roomId: expect.any(String),
        token: expect.any(String),
        collab: {
          engine: "yjs",
          mode: "edit",
        },
      });
      expect(collabBody.token).not.toBe(body.ticket.scopeToken);
    },
  );

  it("issues derivedPerm=read and readonly Yjs collab for project_disk read-only member on current revision", async () => {
    state.activeUser = reader;
    const app = createTestApp();

    const res = await postJson(app, `${docs}/${docId}/tickets`, { revisionId: rev1 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket).toMatchObject({
      derivedPerm: "read",
      isPinnedHistoricalRevision: false,
      collab: {
        engine: "yjs",
        mode: "readonly",
      },
    });
    expect(body.ticket.collab.capabilities).not.toContain("edit");

    const collabRes = await postJson(
      app,
      body.ticket.collab.sessionUrl,
      {},
      body.ticket.scopeToken,
    );
    expect(collabRes.status).toBe(200);
    expect(await collabRes.json()).toMatchObject({
      ok: true,
      collab: { engine: "yjs", mode: "readonly" },
    });
  });

  it("keeps true historical revisions pinned read-only without collab block", async () => {
    resetFixture("torchdoc", rev2);
    const app = createTestApp();

    const res = await postJson(app, `${docs}/${docId}/tickets`, { revisionId: rev1 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.isPinnedHistoricalRevision).toBe(true);
    expect(body.ticket.derivedPerm).toBe("read");
    expect(body.ticket.collab).toBeUndefined();
  });

  it("strictly rejects cross-space / non-member on both /tickets and /collab/session with 403 DOC_ACCESS_REVOKED", async () => {
    const app = createTestApp();
    // Manager gets a valid token first to verify non-member cannot even reuse it.
    const mgrTicket = (await (await postJson(app, `${docs}/${docId}/tickets`, {})).json()).ticket;

    state.activeUser = outsider;
    const ticketRes = await postJson(app, `${docs}/${docId}/tickets`, { revisionId: rev1 });
    expect(ticketRes.status).toBe(403);
    expect(await ticketRes.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });

    const collabNoToken = await postJson(app, `${docs}/${docId}/collab/session`, {});
    expect(collabNoToken.status).toBe(403);
    expect(await collabNoToken.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });

    const collabStolenToken = await postJson(
      app,
      `${docs}/${docId}/collab/session`,
      {},
      mgrTicket.scopeToken,
    );
    expect(collabStolenToken.status).toBe(403);
    expect(await collabStolenToken.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });
  });

  it("never injects collab for Office .docx when DOC_OFFICE_COLLAB_ENABLED=0 (no office port)", async () => {
    resetFixture("docx", rev1);
    const app = createTestApp();

    const res = await postJson(app, `${docs}/${docId}/tickets`, { revisionId: rev1 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.derivedPerm).toBe("edit");
    expect(body.ticket.collab).toBeUndefined();
  });
});
