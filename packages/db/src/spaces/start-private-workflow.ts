import { launchIssues, WorkflowDraftSchema } from "@rakazo/contracts";
import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import { ClientError } from "@rakazo/core";
import type { Prisma } from "../database/client.js";
import { checkEntry, mountIntent } from "../stage-a/intent/entry.js";
import { billingPorts } from "../stage-a/intent/quota.js";
import { persistReview } from "../stage-a/intent/review-store.js";
import { effectiveTaskRoles } from "./torchling-task-roles.js";
import { workflowSkillIssues } from "./workflow-skill-pins.js";

export async function requirePrivateNodes(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  org: string,
  nodes: readonly unknown[],
) {
  const [source] = await tx.$queryRaw<
    { blocked: boolean }[]
  >`SELECT torchling_governance.public_workflow_node(${org},${JSON.stringify(nodes)}::jsonb) AS blocked`;
  if (source?.blocked) throw new ClientError("FORBIDDEN", readOnlyNode);
}
async function startWorkflow(
  tx: Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">,
  org: string,
  actor: { userId: string; spaceId: string },
  op: { id: string; draft: string; revision: number; businessTask?: string; triggerId?: string },
) {
  const { userId: uid, spaceId: space } = actor;
  const [active] = await tx.$queryRaw<
    { bot: string; revision: number }[]
  >`SELECT bot,revision FROM torchling_governance.current_private_coordinators WHERE org=${org} AND owner_id=${uid} AND space_id=${space} FOR SHARE`;
  if (!active) throw new ClientError("FORBIDDEN", "主 Bot 尚未获得此工作台的协调授权");
  const [release] = await tx.$queryRaw<
    { definition: unknown }[]
  >`SELECT definition FROM torchling_governance.workflow_releases WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND draft_id=${op.draft}::uuid AND revision=${op.revision}::int`;
  if (!release) throw new ClientError("NOT_FOUND", "找不到已发布版本");
  const d = WorkflowDraftSchema.parse(release.definition),
    issues = launchIssues(d);
  await requirePrivateNodes(tx, org, d.nodes);
  await checkEntry({
    kind: "workflow",
    trigger: op.triggerId ? "12" : "09",
    phase: "execute",
    org,
    actor: uid,
    space,
    tx,
    version: String(op.revision),
    data: { op, definition: d },
  });
  issues.push(...(await workflowSkillIssues(tx, org, actor, d, "verify")));
  for (const n of d.nodes.filter((n) => n.kind === "BOT_TASK")) {
    const roles = await effectiveTaskRoles(tx, org, { ...actor, botId: n.botId });
    if (!roles.some((r) => r.id === n.assignmentRoleId)) issues.push(n.name + "的岗位已失效");
  }
  for (const node of d.nodes.filter((n) => n.kind === "ENGINEERING_TASK")) {
    const [eligible] =
      (await tx.$queryRaw`SELECT 1 FROM torchling_governance.workflow_node_engineering_roles
      WHERE org=${org} AND uid=${uid} AND home=${space} AND bot=${node.botId} AND role_key=${node.assignmentRoleId ?? ""} AND ${"gateway:" + (node.gatewayKind ?? "fix-readme-bom")}=ANY(task_capabilities)`) as unknown[];
    if (!eligible) issues.push(node.name + "的工程岗位已失效或不可访问");
  }
  if (issues.length) throw new ClientError("BAD_REQUEST", issues.join("；"));
  if (op.businessTask) {
    const [known] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM torchling_governance.business_task_mirrors WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND business_task_id=${op.businessTask} AND version>0`;
    if (!known) throw new ClientError("NOT_FOUND", "当前工作台找不到此业务任务");
  }
  const inserted =
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_instances(id,org,owner_id,space_id,draft_id,revision,coordinator,grant_revision,state,business_task_id)
            VALUES(${op.id}::uuid,${org},${uid},${space},${op.draft}::uuid,${op.revision}::int,${active.bot},${active.revision}::int,'running',${op.businessTask ?? null}) ON CONFLICT DO NOTHING`;
  if (inserted) {
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_node_runs(instance,node,state) SELECT ${op.id}::uuid,key::uuid,'pending' FROM unnest(${d.nodes.map((n) => n.id)}::text[]) AS items(key)`;
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_events(instance,kind,actor,note) VALUES(${op.id}::uuid,'started',${uid},${d.name})`;
  } else {
    const [same] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM torchling_governance.workflow_instances WHERE id=${op.id}::uuid AND org=${org} AND owner_id=${uid} AND space_id=${space} AND draft_id=${op.draft}::uuid AND revision=${op.revision}::int AND business_task_id IS NOT DISTINCT FROM ${op.businessTask ?? null}::text`;
    if (!same) throw new ClientError("CONFLICT", "启动请求有冲突");
  }
  return { id: op.id };
}

// Keep the existing package export stable while Stage A is assembled.
export const startPrivateWorkflow = Object.assign(startWorkflow, {
  intent: Object.freeze({ checkEntry, mountIntent, billingPorts, persistReview }),
});
