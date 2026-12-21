import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { parseSkillReference, selectedSkill } from "@rakazo/core";
import type { Proposal, RouterContext } from "./plan.js";
import { bindingKey, resolvePlanRole } from "./plan.js";

type Skill = RouterContext["skills"][number];
// A direct binding is local to this Bot and available under each of its active roles.
// Expand only the verified rows from taskSkillContext. Do not infer role rights from the message.
export function withDirectBindings(context: RouterContext, botId: string) {
  return {
    ...context,
    skills: context.skills.flatMap((s) =>
      s.role === "direct/" + botId && context.roles.length
        ? context.roles.map((role) => ({
            ...s,
            role: role.id.startsWith("personal/") ? role.id : (bindingKey(role.id) ?? s.role),
          }))
        : [s],
    ),
  };
}
export function catalogContext(context: RouterContext) {
  const key = (k: string) => (k.startsWith("personal/") ? "private/" + k : k);
  return {
    ...context,
    skills: context.skills.map((s) => ({ ...s, role: key(s.role) })),
    privateRoleMethods: context.privateRoleMethods?.map((m) => ({ ...m, role: key(m.role) })),
    unavailableRequiredRoles: context.unavailableRequiredRoles?.map(key),
  };
}
function selected(message: string, context: RouterContext, role: string | null, botId: string) {
  if (!context.tools.includes("skill_read")) return;
  return selectedSkill(
    message,
    botId,
    context.skills.filter((s) => s.role === bindingKey(role)),
  );
}
export function invalidReference(message: string, botId: string, live: RouterContext) {
  return (
    message.trim().startsWith("使用技能「") &&
    (!live.tools.includes("skill_read") || !selectedSkill(message, botId, live.skills))
  );
}
export function selectComposerSkill(
  proposal: Proposal,
  live: RouterContext,
  message: string,
  botId: string,
): Proposal {
  const context = catalogContext(live);
  const eligible = context.roles.filter((r) => selected(message, context, r.id, botId));
  const role =
    resolvePlanRole(eligible, proposal.role) ?? (eligible.length === 1 ? eligible[0] : undefined);
  const skill = selected(message, context, role?.id ?? null, botId);
  if (parseSkillReference(message) && !skill) throw Error("请指定本次技能的有效岗位");
  if (!skill || !role || !context.tools.includes("skill_read")) return proposal;
  return {
    intent: proposal.intent,
    question: "",
    confidence: proposal.confidence,
    reason: "按当前岗位读取用户指定的技能版本",
    mode: "DIRECT",
    requestKind: "answer",
    role: role.id,
    skills: [{ id: skill.id, version: skill.version }],
    privateMethods: [],
    skillAction: undefined,
    capabilities: ["skill_read"],
  };
}
export async function readComposerSkill(request: AgentRunRequest, skill: Skill) {
  if (
    !request.executeTool ||
    !request.tools.some((t) => t.name === "skill_read") ||
    !skill.readName
  )
    return;
  const result = await request.executeTool(
    "skill_read",
    { skillId: "torchrole-" + skill.id + "-" + skill.version },
    request.runId + "/composer/" + skill.id,
  );
  if (
    !result ||
    typeof result !== "object" ||
    !("content" in result) ||
    typeof result.content !== "string" ||
    !("name" in result) ||
    result.name !== skill.readName
  )
    return;
  return result.content;
}
export async function directComposerSkill(
  request: AgentRunRequest,
  context: RouterContext,
  message: string,
  role: string | null,
) {
  const item = selected(message, catalogContext(context), role, request.botId);
  if (!item) {
    if (parseSkillReference(message)) throw Error("所选技能与当前任职不符");
    return [];
  }
  const text = await readComposerSkill(request, item);
  if (!text) throw Error("所选技能已停用或读取未获授权");
  return [text];
}
