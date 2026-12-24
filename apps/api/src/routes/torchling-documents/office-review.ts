import { inspectContent } from "@rakazo/adapters/doc-engine";
import {
  commitRevision,
  pgOfficeReceiptClient,
  requireDoc,
  withRoom,
  withTicket,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import { docs } from "./acl-and-tickets.js";
import { collabActor } from "./collab-session.js";
import { officeRoomState, officeRooms } from "./office-collab.js";
import { commitShadowCandidate, createShadowCandidate, officeShadow } from "./office-shadow.js";
import { immutable, readBytes } from "./revisions-and-stream.js";

// The trusted isolated service supplies a candidate, never a decision or an actor.
export async function receiveShadow(d: Docs, input: unknown) {
  const v = z
    .strictObject({
      documentKey: z.string().max(128),
      participantId: z.string().max(160),
      parentSha256: z.string().length(64),
      parentText: z.string().max(65536),
      candidateText: z.string().min(1).max(65536),
      bytes: z.string().max(27962028).base64(),
    })
    .parse(input);
  const state = [...officeRooms.values()].find(
    (s) => s.binding.org === d.org && s.documentKey === v.documentKey,
  );
  const m = state && [...state.members.values()].find((x) => x.participantId === v.participantId);
  requireDoc(
    state &&
      m &&
      !m.revoked &&
      !state.ticketsRevoked &&
      state.phase === "active" &&
      state.snapshotKey &&
      state.snapshotSha256 === v.parentSha256,
  );
  const b = m.binding;
  const asset = await withRoom(d.pool, "office", b, true, async (doc) => doc.asset);
  const parentBytes = await d.store.read(state.snapshotKey);
  const bytes = Buffer.from(v.bytes, "base64");
  requireDoc(inspectContent(asset.file_name, bytes).mime === asset.detected_mime);
  const branch = await immutable(d, asset, bytes, (object) =>
    withRoom(d.pool, "office", b, true, (doc) =>
      createShadowCandidate({
        room: { org: d.org, docId: b.docId, roomId: b.roomId },
        parentBytes,
        object,
        generator: m.participantId,
        parentText: v.parentText,
        suggestion: v.candidateText,
        receipts: pgOfficeReceiptClient(doc.tx),
      }),
    ),
  );
  return { id: branch.id };
}

export function mountShadowReview(app: Hono, d: Docs) {
  app.post(`${docs}/:docId/collab/shadow`, async (c) => {
    requireDoc(d.collab?.ports.office && !d.collab.freezeWrites());
    const { actor, proof, id, input } = await collabActor(c, d, true);
    const branch = officeShadow(z.uuid().parse(input.id));
    requireDoc(
      branch &&
        branch.room.org === d.org &&
        branch.room.docId === id &&
        branch.parentText !== undefined,
    );
    const room = officeRoomState(branch.room);
    requireDoc(room && !room.ticketsRevoked);
    c.header("Cache-Control", "no-store");
    const result = await withTicket(d.pool, proof, id, "edit", async (doc, t, r) => {
      requireDoc(
        doc.a.userId === actor.userId &&
          doc.a.memberId === actor.memberId &&
          doc.a.sessionId === actor.sessionId &&
          (doc.a.botId ?? null) === (actor.botId ?? null) &&
          (doc.a.conversationId ?? null) === (actor.conversationId ?? null) &&
          doc.asset.current_revision_id === r.id,
      );
      const receipts = pgOfficeReceiptClient(doc.tx);
      const row = await receipts.findById(d.org, id, branch.room.roomId, branch.id);
      requireDoc(
        row &&
          row.kind === "candidate" &&
          row.decision === "pending" &&
          row.storageKey &&
          row.storageBackend === d.store.backend &&
          row.contentSha256 === branch.candidateSha256 &&
          row.parentId === branch.parentReceiptId,
      );
      if (!input.confirm)
        return {
          id: branch.id,
          parentText: branch.parentText,
          candidateText: branch.suggestion,
          expired:
            branch.expired || (room.phase === "closed" && r.content_sha256 !== branch.parentSha256),
          closed: room.phase === "closed",
        };
      const bytes = await d.store.read(row.storageKey);
      const checked = inspectContent(doc.asset.file_name, bytes);
      requireDoc(checked.sha256 === row.contentSha256 && checked.mime === doc.asset.detected_mime);
      const publication = {
        key: row.storageKey,
        backend: d.store.backend,
        id: branch.id,
        mime: checked.mime,
        sha256: checked.sha256,
        size: bytes.length,
      };
      return commitShadowCandidate({
        id: branch.id,
        human: actor.actorType === "human",
        currentBytes: await readBytes(d, r),
        receipts,
        commit: () =>
          commitRevision(
            doc,
            { baseRevisionId: t.bound_revision_id, baseEtag: t.bound_etag },
            publication,
            "ai_patch_accepted",
          ),
      });
    });
    return c.json(result);
  });
}
