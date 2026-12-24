import type { OfficeProviderConfig } from "@rakazo/adapters/doc-engine";
import {
  deriveDocumentKey,
  deriveParticipantId,
  pullBoundOfficeFile,
} from "@rakazo/adapters/doc-engine";
import type {
  OfficeCallback,
  OfficeCollabProvider,
  RoomBinding,
} from "@rakazo/contracts/doc-engine";
import type { Locked, TicketRow } from "@rakazo/db/doc-engine";
import {
  authorize,
  commitRevision,
  officeEventHash,
  pgOfficeReceiptClient,
  readRevision,
  recordOfficeSave,
  requireDoc,
  sealRooms,
  withRoom,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import type { Docs } from "./acl-and-tickets.js";
import type { OfficeRoomState } from "./office-collab.js";
import { bindOfficeFile, createOfficePort, officeRoomState, officeRooms } from "./office-collab.js";
import { mountOfficePrivate } from "./office-private.js";
import { refreshShadowExpiry } from "./office-shadow.js";
import { immutable, readBytes } from "./revisions-and-stream.js";

export type OfficeSettings = OfficeProviderConfig & { keySecret: Uint8Array; hostUrl: string };
export function officeIds(secret: Uint8Array, t: TicketRow, roomId: string) {
  return {
    key: deriveDocumentKey(secret, {
      org: t.org,
      docId: t.doc_id,
      revisionId: t.bound_revision_id,
      roomId,
    }),
    participant: deriveParticipantId(secret, {
      ticketId: t.id,
      userId: t.user_id,
      sessionId: t.session_id,
    }),
  };
}
function member(state: OfficeRoomState, cb?: OfficeCallback) {
  const live = [...state.members.values()].filter(
    (m) => !m.revoked && Date.parse(m.binding.expiresAt) > Date.now(),
  );
  const ids = cb?.participantIds ?? [];
  const write = cb?.kind === "final" || cb?.kind === "snapshot";
  requireDoc(ids.every((id) => live.some((m) => m.participantId === id)));
  const selected = write
    ? live.find((m) => m.binding.derivedPerm === "edit" && ids.includes(m.participantId))
    : live.find((m) => !ids.length || ids.includes(m.participantId));
  requireDoc(selected);
  if (cb?.kind === "snapshot")
    requireDoc(cb.requestId === state.pendingForcesave, "OFFICE_FORCE", 409);
  return selected;
}
async function mapped(doc: Locked, b: RoomBinding, key: string, participant: string) {
  requireDoc(
    (
      await doc.tx.query(
        `select 1 from a_doc_collab_rooms r join a_doc_collab_members m using (org,doc_id,room_id)
  where r.org=$1 and r.doc_id=$2 and r.room_id=$3 and m.ticket_id=$4 and r.office_key=$5 and m.participant_id=$6`,
        [b.org, b.docId, b.roomId, b.ticketId, key, participant],
      )
    ).rowCount,
  );
}

export async function resolveParticipantName(d: Pick<Docs, "sourcePool">, b: RoomBinding) {
  if (!d.sourcePool) return undefined;
  try {
    const row = (
      await d.sourcePool.query<{ name: string | null }>(
        `select u.name from public.member m join public."user" u on u.id=m."userId" where m.id=$1 and m."organizationId"=$2 and m."userId"=$3 and u."deactivatedAt" is null limit 1`,
        [b.memberId, b.org, b.userId],
      )
    ).rows[0];
    return row?.name ?? undefined;
  } catch {
    return undefined;
  }
}

export function officeStore(d: Docs, config: OfficeSettings, provider: OfficeCollabProvider) {
  const { keySecret } = config;
  const port = createOfficePort({
    provider,
    keySecret,
    dropAsync: false,
    verifiedGeneration: true,
    onDropError: () => d.onMaintenanceError?.("projection"),
  });
  const live = (b: RoomBinding, write = false) =>
    withRoom(d.pool, "office", b, write, async (doc) => {
      const ids = officeIds(keySecret, doc.tickets.find((t) => t.id === b.ticketId)!, b.roomId);
      await mapped(doc, b, ids.key, ids.participant);
      return { asset: doc.asset, revision: await readRevision(doc), ids };
    });
  async function open(b: RoomBinding) {
    const { asset, revision } = await live(b);
    const bytes = await readBytes(d, revision);
    const file = { fileName: asset.file_name, mime: asset.detected_mime, verified: true, bytes };
    return withRoom(d.pool, "office", b, false, async () => {
      const result = await port.open(b);
      bindOfficeFile(b, file);
      return result;
    });
  }
  async function officeConfig(b: RoomBinding) {
    const room = officeRoomState(b);
    const m = room?.members.get(b.ticketId);
    requireDoc(room && room.phase === "active" && m && !m.revoked && !room.ticketsRevoked);
    const canDownload = await withRoom(d.pool, "office", b, false, async (doc) => {
      await mapped(doc, b, room.documentKey, m.participantId);
      return (await authorize(doc, b.derivedPerm)).can_download;
    });
    const participantName = await resolveParticipantName(d, b);
    return provider.createConfig({
      documentKey: room.documentKey,
      participantId: m.participantId,
      participantName,
      downloadId: room.downloadId,
      fileName: room.fileName,
      mode: b.derivedPerm === "read" ? "readonly" : b.derivedPerm,
      canDownload,
    });
  }
  async function persist(state: OfficeRoomState, cb: OfficeCallback, bytes?: Buffer) {
    const m = member(state, cb);
    const b = m.binding;
    if (cb.kind === "closed") {
      await withRoom(d.pool, "office", b, false, async (doc) => {
        await sealRooms(doc.tx, b.org, b.docId, "closed");
      });
      await port.close(b);
      return;
    }
    if (cb.kind === "save_failed" || cb.kind === "snapshot_failed") {
      await port.freeze(b);
      return;
    }
    if (cb.kind !== "final" && cb.kind !== "snapshot") return;
    requireDoc(bytes);
    const { asset } = await live(b, true);
    const final = cb.kind === "final";
    // Publish bytes before the transaction. Recheck the exact member after download.
    const saved = await immutable(d, asset, bytes, (p) =>
      withRoom(d.pool, "office", b, true, async (doc) => {
        requireDoc(!state.ticketsRevoked && !m.revoked && member(state, cb) === m);
        await mapped(doc, b, state.documentKey, m.participantId);
        const receipts = pgOfficeReceiptClient(doc.tx);
        const revision = final
          ? await commitRevision(doc, b, p, "saved", "", undefined, {
              channel: "office",
              binding: b,
            })
          : undefined;
        const { receipt } = await recordOfficeSave(receipts, {
          org: b.org,
          docId: b.docId,
          roomId: b.roomId,
          baseRevisionId: b.baseRevisionId,
          baseEtag: b.baseEtag,
          kind: cb.kind,
          eventHash: officeEventHash({
            roomId: b.roomId,
            status: final ? 2 : 6,
            requestId: cb.kind === "snapshot" ? cb.requestId : undefined,
            contentSha256: p.sha256,
          }),
          contentSha256: p.sha256,
          sizeBytes: p.size,
          actorRef: m.participantId,
          ...(revision
            ? { committedRevisionId: revision.revisionId }
            : { storageBackend: p.backend, storageKey: p.key }),
        });
        return { receipt, revision };
      }),
    );
    if (saved.revision) {
      state.currentRevisionId = saved.revision.revisionId;
      state.currentEtag = saved.revision.etag;
      state.currentSha256 = saved.receipt.contentSha256;
      await port.close(b);
    } else {
      state.snapshotKey = saved.receipt.storageKey;
      state.snapshotSha256 = saved.receipt.contentSha256;
      state.snapshotReceiptId = saved.receipt.receiptId;
    }
    refreshShadowExpiry(state, bytes);
  }
  function mount(app: Hono) {
    const url = new URL(config.callbackUrl);
    const rooms = () => [...officeRooms.values()].filter((s) => s.binding.org === d.org);
    mountOfficePrivate(app, {
      provider,
      persist,
      privateOrigin: url.origin,
      allowedHosts: [url.hostname],
      allowedPorts: [url.port || "443"],
      lookupRoom: (key) => rooms().find((s) => s.documentKey === key),
      lookupDownload: (id) => rooms().find((s) => s.downloadId === id),
      async readFile(state) {
        const b = member(state).binding;
        const bytes = await readBytes(d, (await live(b)).revision);
        await live(b);
        return bytes;
      },
      pullFile: (url, s) =>
        pullBoundOfficeFile({
          url,
          bound: config.boundDownload,
          fileName: s.fileName,
          mime: s.mime,
          fetchImpl: config.fetchImpl,
        }),
      async authorize(state, cb) {
        const m = member(state, cb);
        const b = m.binding;
        await live(b, cb.kind === "snapshot" || cb.kind === "final");
        return {
          ticketValid: true,
          aclOk: true,
          globalEpoch: b.globalEpoch,
          userEpoch: b.userEpoch,
          actorRef: m.participantId,
        };
      },
    });
  }
  return {
    port: {
      ...port,
      open,
      async checkpoint(b: RoomBinding) {
        await live(b, true);
        return port.checkpoint(b);
      },
    },
    officeConfig,
    mount,
  };
}
