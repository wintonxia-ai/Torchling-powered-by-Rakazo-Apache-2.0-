import { createHash } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import { effectiveTaskRoles } from "@rakazo/db";
import { delegationGuidance } from "./routing-guide.js";

type Tx = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;
type Origin = { id: string; threadId: string; spaceId: string; userId: string; botId: string };
type Decision = {
  id: string;
  decision: "denied" | "admitted";
  decision_reason: string;
  executor: string;
  sent_message: string | null;
  engineering_turn: bigint | null;
  executor_space: string | null;
  role_key: string | null;
  role_name: string | null;
  task_digest: string;
  kind: string;
};
type Target = {
  id: string;
  kind: "bot" | "openhands";
  key: string;
  task: string;
  engineeringKind?: "fix-readme-bom" | "add-boundary-test";
  unavailable?: string;
};

// Called inside the delivery transaction. The parent run serializes duplicate calls.
// The native task and the return receipt attach to this same plan ID.
export async function planDelegation(tx: Tx, org: string, run: Origin, target: Target) {
  const [source] = await tx.$queryRaw<
    { task: string; message: string | null; main: boolean; ai_org_id: string | null }[]
  >`
    SELECT r."taskId" AS task,
      r."sourceMessageId" AS message,
      (h.main_bot=r."botId" OR team.ai_org_id IS NOT NULL) AS main,
      team.ai_org_id AS ai_org_id
    FROM public.runs r JOIN public.threads t ON t.id=r."threadId" AND t."spaceId"=r."spaceId" AND t."botId"=r."botId" AND t."userId"=r."userId"
    LEFT JOIN LATERAL (
      SELECT p.main_bot FROM torchling_governance.personal_workspaces p
       WHERE p.org=${org} AND p.uid=r."userId" AND p.space=r."spaceId" FOR SHARE OF p
    ) h ON true
    LEFT JOIN LATERAL (
      SELECT a.id AS ai_org_id,a.leader FROM torchling_governance.ai_organizations a
       JOIN torchling_governance.ai_org_members am ON am.ai_org=a.id AND am.bot=r."botId"
       WHERE ${target.kind}='bot' AND a.org=${org} AND a.owner_id=r."userId" AND a.space_id=r."spaceId" AND a.archived_at IS NULL AND a.paused_at IS NULL
    ) team ON true
    JOIN public.member m ON m."organizationId"=${org} AND m."userId"=r."userId" AND m.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=r."spaceId" AND s."organizationId"=${org} AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    JOIN public.bots b ON b.id=r."botId" AND b."archivedAt" IS NULL AND b."spaceId"=r."spaceId" AND b."userId"=r."userId"
    WHERE r.id=${run.id} AND r."botId"=${run.botId} AND r."userId"=${run.userId} AND r."spaceId"=${run.spaceId}
      AND r."threadId"=${run.threadId} AND r.status='running' AND (h.main_bot IS NOT NULL OR team.ai_org_id IS NOT NULL)
    FOR UPDATE OF r FOR SHARE OF m,u,b,s`;
  if (!source) return { error: "当前运行没有私人工作台派工权限。" } as const;
  const digest = createHash("sha256").update(target.task).digest("hex");
  const [prior] = await tx.$queryRaw<Decision[]>`SELECT * FROM torchling_governance.task_delegations
    WHERE org=${org} AND parent_run=${run.id} AND dispatch_key=${target.key}`;
  if (prior) {
    if (prior.executor !== target.id || prior.task_digest !== digest || prior.kind !== target.kind)
      return { error: "重复派工的目标或任务已改变。" } as const;
    if (prior.decision === "denied" || prior.sent_message || prior.engineering_turn !== null)
      return { plan: prior, replay: true } as const;
  }
  const [executor] = source.ai_org_id
    ? await tx.$queryRaw<{ space: string }[]>`SELECT b."spaceId" AS space FROM public.bots b
        JOIN torchling_governance.ai_org_members tm ON tm.ai_org=${source.ai_org_id} AND tm.bot=b.id
        JOIN torchling_governance.ai_organizations o ON o.id=tm.ai_org AND o.org=${org}
          AND o.space_id=b."spaceId" AND o.owner_id=b."userId" AND o.archived_at IS NULL AND o.paused_at IS NULL
        WHERE b.id=${target.id} AND b.id<>${run.botId} AND b."archivedAt" IS NULL
        AND ${target.kind}='bot' AND b."spaceId"=${run.spaceId} AND b."userId"=${run.userId}
        AND torchling_governance.bot_access_workspace(${org},${run.userId},b.id,b."spaceId") IS NOT NULL FOR SHARE OF b`
    : await tx.$queryRaw<{ space: string }[]>`SELECT b."spaceId" AS space FROM public.bots b
        WHERE b.id=${target.id} AND b.id<>${run.botId} AND b."archivedAt" IS NULL
        AND ((${target.kind}='bot' AND b."spaceId"=${run.spaceId} AND b."userId"=${run.userId})
          OR (${target.kind}='openhands' AND EXISTS(SELECT 1 FROM torchling_governance.public_bot_catalog p WHERE p.org=${org} AND p.bot=b.id AND p.space=b."spaceId")))
        AND torchling_governance.bot_access_workspace(${org},${run.userId},b.id,b."spaceId") IS NOT NULL FOR SHARE OF b`;
  const effective =
    executor && source.main
      ? await effectiveTaskRoles(tx, org, { ...run, spaceId: executor.space, botId: target.id })
      : [];
  const eligibleEngineering =
    target.kind === "openhands" && effective.length
      ? await tx.$queryRaw<
          { role_key: string }[]
        >`SELECT role_key FROM torchling_governance.workflow_engineering_roles WHERE org=${org} AND uid=${run.userId} AND home=${run.spaceId} AND bot=${target.id} AND ${"gateway:" + (target.engineeringKind ?? "fix-readme-bom")}=ANY(task_capabilities)`
      : [];
  const roles =
    target.kind === "openhands"
      ? effective.filter((r) => eligibleEngineering.some((e) => e.role_key === r.key))
      : effective;
  const candidates =
    roles.length > 1
      ? roles.filter(
          (r) => target.task.includes(r.name) || target.task.split(/[^\w/-]+/).includes(r.id),
        )
      : roles;
  const role = candidates.length === 1 ? candidates[0] : undefined;
  const denial =
    prior && prior.role_key !== role?.key
      ? "派工准备期间执行岗位已变更。"
      : !source.main
        ? delegationGuidance
        : target.unavailable ||
          (!executor
            ? "执行者不可访问。"
            : !roles.length
              ? "执行 Bot 尚无有效任职。"
              : !role
                ? "请指定本次执行岗位。可选岗位：" + roles.map((r) => r.name).join("、")
                : null);
  const decision = denial ? "denied" : "admitted";
  const reason =
    denial ??
    (target.kind === "openhands"
      ? "派工身份、工程目标与执行岗位校验通过，长期 Grant 由网关核验。"
      : source.ai_org_id
        ? "AI 组织成员身份、同空间成员与执行岗位校验通过。"
        : "主 Bot 身份、私人空间、执行者和岗位校验通过。");
  if (prior) {
    if (!denial) return { plan: prior, replay: false } as const;
    const [updated] = await tx.$queryRaw<
      Decision[]
    >`UPDATE torchling_governance.task_delegations SET decision='denied',decision_reason=${reason}
      WHERE id=${prior.id}::uuid RETURNING *`;
    if (!updated) throw Error("无法保存派工拒绝记录");
    return { plan: updated, replay: false } as const;
  }
  const [plan] = await tx.$queryRaw<Decision[]>`INSERT INTO torchling_governance.task_delegations
    (org,uid,space,initiator,thread,parent_run,source_message,executor,kind,plan_version,dispatch_key,task_digest,origin_task,executor_space,role_key,role_name,decision,decision_reason)
    VALUES(${org},${run.userId},${run.spaceId},${run.botId},${run.threadId},${run.id},${source.message},${target.id},${target.kind},
      1,${target.key},${digest},${source.task},${executor?.space ?? null},${role?.key ?? null},${role?.name ?? null},${decision},${reason})
    RETURNING *`;
  if (!plan) throw Error("缺少派工计划");
  return { plan, replay: false } as const;
}

export async function bindDelegatedTask(
  tx: Tx,
  plan: Decision,
  org: string,
  uid: string,
  task: string,
) {
  if (plan.decision !== "admitted" || !plan.role_key || !plan.executor_space)
    throw Error("缺少有效的派工岗位");
  await tx.$executeRaw`INSERT INTO torchling_governance.task_role_bindings(org,uid,space,bot,task,role_key,role_name)
    VALUES(${org},${uid},${plan.executor_space},${plan.executor},${task},${plan.role_key},${plan.role_name})`;
}
