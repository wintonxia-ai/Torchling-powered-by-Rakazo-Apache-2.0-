import type { ArtifactStore } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, requestTeamWorkflow, startPrivateWorkflow } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";

import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { mountOrganizationWorkflows } from "../torchling-workflows/index.js";

const path = "/api/v1/torchling/workflow-runs";
const commands = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("bind_routine"),
    routine: z.string().min(1).max(200),
    draft: z.uuid(),
    revision: z.int().positive(),
  }),
  z.strictObject({ action: z.literal("unbind_routine"), routine: z.string().min(1).max(200) }),
  z.strictObject({
    action: z.literal("coordinate"),
    active: z.boolean(),
    revision: z.int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal("start"),
    id: z.uuid(),
    draft: z.uuid(),
    revision: z.int().positive(),
    businessTask: z.string().trim().min(1).max(180).optional(),
  }),
  z.strictObject({ action: z.enum(["pause", "resume", "cancel", "retry"]), id: z.uuid() }),
  z.strictObject({
    action: z.literal("replay"),
    id: z.uuid(),
    event: z.uuid(),
    reason: z.string().trim().min(1).max(1000),
  }),
  z.strictObject({
    action: z.literal("review"),
    id: z.uuid(),
    node: z.uuid(),
    attempt: z.int().positive(),
    approve: z.boolean(),
    reason: z.string().trim().min(1).max(1000),
  }),
]);
export function mountWorkflowRuns(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId?: string } | null>,
  artifacts?: ArtifactStore,
) {
  mountOrganizationWorkflows(app, db, origin, sessionFor, artifacts);
  app.use(path, requestBodyLimit(16000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const actor = session.actor;
    if (c.req.method === "POST" && c.req.header("origin") !== origin)
      return c.json({ error: "来源无效" }, 403);
    if (
      c.req.method === "POST" &&
      c.req.header("content-type")?.split(";")[0] !== "application/json"
    )
      return c.json({ error: "需要 JSON 请求" }, 415);
    const cmd =
      c.req.method === "POST" ? commands.safeParse(parseJson(await c.req.text())) : undefined;
    if (cmd && !cmd.success) return c.json({ error: "操作参数无效" }, 400);
    const op = cmd?.data;
    try {
      const body = await db.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor);
        if (!org) throw new ClientError("FORBIDDEN", "企业空间不可用");
        const uid = actor.userId,
          space = actor.spaceId;
        const [home] = await tx.$queryRaw<
          { bot: string | null }[]
        >`SELECT h.main_bot AS bot FROM torchling_governance.private_skill_workspaces h JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL WHERE h.org=${org} AND h.uid=${uid} AND h.space=${space} FOR SHARE OF s`;
        if (!home) throw new ClientError("FORBIDDEN", "请在私人工作台管理个人工作流");
        const [grant] = await tx.$queryRaw<
          { revision: number; active: boolean; bot: string }[]
        >`SELECT revision,active,bot FROM torchling_governance.workflow_coordinators WHERE org=${org} AND owner_id=${uid} AND space_id=${space}`;
        if (op?.action === "coordinate") {
          if (!home.bot) throw new ClientError("BAD_REQUEST", "请先指定私人主 Bot");
          const n =
            await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,active,revision)
            SELECT ${org},${uid},${space},${home.bot},${op.active},1 WHERE ${op.revision}::int=0 OR EXISTS(SELECT 1 FROM torchling_governance.workflow_coordinators WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND revision=${op.revision}::int)
            ON CONFLICT(org,owner_id,space_id) DO UPDATE SET bot=excluded.bot,active=excluded.active,revision=workflow_coordinators.revision+1,changed_at=now() WHERE workflow_coordinators.revision=${op.revision}::int`;
          if (!n) throw new ClientError("CONFLICT", "协调授权已更新，请刷新");
          return { ok: true };
        }
        if (op?.action === "unbind_routine") {
          await tx.$executeRaw`DELETE FROM torchling_governance.workflow_routine_links WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND routine=${op.routine}`;
          return { ok: true };
        }
        if (op?.action === "bind_routine" || op?.action === "start") {
          const pending = await requestTeamWorkflow(tx, org, actor, op);
          if (pending) return pending;
        }
        if (op?.action === "bind_routine") {
          await startPrivateWorkflow.intent.checkEntry({
            kind: "workflow",
            trigger: "12",
            phase: "confirm",
            org,
            actor: uid,
            space,
            tx,
            data: op,
          });
          const saved =
            await tx.$executeRaw`INSERT INTO torchling_governance.workflow_routine_links(org,owner_id,space_id,routine,draft,revision,grant_revision) SELECT g.org,g.owner_id,g.space_id,t.id,r.draft_id,r.revision,g.revision FROM torchling_governance.current_private_coordinators g JOIN public.routines t ON t."botId"=g.bot AND t."userId"=g.owner_id AND t."spaceId"=g.space_id AND t.active JOIN torchling_governance.workflow_releases r USING(org,owner_id,space_id) WHERE g.org=${org} AND g.owner_id=${uid} AND g.space_id=${space} AND t.id=${op.routine} AND r.draft_id=${op.draft}::uuid AND r.revision=${op.revision}::int ON CONFLICT DO NOTHING`;
          if (!saved)
            throw new ClientError(
              "CONFLICT",
              "请选择主 Bot 的有效例行任务，解除旧绑定后可重新设置",
            );
          return { ok: true };
        }
        if (op?.action === "start") return startPrivateWorkflow(tx, org, actor, op);
        const id = op?.id ?? c.req.query("id");
        if (!id) {
          const runs =
            await tx.$queryRaw`SELECT i.id,i.state,i.revision,r.definition->>'name' AS name FROM torchling_governance.workflow_instances i JOIN torchling_governance.workflow_releases r USING(org,owner_id,draft_id,revision) WHERE i.org=${org} AND i.owner_id=${uid} AND i.space_id=${space} ORDER BY i.created_at DESC LIMIT 50`;
          const routines =
            await tx.$queryRaw`SELECT t.id,t.name,l.draft,l.revision FROM public.routines t LEFT JOIN torchling_governance.workflow_routine_links l ON l.routine=t.id AND l.org=${org} AND l.owner_id=${uid} AND l.space_id=${space} WHERE t."userId"=${uid} AND t."spaceId"=${space} AND ((t."botId"=${home.bot} AND t.active) OR l.routine IS NOT NULL) ORDER BY t.name LIMIT 100`;
          const triggers =
            await tx.$queryRaw`SELECT native_run AS id,routine,instance,outcome,at FROM torchling_governance.workflow_routine_events WHERE org=${org} AND owner_id=${uid} AND space_id=${space} ORDER BY at DESC LIMIT 20`;
          const businessTasks =
            await tx.$queryRaw`SELECT business_task_id AS id,business_state AS state FROM torchling_governance.business_task_mirrors WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND version>0 ORDER BY business_task_id LIMIT 200`;
          return {
            businessTasks,
            routines,
            triggers,
            coordinator: !!home.bot && grant?.bot === home.bot && grant.active === true,
            revision: grant?.revision ?? 0,
            runs,
          };
        }
        if (!z.uuid().safeParse(id).success) throw new ClientError("BAD_REQUEST", "运行编号无效");
        const [run] = await tx.$queryRaw<
          { state: string; definition: unknown; revision: number }[]
        >`SELECT i.state,i.revision,r.definition FROM torchling_governance.workflow_instances i JOIN torchling_governance.workflow_releases r USING(org,owner_id,draft_id,revision) WHERE i.org=${org} AND i.owner_id=${uid} AND i.space_id=${space} AND i.id=${id}::uuid FOR UPDATE OF i`;
        if (!run) throw new ClientError("NOT_FOUND", "找不到该运行");
        if (!op) {
          const nodes =
            await tx.$queryRaw`SELECT n.node,n.state,n.attempt,n.reason,a.id AS artifact,a.label,a.body,a.sha256 FROM torchling_governance.workflow_node_runs n LEFT JOIN torchling_governance.workflow_artifacts a ON a.id=n.artifact WHERE n.instance=${id}::uuid`;
          const events =
            await tx.$queryRaw`SELECT sequence::text AS id,node,kind,note,created_at AS at FROM torchling_governance.workflow_events WHERE instance=${id}::uuid ORDER BY sequence DESC LIMIT 100`;
          const [business] = await tx.$queryRaw<
            unknown[]
          >`SELECT m.business_task_id AS id,m.business_state AS state,m.version FROM torchling_governance.workflow_instances i JOIN torchling_governance.business_task_mirrors m USING(org,owner_id,space_id,business_task_id) WHERE i.id=${id}::uuid`;
          const deliveries =
            await tx.$queryRaw`SELECT event_id AS id,version,disposition,tries FROM torchling_governance.sync_outbox WHERE instance=${id}::uuid ORDER BY version DESC LIMIT 30`;
          return { ...run, nodes, events, business, deliveries };
        }
        if (["resume", "retry", "review", "replay"].includes(op.action)) {
          const [allowed] = await tx.$queryRaw<
            unknown[]
          >`SELECT 1 FROM torchling_governance.workflow_instances i
            JOIN torchling_governance.current_private_coordinators g ON g.org=i.org AND g.owner_id=i.owner_id
              AND g.space_id=i.space_id AND g.bot=i.coordinator AND g.revision=i.grant_revision
            WHERE i.id=${id}::uuid FOR SHARE OF i`;
          if (!allowed) throw new ClientError("FORBIDDEN", "此流程的协调授权已失效");
        }
        if (op.action === "replay") {
          const n =
            await tx.$executeRaw`UPDATE torchling_governance.sync_outbox SET disposition='pending',tries=0,available_at=now(),lease=NULL WHERE instance=${id}::uuid AND event_id=${op.event}::uuid AND disposition='dead'`;
          if (!n) throw new ClientError("CONFLICT", "仅可重放待人工处理的事件");
          await tx.$executeRaw`INSERT INTO torchling_governance.sync_replays(event_id,actor,reason) VALUES(${op.event}::uuid,${uid},${op.reason})`;
          return { ok: true };
        }
        let state: string;
        if (op.action === "review" && run.state === "running") {
          const decision = op.approve ? "completed" : "failed";
          const count =
            await tx.$executeRaw`UPDATE torchling_governance.workflow_node_runs SET state=${decision},reason=${op.reason},updated_at=now() WHERE instance=${id}::uuid AND node=${op.node}::uuid AND state='waiting' AND attempt=${op.attempt}::int`;
          if (!count) throw new ClientError("CONFLICT", "节点已处理，请刷新");
          state = op.approve ? "running" : "failed";
        } else if (op.action === "pause" && run.state === "running") state = "paused";
        else if (op.action === "cancel" && ["running", "failed", "paused"].includes(run.state))
          state = "cancelled";
        else if (op.action === "resume" && run.state === "paused") state = "running";
        else if (op.action === "retry" && run.state === "failed") {
          const count =
            await tx.$executeRaw`UPDATE torchling_governance.workflow_node_runs SET state='pending',lease=NULL,expires_at=NULL WHERE instance=${id}::uuid AND state IN ('failed','running')`;
          if (!count) throw new ClientError("CONFLICT", "此运行需要重新授权并另行启动");
          state = "running";
        } else throw new ClientError("CONFLICT", "当前运行状态不允许该操作");
        await tx.$executeRaw`UPDATE torchling_governance.workflow_instances SET state=${state},updated_at=now() WHERE id=${id}::uuid`;
        await tx.$executeRaw`INSERT INTO torchling_governance.workflow_events(instance,node,kind,actor,note) VALUES(${id}::uuid,${op.action === "review" ? op.node : null}::uuid,${op.action === "review" ? (op.approve ? "review_accepted" : "review_rejected") : op.action},${uid},${op.action === "review" ? op.reason : ""})`;
        return { state };
      });
      if (body && "confirmation" in body) return c.json(body, 409);
      return c.json(body);
    } catch (e) {
      if (!(e instanceof ClientError)) throw e;
      return c.json(
        { error: e.message },
        e.kind === "NOT_FOUND"
          ? 404
          : e.kind === "CONFLICT"
            ? 409
            : e.kind === "FORBIDDEN"
              ? 403
              : 400,
      );
    }
  });
}
