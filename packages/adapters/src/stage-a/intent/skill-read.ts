import type { A2Ports, ExecutionContext, Ref } from "@rakazo/contracts/stage-a";
import {
  ApprovedSkillSchema,
  enterpriseNormDesigner,
  RefListSchema,
  sameRef,
  UntrustedFragmentSchema,
} from "@rakazo/contracts/stage-a";
import { parseSkillReference, skillReference } from "@rakazo/core";
import { creatorGuide, enterpriseNormDesignerGuide } from "@rakazo/db/stage-a";

const slashGuides = [
  { guide: creatorGuide, command: creatorGuide.name },
  { guide: enterpriseNormDesignerGuide, command: enterpriseNormDesigner.slug },
] as const;

// The composer pins the bot and guide version. Use the same mounted guide and
// read receipts as the slash command, never a role binding with a similar name.
export function creatorSlash(input: string, botId: string) {
  const parsed = parseSkillReference(input);
  const match = slashGuides.find(({ guide }) => parsed?.id === guide.skill);
  if (!match) return;
  const prefix = skillReference(botId, { ...match.guide, id: match.guide.skill }).trimEnd();
  const text = input.trimStart();
  if (!text.startsWith(prefix)) throw Error("所选技能已更新或不属于当前 Bot，请从 / 重新选择");
  return `/${match.command}\n${text.slice(prefix.length).trimStart()}`;
}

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
export function skillReadResult(
  item: { name: string; ref: Pick<Ref, "id" | "digest"> },
  body: string,
) {
  return {
    source: "skill",
    trust: "approvedSkill",
    body,
    content: body,
    skillId: item.ref.id,
    version: item.ref.digest,
    digest: item.ref.digest,
    name: item.name,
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
