import type { WorkflowDraft } from "@rakazo/contracts";
import { workflowMethodNames } from "@rakazo/contracts";
import type { Prisma } from "../database/client.js";

export async function availableWorkflowSkills(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  org: string,
  actor: { userId: string; spaceId: string },
  botId: string,
  roles: string[],
  names?: string[],
) {
  if (!roles.length) return [];
  return await tx.$queryRaw<{ role: string; skillId: string; name: string; digest: string }[]>`
      SELECT binding.role,s.id AS "skillId",s.name,encode(sha256(convert_to(s.content,'UTF8')),'hex') AS digest
      FROM torchling_governance.personal_skill_training t
      JOIN torchling_governance.private_skill_workspaces h USING(org,uid,space)
      JOIN public.bots b ON b.id=t.author_bot AND b."userId"=t.uid AND b."spaceId"=t.space AND b."archivedAt" IS NULL
      JOIN public.agent_skills s ON s.id=t.skill AND s."userId"=t.uid AND s."spaceId"=t.space AND s.source='user'
        AND s."organizationId" IS NULL AND NOT s."allSpaces"
      CROSS JOIN LATERAL unnest(t.roles) binding(role)
      WHERE t.org=${org} AND t.uid=${actor.userId} AND t.space=${actor.spaceId} AND t.author_bot=${botId}
        AND binding.role=ANY(${roles}::text[]) AND (${names === undefined} OR s.name=ANY(${names ?? []}::text[])) AND btrim(s.content)<>''
        AND EXISTS(SELECT 1 FROM torchling_governance.skill_center_bot_roles(t.org,t.uid,t.space,t.author_bot) r WHERE r.id=binding.role)
        AND NOT EXISTS(SELECT 1 FROM public.agent_skill_spaces x WHERE x."skillId"=s.id) ORDER BY s.name,s.id`;
}

// Persist only identifiers and content digests. A saved digest never substitutes for active permission.
export async function workflowSkillIssues(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  org: string,
  actor: { userId: string; spaceId: string },
  draft: WorkflowDraft,
  mode: "save" | "verify" | "preview",
) {
  const issues: string[] = [];
  for (const node of draft.nodes) {
    if (mode === "save") delete node.methodPins;
    if (node.kind !== "BOT_TASK") continue;
    const names = workflowMethodNames(node.input);
    if (!names.length) continue;
    if (!node.nodeTools?.includes("skill_read") || !node.assignmentRoleId || !node.botId) {
      issues.push("「" + node.name + "」的指定技能缺少读取工具或生效岗位");
      continue;
    }
    const role =
      node.assignmentRoleId === "ROLE-001" ? "personal-main" : "private/" + node.assignmentRoleId;
    const rows = await availableWorkflowSkills(tx, org, actor, node.botId, [role], names);
    const pins: NonNullable<typeof node.methodPins> = [];
    for (const name of names) {
      const matches = rows.filter((s) => s.name === name);
      if (matches.length !== 1) {
        issues.push(
          "「" +
            node.name +
            "」无法使用自训技能「" +
            name +
            "」，请核对名称、创建 Bot 和岗位绑定。",
        );
        continue;
      }
      const current = matches[0]!;
      pins.push({ name: current.name, skillId: current.skillId, digest: current.digest });
      if (mode !== "save" && (mode === "verify" || node.methodPins)) {
        const pin = node.methodPins?.find((s) => s.name === name);
        if (pin?.skillId !== current.skillId || pin.digest !== current.digest)
          issues.push(
            "「" +
              node.name +
              "」的技能「" +
              name +
              "」版本已变化或未锁定。请核对后重新保存草稿，发布新修订。",
          );
      }
    }
    if (mode === "save" && pins.length) node.methodPins = pins;
  }
  return issues;
}
