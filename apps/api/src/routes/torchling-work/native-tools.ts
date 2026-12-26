import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { NativeRequest } from "@rakazo/adapters/stage-a";
import { nativeInputs, nativePath, privateMain, readNativeRequest } from "@rakazo/adapters/stage-a";
import { redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { quickInput } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import { resolveEncryptionKey } from "@rakazo/core/node/secrets-guard";
import { checkSnapshot } from "@rakazo/core/node/stage-a-boot";
import type { Pool, PrismaClient } from "@rakazo/db";
import { readJsonColumn, runAsTenant } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { createPhaseOneBind } from "../../torchling/stage-a-composition/registry.js";
import { WaveError } from "../../torchling/wave5/group-intake-bridge.js";
import { instant, listEvents, saveEvent } from "../../torchling/wave5/native-events.js";
import type { WorkTransactionMode } from "../../torchling/wave5/pool-role.js";
import { wave5ScheduleHosts } from "../../torchling/wave5/routes-p1.js";
import { overviewQuery, workOverview } from "../../torchling/wave5/work-overview.js";
import { createNativeGoal, goalsOverview, updateNativeGoal } from "../torchling-goals/index.js";
import { personalMail } from "../torchlink/personal-mail.js";
import type { Context, Identity } from "./model.js";
import { check, hash, parse, WorkError } from "./model.js";
import { changeQuick, quickCreate, ReviewRequired, updateQuick } from "./quick-work.js";

type Transaction = (
  identity: Identity,
  operation: (ctx: Context) => Promise<unknown>,
  mode: WorkTransactionMode,
) => Promise<unknown>;

async function authorizeRun(prisma: PrismaClient, x: NativeRequest) {
  const { scope, name, runId, effectId, fence } = x;
  const { userId, botId, spaceId, threadId } = scope;
  check(await privateMain(prisma, scope), 403);
  const run = await prisma.run.findFirst({
    where: {
      id: runId,
      userId,
      spaceId,
      botId,
      threadId,
      status: "running",
      leaseFence: fence,
      leaseExpiresAt: { gt: new Date() },
      trigger: { in: ["user", "follow_up"] },
      delegatedFromRunId: null,
      bot: { userId, spaceId, archivedAt: null, parentBotId: null, spawnKey: null },
      thread: {
        userId,
        spaceId,
        botId,
        groupId: null,
        externalConversationId: null,
        helperBotId: null,
      },
    },
    select: { bot: { select: { disabledBuiltinTools: true } } },
  });
  check(run && !run.bot.disabledBuiltinTools.includes(name), 403);
  if (!effectId) return;
  const effect = await prisma.externalEffect.findFirst({
    where: { id: effectId, runId, spaceId, kind: name, status: "executing" },
    select: { request: true },
  });
  check(
    effect &&
      isDeepStrictEqual(
        x.args,
        readJsonColumn(
          z.record(z.string(), z.unknown()),
          effect.request,
          { table: "ExternalEffect", column: "request", id: effectId },
          "reject",
        ),
      ),
    403,
  );
}

function mutationId(x: NativeRequest) {
  check(x.effectId, 403);
  const s = hash("native-tool", x.runId, x.name, x.effectId);
  return [
    s.slice(0, 8),
    s.slice(8, 12),
    "4" + s.slice(13, 16),
    "a" + s.slice(17, 20),
    s.slice(20, 32),
  ].join("-");
}

async function workTool(ctx: Context, x: NativeRequest) {
  const { name, args } = x;
  switch (name) {
    case "torchling_task_list": {
      const q = parse(nativeInputs[name], args);
      const page = await workOverview(
        ctx,
        parse(overviewQuery, {
          state: q.status,
          q: q.keyword,
          lockedSpaceId: q.spaceId,
          botId: q.botId,
          includeParked: q.includeParked,
          limit: q.limit,
        }),
      );
      check(!page.spaceRevoked, 403);
      return {
        ok: true,
        items: page.items.map((item) => ({
          id: item.workId,
          spaceId: item.spaceId,
          title: redactOutput(item.title),
          status: item.businessState,
          dueAt: "dueAt" in item ? item.dueAt : item.dueLocalDate,
          ...("quick" in item
            ? {
                statusNote: redactOutput(item.statusNote),
                parked: item.parked,
                followupRoutineId: item.followupRoutineId,
                isPersonalLightweight: item.isPersonalLightweight,
              }
            : {}),
        })),
        hasMore: !!page.nextCursor,
      };
    }
    case "torchling_task_create": {
      const input = parse(nativeInputs[name], args);
      // quickCreate checks active owner/member status and writes with the target space's RLS binding.
      return quickCreate(
        ctx,
        parse(quickInput, {
          ...input,
          requestId: mutationId(x),
          botId: ctx.spaceId === x.scope.spaceId ? x.scope.botId : undefined,
          assigneeId: ctx.userId,
          reviewerId: ctx.userId,
        }),
      );
    }
    case "torchling_task_update": {
      const { workId, ...fields } = parse(nativeInputs[name], args);
      return updateQuick(ctx, workId, fields);
    }
    case "torchling_task_complete": {
      const input = parse(nativeInputs[name], args);
      return changeQuick(ctx, input.workId, "complete", input.summaryNote);
    }
    case "torchling_goal_list": {
      const query = parse(nativeInputs[name], args);
      const { goals } = await goalsOverview(ctx, query.spaceId);
      const keyword = query.keyword?.normalize("NFKC").toLowerCase();
      const selected = goals.filter(
        (goal) =>
          (!query.status || goal.status === query.status) &&
          (!keyword ||
            [goal.title, goal.vision, goal.metric, goal.progressNote].some((s) =>
              s?.normalize("NFKC").toLowerCase().includes(keyword),
            )),
      );
      return {
        ok: true,
        hasMore: selected.length > query.limit,
        items: selected.slice(0, query.limit).map((goal) => ({
          goalId: goal.id,
          spaceId: goal.spaceId,
          revision: goal.revision,
          status: goal.status,
          cadence: goal.cadence,
          title: redactOutput(goal.title),
          outcomeSummary: redactOutput(goal.vision),
          keyMetric: redactOutput(goal.metric),
          progressNote: goal.progressNote ? redactOutput(goal.progressNote) : null,
          completed: goal.completed,
          total: goal.total,
          isOwner: goal.isOwner,
        })),
      };
    }
    case "torchling_goal_create":
      return createNativeGoal(ctx, mutationId(x), parse(nativeInputs[name], args));
    case "torchling_goal_update":
      return updateNativeGoal(ctx, mutationId(x), parse(nativeInputs[name], args));
    case "torchling_schedule_list": {
      const q = parse(nativeInputs[name], args);
      const date = (s: string) => instant(s.length === 10 ? s + "T00:00" : s, q.timeZone);
      const from = q.from ? date(q.from) : new Date().toISOString();
      const to = q.to ? date(q.to) : new Date(Date.parse(from) + 7 * 86400000).toISOString();
      check(from < to, 400);
      const { events } = await listEvents(ctx, { from, to });
      const own = events.filter((e) => e.own);
      return {
        ok: true,
        from,
        to,
        hasMore: own.length > 100,
        events: own.slice(0, 100).map((e) => ({
          id: e.id,
          title: redactOutput(e.title),
          startAt: e.startAt,
          endAt: e.endAt,
          timeZone: e.timeZone,
          allDay: e.allDay,
          ...(e.tainted ? { source: "external_mail", tainted: true } : {}),
        })),
      };
    }
    case "torchling_schedule_create": {
      const { title, startAt, endAt, timeZone, location, notes } = parse(nativeInputs[name], args);
      const saved = await saveEvent(ctx, {
        requestId: mutationId(x),
        title,
        startAt,
        endAt,
        timeZone,
        allDay: false,
        notes: [location && "地点：" + location, notes].filter(Boolean).join("\n"),
      });
      const event = saved.event;
      check(event.own, 403);
      return {
        ok: true,
        id: event.id,
        startAt: event.startAt,
        endAt: event.endAt,
        timeZone: event.timeZone,
        replayed: saved.replayed,
      };
    }
    default:
      throw new WorkError(403);
  }
}

export function mountNativeTools(
  app: Hono,
  org: string,
  prisma: PrismaClient,
  transact: Transaction,
  changed?: (spaceId: string) => void,
  pool?: Pool,
  seal?: Transaction,
) {
  // The signed worker request has no browser cookie. Bind only the verified
  // organization's deployment policy and an active session of the same owner.
  const configured = !!process.env.STAGE_A_BOOT_PLAN || existsSync("stage-a-boot.json");
  const boot = configured ? checkSnapshot("api") : undefined;
  const bind =
    boot && pool
      ? createPhaseOneBind(pool, new AbortController().signal, resolveEncryptionKey(boot.env), {
          boot,
          policies: boot.policies,
        })?.bind
      : undefined;
  app.post(nativePath, requestBodyLimit(64 * 1024), async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const x = readNativeRequest(await c.req.text(), c.req.header("X-Torchling-Signature"));
      check(x && x.scope.orgId === org, 403);
      const { userId } = x.scope;
      const result = await runAsTenant(x.scope, async () => {
        await authorizeRun(prisma, x);
        if (x.name === "torchling_mail_list" || x.name === "torchling_mail_draft") {
          return personalMail(prisma, x, x.effectId ? mutationId(x) : undefined, c.req.raw.signal);
        }
        if (x.name === "torchling_schedule_create" || x.name === "torchling_schedule_list")
          check(wave5ScheduleHosts.has(app), 403);
        const read = x.name.endsWith("_list");
        const target =
          !read && "spaceId" in x.args
            ? parse(quickInput.shape.spaceId, x.args.spaceId)
            : undefined;
        const spaceId = target ?? x.scope.spaceId;
        const actor = { org, userId, spaceId };
        const completion = x.name === "torchling_goal_update" && x.args.status === "achieved";
        const execute = completion ? seal : transact;
        check(execute, 403);
        const page = await runAsTenant(actor, () =>
          execute(
            actor,
            async (ctx) => {
              if (
                x.name !== "torchling_goal_create" &&
                (x.name !== "torchling_goal_update" || completion)
              )
                return workTool(ctx, x);
              if (!configured) return workTool(ctx, x);
              check(bind, 403);
              const {
                rows: [session],
              } = await ctx.tx.query<{ id: string }>(
                `SELECT id FROM public.session WHERE "userId"=$1 AND "expiresAt">now()
              AND ("activeOrganizationId" IS NULL OR "activeOrganizationId"=$2)
              ORDER BY "expiresAt" DESC,id LIMIT 1`,
                [userId, org],
              );
              check(session, 403);
              return bind(
                () => workTool(ctx, x),
                async () => ({ actor, sessionId: session.id }),
              );
            },
            x.name === "torchling_task_list" ? "locking-read" : read ? "read-only" : "default",
          ),
        );
        if (!read) changed?.(spaceId);
        return page;
      });
      return c.json(result as object);
    } catch (error) {
      if (error instanceof ReviewRequired)
        return c.json({ error: "该任务需走验收流转，请通知验收人在任务中心确认" }, 403);
      const status =
        error instanceof WorkError || error instanceof WaveError
          ? error.status
          : error instanceof ClientError && error.kind === "CONFLICT"
            ? 409
            : 503;
      return c.json({ error: "个人工具请求失败" }, status === 422 ? 400 : status);
    }
  });
}
