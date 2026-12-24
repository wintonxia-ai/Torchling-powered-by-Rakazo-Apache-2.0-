import { randomUUID } from "node:crypto";
import type {
  DocOp,
  DocumentAnchor,
  PatchInput,
  ProposalInput,
} from "@rakazo/contracts/doc-engine";
import { annotationInput, docInputs } from "@rakazo/contracts/doc-engine";
import type { DocActor, Locked } from "./asset-store.js";
import { audit, authorize, requireDoc } from "./asset-store.js";
import { collabWriteGuard } from "./collab-room-store.js";
import type { Publication } from "./revision-and-ticket-store.js";
import { checkBase, commitRevision, readRevision } from "./revision-and-ticket-store.js";

export async function annotate(d: Locked, input: unknown) {
  const { tx, a, asset } = d;
  const item = annotationInput.parse(input);
  await authorize(d, "comment");
  requireDoc(item.revisionId === asset.current_revision_id, "LOCKED_REVISION", 409);
  const id = randomUUID();
  await tx.query(
    `insert into a_doc_annotations(id,org,doc_id,revision_id,anchor_kind,anchor_json,body_md,author_type,author_id,author_member_snapshot_id,author_member_id,author_bot_id,conversation_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12)`,
    [
      id,
      a.org,
      asset.id,
      item.revisionId,
      item.anchor.kind,
      item.anchor,
      item.bodyMd,
      a.actorType,
      a.actorType === "bot" ? a.botId : a.userId,
      a.memberId,
      a.botId,
      a.conversationId,
    ],
  );
  await audit(tx, a, asset.id, "annotated", item.revisionId);
  return { id, status: "open", ...item };
}
export async function propose(d: Locked, input: ProposalInput) {
  const v = docInputs.doc_propose_patch.parse(input);
  const { tx, a, asset } = d;
  await authorize(d, "comment");
  await checkBase(d, v);
  requireDoc(!v.workId || v.workId === a.workId);
  requireDoc(!v.attemptId || v.attemptId === a.attemptId);
  requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
  const patchId = randomUUID();
  await tx.query(
    `insert into a_doc_ai_patches(id,org,doc_id,base_revision_id,base_etag,proposer_type,proposer_id,proposer_member_snapshot_id,proposer_member_id,proposer_bot_id,conversation_id,work_id,attempt_id,ops_json,rationale) values($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13,$14)`,
    [
      patchId,
      a.org,
      asset.id,
      v.baseRevisionId,
      v.baseEtag,
      a.actorType,
      a.actorType === "bot" ? a.botId : a.userId,
      a.memberId,
      a.botId,
      a.conversationId,
      a.workId,
      a.attemptId,
      JSON.stringify(v.ops),
      v.rationale,
    ],
  );
  await audit(tx, a, asset.id, "ai_patch_proposed", v.baseRevisionId);
  requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
  return {
    ok: true,
    patchId,
    status: "proposed",
    mainRevisionMutated: false,
    currentRevisionId: asset.current_revision_id,
  };
}
async function lockPatch(d: Locked, id: string) {
  const row = (
    await d.tx.query<{
      base_revision_id: string;
      base_etag: string;
      ops_json: DocOp[];
      status: string;
    }>(
      `select base_revision_id,base_etag,ops_json,status from a_doc_ai_patches where org=$1 and doc_id=$2 and id=$3 and conversation_id is not distinct from $4 for update`,
      [d.a.org, d.asset.id, id, d.a.conversationId],
    )
  ).rows[0];
  requireDoc(row);
  requireDoc(row.status === "proposed", "PATCH_ALREADY_DECIDED", 409);
  return row;
}
export function humanOnly(a: DocActor) {
  requireDoc(a.actorType === "human" && !a.runId, "HUMAN_ONLY_ACTION");
}
export async function rejectPatch(d: Locked, id: string) {
  const { tx, a, asset } = d;
  humanOnly(a);
  await lockPatch(d, id);
  await authorize(d, "edit");
  await tx.query(
    `update a_doc_ai_patches set status='rejected',decided_by=$2,decided_member_snapshot_id=$3,decided_member_id=$3,decided_at=clock_timestamp(),updated_at=clock_timestamp() where id=$1`,
    [id, a.userId, a.memberId],
  );
  await audit(tx, a, asset.id, "ai_patch_rejected", asset.current_revision_id);
  return {
    ok: true,
    patchId: id,
    status: "rejected",
    appliedRevisionId: null,
    currentRevisionNo: asset.current_revision_no,
    mainRevisionMutated: false,
    currentRevisionId: asset.current_revision_id,
  };
}
export type DirectPolicy = {
  taskBound: boolean;
  explicitDocumentWrite: boolean;
  actorAndBotOrRole: boolean;
  allowed: boolean;
  approvalRequired: boolean;
  submittedOrApproved: boolean;
};
export type DirectCheck = (d: Locked) => Promise<DirectPolicy>;
export async function patchPlan(d: Locked, v: PatchInput, check?: DirectCheck) {
  const { a, asset } = d;
  requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
  if (v.mode === "human_accept") {
    humanOnly(a);
    const p = await lockPatch(d, v.patchId);
    requireDoc(
      p.base_revision_id === v.baseRevisionId && p.base_etag === v.baseEtag,
      "PATCH_BASE_MISMATCH",
      409,
    );
    await authorize(d, "edit");
    await checkBase(d, v);
    await collabWriteGuard.assertCanWrite(d, {
      channel: "ai_apply",
      baseRevisionId: v.baseRevisionId,
      baseEtag: v.baseEtag,
    });
    return p.ops_json;
  }
  requireDoc(
    a.actorType === "bot" &&
      a.runId &&
      a.botId === v.botId &&
      a.workId === v.workId &&
      a.attemptId === v.attemptId &&
      check &&
      !["enterprise_standard", "ai_org_charter", "work_delivery"].includes(asset.owner_kind) &&
      !["enterprise_standard_version", "ai_org_charter"].includes(asset.source_kind),
    "BOT_DIRECT_WRITE_DENIED",
  );
  await authorize(d, "edit");
  const policy = await check(d);
  requireDoc(
    policy.taskBound &&
      policy.explicitDocumentWrite &&
      policy.actorAndBotOrRole &&
      policy.allowed &&
      policy.approvalRequired === false &&
      policy.submittedOrApproved === false,
    "BOT_DIRECT_WRITE_DENIED",
  );
  await checkBase(d, v);
  await collabWriteGuard.assertCanWrite(d, {
    channel: "ai_apply",
    baseRevisionId: v.baseRevisionId,
    baseEtag: v.baseEtag,
  });
  return v.ops;
}
export async function applyPatch(
  d: Locked,
  v: PatchInput,
  ops: DocOp[],
  p: Publication,
  check?: DirectCheck,
) {
  const original = await patchPlan(d, v, check);
  requireDoc(JSON.stringify(original) === JSON.stringify(ops), "PATCH_CHANGED", 409);
  const { a } = d;
  const result =
    v.mode === "bot_direct"
      ? await commitRevision(d, v, p, "ai_patch_applied")
      : await commitRevision(d, v, p, "ai_patch_accepted", "", async (tx) => {
          const changed = await tx.query(
            `update a_doc_ai_patches set status='accepted',decided_by=$2,decided_member_snapshot_id=$3,decided_member_id=$3,applied_revision_id=$4,decided_at=clock_timestamp(),updated_at=clock_timestamp() where id=$1 and status='proposed'`,
            [v.patchId, a.userId, a.memberId, p.id],
          );
          requireDoc(changed.rowCount, "PATCH_ALREADY_DECIDED", 409);
        });
  return {
    ...result,
    newRevision: {
      revisionId: result.revisionId,
      parentRevisionId: v.baseRevisionId,
      revisionNo: result.revisionNo,
      etag: result.etag,
    },
    ...(v.mode === "human_accept" ? { status: "accepted", patchId: v.patchId } : {}),
  };
}
export function textSpan(text: string, anchor: DocumentAnchor): [number, number] {
  if (anchor.kind === "text_lines") {
    const lines = text.split("\n");
    const first = lines[anchor.startLine - 1],
      last = lines[anchor.endLine - 1];
    requireDoc(
      first !== undefined &&
        last !== undefined &&
        (!anchor.startCol || anchor.startCol <= first.length + 1) &&
        (!anchor.endCol || anchor.endCol <= last.length + 1),
      "INVALID_RANGE",
      400,
    );
    const start = lines.slice(0, anchor.startLine - 1).reduce((n, l) => n + l.length + 1, 0);
    const end =
      start +
      lines.slice(anchor.startLine - 1, anchor.endLine - 1).reduce((n, l) => n + l.length + 1, 0);
    return [start + (anchor.startCol ?? 1) - 1, end + (anchor.endCol ?? last.length + 1) - 1];
  }
  requireDoc(anchor.kind === "heading_block", "UNSUPPORTED_RANGE", 415);
  const headings = outline(text);
  const matches = headings.filter(
    (h) =>
      h.blockId === anchor.blockId &&
      JSON.stringify(h.headingPath) === JSON.stringify(anchor.headingPath),
  );
  const h = matches[0];
  requireDoc(h && matches.length === 1, "INVALID_RANGE", 400);
  const stop = headings.find((x) => x.start > h.start)?.start ?? text.length;
  const start = h.start + (anchor.startOffset ?? 0),
    end = anchor.endOffset === undefined ? stop : h.start + anchor.endOffset;
  requireDoc(start <= end && end <= stop, "INVALID_RANGE", 400);
  return [start, end];
}
export function outline(text: string) {
  const path: string[] = [];
  const out = [];
  let i = 0;
  for (const m of text.matchAll(/^(#{1,6})[ \t]+([^\r\n]+)$/gm)) {
    const level = m[1]?.length ?? 1;
    path.length = level - 1;
    path.push(m[2]?.trim() ?? "");
    out.push({ blockId: `heading-${++i}`, headingPath: path.filter(Boolean), start: m.index });
    requireDoc(out.length <= 5000, "SIZE_EXCEEDED", 413);
  }
  return out;
}
export function applyTextOps(text: string, ops: DocOp[]) {
  const ranges = ops
    .map((op) => {
      const [start, end] = textSpan(text, op.anchor);
      requireDoc(text.slice(start, end) === op.beforeText, "PATCH_CONTEXT_CHANGED", 409);
      return { start, end, value: op.afterText };
    })
    .sort((x, y) => x.start - y.start);
  let cursor = 0;
  const parts = [];
  for (const r of ranges) {
    requireDoc(cursor <= r.start, "OVERLAPPING_OPS", 409);
    parts.push(text.slice(cursor, r.start), r.value);
    cursor = r.end;
  }
  return parts.join("") + text.slice(cursor);
}
export async function revisionForAi(d: Locked, revisionId?: string) {
  await authorize(d);
  return readRevision(d, revisionId);
}
