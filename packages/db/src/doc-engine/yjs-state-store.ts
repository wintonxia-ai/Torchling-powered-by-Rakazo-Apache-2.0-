import type { CollabRoom } from "@rakazo/contracts/doc-engine";
import type { DocTx } from "./asset-store.js";

export interface YState {
  stateSeq: number;
  globalEpoch: number;
  update: Uint8Array;
  vector: Uint8Array;
}

function checked({ stateSeq, globalEpoch, update, vector }: YState): YState {
  if (
    !Number.isSafeInteger(stateSeq) ||
    stateSeq < 0 ||
    !Number.isSafeInteger(globalEpoch) ||
    globalEpoch < 1
  )
    throw new Error("INVALID_Y_STATE_VERSION");
  if (
    !(update instanceof Uint8Array) ||
    update.length < 2 ||
    update.length > 8 * 1024 * 1024 ||
    !(vector instanceof Uint8Array) ||
    !vector.length ||
    vector.length > 256 * 1024
  )
    throw new Error("INVALID_Y_STATE_SIZE");
  return { stateSeq, globalEpoch, update: Buffer.from(update), vector: Buffer.from(vector) };
}

// Only the API calls these functions, in its tenant-scoped, authorized transaction.
export async function loadYState(tx: DocTx, room: CollabRoom): Promise<YState | null> {
  const row = (
    await tx.query<{ state_seq: string; global_epoch: string; y_update: Buffer; y_vector: Buffer }>(
      `select state_seq,global_epoch,y_update,y_vector from a_doc_collab_rooms
      where org=$1 and doc_id=$2 and room_id=$3 and engine='yjs' and phase in ('active','draining')`,
      [room.org, room.docId, room.roomId],
    )
  ).rows[0];
  return row
    ? checked({
        stateSeq: Number(row.state_seq),
        globalEpoch: Number(row.global_epoch),
        update: row.y_update,
        vector: row.y_vector,
      })
    : null;
}

// stateSeq is the expected previous sequence. Both byte strings are complete snapshots.
export async function casYState(tx: DocTx, room: CollabRoom, next: YState): Promise<number> {
  const state = checked(next);
  if (!Number.isSafeInteger(state.stateSeq + 1)) throw new Error("INVALID_Y_STATE_VERSION");
  const result = await tx.query<{ state_seq: string }>(
    `update a_doc_collab_rooms set y_update=$6,y_vector=$7,state_seq=state_seq+1,updated_at=clock_timestamp()
     where org=$1 and doc_id=$2 and room_id=$3 and state_seq=$4 and global_epoch=$5
       and phase='active' and engine='yjs' and expires_at>clock_timestamp()
     returning state_seq`,
    [
      room.org,
      room.docId,
      room.roomId,
      state.stateSeq,
      state.globalEpoch,
      state.update,
      state.vector,
    ],
  );
  if (result.rowCount !== 1 || Number(result.rows[0]?.state_seq) !== state.stateSeq + 1)
    throw new Error("Y_STATE_CONFLICT");
  return state.stateSeq + 1;
}
