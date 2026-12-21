import { chatBoundaryOrder } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import { engineeringGrantIssue, engineeringTrialConfig } from "../../engineering-trial.js";
import { bindDelegatedTask, planDelegation } from "./delegation-plan.js";

export const engineeringCommand = "/工程联调 修复示例仓库 README";
export const openHandsRequest =
  /^(?:\/?(?:请)?(?:委派给?|交给|让)\s*)?OpenHands(?:\s*专用工程师)?\s*[:：，,]?\s*(.+)$/isu;

export async function delegateEngineering(
  db: PrismaClient,
  org: string,
  scope: { userId: string; spaceId: string; botId: string },
  source: { runId: string; threadId: string },
  task: string,
) {
  const allowedTask = /^(?:修复示例仓库\s*README(?:\.md)?(?:\s*(?:的)?BOM)?)[。！!]?$/iu.test(
    task.trim(),
  );
  const order = chatBoundaryOrder(task);
  const kind = order ? "add-boundary-test" : "fix-readme-bom";
  const cfg = engineeringTrialConfig(kind);
  const configured = cfg?.organization_id === org && cfg.user === scope.userId;
  const unavailable = !configured
    ? "当前账号尚无可用的 OpenHands 工程授权。"
    : cfg.task_kind === "add-boundary-test" && !order
      ? "此工程岗位支持空输入边界测试。请填写三行：空输入边界测试：目标、交付成果：内容、完成标准：条件。"
      : cfg.task_kind !== kind || (!allowedTask && !order)
        ? "当前 OpenHands 岗位和网关未授权这类工程任务。"
        : await engineeringGrantIssue(cfg, order ?? undefined);
  return db.$transaction(async (tx) => {
    const [legacy] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM torchling_governance.task_delegations
      WHERE org=${org} AND uid=${scope.userId} AND initiator=${scope.botId} AND parent_run=${source.runId}
        AND kind='openhands' AND plan_version IS NULL AND engineering_turn IS NOT NULL`;
    if (legacy) return "已提交过此工程委派。";
    if (!unavailable && cfg)
      await startPrivateWorkflow.intent.checkEntry({
        kind: "delegation",
        phase: "execute",
        trigger: "04",
        org,
        actor: scope.userId,
        space: scope.spaceId,
        fromBot: scope.botId,
        targetBot: cfg.bot_id,
        tx,
        data: { runId: source.runId, task },
      });
    const prepared = await planDelegation(
      tx,
      org,
      { ...scope, id: source.runId, threadId: source.threadId },
      {
        kind: "openhands",
        id: configured ? cfg.bot_id : "openhands",
        key: "openhands",
        task,
        engineeringKind: kind,
        unavailable,
      },
    );
    if ("error" in prepared) return prepared.error!;
    const plan = prepared.plan;
    if (plan.decision === "denied") return plan.decision_reason;
    if (prepared.replay) return "已提交过此工程委派。";
    if (!cfg) throw Error("工程网关配置不可用");
    const [dm] = await tx.$queryRaw<
      { id: string }[]
    >`INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES(${org},${plan.executor},${scope.userId}) ON CONFLICT(org,bot,member_id) DO UPDATE SET member_id=excluded.member_id RETURNING id`;
    const [turn] = await tx.$queryRaw<
      { seq: bigint }[]
    >`INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt,state,answer) VALUES(${dm!.id}::uuid,gen_random_uuid(),${task},'done','等待工程网关回执') RETURNING seq`;
    const target = {
      project_id: cfg.project_id,
      repository_ref: cfg.repository_ref,
      branch: cfg.branch,
    };
    await tx.$executeRaw`INSERT INTO torchling_governance.engineering_requests
      (request_id,conversation,turn_seq,org,bot,uid,target,work_order) VALUES(gen_random_uuid(),${dm!.id}::uuid,${turn!.seq},${org},${plan.executor},
      ${scope.userId},${JSON.stringify(target)}::jsonb,${order ? JSON.stringify(order) : null}::jsonb)`;
    await bindDelegatedTask(tx, plan, org, scope.userId, dm!.id + ":" + turn!.seq);
    await tx.$executeRaw`UPDATE torchling_governance.task_delegations SET engineering_turn=${turn!.seq} WHERE id=${plan.id}::uuid`;
    return "工程任务已排队，处理结果会回到本会话。";
  });
}
