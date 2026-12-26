import { isProjectTool, projectTaskReply, projectTools, projectTurn } from "@rakazo/adapters";
import type { ProjectRequest } from "@rakazo/adapters/stage-a";
import {
  projectInputs,
  projectInvalid,
  projectNotReady,
  projectPath,
  readProjectRequest,
  redactProjectResult,
} from "@rakazo/adapters/stage-a";
import { quickInput } from "@rakazo/contracts/stage-a";
import type { Pool, PrismaClient } from "@rakazo/db";
import { contentEncryptionOf, projectChatAccessSql, runAsTenant } from "@rakazo/db";
import { getLogger, withoutLogContext } from "@rakazo/logging";
import type { Hono } from "hono";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { WaveError } from "../../torchling/wave5/group-intake-bridge.js";
import { wavePool, workTransaction } from "../../torchling/wave5/pool-role.js";
import { overviewQuery, workOverview } from "../../torchling/wave5/work-overview.js";
import type { SupervisionStorageScope } from "../torchling-workbench/supervision-storage.js";
import { createSupervisionStorageExecutor } from "../torchling-workbench/supervision-storage.js";
import { authorizeReadOnly } from "./access.js";
import type { Context } from "./model.js";
import { check, hash, parse, WorkError } from "./model.js";
import { people, quickCreate } from "./quick-work.js";

type Service = Omit<ProjectRequest, "at">;
type Supervision = Omit<Service, "channel" | "holder" | "fence"> & {
  channel: "supervision";
  sessionId: string;
};
type Call = Service | Supervision;
function mutationId({ scope, channel, turnId, toolCallId }: Call) {
  const s = hash(scope.orgId, scope.spaceId, channel, turnId, toolCallId);
  return [
    s.slice(0, 8),
    s.slice(8, 12),
    `4${s.slice(13, 16)}`,
    `a${s.slice(17, 20)}`,
    s.slice(20, 32),
  ].join("-");
}

type Stage =
  | "signature"
  | "member-lock"
  | "turn"
  | "session"
  | "disk-resolve"
  | "disk-scope"
  | "disk-recheck"
  | "disk-list"
  | "disk-read"
  | "task-list"
  | "task-create"
  | "audience-recheck"
  | "commit";
type Mark = (stage: Stage) => void;

function refused(reason: Stage) {
  withoutLogContext(() => getLogger().warn("project.tool.refused", { reason }));
}

async function checkAudience(ctx: Context, x: Call, lock: boolean) {
  // Locking workspace_requests would apply its applicant-only UPDATE policy.
  // removeMember takes FOR UPDATE on the same space_members row before revocation.
  const locks = lock ? " FOR SHARE OF b,s,m,u,sm" : "";
  const result = await ctx.tx.query(`${projectChatAccessSql} AND s.id=$4${locks}`, [
    ctx.org,
    x.scope.botId,
    ctx.userId,
    ctx.spaceId,
  ]);
  check(result.rowCount === 1, 403);
}

async function lockCaller(ctx: Context, x: Call, mark: Mark) {
  const { org, userId, spaceId, tx } = ctx;
  const { botId, threadId } = x.scope;
  await checkAudience(ctx, x, true);
  mark("turn");
  if (x.channel === "supervision") {
    // Re-evaluate the caller's live assignment and encrypted turn using the HTTP session.
    const live = await tx.query(
      `SELECT 1 FROM torchling_governance.workbench_conversation($1,$2,$3,'history') h(data)
 WHERE data->>'botId'=$4 AND data->>'spaceId'=$5 AND EXISTS (
 SELECT FROM jsonb_array_elements(data->'turns') t WHERE t->>'state'='running' AND 'workbench:'||(t->>'id')=$6)`,
      [org, x.sessionId, x.messageRef, botId, spaceId, x.turnId],
    );
    check(live.rowCount === 1, 403);
    return x.sessionId;
  }
  // Keep all three locks through the work operation or the complete disk read.
  const live = await tx.query(
    `SELECT 1 FROM torchling_governance.a_turn_control c
 JOIN torchling_governance.bot_dm d ON d.org=c.org AND d.bot=$4 AND d.member_id=c.sender_id AND d.id::text=c.conversation_id
 JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id AND t.seq::text=c.message_id AND t.state='pending'
 WHERE c.org=$1 AND c.space_id=$2 AND c.sender_id=$3 AND c.channel='service'
 AND c.conversation_id=$5 AND c.message_id=$6 AND c.turn_id=$7 AND c.run_ref=$8
 AND c.access_epoch::text=$9 AND c.stop_state='active' AND c.disposition_id IS NULL
 AND c.root_turn=c.turn_id AND c.started_at IS NOT NULL FOR SHARE OF c,d,t`,
    [org, spaceId, userId, botId, threadId, x.messageRef, x.turnId, x.holder, x.fence],
  );
  check(live.rowCount === 1, 403);
  mark("session");
  const {
    rows: [session],
  } = await tx.query<{ id: string }>(
    `SELECT s.id FROM public.session s
 JOIN torchling_governance.bot_dm_turn t ON t.conversation=$3 AND t.seq=$4 AND t.state='pending'
 WHERE s."userId"=$2 AND s."createdAt" <= t.created_at
 AND s."expiresAt" > timezone('UTC', clock_timestamp())
 AND (s."activeOrganizationId" IS NULL OR s."activeOrganizationId"=$1)
 ORDER BY s."updatedAt" DESC, s.id DESC LIMIT 1 FOR SHARE OF s`,
    [org, userId, threadId, x.messageRef],
  );
  check(session?.id, 403);
  return session.id;
}

async function perform(prisma: PrismaClient, ctx: Context, x: Call, mark: Mark) {
  const { scope, name, args, toolCallId } = x;
  check(isProjectTool(name) && toolCallId.trim(), 403);
  const sessionId = await lockCaller(ctx, x, mark);
  if (name === "space_list" || name === "space_read") {
    mark("disk-resolve");
    const storage = await createSupervisionStorageExecutor({
      mark,
      prisma,
      org: ctx.org,
      sessionId,
      scope,
    });
    check(storage, 403);
    const result = await storage.executeTool(name, args, toolCallId);
    check(result && typeof result === "object", 403);
    if ("error" in result)
      throw new WorkError("status" in result && result.status === 400 ? 400 : 403);
    return { ...result, ok: true };
  }
  if (name === "torchling_project_task_list") {
    mark("task-list");
    const q = parse(projectInputs[name], args);
    const page = await workOverview(
      Object.assign(ctx, { sessionId }),
      parse(overviewQuery, {
        lockedSpaceId: ctx.spaceId,
        state: q.status,
        q: q.keyword,
        limit: q.limit,
      }),
    );
    check(!page.spaceRevoked && page.items.every((i) => i.spaceId === ctx.spaceId), 403);
    return {
      ok: true,
      items: page.items.map((i) => ({
        id: i.workId,
        spaceId: i.spaceId,
        title: i.title,
        status: i.businessState,
        dueAt: "dueAt" in i ? i.dueAt : i.dueLocalDate,
      })),
      hasMore: !!page.nextCursor,
    };
  }
  mark("task-create");
  const { assigneeName, ...fields } = parse(projectInputs[name], args);
  let assigneeId = ctx.userId;
  if (assigneeName) {
    const matches = (await people(ctx)).filter((p) => p.name === assigneeName);
    check(matches.length === 1 && matches[0], 400);
    assigneeId = matches[0].id;
  }
  const input = parse(quickInput, {
    ...fields,
    spaceId: ctx.spaceId,
    requestId: mutationId(x),
    assigneeId,
    reviewerId: ctx.userId,
  });
  // A second signed call cannot evade the per-turn budget by changing the
  // model call ID. This claim commits or rolls back with quick_work.
  const stream = `project-task-create:${x.channel}:${x.turnId}`;
  const claim = [ctx.org, ctx.spaceId, stream, ctx.userId, input.requestId];
  const created = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_event
      (org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,recipient_ref)
     VALUES($1,$2,$3,1,gen_random_uuid(),$5,'project-task-create',$4,$5,$6,$4)
     ON CONFLICT DO NOTHING`,
    [...claim, hash(input)],
  );
  if (!created.rowCount) {
    const replay = await ctx.tx.query(
      `SELECT 1 FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3
      AND actor=$4 AND recipient_ref=$4 AND operation_id=$5 AND kind='project-task-create' AND seq=1`,
      claim,
    );
    check(replay.rowCount === 1, 409);
  }
  return quickCreate(ctx, { ...input, botId: null });
}

async function executeProject(pool: Pool, prisma: PrismaClient, x: Call) {
  let stage: Stage = "member-lock";
  try {
    check(wavePool(pool), 403);
    const { orgId: org, userId, spaceId } = x.scope;
    const value = await runAsTenant(x.scope, () =>
      workTransaction(pool, async (tx) => {
        const ctx = await authorizeReadOnly(
          tx,
          { org, userId, spaceId },
          contentEncryptionOf(prisma)?.ring,
        );
        const result = await perform(prisma, ctx, x, (step) => {
          stage = step;
        });
        // READ COMMITTED gives this last check a fresh snapshot even for task lists.
        stage = "audience-recheck";
        await checkAudience(ctx, x, false);
        stage = "commit";
        return result;
      }),
    );
    return { status: 200 as const, data: redactProjectResult(value) as object };
  } catch (e) {
    refused(stage);
    const status =
      e instanceof WorkError || e instanceof WaveError
        ? e.status
        : e instanceof Error &&
            "code" in e &&
            (e.code === "42501" || (stage === "member-lock" && e.code === "55P03"))
          ? 403
          : 503;
    if (status === 400 || status === 422) return { status: 400 as const, data: projectInvalid };
    if (status === 403)
      return { status: 403 as const, data: { error: "项目权限、会话或本轮授权已失效。" } };
    if (status === 409)
      return { status: 409 as const, data: { error: "请求冲突，请先核对项目任务列表。" } };
    return { status: 503 as const, data: projectNotReady };
  }
}

export async function supervisionProject(
  pool: Pool,
  prisma: PrismaClient,
  org: string,
  actor: SupervisionStorageScope,
  sessionId: string,
  assignment: string,
  runId: string,
  changed?: (spaceId: string) => void,
) {
  if (!wavePool(pool)) return;
  const scope = { ...actor, channel: "supervision" as const, orgId: org, threadId: runId };
  const project = await runAsTenant(scope, () =>
    pool.query(`${projectChatAccessSql} AND s.id=$4`, [
      org,
      actor.botId,
      actor.userId,
      actor.spaceId,
    ]),
  );
  if (project.rowCount !== 1) return;
  const receipt = projectTaskReply(scope.spaceId);
  return {
    receipt,
    tools: [...projectTools],
    executeTool: projectTurn(async (name, args, toolCallId) => {
      const { status, data } = await executeProject(pool, prisma, {
        scope,
        channel: "supervision",
        sessionId,
        runId,
        turnId: runId,
        messageRef: assignment,
        name,
        args,
        toolCallId,
      });
      if (status === 200 && name === "torchling_project_task_create") changed?.(scope.spaceId);
      return status === 200 ? data : { ...data, status };
    }, receipt),
  };
}

export function mountProjectTools(
  app: Hono,
  org: string,
  pool: Pool,
  prisma: PrismaClient,
  changed?: (spaceId: string) => void,
) {
  app.post(projectPath, requestBodyLimit(64 * 1024), async (c) => {
    c.header("Cache-Control", "private, no-store");
    const denied = () => {
      refused("signature");
      return c.json({ error: "项目工具请求未获授权。" }, 403);
    };
    if (
      ["cookie", "authorization", "x-api-key", "api-key", "x-rakazo-api-key"].some(
        (h) => c.req.header(h) !== undefined,
      )
    )
      return denied();
    let x: ProjectRequest | undefined;
    try {
      x = readProjectRequest(await c.req.text(), c.req.header("X-Torchling-Signature"));
    } catch {
      return denied();
    }
    if (!x || x.scope.orgId !== org) return denied();
    const { status, data } = await executeProject(pool, prisma, x);
    if (status === 200 && x.name === "torchling_project_task_create") changed?.(x.scope.spaceId);
    return c.json(data, status);
  });
}
