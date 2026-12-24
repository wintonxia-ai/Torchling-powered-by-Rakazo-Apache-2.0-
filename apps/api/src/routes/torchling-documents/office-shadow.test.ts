import { randomBytes, randomUUID } from "node:crypto";
import { exportDocx } from "@rakazo/adapters/doc-engine";
import type { OfficeCollabProvider, RoomBinding } from "@rakazo/contracts/doc-engine";
import { afterEach, describe, expect, it } from "vitest";
import { memoryOfficeReceiptClient } from "../../../../../packages/db/src/doc-engine/office-receipt-store.js";
import {
  applyOfficeCallback,
  bindOfficeFile,
  createOfficePort,
  officeRoomState,
  resetOfficeRooms,
} from "./office-collab.js";
import {
  commitShadowCandidate,
  createShadowCandidate,
  officeShadow,
  resetOfficeShadow,
} from "./office-shadow.js";

const keySecret = randomBytes(32);
const parent = exportDocx(["父快照"]);
const changed = exportDocx(["已变化"]);

afterEach(() => {
  resetOfficeRooms();
  resetOfficeShadow();
});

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

const provider: OfficeCollabProvider = {
  createConfig: async () => ({}),
  verifyDownload: async () => undefined,
  verifyCallback: async () => ({ kind: "presence", documentKey: "k", participantIds: [] }),
  forceSave: async () => undefined,
  drop: async () => undefined,
};

describe("office shadow branch", () => {
  it("requires a confirmed snapshot, expires on content change and commits only after close", async () => {
    const receipts = memoryOfficeReceiptClient();
    const port = createOfficePort({ provider, receipts, keySecret });
    const room = binding();
    await port.open(room);
    bindOfficeFile(room, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: parent,
      verified: true,
    });
    await expect(
      createShadowCandidate({
        room,
        parentBytes: parent,
        suggestion: "建议",
        generator: "ai",
        receipts,
      }),
    ).rejects.toMatchObject({ code: "OFFICE_SNAPSHOT" });
    const pending = await port.checkpoint(room);
    const state = officeRoomState(room)!;
    await applyOfficeCallback({
      room,
      callback: {
        kind: "snapshot",
        documentKey: state.documentKey,
        participantIds: [],
        requestId: pending.kind === "pending" ? pending.requestId : "",
        downloadUrl: "http://docs.local/a",
      },
      bytes: parent,
      receipts,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    });
    const branch = await createShadowCandidate({
      room,
      parentBytes: parent,
      suggestion: "建议合入",
      generator: "ai",
      receipts,
    });
    await expect(
      commitShadowCandidate({
        id: branch.id,
        human: true,
        currentBytes: parent,
        receipts,
        commit: async () => ({ revisionId: randomUUID(), etag: "revision-2" }),
      }),
    ).rejects.toMatchObject({ code: "OFFICE_ROOM_OPEN" });
    await port.close(room);
    await expect(
      commitShadowCandidate({
        id: branch.id,
        human: true,
        currentBytes: changed,
        receipts,
        commit: async () => ({ revisionId: randomUUID(), etag: "revision-2" }),
      }),
    ).rejects.toMatchObject({ code: "OFFICE_SHADOW_EXPIRED" });
    expect(officeShadow(branch.id)?.expired).toBe(true);
    const redo = await createShadowCandidate({
      room: { ...room, roomId: room.roomId },
      parentBytes: parent,
      suggestion: "重做建议",
      generator: "ai",
      receipts,
    }).catch(() => undefined);
    void redo;
    const freshRoom = binding();
    await port.open(freshRoom);
    bindOfficeFile(freshRoom, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: parent,
      verified: true,
    });
    const next = await port.checkpoint(freshRoom);
    const fresh = officeRoomState(freshRoom)!;
    await applyOfficeCallback({
      room: freshRoom,
      callback: {
        kind: "snapshot",
        documentKey: fresh.documentKey,
        participantIds: [],
        requestId: next.kind === "pending" ? next.requestId : "",
        downloadUrl: "http://docs.local/a",
      },
      bytes: parent,
      receipts,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    });
    const candidate = await createShadowCandidate({
      room: freshRoom,
      parentBytes: parent,
      suggestion: "确认合入",
      generator: "ai",
      receipts,
    });
    await port.close(freshRoom);
    await expect(
      commitShadowCandidate({
        id: candidate.id,
        human: false,
        currentBytes: parent,
        receipts,
        commit: async () => ({ revisionId: randomUUID(), etag: "revision-2" }),
      }),
    ).rejects.toMatchObject({ code: "HUMAN_ONLY_ACTION" });
    const committed = await commitShadowCandidate({
      id: candidate.id,
      human: true,
      currentBytes: parent,
      receipts,
      commit: async () => ({ revisionId: randomUUID(), etag: "revision-2" }),
    });
    expect(committed.revisionId).toBeTruthy();
  });
  it("rejects revoked rooms and expires when current bytes no longer match the room hash", async () => {
    const receipts = memoryOfficeReceiptClient();
    const port = createOfficePort({ provider, receipts, keySecret, dropAsync: false });
    const room = binding();
    await port.open(room);
    bindOfficeFile(room, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: parent,
      verified: true,
    });
    const pending = await port.checkpoint(room);
    const state = officeRoomState(room)!;
    await applyOfficeCallback({
      room,
      callback: {
        kind: "snapshot",
        documentKey: state.documentKey,
        participantIds: [],
        requestId: pending.kind === "pending" ? pending.requestId : "",
        downloadUrl: "http://docs.local/a",
      },
      bytes: parent,
      receipts,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    });
    await port.revoke(room, {
      type: "acl.revoked",
      topic: "t",
      docId: room.docId,
      newGlobalAclEpoch: 2,
      kind: "revoke_read",
      clientDirective: "purge_and_blank_immediately",
    });
    await expect(
      createShadowCandidate({
        room,
        parentBytes: parent,
        suggestion: "撤权后建议",
        generator: "ai",
        receipts,
      }),
    ).rejects.toMatchObject({ code: "TICKET_REVOKED" });
    const live = binding();
    await port.open(live);
    bindOfficeFile(live, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: parent,
      verified: true,
    });
    const next = await port.checkpoint(live);
    const fresh = officeRoomState(live)!;
    await applyOfficeCallback({
      room: live,
      callback: {
        kind: "snapshot",
        documentKey: fresh.documentKey,
        participantIds: [],
        requestId: next.kind === "pending" ? next.requestId : "",
        downloadUrl: "http://docs.local/a",
      },
      bytes: parent,
      receipts,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    });
    const candidate = await createShadowCandidate({
      room: live,
      parentBytes: parent,
      suggestion: "确认合入",
      generator: "ai",
      receipts,
    });
    await port.close(live);
    officeRoomState(live)!.currentSha256 = "0".repeat(64);
    await expect(
      commitShadowCandidate({
        id: candidate.id,
        human: true,
        currentBytes: parent,
        receipts,
        commit: async () => ({ revisionId: randomUUID(), etag: "revision-2" }),
      }),
    ).rejects.toMatchObject({ code: "OFFICE_SHADOW_EXPIRED" });
  });
});
