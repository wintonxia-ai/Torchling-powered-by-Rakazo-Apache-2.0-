import { ORG_SKILL_PACKS, RETIRED_ORG_SKILL_PACKS } from "@rakazo/contracts";
import type { Ref, Scope } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import { append } from "../live/ledger.js";
import { liveSkillProjection } from "./bot-skills.js";
import { canonicalSkillId, officeSkillCatalog } from "./office-skills.prompt.js";
import { skillExpansionCost, skillLimits } from "./skill-projection.js";

type DB = Pick<PoolClient, "query">;
const stream = (s: Scope) => `skill-reads:${JSON.stringify([s.userId, s.botId, s.threadId])}`;
async function readableSkills(db: DB, s: Scope) {
  return (await liveSkillProjection(db, s)).readable;
}

export async function recordSkillRead(db: DB, s: Scope, runId: string, callId: string, ref: Ref) {
  if (
    !["native", "service"].includes(s.channel) ||
    !runId.trim() ||
    !callId.trim() ||
    callId.length > 1024
  )
    throw Error("技能读取缺少运行或调用编号");
  const current = await readableSkills(db, s);
  const exact = current.find(
    (x) =>
      x.skill === canonicalSkillId(ref.id) && x.version === ref.digest && x.revision === ref.rev,
  );
  if (!exact) throw Error("技能授权或版本已变化");
  await reserveExpansion(db, s, runId, ref, skillExpansionCost(exact.body));
  await append(
    db,
    s,
    stream(s),
    JSON.stringify([runId, callId]),
    "skill-read-succeeded",
    ref,
    runId,
  );
}
export async function previousReads(db: DB, s: Scope) {
  const result = await db.query<{ skillId: string; digest: string }>(
    `select distinct on(object_ref) object_ref as "skillId",digest from torchling_governance.a_event
 where org=$1 and space_id=$2 and actor=$3 and stream_id=$4 and kind='skill-read-succeeded'
 and detail_ref<>'' and operation_id<>'' order by object_ref,seq desc`,
    [s.orgId, s.spaceId, s.userId, stream(s)],
  );
  const versions = new Map(result.rows.map((x) => [x.skillId, x.digest]));
  for (const [id, digest] of versions)
    if (!versions.has(canonicalSkillId(id))) versions.set(canonicalSkillId(id), digest);
  return versions;
}
type Read = {
  runId: string;
  callId: string;
  skillId: string;
  digest: string;
  revision: string;
  success: boolean;
};
export function verifiedReads(
  runId: string,
  reads: Read[],
  live: readonly { skill: string; version: string; revision: string }[],
) {
  return reads.filter(
    (r) =>
      r.success === true &&
      !!runId.trim() &&
      r.runId === runId &&
      !!r.callId.trim() &&
      !!r.skillId &&
      /^[a-f0-9]{64}$/.test(r.digest) &&
      live.some(
        (v) =>
          v.skill === canonicalSkillId(r.skillId) &&
          v.version === r.digest &&
          v.revision === r.revision,
      ),
  );
}
export async function threadReadStatuses(db: DB, s: Scope, sid: string, runIds: string[]) {
  const { rows } = await db.query<{ enabled: boolean }>(
    `select not ('skill_read'=ANY(b."disabledBuiltinTools")) and
 (select kind from torchling_governance.a_event e where e.org=$1 and e.space_id=$2 and e.recipient_ref=$3
 and e.stream_id='access:execution:'||$3 and e.kind in ('execution-granted','execution-revoked') order by seq desc limit 1)
 is distinct from 'execution-revoked' as enabled
 from public.threads t join public.bots b on t."botId"=b.id and b."spaceId"=t."spaceId" and b."userId"=t."userId"
 join public.spaces p on p.id=t."spaceId" and p."organizationId"=$1 and p."pausedAt" is null and p."deletingAt" is null
 join public.space_members m on m."spaceId"=p.id and m."userId"=t."userId" and m."organizationId"=$1
 join public.member u on u."organizationId"=$1 and u."userId"=m."userId"
 join public."user" account on account.id=m."userId" and account."deactivatedAt" is null
 join public.session se on se.id=$6 and (se."activeOrganizationId" is null or se."activeOrganizationId"=$1) and se."userId"=m."userId" and se."expiresAt">now()
 where t.id=$5 and t."userId"=$3 and b.id=$4 and t."spaceId"=$2 and b."archivedAt" is null and t."groupId" is null
 and t."externalConversationId" is null and torchling_governance.org_action_policy($1,$3,$2) is not null`,
    [s.orgId, s.spaceId, s.userId, s.botId, s.threadId, sid],
  );
  if (!rows[0]) return null;
  const live = rows[0].enabled ? await readableSkills(db, s) : [];
  const events = await db.query<SkillEvent>(
    `SELECT e.detail_ref AS "runId",e.operation_id AS "callId",e.object_ref AS "skillId",e.digest,e.rev_after::text AS revision,e.kind
 FROM torchling_governance.a_event e WHERE e.org=$1 AND e.space_id=$2 AND e.actor=$3 AND e.stream_id=$4
 AND e.kind IN ('skill-read-succeeded','skill-read-required','skill-read-failed','skill-read-denied')
 AND e.detail_ref=ANY($5::text[]) AND EXISTS(SELECT FROM public.messages m WHERE m."threadId"=$6 AND m."runId"=e.detail_ref AND m.role='bot')
 ORDER BY e.seq`,
    [s.orgId, s.spaceId, s.userId, stream(s), runIds, s.threadId],
  );
  const result = readStatuses(runIds, events.rows, live);
  const label = (id: string | null) =>
    officeSkillCatalog.find((s) => s.id === canonicalSkillId(id ?? ""))?.name ??
    ORG_SKILL_PACKS.find((s) => s.id === id)?.name ??
    RETIRED_ORG_SKILL_PACKS.find((s) => s.id === id)?.name;
  return {
    reads: result.reads.map((row) => ({ ...row, skillLabel: label(row.skillId) })),
    statuses: result.statuses.map((status) => ({
      ...status,
      issues: status.issues.map((issue) => ({ ...issue, skillLabel: label(issue.skillId) })),
    })),
  };
}
export async function threadReads(db: DB, s: Scope, sid: string, runIds: string[]) {
  return (await threadReadStatuses(db, s, sid, runIds))?.reads ?? null;
}
type SkillEvent = Omit<Read, "success"> & { kind: string };
type Issue = {
  kind: "invalidated" | "required_unmet" | "failed" | "denied";
  skillId: string | null;
  expectedDigest: string | null;
  reasonCode: string;
};
const unknownDigest = "0".repeat(64);
export function readStatuses(
  runIds: string[],
  events: SkillEvent[],
  live: Parameters<typeof verifiedReads>[2],
) {
  const reads: Read[] = [];
  const statuses = runIds.map((runId) => {
    let issues: Issue[] = [];
    let verifiedCount = 0;
    for (const { kind, ...e } of events) {
      if (e.runId !== runId) continue;
      const tuple: unknown = JSON.parse(e.callId);
      if (!Array.isArray(tuple) || tuple[0] !== runId || typeof tuple[1] !== "string") continue;
      if (kind === "skill-read-succeeded") {
        const call = tuple[1].startsWith('["pi-tool",') ? JSON.parse(tuple[1])[2] : tuple[1];
        if (typeof call !== "string" || !call.trim() || tuple.length !== 2) continue;
        const valid = verifiedReads(runId, [{ ...e, callId: call, success: true }], live)[0];
        if (valid) {
          reads.push(valid);
          verifiedCount++;
          issues = issues.filter(
            (i) =>
              !(
                ["required_unmet", "failed"].includes(i.kind) &&
                canonicalSkillId(i.skillId ?? "") === canonicalSkillId(e.skillId) &&
                i.expectedDigest === e.digest
              ),
          );
        } else
          issues.push({
            kind: "invalidated",
            skillId: e.skillId,
            expectedDigest: e.digest,
            reasonCode: "SKILL_READ_DISABLED_OR_UNBOUND",
          });
      } else if (kind === "skill-read-required") {
        issues.push({
          kind: "required_unmet",
          skillId: e.skillId,
          expectedDigest: e.digest,
          reasonCode: "REQUIRED_SKILL_UNREAD",
        });
      } else {
        issues.push({
          kind: kind === "skill-read-denied" ? "denied" : "failed",
          skillId: tuple[3] ?? null,
          expectedDigest: e.digest === unknownDigest ? null : e.digest,
          reasonCode: tuple[4],
        });
      }
    }
    return {
      runId,
      state: verifiedCount
        ? issues.length
          ? "partial"
          : "verified"
        : issues.length
          ? "unverified"
          : "none",
      verifiedCount,
      issues,
    };
  });
  return { reads, statuses };
}
async function recordOnce(
  db: DB,
  s: Scope,
  runId: string,
  operation: string,
  kind: string,
  ref: Ref,
) {
  if (!["native", "service"].includes(s.channel) || !runId.trim()) return;
  const seen = await seenOperation(db, s, operation);
  if (!seen.rowCount) await append(db, s, stream(s), operation, kind, ref, runId);
}
async function seenOperation(db: DB, s: Scope, operation: string) {
  const key = [s.orgId, s.spaceId, stream(s)];
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify(key)]);
  const seen = await db.query(
    "SELECT FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3 AND operation_id=$4",
    [...key, operation],
  );
  return seen;
}

/** Serialize by the existing per-thread event lock. A compact high-water mark
 * survives retries and concurrent calls. Failed receipts roll back with the debit. */
export async function reserveExpansion(db: DB, s: Scope, runId: string, ref: Ref, cost: number) {
  const op = (step: number) => JSON.stringify([runId, "expansion", step]);
  if (!Number.isSafeInteger(cost) || cost < 1 || cost > skillLimits.expansion)
    throw Error("技能正文超出单轮展开上限");
  // Each occupied unit represents 500 bytes. The first free unit is the balance.
  const units = skillLimits.expansion / 500;
  const count = Math.ceil(cost / 500);
  for (let i = 0; i < units; i++) {
    if ((await seenOperation(db, s, op(i))).rowCount) continue;
    if (i + count > units) break;
    for (let n = i; n < i + count; n++)
      await append(db, s, stream(s), op(n), "skill-expansion", ref, runId);
    return;
  }
  throw Error("技能正文超出单轮展开上限");
}
export async function recordSkillReadRequired(
  db: DB,
  s: Scope,
  runId: string,
  refs: readonly Ref[],
) {
  for (const ref of refs)
    await recordOnce(
      db,
      s,
      runId,
      JSON.stringify([runId, "required", ref.id, ref.digest]),
      "skill-read-required",
      ref,
    );
}
export async function recordSkillReadFailure(
  db: DB,
  s: Scope,
  runId: string,
  callId: string,
  kind: "skill-read-denied" | "skill-read-failed",
  target: Ref | null,
  reason: "VERSION_CHANGED" | "READ_DENIED" | "READ_FAILED",
) {
  if (!callId.trim() || callId.length > 1024) return;
  if (reason === "VERSION_CHANGED" && target) await recordSkillReadRequired(db, s, runId, [target]);
  await recordOnce(
    db,
    s,
    runId,
    JSON.stringify([runId, "failure", callId, target?.id ?? null, reason]),
    kind,
    target ?? { id: "unresolved", digest: unknownDigest, rev: "0" },
  );
}
