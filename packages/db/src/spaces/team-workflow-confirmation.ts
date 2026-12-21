import { randomUUID } from "node:crypto";
import { launchIssues, WorkflowDraftSchema } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { checkEntry } from "../stage-a/intent/entry.js";
import { storedMessageBlocks } from "../threads/message-blocks.js";
import { requirePrivateNodes, startPrivateWorkflow } from "./start-private-workflow.js";
import { effectiveTaskRoles } from "./torchling-task-roles.js";
import { workflowSkillIssues } from "./workflow-skill-pins.js";

type Tx = Prisma.TransactionClient;
type Actor = { spaceId: string; userId: string };
type Op = "publish" | "start" | "bind_routine";
type Choice = {
  action: Op;
  draft: string;
  revision: number;
  businessTask?: string;
  routine?: string;
  definition?: unknown;
};
const labels = { publish: "发布", start: "启动", bind_routine: "绑定例行任务" };
const command = (action: Op, id: string) => "确认" + labels[action] + "工作流 " + id;
const denied = "未执行。请在当前组织负责人会话中确认有效版本，改稿、授权变更或超时后需重新申请。";

async function current(tx: Tx, org: string, a: Actor) {
  const [team] = await tx.$queryRaw<{ leader: string; revision: number; name: string }[]>`
  SELECT leader,revision,name FROM torchling_governance.ai_organizations
  WHERE org=${org} AND owner_id=${a.userId} AND space_id=${a.spaceId} FOR SHARE`;
  if (!team) return null;
  const [g] = await tx.$queryRaw<{ revision: number; name: string }[]>`
  SELECT g.revision,b.name FROM torchling_governance.current_private_coordinators g
  JOIN public.bots b ON b.id=g.bot
  WHERE g.org=${org} AND g.owner_id=${a.userId} AND g.space_id=${a.spaceId} AND g.bot=${team.leader} FOR SHARE`;
  if (!g) throw new ClientError("FORBIDDEN", "本组织负责人没有有效的工作流协调授权。");
  return { ...team, grant: g.revision, leaderName: g.name };
}
type Snapshot = { definition: unknown; fingerprint: string; revision: number };
async function snapshot(tx: Tx, org: string, a: Actor, o: Choice) {
  const [row] =
    o.action === "publish"
      ? await tx.$queryRaw<Snapshot[]>`
  SELECT definition,revision,encode(sha256(convert_to(definition::text,'UTF8')),'hex') AS fingerprint
  FROM torchling_governance.workflow_draft_revisions WHERE org=${org} AND owner_id=${a.userId}
  AND space_id=${a.spaceId} AND draft_id=${o.draft}::uuid ORDER BY revision DESC LIMIT 1 FOR SHARE`
      : await tx.$queryRaw<Snapshot[]>`
  SELECT definition,revision,encode(sha256(convert_to(definition::text,'UTF8')),'hex') AS fingerprint
  FROM torchling_governance.workflow_releases WHERE org=${org} AND owner_id=${a.userId}
  AND space_id=${a.spaceId} AND draft_id=${o.draft}::uuid AND revision=${o.revision}::int FOR SHARE`;
  if (!row || row.revision !== o.revision)
    throw new ClientError("CONFLICT", "版本已变化或不存在，请重新选择。");
  return row;
}
export async function requestTeamWorkflow(tx: Tx, org: string, a: Actor, o: Choice) {
  const team = await current(tx, org, a);
  if (!team) return null;
  const row = await snapshot(tx, org, a, o);
  if (o.action === "publish") {
    const [same] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT ${JSON.stringify(row.definition)}::jsonb=${JSON.stringify(o.definition)}::jsonb AS ok`;
    if (!same?.ok) throw new ClientError("CONFLICT", "请先保存当前修改。");
  }
  const id = randomUUID();
  const d = WorkflowDraftSchema.parse(row.definition);
  await requirePrivateNodes(tx, org, d.nodes);
  const problems = await workflowSkillIssues(tx, org, a, d, "verify");
  if (problems.length) throw new ClientError("CONFLICT", problems.join("；"));
  await tx.$executeRaw`INSERT INTO torchling_governance.team_workflow_confirmations
 (id,org,owner_id,space_id,leader,grant_revision,charter_revision,operation,draft_id,revision,fingerprint,business_task,routine)
 VALUES(${id}::uuid,${org},${a.userId},${a.spaceId},${team.leader},${team.grant}::int,${team.revision}::int,
 ${o.action},${o.draft}::uuid,${o.revision}::int,${row.fingerprint},${o.businessTask ?? null},${o.routine ?? null})`;
  const text = command(o.action, id);
  const summary =
    team.name +
    " · " +
    labels[o.action] +
    "「" +
    d.name +
    "」修订 " +
    o.revision +
    (o.businessTask ? " · 业务任务 " + o.businessTask : "") +
    (o.routine ? " · 例行任务 " + o.routine : "");
  return {
    confirmation: { summary, leader: team.leaderName, command: text },
    error: summary + " 尚未执行。请在 15 分钟内向负责人「" + team.leaderName + "」发送 " + text,
  };
}

export async function confirmTeamWorkflow(
  db: PrismaClient,
  org: string,
  a: Actor & { botId: string; messageRef: string },
  thread: string,
  text: string,
) {
  const id = text.split(" ").at(-1)!;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return denied;
  try {
    return await db.$transaction(async (tx) => {
      const m = await tx.message.findFirst({
        where: {
          id: a.messageRef,
          threadId: thread,
          role: "user",
          authorUserId: a.userId,
          thread: {
            botId: a.botId,
            spaceId: a.spaceId,
            userId: a.userId,
            groupId: null,
            externalConversationId: null,
          },
        },
      });
      if (!m) return denied;
      const blocks = storedMessageBlocks(m);
      if (blocks.length !== 1 || blocks[0]?.kind !== "text" || blocks[0].text.trim() !== text)
        return denied;
      const team = await current(tx, org, a);
      if (!team || team.leader !== a.botId) return denied;
      const [r] = await tx.$queryRaw<
        {
          action: Op;
          draft: string;
          revision: number;
          fingerprint: string;
          businessTask: string | null;
          routine: string | null;
          approved_message: string | null;
        }[]
      >`
   SELECT operation AS action,draft_id AS draft,revision,fingerprint,business_task AS "businessTask",routine,approved_message
   FROM torchling_governance.team_workflow_confirmations
   WHERE id=${id}::uuid AND org=${org} AND owner_id=${a.userId} AND space_id=${a.spaceId}
   AND leader=${team.leader} AND grant_revision=${team.grant}::int AND charter_revision=${team.revision}::int
   AND date_trunc('milliseconds',created_at)<=${m.createdAt} AND expires_at>clock_timestamp() FOR UPDATE`;
      if (!r || text !== command(r.action, id)) return denied;
      if (r.approved_message) return "此确认已办理，未重复执行。";
      const op = {
        action: r.action,
        draft: r.draft,
        revision: r.revision,
        businessTask: r.businessTask ?? undefined,
      };
      const row = await snapshot(tx, org, a, op);
      if (row.fingerprint !== r.fingerprint) return denied;
      const d = WorkflowDraftSchema.parse(row.definition);
      await requirePrivateNodes(tx, org, d.nodes);
      if (r.action !== "start") {
        await checkEntry({
          kind: "workflow",
          trigger: r.action === "publish" ? "05" : "12",
          phase: "confirm",
          org,
          actor: a.userId,
          space: a.spaceId,
          tx,
          version: String(r.revision),
          data: { op, definition: d },
        });
        const problems = await workflowSkillIssues(tx, org, a, d, "verify");
        if (problems.length) throw new ClientError("CONFLICT", problems.join("；"));
      }
      if (r.action === "start") {
        await startPrivateWorkflow(tx, org, a, { ...op, id });
      } else if (r.action === "publish") {
        if (launchIssues(d).length) return denied;
        for (const n of d.nodes.filter((n) => n.kind === "BOT_TASK")) {
          if (
            !(await effectiveTaskRoles(tx, org, { ...a, botId: n.botId })).some(
              (v) => v.id === n.assignmentRoleId,
            )
          )
            return denied;
        }
        for (const n of d.nodes.filter((n) => n.kind === "ENGINEERING_TASK")) {
          const rows = await tx.$queryRaw<
            unknown[]
          >`SELECT 1 FROM torchling_governance.workflow_node_engineering_roles
        WHERE org=${org} AND uid=${a.userId} AND home=${a.spaceId} AND bot=${n.botId}
        AND role_key=${n.assignmentRoleId ?? ""} AND ${"gateway:" + (n.gatewayKind ?? "fix-readme-bom")}=ANY(task_capabilities)`;
          if (!rows.length) return denied;
        }
        await tx.$executeRaw`INSERT INTO torchling_governance.workflow_releases(org,owner_id,space_id,draft_id,revision,definition)
      VALUES(${org},${a.userId},${a.spaceId},${r.draft}::uuid,${r.revision}::int,${JSON.stringify(d)}::jsonb) ON CONFLICT DO NOTHING`;
      } else {
        const count =
          await tx.$executeRaw`INSERT INTO torchling_governance.workflow_routine_links(org,owner_id,space_id,routine,draft,revision,grant_revision)
      SELECT ${org},${a.userId},${a.spaceId},t.id,${r.draft}::uuid,${r.revision}::int,${team.grant}::int
      FROM public.routines t WHERE t.id=${r.routine} AND t."userId"=${a.userId} AND t."spaceId"=${a.spaceId}
      AND t."botId"=${team.leader} AND t.active ON CONFLICT DO NOTHING`;
        if (!count) return "例行任务不可用或已绑定，请核对后重试。";
      }
      await tx.$executeRaw`UPDATE torchling_governance.team_workflow_confirmations SET approved_message=${m.id},approved_at=clock_timestamp() WHERE id=${id}::uuid`;
      return (
        "已" +
        labels[r.action] +
        "「" +
        d.name +
        "」修订 " +
        r.revision +
        "。[查看版本与运行](/app/" +
        encodeURIComponent(team.leader) +
        "?workflows)"
      );
    });
  } catch (e) {
    if (e instanceof ClientError) return "未执行。" + e.message;
    throw e;
  }
}
