import type { ConnectorProvider, JobPublisher, SecretStore } from "@rakazo/adapter-kit";
import { routineWakeupJob } from "@rakazo/adapter-kit";
import type { ChatPreferencesPatch } from "@rakazo/contracts";
import { TimeZoneSchema } from "@rakazo/contracts";
import {
  cronFromPreset,
  isOneShotRoutineCron,
  isOneShotRoutineCrons,
  nextCronDate,
  nextCronDateAcross,
  ONCE_ROUTINE_CRON,
  unevenInterval,
  wallClock,
  zonedDateTime,
} from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import { runAsSystemInTransaction } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { newRoutineEnd, routineEnded, routineEndInZone } from "../routines/routine-end.js";
import type { RoutineEvents } from "../routines/routine-triggers.js";
import {
  hasRoutineEvents,
  NO_ROUTINE_EVENTS,
  resolveRoutineEvents,
  routineEventsView,
  storeBotWebhookKey,
  toolEventsFromArg,
} from "../routines/routine-triggers.js";
import {
  ROUTINE_CHAT_TRIGGER_NOTE,
  ROUTINE_WEBHOOK_SETUP_NOTE,
} from "../routines/routine-triggers.prompt.js";
import { localDateTime } from "../runs/assembly/current-time.prompt.js";
import type { ScheduleUnit } from "./schedule-intervals.js";
import { intervalRangeError } from "./schedule-intervals.js";

export { isOneShotRoutineCron, ONCE_ROUTINE_CRON };

export const SCHEDULE_TOOL_NAMES = new Set([
  "schedule_create",
  "schedule_list",
  "schedule_update",
  "schedule_cancel",
]);

/** Routine runs may create, list, or cancel routines, but may not update them. */
export const ROUTINE_RUN_HIDDEN_TOOLS: ReadonlySet<string> = new Set(["schedule_update"]);

export function filterBuiltinToolsForRun<T extends { name: string }>(
  tools: T[],
  runTrigger: string,
): T[] {
  return runTrigger === "routine"
    ? tools.filter((tool) => !ROUTINE_RUN_HIDDEN_TOOLS.has(tool.name))
    : tools;
}

/** Keep cross-bot messaging thread-specific while exposing schedules in DMs and groups. */
export function filterBuiltinToolsForThread<T extends { name: string }>(
  tools: T[],
  groupId: string | null | undefined,
): T[] {
  return tools.filter(
    (tool) =>
      // In a group the room is the shared surface: hand the stage to a member
      // rather than starting a private thread off to one side.
      !groupId || tool.name !== "message_bot",
  );
}

export type ResolvedSchedule =
  | { ok: true; cron: string; nextRunAt: Date; oneShot: boolean }
  | { ok: false; error: string };

/**
 * Providers sometimes serialize omitted optional tool fields as null or an empty
 * string. Treat those values as absent, while preserving numeric zero so the
 * normal validation can reject an invalid zero interval/delay with a useful
 * error instead of reporting two schedule modes at once.
 */
export function isScheduleValueProvided(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return typeof value !== "string" || value.trim().length > 0;
}

/** The timing fields every schedule tool takes; only schedule_create also takes `watch`. */
export const SCHEDULE_TIMING_FIELDS = [
  "cron",
  "every",
  "unit",
  "runAt",
  "delayMinutes",
  "delaySeconds",
] as const;

/** A schedule tool call's timing arguments and `startAt`, before blanks are dropped. */
export function scheduleTimingArgs(args: Record<string, unknown>) {
  return {
    cron: args.cron,
    every: args.every,
    unit: args.unit,
    runAt: args.runAt,
    delayMinutes: args.delayMinutes,
    delaySeconds: args.delaySeconds,
    startAt: args.startAt,
  };
}

export function compactScheduleInput(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => isScheduleValueProvided(value)),
  );
}

export function resolveScheduleTiming(
  input: {
    cron?: unknown;
    every?: unknown;
    unit?: unknown;
    runAt?: unknown;
    delayMinutes?: unknown;
    delaySeconds?: unknown;
    startAt?: unknown;
  },
  timezone = "UTC",
): ResolvedSchedule {
  const hasRepeat =
    isScheduleValueProvided(input.cron) ||
    isScheduleValueProvided(input.every) ||
    isScheduleValueProvided(input.unit);
  const hasOneShot =
    isScheduleValueProvided(input.runAt) ||
    isScheduleValueProvided(input.delayMinutes) ||
    isScheduleValueProvided(input.delaySeconds);
  if (hasRepeat && hasOneShot) {
    return {
      ok: false,
      error: "Provide either a repeating schedule or a one-shot time, not both.",
    };
  }
  if (!hasRepeat && !hasOneShot) {
    return {
      ok: false,
      error:
        "Provide cron, every/unit for repeating schedules, or runAt/delayMinutes/delaySeconds for one-shot.",
    };
  }
  const hasCron = isScheduleValueProvided(input.cron);
  const hasInterval = isScheduleValueProvided(input.every) || isScheduleValueProvided(input.unit);
  if (hasCron && hasInterval) {
    return {
      ok: false,
      error: "Provide exactly one timing method: cron, or every and unit, not both.",
    };
  }

  if (hasOneShot && isScheduleValueProvided(input.startAt)) {
    return { ok: false, error: "startAt is only for repeating schedules." };
  }

  if (hasOneShot) {
    const oneShotFields = [input.runAt, input.delayMinutes, input.delaySeconds].filter(
      isScheduleValueProvided,
    );
    if (oneShotFields.length !== 1) {
      return {
        ok: false,
        error:
          "Provide exactly one of runAt, delayMinutes, or delaySeconds for a one-shot schedule.",
      };
    }
    let nextRunAt: Date;
    if (isScheduleValueProvided(input.delaySeconds)) {
      const delaySeconds = Number(input.delaySeconds);
      if (!Number.isFinite(delaySeconds) || delaySeconds < 0) {
        return { ok: false, error: "delaySeconds must be a non-negative number." };
      }
      nextRunAt = new Date(Date.now() + delaySeconds * 1_000);
    } else if (isScheduleValueProvided(input.delayMinutes)) {
      const delayMinutes = Number(input.delayMinutes);
      if (!Number.isFinite(delayMinutes) || delayMinutes < 0) {
        return { ok: false, error: "delayMinutes must be a non-negative number." };
      }
      nextRunAt = new Date(Date.now() + delayMinutes * 60_000);
    } else {
      const parsed = zonedDateTime(String(input.runAt), timezone);
      if (!parsed) return { ok: false, error: "runAt must be a valid ISO datetime." };
      nextRunAt = parsed;
    }
    if (Number.isNaN(nextRunAt.getTime())) {
      return { ok: false, error: "The delay is too far in the future." };
    }
    if (nextRunAt.getTime() <= Date.now()) {
      return { ok: false, error: `One-shot schedules must run in the future. ${nowIn(timezone)}` };
    }
    return { ok: true, cron: ONCE_ROUTINE_CRON, nextRunAt, oneShot: true };
  }

  // The first run is the first occurrence at or after startAt.
  let from = new Date();
  if (isScheduleValueProvided(input.startAt)) {
    const startAt = zonedDateTime(String(input.startAt), timezone);
    if (!startAt) return { ok: false, error: "startAt must be an ISO date or datetime." };
    if (startAt.getTime() < Date.now()) {
      return {
        ok: false,
        error: `startAt is in the past; omit it to start now. ${nowIn(timezone)}`,
      };
    }
    from = new Date(startAt.getTime() - 1);
  }

  if (hasCron) {
    const cron = String(input.cron).trim();
    if (!cron) return { ok: false, error: "cron must be a non-empty 5-field cron expression." };
    if (isOneShotRoutineCron(cron)) {
      return {
        ok: false,
        error: "Use runAt, delayMinutes, or delaySeconds for one-shot schedules.",
      };
    }
    const intervalError = validateRepeatingCron(cron);
    if (intervalError) return { ok: false, error: intervalError };
    try {
      const nextRunAt = nextCronDate(cron, from, timezone);
      return { ok: true, cron, nextRunAt, oneShot: false };
    } catch {
      return { ok: false, error: "cron must be a valid 5-field cron expression." };
    }
  }

  const every = Number(input.every);
  const unit = String(input.unit ?? "") as ScheduleUnit;
  if (!Number.isFinite(every) || every <= 0 || !Number.isInteger(every)) {
    return { ok: false, error: "every must be a positive whole number." };
  }
  if (unit === "seconds") {
    return { ok: false, error: "minimum interval is 1 minute" };
  }
  if (!["minutes", "hours", "days"].includes(unit)) {
    return { ok: false, error: 'unit must be "minutes", "hours", or "days".' };
  }
  if (unit === "minutes" && every < 1) {
    return { ok: false, error: "minimum interval is 1 minute" };
  }
  const rangeError = intervalRangeError(every, unit);
  if (rangeError) return { ok: false, error: rangeError };
  const cron = cronFromPreset({ freq: "Interval", n: every, unit });
  const intervalError = validateRepeatingCron(cron);
  if (intervalError) return { ok: false, error: intervalError };
  try {
    const nextRunAt = nextCronDate(cron, from, timezone);
    return { ok: true, cron, nextRunAt, oneShot: false };
  } catch {
    return { ok: false, error: "every/unit produced an invalid cron expression." };
  }
}

function nowIn(timezone: string): string {
  const now = new Date();
  return `It is now ${localDateTime(now, timezone) ?? now.toISOString()} in ${timezone}.`;
}

export function withNow(error: string, timezone: string): string {
  return `${error} ${nowIn(timezone)}`;
}

export function toolRoutineEnd(
  value: string | undefined,
  timezone: string,
  timing: Parameters<typeof newRoutineEnd>[2],
): { endsAt: Date | null } | { error: string } {
  const end = newRoutineEnd(value, timezone, timing);
  return "error" in end ? { error: withNow(end.error, timezone) } : end;
}

function validateRepeatingCron(cron: string): string | null {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return "cron must be a 5-field cron expression.";
  const minuteExpr = parts[0] ?? "*";
  const step = /^\*\/(\d+)$/.exec(minuteExpr);
  if (step) {
    const n = Number(step[1]);
    if (!Number.isFinite(n) || n < 1 || !Number.isInteger(n)) {
      return "minimum interval is 1 minute";
    }
  }
  return null;
}

export interface ScheduleToolDeps {
  connector?: ConnectorProvider;
  prisma: PrismaClient;
  events: ThreadEvents;
  jobs: JobPublisher;
  /** Where this server receives mail, if it does; an email trigger needs it. */
  inboundEmailDomain?: string;
  /** Holds the bot's webhook key, made when a routine first needs one. */
  secretStore?: Pick<SecretStore, "put" | "delete" | "isRemote">;
}

export const ONE_SHOT_FIELDS = ["runAt", "delayMinutes", "delaySeconds"] as const;

/**
 * The events a schedule tool's `on` asks for on `botId`'s routine, checked as the routine
 * editor checks them. A one-time schedule takes none: it is done once it ran.
 */
export async function routineEventsFor(
  deps: Pick<ScheduleToolDeps, "prisma" | "inboundEmailDomain">,
  input: { spaceId: string; botId: string; userId: string; on: unknown; oneShot: boolean },
): Promise<{ ok: true; events: RoutineEvents } | { error: string }> {
  if (input.on === undefined) return { ok: true, events: NO_ROUTINE_EVENTS };
  const parsed = toolEventsFromArg(input.on);
  if ("error" in parsed) return parsed;
  const { webhook, git, chat, email } = parsed.on;
  if (!webhook && !git && !chat && !email) return { ok: true, events: NO_ROUTINE_EVENTS };
  if (input.oneShot) return { error: "A one-time schedule takes no events (on)." };
  const bot = await deps.prisma.bot.findFirst({
    where: { id: input.botId, spaceId: input.spaceId, archivedAt: null },
    select: { id: true, userId: true },
  });
  if (!bot) return { error: "Bot not found." };
  return resolveRoutineEvents(deps, bot, input.userId, parsed.on);
}

/**
 * The store the bot's webhook key is made in for events that need one: none when they need none,
 * or why there is none. Read only, so a preview answers the same as the save.
 */
export function webhookKeyStore(
  deps: Pick<ScheduleToolDeps, "secretStore">,
  events: RoutineEvents,
): { store?: NonNullable<ScheduleToolDeps["secretStore"]> } | { error: string } {
  if (!events.webhookEnabled && !events.githubEnabled) return {};
  if (!deps.secretStore) return { error: "Webhook keys are not available on this server." };
  return { store: deps.secretStore };
}

/** Make the bot's webhook key if a webhook or Git event needs one and it has none yet. */
export async function ensureWebhookKey(
  deps: Pick<ScheduleToolDeps, "prisma" | "secretStore">,
  input: { spaceId: string; botId: string; userId: string },
  events: RoutineEvents,
): Promise<string | undefined> {
  const key = webhookKeyStore(deps, events);
  if ("error" in key) return key.error;
  if (!key.store) return undefined;
  // The result is the key; dropped here, so it never reaches the run, its result or a log.
  await storeBotWebhookKey(
    { prisma: deps.prisma, secretStore: key.store },
    { id: input.botId, spaceId: input.spaceId, userId: input.userId },
    {
      operationId: "schedule.webhookKey",
      traceId: "schedule.webhookKey",
      spaceId: input.spaceId,
      userId: input.userId,
      botId: input.botId,
      signal: new AbortController().signal,
    },
    { replace: false },
  );
  return undefined;
}

/** What a created or changed routine's events tell the bot. */
export function eventsResult(events: Parameters<typeof routineEventsView>[0]) {
  if (!hasRoutineEvents(events)) return {};
  return {
    on: routineEventsView(events),
    ...(events.webhookEnabled || events.githubEnabled ? { setup: ROUTINE_WEBHOOK_SETUP_NOTE } : {}),
    ...(events.messageProvider ? { chatNote: ROUTINE_CHAT_TRIGGER_NOTE } : {}),
  };
}

/** Whether a schedule names any timing, apart from a lone startAt. */
export function hasScheduleTiming(schedule: Record<string, unknown>): boolean {
  return [...SCHEDULE_TIMING_FIELDS, "watch"].some((field) =>
    isScheduleValueProvided(schedule[field]),
  );
}

/** The user's saved timezone, so "every morning at 9" means their 9, not UTC's. */
export async function userTimeZone(prisma: PrismaClient, userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  const timezone = user?.timezone;
  return timezone && TimeZoneSchema.safeParse(timezone).success ? timezone : "UTC";
}

/**
 * The account zone under a share lock, for an insert sharing this transaction: a
 * concurrent zone change either committed first (the fresh row starts in the new zone) or
 * waits for this transaction's lock, and the change then moves the fresh row too.
 */
export async function sharedAccountZone(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<string> {
  const [row] = await tx.$queryRaw<
    Array<{ timezone: string | null }>
  >`SELECT timezone FROM "user" WHERE id = ${userId} FOR SHARE`;
  const timezone = row?.timezone;
  return timezone && TimeZoneSchema.safeParse(timezone).success ? timezone : "UTC";
}

/**
 * Save the account timezone and move the routines that took it: every routine of the user
 * whose zone is the previous account zone keeps its local schedule in the new one, exactly
 * as a schedule_update zone change keeps it. A routine pinned to another zone stays, and so
 * does one stored while the account had no zone, which may be pinned to UTC on purpose.
 * Clearing the zone (`null`) only clears the account: a routine cannot hold no zone.
 * `timezone` is the already-validated zone the caller wants saved; `other` holds the
 * preference fields that came in the same save, so they commit with it or not at all.
 */
export async function changeUserTimezone(
  deps: Pick<ScheduleToolDeps, "prisma" | "jobs"> & {
    events?: Pick<ThreadEvents, "publishSpaceChange">;
  },
  userId: string,
  timezone: string | null,
  other?: ChatPreferencesPatch & {
    locale?: string;
    botAvatarSet?: string;
    marketingEmailOptOutAt?: Date | null;
  },
): Promise<void> {
  const woken: { id: string; nextRunAt: Date }[] = [];
  const movedSpaces = new Set<string>();
  await deps.prisma.$transaction(async (tx) => {
    // The user's routines sit in every space they own one in, and a tenant scope only
    // sees its own space's rows, so the move runs as an explicit cross-space bypass.
    await runAsSystemInTransaction(tx, "move the user's routines in all their spaces", async () => {
      // The lock serializes overlapping zone saves: each reads the previous zone only
      // after the last save committed, so no routine keeps an intermediate zone.
      await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } });
      if (!user || (user.timezone === timezone && !other)) return;
      await tx.user.update({ where: { id: userId }, data: { timezone, ...other } });
      if (user.timezone === timezone || !timezone || !user.timezone) return;
      // Lock the rows about to move, so a run firing meanwhile cannot advance one between
      // the read and the write: its claim lands after the commit and re-derives from the
      // moved schedule. The read takes only the locked ids: a routine inserted after the
      // locking snapshot is not locked here, and its creator read the zone under a share
      // lock this change waited for, so it already carries the new zone.
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM "routines" WHERE "userId" = ${userId} AND timezone = ${user.timezone} FOR UPDATE`;
      const routines = await tx.routine.findMany({
        where: { id: { in: locked.map((row) => row.id) }, userId, timezone: user.timezone },
        select: {
          id: true,
          spaceId: true,
          crons: true,
          timezone: true,
          nextRunAt: true,
          active: true,
          watch: true,
          endsAt: true,
        },
      });
      for (const routine of routines) movedSpaces.add(routine.spaceId);
      // Rows whose next run keeps its instant move their zone label in one write; only
      // the retimed ones need their own fenced update.
      const relabeled: string[] = [];
      for (const routine of routines) {
        const nextRunAt = nextRunAtAfterTimezoneMove(routine, timezone);
        const endsAt = routineEndInZone(routine.endsAt, routine.timezone, timezone);
        if (
          nextRunAt?.getTime() === routine.nextRunAt?.getTime() &&
          endsAt?.getTime() === routine.endsAt?.getTime()
        ) {
          relabeled.push(routine.id);
          continue;
        }
        // The zone and the timing it was computed from are part of the write, so a change
        // that slipped through anyway keeps its advance and the routine its old zone.
        const { count } = await tx.routine.updateMany({
          where: {
            id: routine.id,
            userId,
            timezone: user.timezone,
            nextRunAt: routine.nextRunAt,
          },
          data: { timezone, nextRunAt, endsAt },
        });
        if (count === 1 && routine.active && nextRunAt) {
          woken.push({ id: routine.id, nextRunAt });
        }
      }
      if (relabeled.length) {
        await tx.routine.updateMany({
          where: { id: { in: relabeled }, userId, timezone: user.timezone },
          data: { timezone },
        });
      }
    });
  });
  for (const spaceId of movedSpaces) await deps.events?.publishSpaceChange?.(spaceId, "routines");
  // Enqueue after the commit, like every routine write. The save is committed by now, so
  // a failing enqueue is logged instead of thrown: the reconciler repairs the missed
  // wake, and the caller keeps the successful save. Every wakeup is attempted.
  for (const routine of woken) {
    await deps.jobs
      .enqueue(routineWakeupJob(routine.id, routine.nextRunAt))
      .catch((error: unknown) => {
        getLogger().error("timezone move wakeup enqueue", error);
      });
  }
}

/**
 * The next run after a routine's zone moves with the account: an active repeat keeps its
 * local time in the new zone. Anything else keeps its pending instant — a one-shot is an
 * absolute time, a watch checks on its own interval, and a row with no crons has nothing
 * to retime.
 */
function nextRunAtAfterTimezoneMove(
  routine: {
    crons: string[];
    timezone: string;
    nextRunAt: Date | null;
    active: boolean;
    watch: unknown;
    endsAt: Date | null;
  },
  timezone: string,
): Date | null {
  if (
    !routine.active ||
    routineEnded(routine) ||
    routine.watch != null ||
    isOneShotRoutineCrons(routine.crons) ||
    routine.crons.length === 0
  ) {
    return routine.nextRunAt;
  }
  const due = routine.nextRunAt;
  if (routine.crons.length === 1) {
    let timing: Record<string, unknown> = { cron: routine.crons[0] };
    if (due && due.getTime() > Date.now()) {
      const moved = carriedRunAtForTimezone(
        routine.crons[0] ?? "",
        due,
        routine.timezone,
        timezone,
      );
      if (moved.carried) return moved.carried;
      if (moved.startAt) timing = { cron: routine.crons[0], startAt: moved.startAt };
    }
    const resolved = resolveScheduleTiming(timing, timezone);
    return resolved.ok ? resolved.nextRunAt : routine.nextRunAt;
  }
  // Several crons keep plain cron matches (their interval anchors are unknown), so the
  // pending occurrence's local time is carried the same way; a zone behind restarts from
  // when it was due, so no occurrence is skipped.
  if (due && due.getTime() > Date.now()) {
    const local = zonedDateTime(wallClock(due, routine.timezone), timezone);
    if (local && local.getTime() <= due.getTime()) {
      if (local.getTime() > Date.now()) return local;
      return nextCronDateAcross(routine.crons, new Date(), timezone) ?? routine.nextRunAt;
    }
    return (
      nextCronDateAcross(routine.crons, new Date(due.getTime() - 1), timezone) ?? routine.nextRunAt
    );
  }
  return nextCronDateAcross(routine.crons, new Date(), timezone) ?? routine.nextRunAt;
}

/** Each routine is an unattended model run, so a looping bot must not stack them. */
export const MAX_ACTIVE_ROUTINES_PER_BOT = 50;

/** Why the bot's active routines leave no room for one named `name`. */
export async function activeRoutineConflict(
  prisma: PrismaClient,
  input: { spaceId: string; botId: string; threadId: string; name: string },
): Promise<string | undefined> {
  const active = await prisma.routine.findMany({
    where: { spaceId: input.spaceId, botId: input.botId, active: true },
    select: { id: true, name: true, threadId: true },
  });
  // Match per thread: schedule_update in a group only reaches this thread's routines.
  const sameName = active.find(
    (row) =>
      row.threadId === input.threadId && row.name.trim().toLowerCase() === input.name.toLowerCase(),
  );
  if (sameName) {
    return `An active routine named "${sameName.name}" (${sameName.id}) is already scheduled. Do not create it again; update or cancel it to change it.`;
  }
  if (active.length >= MAX_ACTIVE_ROUTINES_PER_BOT) {
    return `This bot already has ${MAX_ACTIVE_ROUTINES_PER_BOT} active routines. Cancel one before adding another.`;
  }
  return undefined;
}

/**
 * The pending occurrence a timezone move keeps. A new timezone alone keeps the next run's
 * local time, so a start set for later holds. In a timezone behind, the first run is the
 * first one from when it was due (`startAt` restarts it there), so none is skipped. An
 * uneven step recurs from its last run: by its fixed gap, which no timezone moves, or by
 * local days, so it keeps its local time either way.
 */
export function carriedRunAtForTimezone(
  cron: string,
  due: Date,
  fromTimezone: string,
  toTimezone: string,
): { carried: Date | null; startAt?: string } {
  const local = zonedDateTime(wallClock(due, fromTimezone), toTimezone);
  const step = unevenInterval(cron);
  if (step && step.unit !== "days") return { carried: due };
  if (local && (step || local.getTime() <= due.getTime())) {
    return { carried: local.getTime() > Date.now() ? local : null };
  }
  return { carried: null, startAt: due.toISOString() };
}
