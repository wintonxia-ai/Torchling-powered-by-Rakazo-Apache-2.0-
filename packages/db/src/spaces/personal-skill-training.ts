import { createHash } from "node:crypto";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";

type Reader = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;
type Scope = { spaceId: string; userId: string; botId: string; taskId: string; id: string };
/** The library preview and the Bot read exactly the same authoring instructions. */
export function skillEngineeringGuide(method: string) {
  return [
    "# 炬灵官方技能 · 技能开发与进化",
    "在对话中创建：根据用户的工作目标写明适用时机、输入、步骤、交付和检查条件。先查找可复用的现有技能；需要新建时，用 skill_create 保存可复用的正文。保留用户给出的岗位范围。",
    "在对话中维护：用 skill_read 读取原技能及 latestPractice。根据用户反馈修改原技能，用 skill_update 保存，保持原技能编号；用户明确要求派生时才另建。",
    "在对话中调试：将真实样例作为 practiceInput、可观察的验收条件作为 expectedOutput 一起提交。仅练习已有技能时，skill_update 只传技能名和这两个参数。queued 或 running 表示练习仍在进行。再次读取技能，向用户报告实际输出、与预期的差异，以及结果对应的正文版本。失败时说明失败情况。",
    "保存成功后告诉用户技能名及查看路径「能力中心 → 技能中心 → Bot 自训练」。人工确认与企业正式发布沿用原有流程。",
    method,
  ].join("\n\n");
}
export function isTrainingTool(name:string) {
  return name==="skill_read" || name==="skill_create" || name==="skill_update";
}
export type SkillPractice = { input: string; expected: string };
export function parseSkillPractice(input: unknown, expected: unknown): SkillPractice | undefined {
  if (input === undefined && expected === undefined) return;
  if (
    typeof input !== "string" ||
    typeof expected !== "string" ||
    !input.trim() ||
    !expected.trim() ||
    input.length > 4000 ||
    expected.length > 4000 ||
    (input + expected).includes("\0")
  )
    throw new ClientError("BAD_REQUEST", "请同时填写练习输入和预期结果，各不超过 4000 字");
  return { input: input.trim(), expected: expected.trim() };
}
export async function registerBotSkill(
  tx: Prisma.TransactionClient,
  org: string,
  run: Scope,
  skill: string,
) {
  return tx.$executeRaw`INSERT INTO torchling_governance.personal_skill_training(skill,org,uid,space,author_bot,author_run,roles)
    SELECT n.id,h.org,h.uid,h.space,b.id,${run.id},ARRAY(WITH effective AS (SELECT id FROM torchling_governance.skill_center_bot_roles(h.org,h.uid,h.space,b.id)), pinned AS (SELECT role_key FROM torchling_governance.task_role_bindings WHERE org=h.org AND uid=h.uid AND space=h.space AND bot=b.id AND task=${run.taskId})
     SELECT id FROM effective WHERE id=(SELECT role_key FROM pinned) OR (NOT EXISTS(SELECT 1 FROM pinned) AND (SELECT count(*) FROM effective)=1))
    FROM public.agent_skills n JOIN torchling_governance.private_skill_workspaces h ON h.space=n."spaceId" AND h.uid=n."userId"
    JOIN public.bots b ON b.id=${run.botId} AND b."userId"=h.uid AND b."spaceId"=h.space AND b."archivedAt" IS NULL
    WHERE n.id=${skill} AND n.source='user' AND n."organizationId" IS NULL AND h.org=${org} AND h.space=${run.spaceId} AND h.uid=${run.userId} ON CONFLICT DO NOTHING`;
}
export async function queueSkillPractice(
  db: Reader,
  org: string,
  scope: { userId: string; spaceId: string; botId: string },
  skill: string,
  practice: SkillPractice,
  id: string,
  expectedDigest?: string,
) {
  const caseId = createHash("sha256").update(JSON.stringify(practice)).digest("hex");
  const n =
    await db.$executeRaw`INSERT INTO torchling_governance.skill_case_runs(id,org,uid,space,bot,skill,version,digest,case_id,native_skill,practice_input,expected_output)
    SELECT ${id}::uuid,h.org,h.uid,h.space,b.id,n.id,encode(sha256(convert_to(n.content,'UTF8')),'hex'),encode(sha256(convert_to(n.content,'UTF8')),'hex'),${caseId},n.id,${practice.input},${practice.expected}
    FROM public.agent_skills n JOIN torchling_governance.private_skill_workspaces h ON h.uid=n."userId" AND h.space=n."spaceId"
    JOIN public.bots b ON b.id=${scope.botId} AND b."spaceId"=h.space AND b."userId"=h.uid AND b."archivedAt" IS NULL
    JOIN public.member m ON m."userId"=h.uid AND m."organizationId"=h.org
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    WHERE h.org=${org} AND h.uid=${scope.userId} AND h.space=${scope.spaceId} AND n.id=${skill} AND n.source='user' AND n."organizationId" IS NULL
    AND (${expectedDigest ?? null}::text IS NULL OR encode(sha256(convert_to(n.content,'UTF8')),'hex')=${expectedDigest ?? null})
    ON CONFLICT DO NOTHING`;
  if (!n) {
    const [same] = await db.$queryRaw<
      unknown[]
    >`SELECT 1 FROM torchling_governance.skill_case_runs WHERE id=${id}::uuid AND org=${org} AND uid=${scope.userId} AND space=${scope.spaceId} AND bot=${scope.botId} AND native_skill=${skill} AND case_id=${caseId}`;
    if (!same) throw new ClientError("CONFLICT", "技能已更新、Bot 不可用或同一练习已排队，请刷新");
  }
  return id;
}
export async function personalSkillGuidance(
  db: Reader,
  org: string,
  run: Scope,
  role: string | null,
) {
  const [home] = await db.$queryRaw<
    unknown[]
  >`SELECT 1 FROM torchling_governance.private_skill_workspaces h JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid AND b."archivedAt" IS NULL WHERE h.org=${org} AND h.uid=${run.userId} AND h.space=${run.spaceId} AND b.id=${run.botId}`;
  if (!home) return "";
  const names = role
    ? await db.$queryRaw<
        { name: string }[]
      >`SELECT n.name FROM torchling_governance.personal_skill_training t JOIN public.agent_skills n ON n.id=t.skill AND n."userId"=t.uid AND n."spaceId"=t.space AND n.source='user' AND n."organizationId" IS NULL WHERE t.org=${org} AND t.uid=${run.userId} AND t.space=${run.spaceId} AND ${role}=ANY(t.roles) ORDER BY n.name LIMIT 40`
    : [];
  return names.length ? "本次岗位推荐的自建技能：" + names.map((n) => n.name).join("、") : "";
}
