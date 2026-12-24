import { randomBytes, randomUUID } from "node:crypto";
import { exportDocx, officeCollabExclusive } from "@rakazo/adapters/doc-engine";
import type { OfficeCollabProvider, RoomBinding } from "@rakazo/contracts/doc-engine";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryOfficeReceiptClient } from "../../../../../packages/db/src/doc-engine/office-receipt-store.js";
import {
  applyOfficeCallback,
  bindOfficeFile,
  createOfficePort,
  officeRoomState,
  resetOfficeRooms,
} from "./office-collab.js";
import { mountOfficePrivate } from "./office-private.js";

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
