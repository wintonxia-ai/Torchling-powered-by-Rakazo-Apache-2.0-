import type { Ref, Scope, Trace } from "@rakazo/contracts/stage-a";
import {
  DigestSchema,
  RefSchema,
  ScopeSchema,
  sameRef,
  TraceSchema,
} from "@rakazo/contracts/stage-a";
import type { AccessTx } from "./positions.js";

// Run after runAsTenant has installed its user and space. The org comes from the server session.
export async function enterAccessScope(tx: AccessTx, scope: Scope) {
  const s = ScopeSchema.parse(scope);
  const [bound] = await tx.$queryRaw<{ org: string }[]>`
 SELECT set_config('app.org_id',${s.orgId},true) AS org
 WHERE current_setting('app.space_id', true)=${s.spaceId}
 AND current_setting('app.user_id', true)=${s.userId}
 AND current_setting('app.rls_bypass',true)='off'
 AND coalesce(nullif(current_setting('app.org_id',true),''),${s.orgId}::text)=${s.orgId}`;
  if (bound?.org !== s.orgId) throw Error("岗位事务主体与会话不匹配");
}

// Only request roles from a fresh appointment lookup. An empty result never implies authority.
export async function positionRevisions(
  tx: AccessTx,
  s: Scope,
  roles: readonly { id: string; appointment: Ref }[],
) {
  if (!roles.length) return [];
  const keys = roles.map((r) => r.id);
  if (new Set(keys).size !== roles.length) throw Error("任职不唯一");
  const rows = await tx.$queryRaw<
    {
      role_key: string;
      revision: bigint;
      appointment_ref: string;
      six_ref: string;
      digest: string;
      is_default: boolean;
      source_map_ref: string;
    }[]
  >`
 SELECT DISTINCT ON(role_key) role_key,revision,appointment_ref,six_ref,digest,is_default,source_map_ref
 FROM torchling_governance.a_position_version
 WHERE org=${s.orgId} AND space_id=${s.spaceId} AND bot_id=${s.botId} AND subject_id=${s.userId} AND role_key=ANY(${keys}::text[])
 ORDER BY role_key,revision DESC`;
  if (rows.length !== roles.length || rows.filter((row) => row.is_default).length !== 1)
    throw Error("有效岗位版本缺失或主岗冲突");
  return rows.map((row) => {
    const a = roles.find((r) => r.id === row.role_key);
    const appointment = RefSchema.parse(JSON.parse(row.appointment_ref));
    const position = RefSchema.parse(JSON.parse(row.six_ref));
    if (
      !a ||
      !sameRef(a.appointment, appointment) ||
      position.id !== row.role_key ||
      position.rev !== String(row.revision) ||
      position.digest !== row.digest
    )
      throw Error("授权任职与岗位修订不匹配");
    return {
      appointment,
      position,
      isDefault: row.is_default,
      sourceMap: RefSchema.parse(JSON.parse(row.source_map_ref)),
    };
  });
}

// The immutable T17 binding supplies the expected hash. Never reconstruct missing pins from today's roles.
export async function readDispatchPin(
  tx: AccessTx,
  s: Scope,
  trace: Trace,
  expectedDigest: string,
) {
  const t = TraceSchema.parse(trace);
  if (!t.dispatchId || !t.workId) throw Error("非派发会话");
  const [row] = await tx.$queryRaw<
    {
      primary_ref: string;
      aux_refs: string[];
      skill_refs: string[];
      digest: string;
      source_task: string;
      review_ref: string;
      goal_rev: bigint;
      criteria_rev: bigint;
    }[]
  >`
 SELECT primary_ref,aux_refs,skill_refs,digest,source_task,review_ref,goal_rev,criteria_rev
 FROM torchling_governance.a_context_pin WHERE org=${s.orgId} AND space_id=${s.spaceId} AND bot_id=${s.botId} AND subject_id=${s.userId}
 AND dispatch_id=${t.dispatchId} AND step_key=${t.stepId} AND work_id=${t.workId}`;
  if (!row || row.digest !== DigestSchema.parse(expectedDigest)) throw Error("派发依据漂移");
  const tuple: unknown = JSON.parse(row.primary_ref);
  if (!Array.isArray(tuple) || tuple.length !== 3) throw Error("主岗引用无效");
  return {
    primary: RefSchema.parse(tuple[0]),
    appointment: RefSchema.parse(tuple[1]),
    contentDigest: DigestSchema.parse(tuple[2]),
    additions: row.aux_refs.map((x) => JSON.parse(x) as unknown),
    skills: row.skill_refs.map((x) => RefSchema.parse(JSON.parse(x))),
    task: RefSchema.parse(JSON.parse(row.source_task)),
    review: RefSchema.parse(JSON.parse(row.review_ref)),
    goalRev: String(row.goal_rev),
    criteriaRev: String(row.criteria_rev),
  };
}
