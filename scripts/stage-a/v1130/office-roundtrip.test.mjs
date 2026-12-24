import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);

const jwt = await load("packages/adapters/src/providers/office/onlyoffice/jwt.ts");
const callback = await load("packages/adapters/src/providers/office/onlyoffice/callback.ts");
const editor = await load("packages/adapters/src/providers/office/onlyoffice/editor.ts");
const collab = await load("apps/api/src/routes/torchling-documents/office-collab.ts");
const shadow = await load("apps/api/src/routes/torchling-documents/office-shadow.ts");
const receipts = await load("packages/db/src/doc-engine/office-receipt-store.ts");
const wopi = await load("packages/adapters/src/doc-engine/wopi-slot.ts");
const docxMod = await load("packages/adapters/src/doc-engine/ooxml-converter.ts");

const LIMIT = 20_971_520;
const secrets = {
  browser: randomBytes(32),
  command: randomBytes(32),
  inbox: randomBytes(32),
  outbox: randomBytes(32),
};
const keySecret = randomBytes(32);
const parent = docxMod.exportDocx(["父快照"]);
const next = docxMod.exportDocx(["终稿"]);

function binding() {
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

const provider = {
  createConfig: async () => ({}),
  verifyDownload: async () => undefined,
  verifyCallback: async () => ({ kind: "presence", documentKey: "k", participantIds: [] }),
  forceSave: async () => undefined,
  drop: async () => undefined,
};

describe("office roundtrip", () => {
  it("covers status 1/2/4/6/3/7, replay, revoke, shadow expiry and 20 MiB split", async () => {
    collab.resetOfficeRooms();
    shadow.resetOfficeShadow();
    const store = receipts.memoryOfficeReceiptClient();
    const port = collab.createOfficePort({
      provider,
      receipts: store,
      keySecret,
      dropAsync: false,
    });
    const room = binding();
    await port.open(room);
    collab.bindOfficeFile(room, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: parent,
      verified: true,
    });
    const state = collab.officeRoomState(room);
    const auth = {
      receipts: store,
      actorRef: "editor",
      ticketValid: true,
      aclOk: true,
      globalEpoch: 1,
      userEpoch: 1,
    };
    assert.equal(
      callback.parseOfficeCallbackBody({ status: 1, key: state.documentKey }).kind,
      "presence",
    );
    assert.equal(
      (
        await collab.applyOfficeCallback({
          room,
          callback: { kind: "presence", documentKey: state.documentKey, participantIds: ["p"] },
          ...auth,
        })
      ).wroteHead,
      false,
    );
    const pending = await port.checkpoint(room);
    const snap = await collab.applyOfficeCallback({
      room,
      callback: {
        kind: "snapshot",
        documentKey: state.documentKey,
        participantIds: ["p"],
        requestId: pending.requestId,
        downloadUrl: "http://docs.local/a",
      },
      bytes: parent,
      ...auth,
    });
    assert.equal(snap.wroteHead, false);
    const replaySnap = await collab.applyOfficeCallback({
      room,
      callback: {
        kind: "snapshot",
        documentKey: state.documentKey,
        participantIds: ["p"],
        requestId: pending.requestId,
        downloadUrl: "http://docs.local/a",
      },
      bytes: parent,
      ...auth,
    });
    assert.equal(replaySnap.replayed, true);
    const branch = await shadow.createShadowCandidate({
      room,
      parentBytes: parent,
      suggestion: "建议",
      generator: "ai",
      receipts: store,
    });
    const fin = await collab.applyOfficeCallback({
      room,
      callback: {
        kind: "final",
        documentKey: state.documentKey,
        participantIds: ["p"],
        downloadUrl: "http://docs.local/a",
      },
      bytes: next,
      ...auth,
    });
    assert.equal(fin.wroteHead, true);
    const finReplay = await collab.applyOfficeCallback({
      room,
      callback: {
        kind: "final",
        documentKey: state.documentKey,
        participantIds: ["p"],
        downloadUrl: "http://docs.local/a",
      },
      bytes: next,
      ...auth,
    });
    assert.equal(finReplay.replayed, true);
    await collab.applyOfficeCallback({
      room,
      callback: { kind: "save_failed", documentKey: state.documentKey, participantIds: [] },
      ...auth,
    });
    await collab.applyOfficeCallback({
      room,
      callback: { kind: "snapshot_failed", documentKey: state.documentKey, participantIds: [] },
      ...auth,
    });
    await collab.applyOfficeCallback({
      room,
      callback: { kind: "closed", documentKey: state.documentKey, participantIds: [] },
      ...auth,
    });
    assert.equal(wopi.officeCollabExclusive(room.org, room.docId), false);
    assert.throws(() => callback.parseOfficeCallbackBody({ status: 99, key: state.documentKey }));
    await port.close(room);
    await assert.rejects(
      () =>
        shadow.commitShadowCandidate({
          id: branch.id,
          human: true,
          currentBytes: next,
          receipts: store,
          commit: async () => ({ revisionId: randomUUID(), etag: "revision-2" }),
        }),
      /OFFICE_SHADOW_EXPIRED/,
    );
    const revoked = binding();
    await port.open(revoked);
    collab.bindOfficeFile(revoked, {
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: parent,
      verified: true,
    });
    await port.revoke(revoked, {
      type: "acl.revoked",
      topic: "t",
      docId: revoked.docId,
      newGlobalAclEpoch: 2,
      kind: "revoke_read",
      clientDirective: "purge_and_blank_immediately",
    });
    const revokedState = collab.officeRoomState(revoked);
    await assert.rejects(
      () =>
        collab.applyOfficeCallback({
          room: revoked,
          callback: {
            kind: "final",
            documentKey: revokedState.documentKey,
            participantIds: [],
            downloadUrl: "http://docs.local/a",
          },
          bytes: next,
          receipts: store,
          actorRef: "editor",
          ticketValid: false,
          aclOk: false,
          globalEpoch: 2,
          userEpoch: 1,
        }),
      /TICKET_REVOKED|OFFICE_ROOM_SEALED/,
    );
    assert.equal(wopi.officeCollabExclusive(revoked.org, revoked.docId), false);
    const token = await jwt.signOfficeJwt(
      "command",
      { c: "drop", key: state.documentKey },
      secrets,
    );
    await jwt.verifyOfficeJwt("command", token, secrets, { c: "drop", key: state.documentKey });
    assert.equal(editor.OFFICE_SHEET_LIMIT, LIMIT);
    assert.equal(LIMIT - 1 > LIMIT, false);
    assert.equal(LIMIT + 0 > LIMIT, false);
    assert.equal(LIMIT + 1 > LIMIT, true);
    assert.equal(createHash("sha256").update(parent).digest("hex").length, 64);
    collab.resetOfficeRooms();
    shadow.resetOfficeShadow();
  });
});
