import { createHash, randomUUID } from "node:crypto";
import type { CollabRoom } from "@rakazo/contracts/doc-engine";
import type { OfficeReceiptClient, Publication } from "@rakazo/db/doc-engine";
import {
  acceptOfficeReceipt,
  memoryOfficeReceiptClient,
  officeEventHash,
  recordOfficeSave,
  requireDoc,
} from "@rakazo/db/doc-engine";
import type { OfficeRoomState } from "./office-collab.js";
import { officeRoomState } from "./office-collab.js";

export type ShadowCandidate = {
  id: string;
  room: CollabRoom;
  parentReceiptId: string;
  parentSha256: string;
  candidateSha256: string;
  suggestion: string;
  generator: string;
  expired: boolean;
  accepted: boolean;
  parentText?: string;
};

const branches = new Map<string, ShadowCandidate>();

export function resetOfficeShadow() {
  branches.clear();
}

export function officeShadow(id: string) {
  return branches.get(id);
}

function sha(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function createShadowCandidate(input: {
  room: CollabRoom;
  parentBytes: Buffer;
  object?: Publication;
  parentText?: string;
  suggestion: string;
  generator: string;
  receipts?: OfficeReceiptClient;
}) {
  const state = officeRoomState(input.room);
  requireDoc(state, "OFFICE_ROOM", 404);
  requireDoc(state.phase !== "revoked" && !state.ticketsRevoked, "TICKET_REVOKED", 403);
  requireDoc(state.snapshotReceiptId && state.snapshotSha256, "OFFICE_SNAPSHOT", 409);
  requireDoc(sha(input.parentBytes) === state.snapshotSha256, "OFFICE_SNAPSHOT", 409);
  const receipts = input.receipts ?? memoryOfficeReceiptClient();
  const candidateBytes = Buffer.from(input.suggestion);
  const candidateSha = input.object?.sha256 ?? sha(candidateBytes);
  const saved = await recordOfficeSave(receipts, {
    org: input.room.org,
    docId: input.room.docId,
    roomId: input.room.roomId,
    kind: "candidate",
    parentId: state.snapshotReceiptId,
    eventHash: officeEventHash({
      roomId: input.room.roomId,
      status: 60,
      requestId: state.snapshotReceiptId,
      contentSha256: candidateSha,
    }),
    baseRevisionId: state.binding.baseRevisionId,
    baseEtag: state.binding.baseEtag,
    contentSha256: candidateSha,
    storageBackend: input.object?.backend ?? "local_managed",
    storageKey: input.object?.key ?? `office/${input.room.roomId}/candidate/${candidateSha}`,
    sizeBytes: input.object?.size ?? Math.max(1, candidateBytes.length),
    actorRef: input.generator,
    decision: "pending",
  });
  const branch: ShadowCandidate = {
    id: saved.receipt.receiptId,
    room: input.room,
    parentReceiptId: state.snapshotReceiptId,
    parentSha256: state.snapshotSha256,
    candidateSha256: candidateSha,
    suggestion: input.suggestion,
    parentText: input.parentText,
    generator: input.generator,
    expired: false,
    accepted: false,
  };
  branches.set(branch.id, branch);
  return branch;
}

export function refreshShadowExpiry(state: OfficeRoomState, currentBytes: Buffer) {
  const current = sha(currentBytes);
  for (const branch of branches.values()) {
    if (branch.room.roomId !== state.binding.roomId) continue;
    if (current !== branch.parentSha256) branch.expired = true;
  }
}

export async function commitShadowCandidate(input: {
  id: string;
  human: boolean;
  currentBytes: Buffer;
  receipts?: OfficeReceiptClient;
  commit: () => Promise<{ revisionId: string; etag: string }>;
}) {
  const branch = branches.get(input.id);
  requireDoc(branch, "OFFICE_SHADOW", 404);
  requireDoc(input.human, "HUMAN_ONLY_ACTION", 403);
  const state = officeRoomState(branch.room);
  requireDoc(state, "OFFICE_ROOM", 404);
  requireDoc(!state.ticketsRevoked, "TICKET_REVOKED", 403);
  requireDoc(state.phase === "closed", "OFFICE_ROOM_OPEN", 409);
  const current = sha(input.currentBytes);
  if (!state.currentSha256 || current !== state.currentSha256 || current !== branch.parentSha256) {
    branch.expired = true;
    requireDoc(false, "OFFICE_SHADOW_EXPIRED", 409);
  }
  requireDoc(!branch.expired, "OFFICE_SHADOW_EXPIRED", 409);
  const receipts = input.receipts ?? memoryOfficeReceiptClient();
  const committed = await acceptOfficeReceipt(receipts, {
    org: branch.room.org,
    docId: branch.room.docId,
    roomId: branch.room.roomId,
    receiptId: branch.id,
    revisionId: randomUUID(),
    commit: input.commit,
  });
  branch.accepted = true;
  return committed;
}
