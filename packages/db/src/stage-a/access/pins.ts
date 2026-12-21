import { createHash } from "node:crypto";
import type { ExecutionContext, Ref } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema, RefSchema } from "@rakazo/contracts/stage-a";
import type { AccessTx } from "./positions.js";
import { lockScope } from "./positions.js";

// Bind T17 and the run in the caller's transaction. No mutable permission or debug data in a pin.
export async function saveContextPin(
  tx: AccessTx,
  input: ExecutionContext,
  source: Ref,
  personality: Ref,
  authorize: () => Promise<boolean>,
) {
  const c = ExecutionContextSchema.parse(input),
    { scope: s, trace: t, position: p } = c;
  if (
    !p?.locked ||
    !c.goal ||
    !c.criteria ||
    !c.review ||
    !t.workId ||
    !t.dispatchId ||
    !c.dispatchReceipt
  )
    throw Error("缺少派发锁版依据");
  await lockScope(tx, s, JSON.stringify([t.dispatchId, t.stepId]));
  if (!(await authorize())) throw Error("派发权限已失效");
  const ref = (r: Ref) => JSON.stringify(RefSchema.parse(r));
  const primary = JSON.stringify([p.primary, p.appointment, p.contentDigest]),
    aux = p.additions.map((a) => JSON.stringify(a)),
    skills = c.skills.map(ref);
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        s,
        t.workId,
        t.dispatchId,
        t.stepId,
        ref(source),
        primary,
        aux,
        skills,
        c.workflow,
        c.review,
        c.goal,
        c.criteria,
        ref(personality),
        c.selectedPath,
        c.rootId,
        c.ancestors,
        c.dispatchReceipt,
      ]),
    )
    .digest("hex");
  const [old] = await tx.$queryRaw<
    { digest: string }[]
  >`SELECT digest FROM torchling_governance.a_context_pin
 WHERE org=${s.orgId} AND space_id=${s.spaceId} AND bot_id=${s.botId} AND dispatch_id=${t.dispatchId} AND step_key=${t.stepId}`;
  if (old) {
    if (old.digest !== digest) throw Error("锁版冲突，请审查差异并重新确认派发");
    return digest;
  }
  await tx.$executeRaw`INSERT INTO torchling_governance.a_context_pin
 (org,space_id,bot_id,subject_id,dispatch_id,step_key,work_id,source_task,primary_ref,aux_refs,skill_refs,workflow_ref,review_ref,goal_rev,criteria_rev,personality_ref,path,root_id,ancestor_ids,digest)
 VALUES(${s.orgId},${s.spaceId},${s.botId},${s.userId},${t.dispatchId},${t.stepId},${t.workId},${ref(source)},${primary},${aux}::text[],${skills}::text[],${c.workflow ? ref(c.workflow) : null},${ref(c.review)},${BigInt(c.goal.rev)},${BigInt(c.criteria.rev)},${ref(personality)},${c.selectedPath},${c.rootId},${[...c.ancestors]}::text[],${digest})`;
  return digest;
}
