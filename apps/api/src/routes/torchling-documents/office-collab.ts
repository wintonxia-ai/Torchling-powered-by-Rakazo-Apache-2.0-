import { createHash, randomUUID } from "node:crypto";
import {
  deriveDocumentKey,
  deriveParticipantId,
  officeCollabEligible,
  setOfficeCollabExclusive,
} from "@rakazo/adapters/doc-engine";
import type {
  AclRevokedEvent,
  CollabDescriptor,
  CollabPort,
  CollabRoom,
  OfficeCallback,
  OfficeCollabProvider,
  RoomBinding,
} from "@rakazo/contracts/doc-engine";
import type { OfficeReceiptClient } from "@rakazo/db/doc-engine";
import {
  memoryOfficeReceiptClient,
  officeEventHash,
  recordOfficeSave,
  requireDoc,
} from "@rakazo/db/doc-engine";

export type OfficeMember = {
  ticketId: string;
  binding: RoomBinding;
  participantId: string;
  userId: string;
  userEpoch: number;
  revoked: boolean;
};

export type OfficeRoomState = {
  binding: RoomBinding;
  documentKey: string;
  phase: "active" | "draining" | "closed" | "revoked";
  downloadId: string;
  fileName: string;
  mime: string;
  participants: Set<string>;
  writers: Set<string>;
  members: Map<string, OfficeMember>;
  ticketsRevoked: boolean;
  currentSha256?: string;
  currentRevisionId: string;
  currentEtag: string;
  pendingForcesave?: string;
  snapshotSha256?: string;
  snapshotKey?: string;
  snapshotReceiptId?: string;
};

export type OfficePortDeps = {
  provider: OfficeCollabProvider;
  receipts?: OfficeReceiptClient;
  keySecret: Uint8Array;
  verifiedGeneration?: boolean;
  dropAsync?: boolean;
  onDropError?: (error: unknown) => void;
};

const rooms = new Map<string, OfficeRoomState>();

function roomKey(room: CollabRoom) {
  return `${room.org}:${room.docId}:${room.roomId}`;
}

export function officeRoomState(room: CollabRoom) {
  return rooms.get(roomKey(room));
}

export function resetOfficeRooms() {
  for (const room of rooms.values())
    setOfficeCollabExclusive(room.binding.org, room.binding.docId, false);
  rooms.clear();
}

function descriptor(binding: RoomBinding): CollabDescriptor {
  const mode =
    binding.derivedPerm === "edit"
      ? "edit"
      : binding.derivedPerm === "comment"
        ? "comment"
        : "readonly";
  return {
    engine: "office",
    mode,
    capabilities:
      mode === "edit"
        ? ["view", "comment", "edit", "presence"]
        : mode === "comment"
          ? ["view", "comment", "presence"]
          : ["view", "presence"],
    sessionUrl: `/api/v1/torchling/documents/${binding.docId}/collab/session`,
    limits: { maxDocumentBytes: 536870912 },
    expiresAt: binding.expiresAt,
  };
}

function activeRoom(org: string, docId: string) {
  return [...rooms.values()].find(
    (room) =>
      room.binding.org === org &&
      room.binding.docId === docId &&
      (room.phase === "active" || room.phase === "draining"),
  );
}

function rememberMember(state: OfficeRoomState, binding: RoomBinding, keySecret: Uint8Array) {
  const participantId = deriveParticipantId(keySecret, {
    ticketId: binding.ticketId,
    userId: binding.userId,
    sessionId: binding.sessionId,
  });
  state.members.set(binding.ticketId, {
    ticketId: binding.ticketId,
    binding,
    participantId,
    userId: binding.userId,
    userEpoch: binding.userEpoch,
    revoked: false,
  });
  state.participants.add(binding.ticketId);
  if (binding.derivedPerm === "edit") state.writers.add(binding.ticketId);
  return participantId;
}

function memberEpochAllowed(state: OfficeRoomState, userEpoch: number) {
  return [...state.members.values()].some(
    (member) => !member.revoked && member.userEpoch === userEpoch,
  );
}

function closeExclusive(state: OfficeRoomState) {
  if (!activeRoom(state.binding.org, state.binding.docId))
    setOfficeCollabExclusive(state.binding.org, state.binding.docId, false);
}

export function createOfficePort(deps: OfficePortDeps): CollabPort {
  return {
    engine: "office",
    async open(binding) {
      const existing = activeRoom(binding.org, binding.docId);
      if (existing && existing.binding.roomId !== binding.roomId && deps.verifiedGeneration) {
        // The shared store has admitted a new generation under the document lock.
        existing.phase = "revoked";
        existing.ticketsRevoked = true;
        void deps.provider.drop(existing.documentKey).catch((error) => deps.onDropError?.(error));
      } else if (existing) {
        requireDoc(
          existing.binding.roomId === binding.roomId &&
            existing.binding.globalEpoch === binding.globalEpoch &&
            existing.currentRevisionId === binding.baseRevisionId &&
            existing.currentEtag === binding.baseEtag,
          "OFFICE_GENERATION",
          409,
        );
        requireDoc(existing.phase === "active", "OFFICE_ROOM_SEALED", 409);
        requireDoc(
          existing.documentKey ===
            deriveDocumentKey(deps.keySecret, {
              org: existing.binding.org,
              docId: existing.binding.docId,
              revisionId: existing.binding.baseRevisionId,
              roomId: existing.binding.roomId,
            }),
        );
        rememberMember(existing, binding, deps.keySecret);
        return descriptor(binding);
      }
      const state: OfficeRoomState = {
        binding,
        documentKey: deriveDocumentKey(deps.keySecret, {
          org: binding.org,
          docId: binding.docId,
          revisionId: binding.baseRevisionId,
          roomId: binding.roomId,
        }),
        phase: "active",
        downloadId: randomUUID().replaceAll("-", ""),
        fileName: "document.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        participants: new Set(),
        writers: new Set(),
        members: new Map(),
        ticketsRevoked: false,
        currentRevisionId: binding.baseRevisionId,
        currentEtag: binding.baseEtag,
      };
      rememberMember(state, binding, deps.keySecret);
      rooms.set(roomKey(binding), state);
      setOfficeCollabExclusive(binding.org, binding.docId, true);
      return descriptor(binding);
    },
    async freeze(room) {
      const state = rooms.get(roomKey(room));
      requireDoc(state, "OFFICE_ROOM", 404);
      if (state.phase === "active") state.phase = "draining";
    },
    async revoke(room, event: AclRevokedEvent & { targetUserId?: string }) {
      const state = rooms.get(roomKey(room));
      requireDoc(state && event.docId === room.docId, "OFFICE_ROOM", 404);
      const target =
        event.targetUserId ?? state.members.get((room as RoomBinding).ticketId)?.userId;
      const personal = event.kind !== "refresh" && event.newUserAclEpoch != null && target;
      const rotate = !personal || event.newGlobalAclEpoch > state.binding.globalEpoch;
      const drops: string[] = [];
      for (const member of state.members.values()) {
        const affected = personal && member.userId === target;
        if (!affected && !rotate) continue;
        if (affected) drops.push(member.participantId);
        member.revoked = true;
        state.participants.delete(member.ticketId);
        state.writers.delete(member.ticketId);
      }
      if (rotate) {
        state.ticketsRevoked = true;
        state.phase = event.kind === "revoke_read" ? "revoked" : "draining";
        if (state.phase === "revoked") closeExclusive(state);
      }
      const commands = drops.map((id) => deps.provider.drop(state.documentKey, id));
      if (rotate) commands.push(deps.provider.drop(state.documentKey));
      const done = Promise.all(commands);
      if (deps.dropAsync === false) await done;
      else void done.catch((error) => deps.onDropError?.(error));
    },
    async checkpoint(binding) {
      const state = activeRoom(binding.org, binding.docId);
      requireDoc(state, "OFFICE_ROOM", 404);
      requireDoc(
        state.phase === "active" &&
          state.binding.roomId === binding.roomId &&
          state.writers.has(binding.ticketId) &&
          !state.ticketsRevoked,
        "TICKET_REVOKED",
        403,
      );
      const requestId = randomUUID();
      state.pendingForcesave = requestId;
      await deps.provider.forceSave(state.documentKey, requestId);
      return { kind: "pending", requestId };
    },
    async close(room) {
      const state = rooms.get(roomKey(room));
      requireDoc(state, "OFFICE_ROOM", 404);
      state.phase = "closed";
      closeExclusive(state);
    },
  };
}

export function bindOfficeFile(
  room: CollabRoom,
  file: { fileName: string; mime: string; bytes: Buffer; verified: boolean },
) {
  const state = rooms.get(roomKey(room));
  requireDoc(state, "OFFICE_ROOM", 404);
  requireDoc(officeCollabEligible(file), "OFFICE_COLLAB_DENIED", 415);
  state.fileName = file.fileName;
  state.mime = file.mime;
  state.currentSha256 = createHash("sha256").update(file.bytes).digest("hex");
}

export async function applyOfficeCallback(input: {
  room: CollabRoom;
  callback: OfficeCallback;
  bytes?: Buffer;
  receipts?: OfficeReceiptClient;
  actorRef: string;
  ticketValid: boolean;
  aclOk: boolean;
  globalEpoch: number;
  userEpoch: number;
}) {
  const state = rooms.get(roomKey(input.room));
  requireDoc(state, "OFFICE_ROOM", 404);
  requireDoc(input.callback.documentKey === state.documentKey, "OFFICE_KEY", 409);
  const receipts = input.receipts ?? memoryOfficeReceiptClient();
  if (input.callback.kind === "presence") {
    for (const id of input.callback.participantIds) state.participants.add(id);
    return { error: 0 as const, wroteHead: false };
  }
  if (input.callback.kind === "closed") {
    state.phase = "closed";
    closeExclusive(state);
    return { error: 0 as const, wroteHead: false };
  }
  if (input.callback.kind === "save_failed" || input.callback.kind === "snapshot_failed") {
    if (state.phase === "active" || state.phase === "draining") state.phase = "draining";
    return { error: 0 as const, wroteHead: false, frozen: true };
  }
  requireDoc(state.phase === "active" || state.phase === "draining", "OFFICE_ROOM_SEALED", 409);
  requireDoc(!state.ticketsRevoked && input.ticketValid && input.aclOk, "TICKET_REVOKED", 403);
  requireDoc(input.globalEpoch === state.binding.globalEpoch, "TICKET_REVOKED", 403);
  requireDoc(memberEpochAllowed(state, input.userEpoch), "TICKET_REVOKED", 403);
  requireDoc(input.bytes, "OFFICE_DOWNLOAD", 400);
  const sha = createHash("sha256").update(input.bytes).digest("hex");
  if (input.callback.kind === "snapshot") {
    requireDoc(state.pendingForcesave === input.callback.requestId, "OFFICE_FORCE", 409);
    const saved = await recordOfficeSave(receipts, {
      org: state.binding.org,
      docId: state.binding.docId,
      roomId: state.binding.roomId,
      kind: "snapshot",
      eventHash: officeEventHash({
        roomId: state.binding.roomId,
        status: 6,
        requestId: input.callback.requestId,
        contentSha256: sha,
      }),
      baseRevisionId: state.binding.baseRevisionId,
      baseEtag: state.binding.baseEtag,
      contentSha256: sha,
      storageBackend: "local_managed",
      storageKey: `office/${state.binding.roomId}/snapshot/${sha}`,
      sizeBytes: input.bytes.length,
      actorRef: input.actorRef,
    });
    state.snapshotSha256 = sha;
    state.snapshotReceiptId = saved.receipt.receiptId;
    return {
      error: 0 as const,
      wroteHead: false,
      receiptId: saved.receipt.receiptId,
      replayed: saved.replayed,
    };
  }
  const saved = await recordOfficeSave(receipts, {
    org: state.binding.org,
    docId: state.binding.docId,
    roomId: state.binding.roomId,
    kind: "final",
    eventHash: officeEventHash({
      roomId: state.binding.roomId,
      status: 2,
      contentSha256: sha,
    }),
    baseRevisionId: state.currentRevisionId,
    baseEtag: state.currentEtag,
    contentSha256: sha,
    sizeBytes: input.bytes.length,
    actorRef: input.actorRef,
    committedRevisionId: randomUUID(),
  });
  if (!saved.replayed) {
    state.currentSha256 = sha;
    state.currentRevisionId = saved.receipt.committedRevisionId ?? state.currentRevisionId;
    state.currentEtag = sha.slice(0, 16);
  }
  return {
    error: 0 as const,
    wroteHead: !saved.replayed,
    receiptId: saved.receipt.receiptId,
    replayed: saved.replayed,
    revisionId: saved.receipt.committedRevisionId,
  };
}

export { rooms as officeRooms };
