import { ActorSchema, isIdentityConfirmationRequired } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { Hono, Context as Http } from "hono";
import { z } from "zod";
import * as input from "../../../../packages/contracts/src/ai-meetings/index.js";
import type { Execute, Panel, Runtime } from "../../../../packages/db/src/ai-meetings/runtime.js";
import {
  advance,
  dispatch,
  prepare,
  stop,
} from "../../../../packages/db/src/ai-meetings/runtime.js";
import type { Context } from "../../../../packages/db/src/ai-meetings/store.js";
import {
  bridge,
  catalog,
  clean,
  controller,
  create,
  decisions,
  ensure,
  find,
  inspect,
  MeetingFault,
  minutesFor,
  preview,
  queue,
  seats,
  submit,
  sync,
} from "../../../../packages/db/src/ai-meetings/store.js";
import { requireIdentityConfirmation } from "../auth/identity-confirmation.js";
import { requestBodyLimit } from "../http/request-body-limit.js";
import { authorizeReadOnly, bindSpace } from "../routes/torchling-work/access.js";
import { WorkError } from "../routes/torchling-work/model.js";
import type { mountWorkDecisions } from "./wave5/work-decisions-routes.js";
import { goalAndMeetingSpaces } from "./wave5/work-overview.js";

type Services = Pick<
  Parameters<typeof mountWorkDecisions>[1],
  "auth" | "session" | "org" | "origin"
> & { pool: Pool; workbench?: Runtime };
type Session = NonNullable<Awaited<ReturnType<Services["session"]>>>;
function transaction(d: Services, s: Session): Execute {
  return async (fn) => {
    const tx = await d.pool.connect();
    let discard = false;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL ROLE rakazo_app");
      const {
        actor: { spaceId, userId },
      } = s;
      const c = await authorizeReadOnly(tx, { userId, spaceId, org: d.org });
      const valid = await tx.query(
        `SELECT FROM public.session ss JOIN public.spaces t ON t.id=$3 AND t."organizationId"=$4
 JOIN public.space_members sm ON sm."spaceId"=t.id AND sm."userId"=$2 AND sm."organizationId"=$4
 WHERE ss.id=$1 AND ss."userId"=$2 AND ss."expiresAt">now() AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$4)
 AND t."pausedAt" IS NULL AND t."deletingAt" IS NULL AND current_setting('app.rls_bypass',true)='off'`,
        [s.sessionId, userId, spaceId, d.org],
      );
      ensure(valid.rowCount);
      const result = await fn(c);
      await tx.query("COMMIT");
      return result;
    } catch (e) {
      try {
        await tx.query("ROLLBACK");
      } catch (rollback) {
        discard = true;
        throw new AggregateError([e, rollback]);
      }
      throw e;
    } finally {
      tx.release(discard);
    }
  };
}
function failure(e: unknown) {
  const error = (status: number, code: string) =>
    Response.json(
      { ok: false, code },
      { status, headers: { "Cache-Control": "private, no-store" } },
    );
  if (isIdentityConfirmationRequired(e)) return error(403, "IDENTITY_CONFIRMATION_REQUIRED");
  if (e instanceof MeetingFault || e instanceof WorkError)
    return error(e.status, e.code ?? "FORBIDDEN");
  if (e instanceof z.ZodError || e instanceof SyntaxError) return error(400, "INVALID_INPUT");
  if (e instanceof Error && "code" in e) {
    if (e.code === "42501") return error(403, "FORBIDDEN");
    if (e.code === "23505" || e.code === "P0002") return error(409, "VERSION_CONFLICT");
    if (e.code === "23514" || e.code === "22P02") return error(400, "INVALID_INPUT");
  }
  throw e;
}
async function notify(c: Context, thread: string) {
  await c.tx.query("SELECT pg_notify('a_live',$1)", [thread]);
}
const id = z.uuid();
const keySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[a-z0-9._:-]+$/i);
const base = "/api/v1/torchling/ai-meetings";
const meetingQuery = input.list.extend({
  spaceId: z.array(input.list.shape.spaceId.unwrap()).min(1).max(40).optional(),
});

export async function meetingsOverview(c: Context, q: z.infer<typeof meetingQuery>) {
  const { tx, org, userId } = c;
  const spaces = await goalAndMeetingSpaces(c, q.spaceId);
  const active = spaces.filter((s) => !q.spaceId || q.spaceId.includes(s.id));
  const counts = { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 };
  type Page = Awaited<ReturnType<typeof catalog>>;
  const hits: { time: string; item: Page["items"][number] }[] = [];
  let more = false;
  let anchor: Page["anchor"];
  let pivot: string | undefined;
  try {
    // A cursor is a meeting UUID. Locate it under the selected spaces' RLS,
    // then translate its full PostgreSQL timestamp to each local cursor.
    if (q.cursor) {
      for (const space of active) {
        await authorizeReadOnly(tx, { org, userId, spaceId: space.id });
        const {
          rows: [row],
        } = await tx.query<{ stamp: string }>(
          `SELECT created_at::text stamp FROM torchling_governance.a_ai_meetings
          WHERE org_id=$1 AND space_id=$2 AND meeting_id=$3`,
          [org, space.id, q.cursor],
        );
        if (row) {
          pivot = row.stamp;
          break;
        }
      }
      ensure(pivot, 409, "VERSION_CONFLICT");
    }
    for (const space of active) {
      const scoped = await authorizeReadOnly(tx, { org, userId, spaceId: space.id });
      const cursor = pivot
        ? (
            await tx.query<{ meeting_id: string }>(
              `SELECT meeting_id FROM torchling_governance.a_ai_meetings WHERE org_id=$1 AND space_id=$2
          AND (created_at,meeting_id)>=($3::timestamptz,$4::uuid) ORDER BY created_at,meeting_id LIMIT 1`,
              [org, space.id, pivot, q.cursor],
            )
          ).rows[0]?.meeting_id
        : undefined;
      const page = await catalog(scoped, { ...q, spaceId: space.id, cursor });
      anchor ??= page.anchor;
      more ||= !!page.nextCursor;
      counts.runningMeetings += page.counts?.runningMeetings ?? 0;
      counts.pendingMeMeetings += page.counts?.pendingMeMeetings ?? 0;
      counts.pendingMyDecisions += page.counts?.pendingMyDecisions ?? 0;
      if (!page.items.length) continue;
      // node-postgres Date loses microseconds. Preserve the SQL tie-break order.
      const { rows } = await tx.query<{ meeting_id: string; stamp: string }>(
        `SELECT meeting_id,to_char(created_at AT TIME ZONE 'UTC','YYYYMMDDHH24MISSUS') stamp
        FROM torchling_governance.a_ai_meetings WHERE org_id=$1 AND space_id=$2 AND meeting_id=ANY($3::uuid[])`,
        [org, space.id, page.items.map((x) => x.meeting_id)],
      );
      const times = new Map(rows.map((r) => [r.meeting_id, r.stamp]));
      for (const item of page.items) {
        const time = times.get(item.meeting_id);
        ensure(time && item.space_id === space.id);
        hits.push({ time, item });
      }
    }
  } finally {
    await bindSpace(tx, c);
  }
  hits.sort(
    (a, b) => b.time.localeCompare(a.time) || b.item.meeting_id.localeCompare(a.item.meeting_id),
  );
  const items = hits.slice(0, q.limit).map((x) => x.item);
  return {
    items,
    counts,
    anchor,
    visibleSpaces: spaces,
    nextCursor: more || hits.length > q.limit ? items.at(-1)?.meeting_id : null,
  };
}
export function mountAiMeetings(app: Hono, d: Services) {
  const runs = new Map<string, AbortController>();
  async function session(h: Http) {
    const req = h.req.raw;
    ensure(
      !req.headers.has("x-bot-token") &&
        !req.headers.has("x-api-key") &&
        !req.headers.has("authorization"),
    );
    ensure(req.headers.get("cookie"));
    const s = await d.session(req);
    const space = req.headers.get("x-rakazo-space-id");
    const overview = req.method === "GET" && h.req.path === base;
    ensure(s?.sessionId && ((overview && space === null) || s.actor.spaceId === space));
    if (req.method === "POST") {
      ensure(req.headers.get("origin") === d.origin);
      ensure(
        req.headers.get("content-type")?.split(";")[0]?.trim() === "application/json",
        400,
        "JSON_REQUIRED",
      );
      keySchema.parse(req.headers.get("Idempotency-Key"));
    }
    return s;
  }
  // The stock answer endpoint only confirms external writebacks. Add the meeting guard before it.
  app.use("/api/v1/torchling/work-decisions/:decisionId/answer", async (h, next) => {
    if (h.req.method !== "POST") return next();
    try {
      const decisionId = id.parse(h.req.param("decisionId"));
      const s = await d.session(h.req.raw);
      if (!s?.sessionId) return next();
      const run = transaction(d, s);
      const meeting = await run(async (c) => {
        const {
          rows: [row],
        } = await c.tx.query<{ target_user_id: string }>(
          `SELECT target_user_id FROM ${queue} WHERE decision_id=$1 AND idempotency_key LIKE 'meeting:%'`,
          [decisionId],
        );
        if (!row) return;
        ensure(row.target_user_id === c.userId);
        const {
          rows: [link],
        } = await c.tx.query<{ meeting_id: string }>(
          `SELECT meeting_id FROM ${decisions} WHERE work_decision_id=$1`,
          [decisionId],
        );
        ensure(link);
        return find(c, link.meeting_id);
      });
      if (!meeting) return next();
      await session(h);
      ensure(!meeting.version_stale, 409, "DOCUMENT_VERSION_STALE");
      ensure(d.auth, 403, "IDENTITY_CONFIRMATION_REQUIRED");
      await requireIdentityConfirmation(d.auth, {
        actor: ActorSchema.parse(s.actor),
        sessionId: s.sessionId,
      });
      await next();
      if (h.res.ok)
        await run(async (c) => {
          await sync(c);
          await notify(c, meeting.source_thread_id);
        });
    } catch (e) {
      return failure(e);
    }
  });
  function route(
    method: "get" | "post",
    suffix: string,
    action: (params: {
      c: Context;
      raw: unknown;
      key: string;
      h: Http;
      launch: (p: Panel | undefined) => void;
      cancel: (mid: string) => void;
    }) => Promise<object>,
  ) {
    const handler = async (h: Http) => {
      h.header("Cache-Control", "private, no-store");
      try {
        const s = await session(h),
          run = transaction(d, s);
        const raw: unknown = method === "post" ? await h.req.json() : h.req.query();
        if (method === "post") {
          const flags = z
            .looseObject({
              trigger: z.unknown().optional(),
              sourceTrigger: z.unknown().optional(),
              sourceHostKind: z.unknown().optional(),
              parentMeetingId: z.unknown().optional(),
              allowNestedMeeting: z.unknown().optional(),
            })
            .parse(raw);
          ensure(
            !flags.allowNestedMeeting &&
              !flags.parentMeetingId &&
              ![flags.trigger, flags.sourceTrigger, flags.sourceHostKind].includes(input.trigger),
            403,
            "NESTED_MEETING_FORBIDDEN",
          );
          clean(raw);
        }
        const effects: { plan?: Panel; cancel?: string } = {};
        const result = await run(async (c) => {
          const data = await action({
            c,
            raw,
            key: h.req.header("Idempotency-Key") ?? "",
            h,
            launch: (p) => {
              effects.plan = p;
            },
            cancel: (mid) => {
              effects.cancel = mid;
            },
          });
          if (method === "post" && suffix !== "/preflight" && "meeting" in data) {
            const m = z.object({ source_thread_id: z.string() }).parse(data.meeting);
            await notify(c, m.source_thread_id);
          }
          return data;
        });
        if (effects.cancel) runs.get(effects.cancel)?.abort();
        if (effects.plan) {
          const plan = effects.plan,
            mid = plan.meeting.meeting_id;
          const ac = new AbortController();
          runs.set(mid, ac);
          const execute: Execute = (fn) =>
            run(async (c) => {
              const value = await fn(c);
              await notify(c, plan.meeting.source_thread_id);
              return value;
            });
          bestEffort(
            "AI meeting panel",
            dispatch(plan, execute, d.workbench, ac.signal)
              .catch(async (e) => {
                if (!ac.signal.aborted)
                  await execute(async (c) => {
                    const current = await find(c, mid, true);
                    if (current.status === "running") await stop(c, current, "dispatch_failed");
                  });
                throw e;
              })
              .finally(() => {
                if (runs.get(mid) === ac) runs.delete(mid);
              }),
          );
        }
        return h.body(
          JSON.stringify({ ok: true, ...result }, (name, value) =>
            ["request_hash", "idempotency_key", "org_id"].includes(name) ? undefined : value,
          ),
          200,
          { "Content-Type": "application/json; charset=utf-8" },
        );
      } catch (e) {
        return failure(e);
      }
    };
    if (method === "post") app.post(base + suffix, requestBodyLimit(96 * 1024), handler);
    else app.get(base + suffix, handler);
  }
  route("post", "/preflight", ({ c, raw }) => preview(c, input.preflight.parse(raw)));
  route("post", "", ({ c, raw, key }) => {
    const data = input.creation.parse(raw);
    if (data.sourceThreadId === "meeting-center")
      ensure(raw && typeof raw === "object" && "maxCostFen" in raw, 400, "INVALID_COST");
    return create(c, data, key);
  });
  route("get", "", ({ c, h }) => {
    const { spaceIds, ...query } = h.req.query();
    ensure(spaceIds === undefined || query.spaceId === undefined, 400, "INVALID_INPUT");
    return meetingsOverview(
      c,
      meetingQuery.parse({
        ...query,
        spaceId: h.req
          .queries(spaceIds === undefined ? "spaceId" : "spaceIds")
          ?.flatMap((s) => s.split(",")),
      }),
    );
  });
  route("get", "/:id", async ({ c, h }) => inspect(c, await find(c, id.parse(h.req.param("id")))));
  route("post", "/:id/start", async ({ c, raw, h, launch }) => {
    const q = input.start.parse(raw),
      m = await find(c, id.parse(h.req.param("id")), true);
    controller(c, m, q.expectedVersion);
    ensure(m.status === "draft" || m.status === "scheduled", 409, "ALREADY_STARTED");
    const p = await prepare(c, m, q.mode);
    launch(p);
    return { meeting: p.meeting };
  });
  route("post", "/:id/entries", async ({ c, raw, h, key }) => {
    const m = await find(c, id.parse(h.req.param("id")));
    const result = await submit(c, m, input.entry.parse(raw), key);
    await notify(c, m.source_thread_id);
    return result;
  });
  route("post", "/:id/control", async ({ c, raw, h, launch, cancel }) => {
    const mid = id.parse(h.req.param("id")),
      m = await find(c, mid, true),
      q = input.control.parse(raw);
    controller(c, m, q.expectedVersion);
    const running = m.status === "running";
    if (q.action === "retry_minutes") {
      ensure(m.status === "closed" && m.minutes_status === "failed", 409, "NOT_RETRYABLE");
      await minutesFor(c, m);
    } else if (q.action === "remove_participant") {
      const p = q.payload;
      ensure(p?.participantKind && p.participantId, 400, "INVALID_PARTICIPANT");
      const removed = await c.tx.query(
        `UPDATE ${seats} SET status='removed',removed_at=clock_timestamp() WHERE meeting_id=$1 AND participant_kind=$2 AND participant_id=$3 AND removed_at IS NULL`,
        [mid, p.participantKind, p.participantId],
      );
      ensure(removed.rowCount);
      if (running && p.participantKind === "bot") {
        cancel(mid);
        await stop(c, m, "member_removed");
      } else
        await c.tx.query(
          "UPDATE torchling_governance.a_ai_meetings SET version=version+1 WHERE meeting_id=$1",
          [mid],
        );
    } else if (q.action === "resume") {
      ensure(m.status === "paused", 409, "NOT_PAUSED");
      launch(await prepare(c, m, m.mode ?? "interactive", true));
    } else if (q.action === "unseal_round") {
      ensure(running && m.unsealed_round < m.current_round, 409, "ROUND_CLOSED");
      launch(await advance(c, m));
    } else {
      ensure(running || (q.action === "close" && m.status === "paused"), 409, "NOT_RUNNING");
      cancel(mid);
      await stop(
        c,
        m,
        q.action === "pause" ? "manual" : (q.payload?.reason ?? "human"),
        q.action === "close",
      );
    }
    return { meeting: await find(c, mid) };
  });
  route("post", "/:id/decisions/:no/escalate", async ({ c, h, raw, key }) => {
    const m = await find(c, id.parse(h.req.param("id")), true);
    ensure(!m.advisory_only, 403, "ADVISORY_ONLY_MEETING");
    const result = await bridge(
      c,
      m,
      z.coerce.number().int().min(1).max(100).parse(h.req.param("no")),
      input.escalate.parse(raw),
      key,
    );
    await notify(c, m.source_thread_id);
    return result;
  });
}
