import { randomBytes, randomUUID } from "node:crypto";
import {
  createOfficeProvider,
  exportDocx,
  officeCollabExclusive,
  pullBoundOfficeFile,
} from "@rakazo/adapters/doc-engine";
import type { OfficeCollabProvider, RoomBinding } from "@rakazo/contracts/doc-engine";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signOfficeJwt } from "../../../../../packages/adapters/src/providers/office/onlyoffice/jwt.js";
import { memoryOfficeReceiptClient } from "../../../../../packages/db/src/doc-engine/office-receipt-store.js";
import {
  applyOfficeCallback,
  bindOfficeFile,
  createOfficePort,
  officeRoomState,
  resetOfficeRooms,
} from "./office-collab.js";
import { mountOfficePrivate } from "./office-private.js";
import { resolveParticipantName } from "./office-store.js";

const keySecret = randomBytes(32);
const docx = exportDocx(["回存"]);

function binding(): RoomBinding {
  return {
    org: "org",
    docId: randomUUID(),
    roomId: randomUUID(),
    ticketId: randomUUID(),
    userId: randomUUID(),
    memberId: randomUUID(),
    sessionId: randomUUID(),
    baseRevisionId: randomUUID(),
    baseEtag: "revision-1",
    globalEpoch: 1,
    userEpoch: 1,
    derivedPerm: "edit",
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  };
}

function provider(): OfficeCollabProvider {
  return {
    createConfig: async () => ({}),
    verifyDownload: async () => undefined,
    verifyCallback: async () => ({ kind: "presence", documentKey: "k", participantIds: [] }),
    forceSave: async () => undefined,
    drop: vi.fn(async () => undefined),
  };
}

afterEach(() => resetOfficeRooms());

describe("office collab port", () => {
  it("opens a shared room, checkpoints forcesave and revokes before drop", async () => {
    const portProvider = provider();
    const port = createOfficePort({ provider: portProvider, keySecret, dropAsync: false });
    const room = binding();
    const desc = await port.open(room);
    expect(desc.engine).toBe("office");
    expect(officeCollabExclusive(room.org, room.docId)).toBe(true);
    bindOfficeFile(room, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: docx,
      verified: true,
    });
    await expect(port.checkpoint(room)).resolves.toMatchObject({ kind: "pending" });
    await port.revoke(room, {
      type: "acl.revoked",
      topic: "t",
      docId: room.docId,
      newGlobalAclEpoch: 2,
      kind: "revoke_read",
      clientDirective: "purge_and_blank_immediately",
    });
    expect(portProvider.drop).toHaveBeenCalled();
    expect(officeRoomState(room)?.phase).toBe("revoked");
  });
  it("handles presence, snapshot, final, failure and rejects writes after revoke", async () => {
    const receipts = memoryOfficeReceiptClient();
    const port = createOfficePort({ provider: provider(), receipts, keySecret });
    const room = binding();
    await port.open(room);
    bindOfficeFile(room, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: docx,
      verified: true,
    });
    const state = officeRoomState(room)!;
    const auth = {
      receipts,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    };
    await expect(
      applyOfficeCallback({
        room,
        callback: { kind: "presence", documentKey: state.documentKey, participantIds: ["p"] },
        ...auth,
      }),
    ).resolves.toMatchObject({ wroteHead: false });
    const pending = await port.checkpoint(room);
    const snap = await applyOfficeCallback({
      room,
      callback: {
        kind: "snapshot",
        documentKey: state.documentKey,
        participantIds: ["p"],
        requestId: pending.kind === "pending" ? pending.requestId : "",
        downloadUrl: "http://docs.local/cache/a",
      },
      bytes: docx,
      ...auth,
    });
    expect(snap.wroteHead).toBe(false);
    const fin = await applyOfficeCallback({
      room,
      callback: {
        kind: "final",
        documentKey: state.documentKey,
        participantIds: ["p"],
        downloadUrl: "http://docs.local/cache/a",
      },
      bytes: docx,
      ...auth,
    });
    expect(fin.wroteHead).toBe(true);
    const replay = await applyOfficeCallback({
      room,
      callback: {
        kind: "final",
        documentKey: state.documentKey,
        participantIds: ["p"],
        downloadUrl: "http://docs.local/cache/a",
      },
      bytes: docx,
      ...auth,
    });
    expect(replay.replayed).toBe(true);
    await applyOfficeCallback({
      room,
      callback: { kind: "save_failed", documentKey: state.documentKey, participantIds: [] },
      ...auth,
    });
    expect(officeRoomState(room)?.phase).toBe("draining");
    await port.close(room);
  });
  it("mounts private callback and download routes only on the isolated app", async () => {
    const receipts = memoryOfficeReceiptClient();
    const room = binding();
    const port = createOfficePort({ provider: provider(), receipts, keySecret });
    await port.open(room);
    bindOfficeFile(room, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: docx,
      verified: true,
    });
    const state = officeRoomState(room)!;
    const app = new Hono();
    mountOfficePrivate(app, {
      provider: {
        ...provider(),
        verifyCallback: async () => ({
          kind: "presence",
          documentKey: state.documentKey,
          participantIds: [],
        }),
      },
      receipts,
      allowedHosts: ["office-private.local"],
      allowedPorts: ["80"],
      lookupRoom: (key) => (key === state.documentKey ? state : undefined),
      lookupDownload: (opaque) => (opaque === state.downloadId ? state : undefined),
      readFile: async () => docx,
      pullFile: async () => docx,
      authorize: async () => ({
        ticketValid: true,
        aclOk: true,
        globalEpoch: 1,
        userEpoch: 1,
        actorRef: "editor",
      }),
    });
    const denied = await app.request("http://public.local/callback", {
      method: "POST",
      headers: { host: "public.local", "content-type": "application/json" },
      body: "{}",
    });
    expect(denied.status).toBe(403);
    const ok = await app.request("http://office-private.local/callback", {
      method: "POST",
      headers: { host: "office-private.local", "content-type": "application/json" },
      body: JSON.stringify({ status: 1, key: state.documentKey }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ error: 0 });
    const forwarded = await app.request("http://office-private.local/callback", {
      method: "POST",
      headers: {
        host: "office-private.local",
        "x-forwarded-host": "evil.local",
        "content-type": "application/json",
      },
      body: JSON.stringify({ status: 1, key: state.documentKey }),
    });
    expect(forwarded.status).toBe(200);
  });
  it("authorizes before pull, keeps second collaborator epochs, and rejects unsolicited status 6", async () => {
    const receipts = memoryOfficeReceiptClient();
    const port = createOfficePort({ provider: provider(), receipts, keySecret });
    const opener = binding();
    await port.open(opener);
    bindOfficeFile(opener, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: docx,
      verified: true,
    });
    const guest = { ...opener, ticketId: randomUUID(), userId: randomUUID(), userEpoch: 9 };
    await port.open(guest);
    const state = officeRoomState(opener)!;
    await expect(
      applyOfficeCallback({
        room: guest,
        callback: {
          kind: "final",
          documentKey: state.documentKey,
          participantIds: ["p"],
          downloadUrl: "http://docs.local/cache/a",
        },
        bytes: docx,
        receipts,
        actorRef: "guest",
        ticketValid: true,
        aclOk: true,
        globalEpoch: 1,
        userEpoch: 9,
      }),
    ).resolves.toMatchObject({ wroteHead: true });
    await expect(
      applyOfficeCallback({
        room: opener,
        callback: {
          kind: "snapshot",
          documentKey: state.documentKey,
          participantIds: ["p"],
          requestId: "forged",
          downloadUrl: "http://docs.local/cache/a",
        },
        bytes: docx,
        receipts,
        actorRef: "editor",
        ticketValid: true,
        aclOk: true,
        globalEpoch: 1,
        userEpoch: 1,
      }),
    ).rejects.toMatchObject({ code: "OFFICE_FORCE" });
    const pullFile = vi.fn(async () => docx);
    const app = new Hono();
    mountOfficePrivate(app, {
      provider: {
        ...provider(),
        verifyCallback: async () => ({
          kind: "final",
          documentKey: state.documentKey,
          participantIds: [],
          downloadUrl: "http://docs.local/cache/a",
        }),
      },
      receipts,
      allowedHosts: ["office-private.local"],
      allowedPorts: ["80"],
      lookupRoom: (key) => (key === state.documentKey ? state : undefined),
      lookupDownload: () => undefined,
      readFile: async () => docx,
      pullFile,
      authorize: async () => ({
        ticketValid: false,
        aclOk: false,
        globalEpoch: 1,
        userEpoch: 1,
        actorRef: "editor",
      }),
    });
    const denied = await app.request("http://office-private.local/callback", {
      method: "POST",
      headers: { host: "office-private.local", "content-type": "application/json" },
      body: "{}",
    });
    expect(denied.status).toBe(403);
    expect(pullFile).not.toHaveBeenCalled();
    await applyOfficeCallback({
      room: opener,
      callback: { kind: "closed", documentKey: state.documentKey, participantIds: [] },
      receipts,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    });
    expect(officeCollabExclusive(opener.org, opener.docId)).toBe(false);
  });
});

it("drops all sessions of one member, freezes on refresh and releases exclusivity on room revoke", async () => {
  const p = provider();
  const port = createOfficePort({ provider: p, keySecret, dropAsync: false });
  const b = binding(),
    other = { ...b, ticketId: randomUUID(), userId: randomUUID() },
    second = { ...b, ticketId: randomUUID(), sessionId: randomUUID() };
  for (const member of [b, other, second]) await port.open(member);
  const state = officeRoomState(b)!;
  const room = { org: b.org, docId: b.docId, roomId: b.roomId };
  const notice = {
    type: "acl.revoked",
    topic: "member",
    docId: b.docId,
    newGlobalAclEpoch: 1,
    newUserAclEpoch: 2,
    targetUserId: b.userId,
    kind: "revoke_read",
    clientDirective: "purge_and_blank_immediately",
  } as const;
  await port.revoke(room, notice);
  expect(p.drop).toHaveBeenCalledTimes(2);
  for (const id of [b.ticketId, second.ticketId])
    expect(p.drop).toHaveBeenCalledWith(state.documentKey, state.members.get(id)!.participantId);
  expect(state.writers).toEqual(new Set([other.ticketId]));
  expect(state.phase).toBe("active");
  await port.revoke(room, {
    ...notice,
    kind: "refresh",
    clientDirective: "freeze_readonly_and_reissue_read_ticket",
    newGlobalAclEpoch: 2,
  });
  expect(state.phase).toBe("draining");
  expect(officeCollabExclusive(b.org, b.docId)).toBe(true);
  expect(p.drop).toHaveBeenLastCalledWith(state.documentKey);
  await port.revoke(room, {
    type: "acl.revoked",
    topic: "room",
    docId: b.docId,
    newGlobalAclEpoch: 3,
    kind: "revoke_read",
    clientDirective: "purge_and_blank_immediately",
  });
  expect(state.phase).toBe("revoked");
  expect(officeCollabExclusive(b.org, b.docId)).toBe(false);
});

it("handles ONLYOFFICE 10.0.0 status 1/6/2/4 end-to-end on private callback and rejects forged or SSRF callbacks", async () => {
  const secrets = {
    browser: randomBytes(32),
    command: randomBytes(32),
    inbox: randomBytes(32),
    outbox: randomBytes(32),
  };
  const boundDownload = {
    protocol: "https:" as const,
    hostname: "docs-internal.torchling.internal",
    port: "13444",
    pathPrefix: "/cache/files/",
    acceptedOrigins: [{ protocol: "https:" as const, hostname: "docs.torchling.com", port: "443" }],
  };
  const editedDocx = exportDocx(["Wave 2D 终稿"]);
  const fetchedTargets: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    if (init?.method === "GET") {
      fetchedTargets.push(String(input));
      return new Response(editedDocx, { headers: { "content-length": String(editedDocx.length) } });
    }
    return Response.json({ error: 0 });
  };
  const realProvider = createOfficeProvider({
    secrets,
    keySecret,
    downloadBaseUrl: "https://collab-private.torchling.internal:13443/",
    callbackUrl: "https://collab-private.torchling.internal:13443/callback",
    commandUrl: "https://docs-internal.torchling.internal:13444/command",
    boundDownload,
    fetchImpl,
  });
  const receipts = memoryOfficeReceiptClient();
  const port = createOfficePort({ provider: realProvider, receipts, keySecret, dropAsync: false });
  const room = binding();
  await port.open(room);
  bindOfficeFile(room, {
    fileName: "方案.docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes: docx,
    verified: true,
  });
  const state = officeRoomState(room)!;
  const participantId = state.members.get(room.ticketId)!.participantId;
  let aclOk = true;
  const app = new Hono();
  mountOfficePrivate(app, {
    provider: realProvider,
    receipts,
    privateOrigin: "https://collab-private.torchling.internal:13443",
    allowedHosts: ["collab-private.torchling.internal"],
    allowedPorts: ["13443"],
    lookupRoom: (key) => (key === state.documentKey ? state : undefined),
    lookupDownload: (opaque) => (opaque === state.downloadId ? state : undefined),
    readFile: async () => docx,
    pullFile: (url, s) =>
      pullBoundOfficeFile({
        url,
        bound: boundDownload,
        fileName: s.fileName,
        mime: s.mime,
        fetchImpl,
      }),
    authorize: async () => ({
      ticketValid: aclOk,
      aclOk,
      globalEpoch: room.globalEpoch,
      userEpoch: room.userEpoch,
      actorRef: participantId,
    }),
  });
  const postCallback = async (
    body: Record<string, unknown>,
    opts: { host?: string; secretOverride?: typeof secrets } = {},
  ) => {
    const signing = opts.secretOverride ?? secrets;
    const bodyToken = await signOfficeJwt("outbox", { ...body, operation: "callback" }, signing);
    const raw = { ...body, token: bodyToken };
    const headerToken = await signOfficeJwt("outbox", { payload: raw }, signing);
    return app.request("http://127.0.0.1:13101/callback", {
      method: "POST",
      headers: {
        host: opts.host ?? "collab-private.torchling.internal:13443",
        authorization: `Bearer ${headerToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(raw),
    });
  };

  // status=1 open subscription
  const sub = await postCallback({
    key: state.documentKey,
    status: 1,
    users: [participantId],
    actions: [{ type: 1, userid: participantId }],
  });
  expect(sub.status).toBe(200);
  expect(await sub.json()).toEqual({ error: 0 });

  // status=6 forcesave snapshot from docs.torchling.com rewritten to docs-internal
  const pending = await port.checkpoint(room);
  expect(pending.kind).toBe("pending");
  const snapUrl =
    "https://docs.torchling.com/cache/files/data/k/snap.docx/snap.docx?md5=aaa&expires=9999";
  const snap = await postCallback({
    key: state.documentKey,
    status: 6,
    users: [participantId],
    userdata: pending.kind === "pending" ? pending.requestId : "",
    url: snapUrl,
  });
  expect(snap.status).toBe(200);
  expect(await snap.json()).toEqual({ error: 0 });
  expect(fetchedTargets.at(-1)).toBe(
    "https://docs-internal.torchling.internal:13444/cache/files/data/k/snap.docx/snap.docx?md5=aaa&expires=9999",
  );

  // Security rejections before final save
  const badHost = await postCallback(
    { key: state.documentKey, status: 1, users: [participantId] },
    { host: "docs.torchling.com" },
  );
  expect(badHost.status).toBe(403);
  const forged = await postCallback(
    { key: state.documentKey, status: 1, users: [participantId] },
    { secretOverride: { ...secrets, outbox: randomBytes(32) } },
  );
  expect(forged.status).toBe(403);
  const ssrf = await postCallback({
    key: state.documentKey,
    status: 2,
    users: [participantId],
    url: "https://evil.example/cache/files/data/k/final.docx",
  });
  expect(ssrf.status).toBe(403);
  const countBeforeRevoke = fetchedTargets.length;
  aclOk = false;
  const revokedCb = await postCallback({
    key: state.documentKey,
    status: 2,
    users: [participantId],
    url: "https://docs.torchling.com/cache/files/data/k/final.docx/final.docx?md5=bbb&expires=9999",
  });
  expect(revokedCb.status).toBe(403);
  expect(fetchedTargets.length).toBe(countBeforeRevoke);
  aclOk = true;

  // status=2 final save from docs.torchling.com rewritten to docs-internal
  const fin = await postCallback({
    key: state.documentKey,
    status: 2,
    users: [participantId],
    url: "https://docs.torchling.com/cache/files/data/k/final.docx/final.docx?md5=bbb&expires=9999",
  });
  expect(fin.status).toBe(200);
  expect(await fin.json()).toEqual({ error: 0 });
  expect(fetchedTargets.at(-1)).toBe(
    "https://docs-internal.torchling.internal:13444/cache/files/data/k/final.docx/final.docx?md5=bbb&expires=9999",
  );
  expect(state.currentRevisionId).not.toBe(room.baseRevisionId);

  // status=4 close without changes
  const closeRes = await postCallback({
    key: state.documentKey,
    status: 4,
    actions: [{ type: 0, userid: participantId }],
  });
  expect(closeRes.status).toBe(200);
  expect(await closeRes.json()).toEqual({ error: 0 });
  expect(state.phase).toBe("closed");
});

it("resolves collaborator display name from sourcePool and falls back safely on missing or failing pool", async () => {
  const b = binding();
  const query = vi.fn(async () => ({ rows: [{ name: "林清" }] }));
  await expect(
    resolveParticipantName(
      {
        sourcePool: { query } as unknown as NonNullable<
          import("./acl-and-tickets.js").Docs["sourcePool"]
        >,
      },
      b,
    ),
  ).resolves.toBe("林清");
  expect(query).toHaveBeenCalledWith(expect.stringContaining('public."user"'), [
    b.memberId,
    b.org,
    b.userId,
  ]);
  await expect(resolveParticipantName({}, b)).resolves.toBeUndefined();
  await expect(
    resolveParticipantName(
      {
        sourcePool: {
          query: vi.fn(async () => {
            throw new Error("db_down");
          }),
        } as unknown as NonNullable<import("./acl-and-tickets.js").Docs["sourcePool"]>,
      },
      b,
    ),
  ).resolves.toBeUndefined();
});
