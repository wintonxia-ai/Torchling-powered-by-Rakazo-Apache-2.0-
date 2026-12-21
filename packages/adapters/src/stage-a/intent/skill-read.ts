import type { A2Ports, ExecutionContext, Ref } from "@rakazo/contracts/stage-a";
import {
  ApprovedSkillSchema,
  RefListSchema,
  sameRef,
  UntrustedFragmentSchema,
} from "@rakazo/contracts/stage-a";

type Skill = {
  ref: Ref;
  active: boolean;
  equipped: boolean;
  permitted: boolean;
  authEpoch: string;
  body: string;
};
export type SkillReader = (
  ctx: ExecutionContext,
  ref: Ref,
  signal: AbortSignal,
) => Promise<Skill | undefined>;
export function skillPort(load: SkillReader): A2Ports["readSkill"] {
  return async (ctx, ref, signal) => {
    signal.throwIfAborted();
    if (
      !ctx.permission.allowed ||
      Date.parse(ctx.permission.validUntil) <= Date.now() ||
      ctx.scope.channel === "supervision" ||
      !ctx.skills.some((s) => sameRef(s, ref))
    )
      throw Error("当前岗位未装备此技能");
    const skill = await load(ctx, ref, signal);
    signal.throwIfAborted();
    if (
      !skill?.active ||
      !skill.equipped ||
      !skill.permitted ||
      skill.authEpoch !== ctx.authEpoch ||
      !sameRef(skill.ref, ref) ||
      !skill.body.trim()
    )
      throw Error("技能授权或版本已变化，暂停当前工序");
    return ApprovedSkillSchema.parse({ source: "skill", trust: "approvedSkill", body: skill.body });
  };
}
export async function loadStepSkills(
  ctx: ExecutionContext,
  required: readonly Ref[],
  named: Ref | undefined,
  read: A2Ports["readSkill"],
  signal: AbortSignal,
) {
  const refs = RefListSchema.parse(
    named && !required.some((r) => sameRef(r, named)) ? [...required, named] : required,
  );
  return Promise.all(
    refs.map(async (ref) => {
      const result = await read(ctx, ref, signal);
      return ApprovedSkillSchema.parse(result);
    }),
  );
}
export function evidencePacket(
  allowed: readonly Ref[],
  evidence: readonly { ref: Ref; body: string }[],
) {
  return evidence
    .filter((x) => allowed.some((a) => sameRef(x.ref, a)))
    .map((x) =>
      UntrustedFragmentSchema.parse({ source: "tool", trust: "untrusted", body: x.body }),
    );
}
