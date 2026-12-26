import { createHash, randomUUID } from "node:crypto";
import type { BackgroundJobPayloads } from "@rakazo/adapter-kit";
import type {
  VisualApproveRequest,
  VisualDraftMeta,
  VisualRoundSummary,
  VisualStatus,
} from "@rakazo/contracts/visual-studio";
import {
  VisualApproveRequestSchema,
  VisualDraftMetaSchema,
  VisualIdSchema,
  VisualRoundSummarySchema,
  visualPreviewPath,
} from "@rakazo/contracts/visual-studio";
import type { Pool, PoolClient } from "pg";
import {
  JsonColumnMismatchError,
  readJsonColumn,
  reportJsonColumnOnce,
} from "../database/json-column.js";

export type VisualStoreScope = { orgId: string; spaceId: string; userId: string };
export type NewVisualSession = {
  sessionId: string;
  cardMessageId: string;
  boundBotId: string;
  approverUserIds: string[];
} & (
  | { scopeType: "bot_thread"; threadId: string; targetFileSpaceId: string }
  | { scopeType: "managed_group"; groupId: string; targetFileSpaceId: string | null }
);

export interface StoredVisualSession {
  sessionId: string;
  scopeType: "bot_thread" | "managed_group";
  threadId: string | null;
  groupId: string | null;
  cardMessageId: string;
  creatorUserId: string;
  boundBotId: string;
  approverUserIds: string[];
  targetFileSpaceId: string | null;
  status: VisualStatus;
  currentRoundNo: number;
  stateVersion: number;
  busy: boolean;
  busyBy: string | null;
  busyByUserId: string | null;
  busyExpiresAt: Date | null;
  approveIdempotencyKey: string | null;
  approvedRoundNo: number | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  finalEntryId: string | null;
  finalDocAssetId: string | null;
  recipeEntryId: string | null;
  recipeDocAssetId: string | null;
  upstreamCleanupState: "pending" | "acked" | null;
  latestDraftMeta: VisualDraftMeta | null;
}

export type VisualAsset =
  | { entryId: string; docAssetId?: never }
  | { docAssetId: string; entryId?: never };
type Lease = { sessionId: string; leaseToken: string };
type AcquireInput = { sessionId: string; displayName: string; baseRoundNo: number };
type SessionRow = Omit<StoredVisualSession, "latestDraftMeta"> & { latestDraftMeta: unknown };

const table = "torchling_governance.visual_studio_sessions";
const columns = `
 session_id AS "sessionId", scope_type AS "scopeType", thread_id AS "threadId",
 group_id AS "groupId", card_message_id AS "cardMessageId", bound_bot_id AS "boundBotId",
 creator_user_id AS "creatorUserId", approver_user_ids AS "approverUserIds",
 target_file_space_id AS "targetFileSpaceId", status, current_round_no AS "currentRoundNo",
 state_version::float8 AS "stateVersion", coalesce(busy_expires_at > clock_timestamp(),false) AS busy,
 busy_by_display_name AS "busyBy", busy_by_user_id AS "busyByUserId", busy_expires_at AS "busyExpiresAt",
 approve_idempotency_key AS "approveIdempotencyKey", approved_round_no AS "approvedRoundNo",
 approved_by AS "approvedBy", approved_at AS "approvedAt", final_entry_id AS "finalEntryId",
 final_doc_asset_id AS "finalDocAssetId", recipe_entry_id AS "recipeEntryId",
 recipe_doc_asset_id AS "recipeDocAssetId", upstream_cleanup_state AS "upstreamCleanupState",
 latest_draft_meta AS "latestDraftMeta"`;
const sessionWhere = "org_id=$1 AND space_id=$2 AND session_id=$3";
const leaseWhere = `${sessionWhere} AND busy_lease_token=$4 AND busy_by_user_id=$5
 AND busy_expires_at > clock_timestamp()`;
const bump = "state_version=state_version+1, updated_at=clock_timestamp()";
const release = `busy_by_user_id=NULL, busy_by_display_name=NULL, busy_lease_token=NULL,
 busy_expires_at=NULL, ${bump}`;

function readSession(row: SessionRow): StoredVisualSession {
  const key = { table, column: "latest_draft_meta", id: row.sessionId };
  const latestDraftMeta = readJsonColumn(
    VisualDraftMetaSchema.nullable(),
    row.latestDraftMeta,
    key,
    "reject",
  );
  if (
    latestDraftMeta &&
    (latestDraftMeta.versions.length !== row.currentRoundNo ||
      latestDraftMeta.versions.some(
        (v) => v.previewUrl !== visualPreviewPath(row.sessionId, v.draftId),
      ))
  ) {
    throw new JsonColumnMismatchError(key);
  }
  return { ...row, latestDraftMeta };
}

type ErrorCode =
  | "SESSION_BUSY"
  | "VERSION_CONFLICT"
  | "ALREADY_APPROVED"
  | "SESSION_NOT_FOUND"
  | "APPROVAL_IN_PROGRESS"
  | "INVALID_ROUND"
  | "SESSION_VOIDED"
  | "LEASE_LOST"
  | "COMPENSATION_REQUIRED";
export class VisualSessionError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 423,
    readonly code: ErrorCode,
    readonly details?: {
      busyBy?: string | null;
      currentRoundNo?: number;
      stateVersion?: number;
      latestDraftMeta?: VisualDraftMeta | null;
    },
  ) {
    super(code);
  }
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function visualApprovalKey(sessionId: string, targetRoundNo: number) {
  return digest(`${VisualIdSchema.parse(sessionId)}:${targetRoundNo}:approve`);
}

function requireRow(rows: SessionRow[]): StoredVisualSession {
  if (!rows[0]) throw new VisualSessionError(409, "LEASE_LOST");
  return readSession(rows[0]);
}

/**
 * Supply a scoped transaction, including any card and audit writes. The caller checks
 * live permissions on this same client. Never keep this transaction across upstream I/O.
 */
export class VisualSessionStore {
  constructor(
    private readonly tx: Pick<PoolClient, "query">,
    private readonly scope: VisualStoreScope,
  ) {}

  private key(sessionId: string) {
    return [this.scope.orgId, this.scope.spaceId, VisualIdSchema.parse(sessionId)];
  }

  private fence(lease: Lease) {
    return [...this.key(lease.sessionId), lease.leaseToken, this.scope.userId];
  }

  async createSession(input: NewVisualSession) {
    const result = await this.tx.query<SessionRow>(
      `INSERT INTO ${table}
       (org_id,space_id,session_id,scope_type,thread_id,group_id,card_message_id,
        bound_bot_id,creator_user_id,approver_user_ids,target_file_space_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${columns}`,
      [
        ...this.key(input.sessionId),
        input.scopeType,
        input.scopeType === "bot_thread" ? input.threadId : null,
        input.scopeType === "managed_group" ? input.groupId : null,
        input.cardMessageId,
        input.boundBotId,
        this.scope.userId,
        input.approverUserIds,
        input.targetFileSpaceId,
      ],
    );
    return requireRow(result.rows);
  }

  async getSession(sessionId: string, forUpdate = false) {
    const result = await this.tx.query<SessionRow>(
      `SELECT ${columns} FROM ${table} WHERE ${sessionWhere} ${forUpdate ? "FOR UPDATE" : ""}`,
      this.key(sessionId),
    );
    if (!result.rows[0]) throw new VisualSessionError(404, "SESSION_NOT_FOUND");
    return readSession(result.rows[0]);
  }

  async findByCardMessageIds(groupId: string, cardMessageIds: readonly string[]) {
    const cards = new Map<string, StoredVisualSession>();
    if (!cardMessageIds.length) return cards;
    const { rows } = await this.tx.query<SessionRow>(
      `SELECT ${columns} FROM ${table}
       WHERE org_id=$1 AND space_id=$2 AND scope_type='managed_group'
       AND group_id=$3 AND card_message_id=ANY($4::text[])`,
      [this.scope.orgId, this.scope.spaceId, groupId, cardMessageIds],
    );
    for (const row of rows) {
      try {
        cards.set(row.cardMessageId, readSession(row));
      } catch (error) {
        if (!(error instanceof JsonColumnMismatchError)) throw error;
        reportJsonColumnOnce("Invalid visual studio card metadata", error.row);
      }
    }
    return cards;
  }

  async acquireIterationLease(input: AcquireInput) {
    return this.acquire(input, null);
  }

  async reserveApproval(input: {
    sessionId: string;
    displayName: string;
    request: VisualApproveRequest;
  }) {
    const request = VisualApproveRequestSchema.parse(input.request);
    return this.acquire({ ...input, baseRoundNo: request.baseRoundNo }, request.targetRoundNo);
  }

  private async acquire(
    { sessionId, displayName, baseRoundNo }: AcquireInput,
    target: number | null,
  ) {
    if (!Number.isSafeInteger(baseRoundNo) || baseRoundNo < 0)
      throw new VisualSessionError(400, "INVALID_ROUND");
    const session = await this.getSession(sessionId, true);
    const { status, currentRoundNo, stateVersion, latestDraftMeta, busy, busyBy } = session;
    if (status === "approved") {
      if (target === session.approvedRoundNo && target !== null) {
        return { replayed: true as const, session };
      }
      throw new VisualSessionError(409, "ALREADY_APPROVED");
    }
    if (status === "voided") throw new VisualSessionError(409, "SESSION_VOIDED");
    if (busy) {
      if (status === "approving" && target !== null)
        throw new VisualSessionError(409, "APPROVAL_IN_PROGRESS", { busyBy });
      throw new VisualSessionError(423, "SESSION_BUSY", { busyBy });
    }
    if (currentRoundNo !== baseRoundNo) {
      throw new VisualSessionError(409, "VERSION_CONFLICT", {
        currentRoundNo,
        stateVersion,
        latestDraftMeta,
      });
    }
    // Expired approvals and partial writes can only resume the exact same target.
    const key = target === null ? null : visualApprovalKey(sessionId, target);
    if (session.approveIdempotencyKey && session.approveIdempotencyKey !== key) {
      throw new VisualSessionError(409, "COMPENSATION_REQUIRED");
    }
    // Allow a 180 s cold render, two bounded downloads and the fenced DB checkpoints.
    const leaseToken = randomUUID();
    const { rows } = await this.tx.query<SessionRow>(
      `UPDATE ${table} SET status=$4, busy_by_user_id=$5,busy_by_display_name=$6,
       busy_lease_token=$7,busy_expires_at=clock_timestamp()+interval '300 seconds',
       approve_idempotency_key=$8, ${bump}
       WHERE ${sessionWhere} AND state_version=$9 RETURNING ${columns}`,
      [
        ...this.key(sessionId),
        target === null ? "generating" : "approving",
        this.scope.userId,
        displayName,
        leaseToken,
        key,
        stateVersion,
      ],
    );
    return { replayed: false as const, session: requireRow(rows), sessionId, leaseToken };
  }

  async commitIteration(lease: Lease, summary: VisualRoundSummary, elementTags: string[]) {
    const version = VisualRoundSummarySchema.parse(summary);
    if (version.previewUrl !== visualPreviewPath(lease.sessionId, version.draftId)) {
      throw new Error("Preview belongs to another visual session");
    }
    const tags = VisualDraftMetaSchema.shape.elementTags.parse(elementTags);
    const { rows } = await this.tx.query<SessionRow>(
      `UPDATE ${table} SET status='draft',current_round_no=current_round_no+1,
       latest_draft_meta=jsonb_build_object(
         'versions',coalesce(latest_draft_meta->'versions','[]'::jsonb) || jsonb_build_array($6::jsonb),
         'elementTags',$7::jsonb), ${release}
       WHERE ${leaseWhere} AND status='generating' AND current_round_no+1=$8 RETURNING ${columns}`,
      [...this.fence(lease), JSON.stringify(version), JSON.stringify(tags), version.roundNo],
    );
    return requireRow(rows);
  }

  async releaseIteration(lease: Lease) {
    const { rows } = await this.tx.query<SessionRow>(
      `UPDATE ${table} SET status=CASE WHEN current_round_no=0 THEN 'idle' ELSE 'draft' END,
       ${release} WHERE ${leaseWhere} AND status='generating' RETURNING ${columns}`,
      this.fence(lease),
    );
    return requireRow(rows);
  }

  markFinalAssetSaved(lease: Lease, asset: VisualAsset) {
    return this.checkpoint(lease, "final", asset);
  }

  markRecipeAssetSaved(lease: Lease, asset: VisualAsset) {
    return this.checkpoint(lease, "recipe", asset);
  }

  private async checkpoint(lease: Lease, kind: "final" | "recipe", asset: VisualAsset) {
    const entry = kind === "final" ? "final_entry_id" : "recipe_entry_id";
    const doc = kind === "final" ? "final_doc_asset_id" : "recipe_doc_asset_id";
    const { rows } = await this.tx.query<SessionRow>(
      `UPDATE ${table} SET ${entry}=$6, ${doc}=$7, ${bump}
       WHERE ${leaseWhere} AND status='approving'
       AND ${entry} IS NULL AND ${doc} IS NULL
       AND num_nonnulls($6::uuid,$7::uuid)=1
       AND (target_file_space_id IS NULL)=($6::uuid IS NULL)
       AND ($8::boolean OR num_nonnulls(final_entry_id,final_doc_asset_id)=1)
       RETURNING ${columns}`,
      [...this.fence(lease), asset.entryId ?? null, asset.docAssetId ?? null, kind === "final"],
    );
    return requireRow(rows);
  }

  async markFailedCompensation(lease: Lease) {
    const { rows } = await this.tx.query<SessionRow>(
      `UPDATE ${table} SET status='failed_compensation',${release}
       WHERE ${leaseWhere} AND status='approving' RETURNING ${columns}`,
      this.fence(lease),
    );
    return requireRow(rows);
  }

  async commitApprovedFinal(lease: Lease, targetRoundNo: number, cleanupToken: string) {
    if (!cleanupToken.trim()) throw new Error("Missing cleanup token");
    const { rows } = await this.tx.query<SessionRow>(
      `UPDATE ${table} SET status='approved',approved_by=$5,approved_at=clock_timestamp(),
       approved_round_no=$6,upstream_cleanup_state='pending',cleanup_token_sha256=$7,
       latest_draft_meta=NULL,${release}
       WHERE ${leaseWhere} AND status='approving' AND approve_idempotency_key=$8
       AND num_nonnulls(final_entry_id,final_doc_asset_id)=1
       AND num_nonnulls(recipe_entry_id,recipe_doc_asset_id)=1 RETURNING ${columns}`,
      [
        ...this.fence(lease),
        targetRoundNo,
        digest(cleanupToken),
        visualApprovalKey(lease.sessionId, targetRoundNo),
      ],
    );
    return requireRow(rows);
  }

  async markCleanupAcked(sessionId: string, cleanupToken: string) {
    const hash = digest(cleanupToken);
    await this.tx.query("SELECT set_config('app.visual_cleanup_sha256',$1,true)", [hash]);
    const { rows } = await this.tx.query<{ acked: boolean }>(
      `UPDATE ${table} SET upstream_cleanup_state='acked',${bump}
       WHERE ${sessionWhere} AND status='approved' AND cleanup_token_sha256=$4
       AND upstream_cleanup_state='pending' RETURNING true AS acked`,
      [...this.key(sessionId), hash],
    );
    if (rows.length) return;
    const replay = await this.tx.query(
      `SELECT 1 FROM ${table} WHERE ${sessionWhere} AND status='approved'
       AND cleanup_token_sha256=$4 AND upstream_cleanup_state='acked'`,
      [...this.key(sessionId), hash],
    );
    if (!replay.rows.length) throw new VisualSessionError(404, "SESSION_NOT_FOUND");
  }
}

export async function withVisualSessionStore<T>(
  pool: Pick<Pool, "connect">,
  scope: VisualStoreScope,
  work: (store: VisualSessionStore, tx: PoolClient) => Promise<T>,
) {
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    await tx.query(
      `SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),
       set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true),
       set_config('app.visual_cleanup_sha256','',true)`,
      [scope.orgId, scope.spaceId, scope.userId],
    );
    const result = await work(new VisualSessionStore(tx, scope), tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}

/** The queue carries no human identity. Only the exact cleanup token grants access. */
export function markCleanupAcked(
  pool: Pick<Pool, "connect">,
  job: BackgroundJobPayloads["visual_studio.commit_cleanup"],
) {
  return withVisualSessionStore(
    pool,
    { orgId: job.orgId, spaceId: job.spaceId, userId: "" },
    (store) => store.markCleanupAcked(job.sessionId, job.cleanupToken),
  );
}
