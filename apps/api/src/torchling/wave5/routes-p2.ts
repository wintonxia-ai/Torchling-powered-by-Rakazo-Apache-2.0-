import type { Pool } from "@rakazo/db";
import type { Hono, Context as Http } from "hono";
import { z } from "zod";
import {
  busyRequest,
  createEvent,
  deleteEvent,
  eventChange,
  eventConfirm,
  eventInvite,
  eventInviteStatus,
  eventMeeting,
  eventReconcile,
  eventWindow,
  rescheduleEvent,
  respondEvent,
} from "../../../../../packages/contracts/src/stage-a/torchling-wave5-schedule.js";
import {
  wave5GoalComplete,
  wave5GoalEvidence,
  wave5GoalSupplement,
  wave5Verification,
  wave5Withdraw,
} from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import {
  wave5Confirm,
  wave5Move,
  wave5ScheduleQuery,
} from "../../../../../packages/contracts/src/torchling-wave5-schedule.js";
import {
  wave5Attempt,
  wave5AttemptEvent,
  wave5CrossDelegation,
  wave5Recover,
  wave5ReplanConfirm,
  wave5ReplanPreview,
  wave5ReplanRecovery,
  wave5Reply,
} from "../../../../../packages/contracts/src/torchling-wave5-trace-cross.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { goalHosts } from "../../routes/torchling-goals/index.js";
import { bindWave5Execution } from "../../routes/torchling-work/execution.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, parse, uuid } from "../../routes/torchling-work/model.js";
import { loadOrderReadOnly } from "../../routes/torchling-work/storage.js";
import { hostAction } from "../../routes/torchlink/host-actions.js";
import { progress } from "./collab-blind-seal.js";
import { confirmReplan, previewReplan, readReplan, recoverReplan } from "./cross-domain-replan.js";
import { crossDelegate } from "./cross-space-delegation.js";
import { directory, eventBusy } from "./event-busy.js";
import { upcomingReminders } from "./event-delivery.js";
import {
  appendEvent,
  beginAttempt,
  listAttempts,
  recoverAttempt,
  trace,
} from "./execution-trace.js";
import { supplementGoal } from "./goal-criteria.js";
import type { VerifyArtifact } from "./goal-evidence-complete.js";
import {
  completeGoal,
  readiness,
  submitEvidence,
  verifyEvidenceDecision,
  withdrawEvidence,
} from "./goal-evidence-complete.js";
import {
  changeEvent,
  confirmEvent,
  eventStatus,
  listEvents,
  previewEvent,
  reconcileEvent,
  reconcileInvite,
  removeEvent,
  saveEvent,
} from "./native-events.js";
import { requireSealPool } from "./pool-role.js";
import type { ReminderChannel } from "./reminder-scheduler.js";
import { dispatchReminder } from "./reminder-scheduler.js";
import { commitMoves, previewMove } from "./reschedule-preview.js";
import { wave5BHosts, wave5Execution } from "./routes-p1.js";
import { backfillWorkSchedules, workItems } from "./schedule-projection.js";

export type Wave5P2Options = {
  pool: Pool;
  signingKey: Uint8Array;
  channel?: ReminderChannel;
  spaceTimezone?: (ctx: Context) => Promise<string>;
  verifyArtifact?: VerifyArtifact;
  // The adapter checks the signed producer, work, run and live binding.
  authorizeEvent?: (
    request: Request,
    ctx: Context,
    workId: string,
    attemptId: string,
    input: unknown,
  ) => Promise<boolean>;
  resume?: Parameters<typeof recoverAttempt>[4];
};
type Op = (ctx: Context, c: Http, body: unknown) => Promise<unknown>;
export function mountWave5P2(app: Hono, opt: Wave5P2Options) {
  const { pool } = opt;
  requireSealPool(pool);
  const handle = goalHosts.get(app);
  check(handle && opt.signingKey.byteLength >= 32, 403);
  bindWave5Execution();
  const prefix = "/api/torchling",
    goal = "/goals/:id",
    work = "/work/:workId",
    attempts = `${work}/attempts`,
    attempt = `${attempts}/:attemptId`;
  const id = (c: Http, name = "id") => parse(uuid, c.req.param(name));
  // Only scheduler, goal and replan routes need the role-switching pool.
  // In particular cross-delegation creates a reviewed order as the application login.
  const routePool = (path: string) => (path.startsWith(work) ? undefined : pool);
  const get = (path: string, fn: Op) =>
    app.get(
      prefix + path,
      handle((c, b) => (ctx) => fn(ctx, c, b), routePool(path)),
    );
  const post = (path: string, fn: Op) =>
    app.post(
      prefix + path,
      requestBodyLimit(64 * 1024),
      handle(
        (c, b) => async (ctx) => {
          const space = c.req.header("x-rakazo-space-id");
          check(space === ctx.spaceId && !space.includes(","), 403);
          return fn(ctx, c, b);
        },
        routePool(path),
      ),
    );
  app.post(
    "/api/v1/torchling/torchlink/host-actions",
    requestBodyLimit(16384),
    handle((c, b) => (ctx) => {
      c.header("Cache-Control", "private, no-store");
      return hostAction(ctx, app, c.req.raw, b);
    }),
  );
  const events = prefix + "/schedule/events";
  app.get(
    events,
    handle((c) => (ctx) => {
      const q = new URL(c.req.url).searchParams;
      check(q.size === new Set(q.keys()).size, 400);
      return listEvents(ctx, parse(eventWindow, Object.fromEntries(q)));
    }),
  );
  app.post(
    events,
    requestBodyLimit(64 * 1024),
    handle((c, b) => async (ctx) => {
      const saved = await saveEvent(ctx, parse(createEvent, b));
      if (!saved.replayed) c.status(201);
      return saved;
    }),
  );
  const action = (path: string, op: (ctx: Context, b: unknown) => Promise<unknown>) =>
    app.post(
      events + "/" + path,
      requestBodyLimit(64 * 1024),
      handle((c, b) => async (ctx) => {
        check(c.req.header("x-rakazo-space-id") === ctx.spaceId, 403);
        return op(ctx, b);
      }),
    );
  action("reschedule", (ctx, b) => changeEvent(ctx, "reschedule", parse(rescheduleEvent, b)));
  action("cancel", (ctx, b) => changeEvent(ctx, "cancel", parse(eventChange, b)));
  action("respond", (ctx, b) => changeEvent(ctx, "respond", parse(respondEvent, b)));
  action("meeting", (ctx, b) => changeEvent(ctx, "meeting", parse(eventMeeting, b)));
  action("busy", (ctx, b) => eventBusy(ctx, parse(busyRequest, b)));
  function human(c: Http) {
    check(
      c.req.header("cookie") &&
        !c.req.header("authorization") &&
        !c.req.header("x-api-key") &&
        !c.req.header("x-bot-token"),
      403,
    );
  }
  app.get(
    events + "/invite/status",
    handle((c) => (ctx) => {
      human(c);
      check(c.req.header("x-rakazo-space-id") === ctx.spaceId, 403);
      const q = new URL(c.req.url).searchParams;
      check(q.size === new Set(q.keys()).size, 400);
      return eventStatus(ctx, parse(eventInviteStatus, Object.fromEntries(q)));
    }),
  );
  const invitation = (suffix: string, op: (ctx: Context, b: unknown) => Promise<unknown>) =>
    app.post(
      events + "/invite/" + suffix,
      requestBodyLimit(64 * 1024),
      handle((c, b) => (ctx) => {
        human(c);
        check(c.req.header("x-rakazo-space-id") === ctx.spaceId, 403);
        return op(ctx, b);
      }),
    );
  invitation("preview", (ctx, b) => previewEvent(ctx, parse(eventInvite, b), opt.signingKey));
  invitation("confirm", (ctx, b) => confirmEvent(ctx, parse(eventConfirm, b), opt.signingKey));
  invitation("status/refresh", (ctx, b) => eventStatus(ctx, parse(eventInviteStatus, b), true));
  invitation("reconcile", (ctx, b) => reconcileInvite(ctx, parse(eventReconcile, b)));
  action("receipt", (ctx, b) =>
    reconcileEvent(ctx, parse(z.strictObject({ requestId: uuid }), b).requestId),
  );
  app.get(
    events + "/reminders",
    handle((c) => (ctx) => {
      c.header("Cache-Control", "private, no-store");
      return upcomingReminders(ctx);
    }),
  );
  app.get(
    events + "/people",
    handle(() => (ctx) => directory(ctx)),
  );
  const v1Events = "/api/v1/torchling/schedule/events";
  const deleteEventByIdBody = z.strictObject({
    id: uuid.optional(),
    spaceId: z.string().trim().min(1).max(160).optional(),
  });
  const deleteByBody = handle((c, b) => (ctx) => {
    const space = c.req.header("x-rakazo-space-id");
    check(space === ctx.spaceId && !space.includes(","), 403);
    return removeEvent(ctx, parse(deleteEvent, b).id);
  });
  const deleteByParam = handle((c, b) => (ctx) => {
    const space = c.req.header("x-rakazo-space-id");
    check(space === ctx.spaceId && !space.includes(","), 403);
    const eventId = id(c);
    if (b !== undefined) {
      const payload = parse(deleteEventByIdBody, b);
      if (payload.id !== undefined) check(payload.id === eventId, 400);
      if (payload.spaceId !== undefined) check(payload.spaceId === ctx.spaceId, 403);
    }
    return removeEvent(ctx, eventId);
  });
  app.delete(events, requestBodyLimit(1024), deleteByBody);
  app.delete(v1Events, requestBodyLimit(1024), deleteByBody);
  app.delete(`${events}/:id`, requestBodyLimit(1024), deleteByParam);
  app.delete(`${v1Events}/:id`, requestBodyLimit(1024), deleteByParam);
  post("/schedule/backfill", (ctx) => backfillWorkSchedules(ctx));
  get("/schedule/work-items", async (ctx, c) => {
    const q = new URL(c.req.url).searchParams;
    check(q.size === new Set(q.keys()).size, 400);
    return workItems(
      ctx,
      parse(wave5ScheduleQuery, Object.fromEntries(q)),
      await opt.spaceTimezone?.(ctx),
    );
  });
  post("/reschedules/preview", (ctx, _, b) =>
    previewMove(ctx, parse(wave5Move, b), opt.signingKey),
  );
  post("/reschedules/confirm", (ctx, _, b) =>
    commitMoves(ctx, parse(wave5Confirm, b), opt.signingKey),
  );
  post("/schedule/reminders/:id/reconcile", (ctx, c, b) => {
    parse(z.strictObject({}), b);
    check(opt.channel);
    return dispatchReminder(ctx, id(c), opt.channel, true);
  });
  post(`${goal}/supplements`, (ctx, c, b) =>
    supplementGoal(ctx, id(c), parse(wave5GoalSupplement, b)),
  );
  function keyed(c: Http, body: unknown) {
    const { idempotencyKey, ...data } = parse(
      z.object({ idempotencyKey: z.string().optional() }).passthrough(),
      body,
    );
    const header = c.req.header("Idempotency-Key");
    check(!header || !idempotencyKey || header === idempotencyKey, 400);
    return {
      data,
      key: parse(
        z
          .string()
          .trim()
          .min(1)
          .max(180)
          .regex(/^[^,\s]+$/),
        header ?? idempotencyKey,
      ),
    };
  }
  post(`${goal}/evidence`, async (ctx, c, b) => {
    const request = keyed(c, b);
    const data = parse(wave5GoalEvidence, request.data);
    let bot: string | undefined;
    if (data.sourceDispatchId) {
      check(data.sourceWorkId && data.slotKey, 400);
      const trusted = await wave5Execution(app)?.(
        c.req.raw,
        ctx,
        data.sourceWorkId,
        data.sourceDispatchId,
        data.slotKey,
      );
      check(trusted, 403);
      bot = trusted;
    }
    return submitEvidence(ctx, id(c), data, bot, opt.verifyArtifact, request.key);
  });
  post(`${goal}/evidence/:evidenceId/withdraw`, (ctx, c, b) => {
    const request = keyed(c, b);
    return withdrawEvidence(
      ctx,
      id(c),
      id(c, "evidenceId"),
      parse(wave5Withdraw, request.data),
      request.key,
    );
  });
  post(`${goal}/verifications`, (ctx, c, b) =>
    verifyEvidenceDecision(ctx, id(c), parse(wave5Verification, b), opt.verifyArtifact),
  );
  get(`${goal}/readiness`, (ctx, c) => readiness(ctx, id(c), opt.verifyArtifact));
  post(`${goal}/complete`, (ctx, c, b) =>
    completeGoal(ctx, id(c), parse(wave5GoalComplete, b), opt.verifyArtifact),
  );
  const fiveB = process.env.TORCHLING_W5_5B_ENABLED === "true";
  get(attempts, (ctx, c) => listAttempts(ctx, id(c, "workId"), fiveB && !!opt.resume));
  post(attempts, async (ctx, c, b) => {
    const w = id(c, "workId"),
      data = parse(wave5Attempt, b);
    check(await opt.authorizeEvent?.(c.req.raw, ctx, w, data.attemptId, data), 403);
    return beginAttempt(ctx, w, data);
  });
  post(`${attempt}/events`, async (ctx, c, b) => {
    const w = id(c, "workId"),
      a = id(c, "attemptId"),
      data = parse(wave5AttemptEvent, b);
    check(await opt.authorizeEvent?.(c.req.raw, ctx, w, a, data), 403);
    return appendEvent(ctx, w, a, data);
  });
  if (!fiveB) return;
  wave5BHosts.add(app);
  get(`${attempt}/trace`, async (ctx, c) => {
    const w = id(c, "workId");
    await loadOrderReadOnly(ctx, w);
    const status = await progress(ctx, w);
    check(!status || ("bodyAccessible" in status && status.bodyAccessible), 403);
    return trace(ctx, w, id(c, "attemptId"), !!opt.resume);
  });
  post(`${attempt}/reply-input`, (ctx, c, b) => {
    check(opt.resume, 403);
    return recoverAttempt(
      ctx,
      id(c, "workId"),
      id(c, "attemptId"),
      parse(wave5Reply, b),
      opt.resume,
    );
  });
  post(`${attempt}/recover`, (ctx, c, b) => {
    check(opt.resume, 403);
    return recoverAttempt(
      ctx,
      id(c, "workId"),
      id(c, "attemptId"),
      parse(wave5Recover, b),
      opt.resume,
    );
  });
  post(`${work}/cross-delegations`, (ctx, c, b) =>
    crossDelegate(ctx, id(c, "workId"), parse(wave5CrossDelegation, b)),
  );
  get("/replans/:planId", (ctx, c) =>
    readReplan(
      ctx,
      {
        planId: id(c, "planId"),
        planVersion: parse(z.coerce.number().int().positive(), c.req.query("planVersion") ?? 1),
      },
      opt.signingKey,
    ),
  );
  post("/replans/preview", (ctx, _, b) =>
    previewReplan(ctx, parse(wave5ReplanPreview, b), opt.signingKey),
  );
  post("/replans/confirm", (ctx, _, b) =>
    confirmReplan(ctx, parse(wave5ReplanConfirm, b), opt.signingKey),
  );
  post("/replans/:planId/recover", async (ctx, c, b) => {
    const pin = { planId: id(c, "planId"), ...parse(wave5ReplanRecovery, b) };
    return () => recoverReplan(pool, ctx, pin, opt.signingKey);
  });
}
