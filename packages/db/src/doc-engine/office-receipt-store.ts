import { createHash, randomUUID } from "node:crypto";
import { DocError, requireDoc } from "./asset-store.js";

export type OfficeReceiptKind = "snapshot" | "candidate" | "final";
export type OfficeReceiptDecision = "pending" | "accepted" | "rejected" | "stored";

export type OfficeReceiptRow = {
  org: string;
  docId: string;
  roomId: string;
  receiptId: string;
  eventHash: string;
  kind: OfficeReceiptKind;
  parentId?: string;
  baseRevisionId: string;
  baseEtag: string;
  contentSha256: string;
  storageBackend?: string;
  storageKey?: string;
  sizeBytes: number;
  actorRef: string;
  decision: OfficeReceiptDecision;
  committedRevisionId?: string;
};

export type OfficeSaveInput = Omit<OfficeReceiptRow, "receiptId" | "decision" | "eventHash"> & {
  eventHash: Buffer | string;
  decision?: OfficeReceiptDecision;
  receiptId?: string;
};

export type OfficeReceiptClient = {
  findByHash(
    org: string,
    docId: string,
    roomId: string,
    eventHash: string,
  ): Promise<OfficeReceiptRow | undefined>;
  findFinal(org: string, docId: string, roomId: string): Promise<OfficeReceiptRow | undefined>;
  findById(
    org: string,
    docId: string,
    roomId: string,
    receiptId: string,
  ): Promise<OfficeReceiptRow | undefined>;
  insert(row: OfficeReceiptRow): Promise<void>;
  markAccepted(
    org: string,
    docId: string,
    roomId: string,
    receiptId: string,
    revisionId: string,
  ): Promise<void>;
};

function hashHex(value: Buffer | string) {
  if (typeof value === "string") {
    requireDoc(/^[a-f0-9]{64}$/.test(value), "OFFICE_RECEIPT", 400);
    return value;
  }
  requireDoc(value.byteLength === 32, "OFFICE_RECEIPT", 400);
  return value.toString("hex");
}

export function officeEventHash(parts: {
  roomId: string;
  status: number;
  requestId?: string;
  contentSha256: string;
}) {
  return createHash("sha256")
    .update(`${parts.roomId}\n${parts.status}\n${parts.requestId ?? ""}\n${parts.contentSha256}`)
    .digest();
}

export function memoryOfficeReceiptClient(): OfficeReceiptClient & { rows: OfficeReceiptRow[] } {
  const rows: OfficeReceiptRow[] = [];
  return {
    rows,
    async findByHash(org, docId, roomId, eventHash) {
      return rows.find(
        (row) =>
          row.org === org &&
          row.docId === docId &&
          row.roomId === roomId &&
          row.eventHash === eventHash,
      );
    },
    async findFinal(org, docId, roomId) {
      return rows.find(
        (row) =>
          row.org === org && row.docId === docId && row.roomId === roomId && row.kind === "final",
      );
    },
    async findById(org, docId, roomId, receiptId) {
      return rows.find(
        (row) =>
          row.org === org &&
          row.docId === docId &&
          row.roomId === roomId &&
          row.receiptId === receiptId,
      );
    },
    async insert(row) {
      if (rows.some((item) => item.eventHash === row.eventHash && item.roomId === row.roomId))
        throw new DocError("OFFICE_RECEIPT_REPLAY", 409);
      if (
        row.kind === "final" &&
        rows.some((item) => item.roomId === row.roomId && item.kind === "final")
      )
        throw new DocError("OFFICE_FINAL_EXISTS", 409);
      rows.push({ ...row });
    },
    async markAccepted(org, docId, roomId, receiptId, revisionId) {
      const row = rows.find(
        (item) =>
          item.org === org &&
          item.docId === docId &&
          item.roomId === roomId &&
          item.receiptId === receiptId,
      );
      requireDoc(row, "OFFICE_RECEIPT", 404);
      row.decision = "accepted";
      row.committedRevisionId = revisionId;
    },
  };
}

type Queryable = {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

export function pgOfficeReceiptClient(tx: Queryable): OfficeReceiptClient {
  const map = (row: Record<string, unknown> | undefined): OfficeReceiptRow | undefined => {
    if (!row) return;
    return {
      org: String(row.org),
      docId: String(row.doc_id),
      roomId: String(row.room_id),
      receiptId: String(row.receipt_id),
      eventHash: Buffer.isBuffer(row.event_hash)
        ? row.event_hash.toString("hex")
        : String(row.event_hash),
      kind: row.kind as OfficeReceiptKind,
      parentId: row.parent_id ? String(row.parent_id) : undefined,
      baseRevisionId: String(row.base_revision_id),
      baseEtag: String(row.base_etag),
      contentSha256: String(row.content_sha256),
      storageBackend: row.storage_backend ? String(row.storage_backend) : undefined,
      storageKey: row.storage_key ? String(row.storage_key) : undefined,
      sizeBytes: Number(row.size_bytes),
      actorRef: String(row.actor_ref),
      decision: row.decision as OfficeReceiptDecision,
      committedRevisionId: row.committed_revision_id
        ? String(row.committed_revision_id)
        : undefined,
    };
  };
  return {
    async findByHash(org, docId, roomId, eventHash) {
      const result = await tx.query(
        "select * from a_doc_office_receipts where org=$1 and doc_id=$2 and room_id=$3 and event_hash=$4",
        [org, docId, roomId, Buffer.from(eventHash, "hex")],
      );
      return map(result.rows[0]);
    },
    async findFinal(org, docId, roomId) {
      const result = await tx.query(
        "select * from a_doc_office_receipts where org=$1 and doc_id=$2 and room_id=$3 and kind='final'",
        [org, docId, roomId],
      );
      return map(result.rows[0]);
    },
    async findById(org, docId, roomId, receiptId) {
      const result = await tx.query(
        "select * from a_doc_office_receipts where org=$1 and doc_id=$2 and room_id=$3 and receipt_id=$4",
        [org, docId, roomId, receiptId],
      );
      return map(result.rows[0]);
    },
    async insert(row) {
      await tx.query(
        `insert into a_doc_office_receipts(
          org,doc_id,room_id,receipt_id,event_hash,kind,parent_id,base_revision_id,base_etag,
          content_sha256,storage_backend,storage_key,size_bytes,actor_ref,decision,committed_revision_id,expires_at
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, clock_timestamp() + interval '7 days')`,
        [
          row.org,
          row.docId,
          row.roomId,
          row.receiptId,
          Buffer.from(row.eventHash, "hex"),
          row.kind,
          row.parentId ?? null,
          row.baseRevisionId,
          row.baseEtag,
          row.contentSha256,
          row.storageBackend ?? null,
          row.storageKey ?? null,
          row.sizeBytes,
          row.actorRef,
          row.decision,
          row.committedRevisionId ?? null,
        ],
      );
    },
    async markAccepted(org, docId, roomId, receiptId, revisionId) {
      const result = await tx.query(
        `update a_doc_office_receipts set decision='accepted', committed_revision_id=$5
         where org=$1 and doc_id=$2 and room_id=$3 and receipt_id=$4`,
        [org, docId, roomId, receiptId, revisionId],
      );
      requireDoc(result.rowCount === 1, "OFFICE_RECEIPT", 404);
    },
  };
}

export async function recordOfficeSave(client: OfficeReceiptClient, input: OfficeSaveInput) {
  requireDoc(/^[a-f0-9]{64}$/.test(input.contentSha256), "OFFICE_RECEIPT", 400);
  requireDoc(input.sizeBytes >= 1 && input.sizeBytes <= 536870912, "OFFICE_RECEIPT", 413);
  requireDoc(input.baseEtag.length >= 8 && input.baseEtag.length <= 128, "OFFICE_RECEIPT", 400);
  if (input.kind === "snapshot" || input.kind === "candidate") {
    requireDoc(input.storageBackend && input.storageKey, "OFFICE_RECEIPT", 400);
  }
  if (input.kind === "candidate") requireDoc(input.parentId, "OFFICE_RECEIPT", 400);
  const eventHash = hashHex(input.eventHash);
  const existing = await client.findByHash(input.org, input.docId, input.roomId, eventHash);
  if (existing) {
    requireDoc(
      existing.contentSha256 === input.contentSha256 && existing.kind === input.kind,
      "OFFICE_RECEIPT_REPLAY",
      409,
    );
    return { receipt: existing, replayed: true as const };
  }
  if (input.kind === "final") {
    const prior = await client.findFinal(input.org, input.docId, input.roomId);
    if (prior) {
      requireDoc(prior.contentSha256 === input.contentSha256, "OFFICE_FINAL_EXISTS", 409);
      return { receipt: prior, replayed: true as const };
    }
  }
  const receipt: OfficeReceiptRow = {
    org: input.org,
    docId: input.docId,
    roomId: input.roomId,
    receiptId: input.receiptId ?? randomUUID(),
    eventHash,
    kind: input.kind,
    parentId: input.parentId,
    baseRevisionId: input.baseRevisionId,
    baseEtag: input.baseEtag,
    contentSha256: input.contentSha256,
    storageBackend: input.storageBackend,
    storageKey: input.storageKey,
    sizeBytes: input.sizeBytes,
    actorRef: input.actorRef,
    decision: input.decision ?? (input.kind === "final" ? "accepted" : "stored"),
    committedRevisionId: input.committedRevisionId,
  };
  await client.insert(receipt);
  return { receipt, replayed: false as const };
}

export async function acceptOfficeReceipt(
  client: OfficeReceiptClient,
  input: {
    org: string;
    docId: string;
    roomId: string;
    receiptId: string;
    revisionId: string;
    commit: () => Promise<{ revisionId: string }>;
  },
) {
  const row = await client.findById(input.org, input.docId, input.roomId, input.receiptId);
  requireDoc(row, "OFFICE_RECEIPT", 404);
  requireDoc(row.decision !== "rejected", "OFFICE_RECEIPT", 409);
  if (row.committedRevisionId)
    return { revisionId: row.committedRevisionId, replayed: true as const };
  const committed = await input.commit();
  await client.markAccepted(
    input.org,
    input.docId,
    input.roomId,
    input.receiptId,
    committed.revisionId,
  );
  return { revisionId: committed.revisionId, replayed: false as const };
}
