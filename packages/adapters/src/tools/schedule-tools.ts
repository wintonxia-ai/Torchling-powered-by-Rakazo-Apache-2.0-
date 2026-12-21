import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import type { RoutineWatch } from "@rakazo/contracts";
import {
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_WATCH_MIN_MINUTES,
  RoutineEmailSendersSchema,
  RoutineWatchSchema,
  TimeZoneSchema,
} from "@rakazo/contracts";
import { isOneShotRoutineCrons, nextCronDateAcross } from "@rakazo/core";
import { Prisma } from "@rakazo/db";
import {
  routineEndError,
  routineEnded,
  routineEndFromText,
  routineEndInZone,
  runBeforeEnd,
} from "../routines/routine-end.js";
import { failurePausedRunErrors } from "../routines/routine-failure-pause.js";
import { postRoutineNotice, routineEditChange, routineEdited } from "../routines/routine-notice.js";
import type { RoutineEvents } from "../routines/routine-triggers.js";
import { hasRoutineEvents, routineEventsView } from "../routines/routine-triggers.js";
import {
  firstWatchCheck,
  parseRoutineWatch,
  parseRoutineWatchState,
  validateRoutineWatch,
  watchWithInterval,
} from "../routines/routine-watch.js";
import type { ResolvedSchedule, ScheduleToolDeps } from "./schedule-support.js";
import {
  activeRoutineConflict,
  carriedRunAtForTimezone,
  compactScheduleInput,
  ensureWebhookKey,
  eventsResult,
  hasScheduleTiming,
  isScheduleValueProvided,
  ONE_SHOT_FIELDS,
  resolveScheduleTiming,
  routineEventsFor,
  SCHEDULE_TIMING_FIELDS,
  scheduleTimingArgs,
  sharedAccountZone,
  toolRoutineEnd,
  userTimeZone,
  webhookKeyStore,
  withNow,
} from "./schedule-support.js";
import { describeRoutineTiming, routineChanges } from "./schedule-update-view.js";
import { editText } from "./text-edits.js";

export {
  changeUserTimezone,
  compactScheduleInput,
  eventsResult,
  filterBuiltinToolsForRun,
  filterBuiltinToolsForThread,
  isOneShotRoutineCron,
  isScheduleValueProvided,
  MAX_ACTIVE_ROUTINES_PER_BOT,
  ONCE_ROUTINE_CRON,
  type ResolvedSchedule,
  ROUTINE_RUN_HIDDEN_TOOLS,
  resolveScheduleTiming,
  SCHEDULE_TIMING_FIELDS,
  SCHEDULE_TOOL_NAMES,
  type ScheduleToolDeps,
  scheduleTimingArgs,
  toolRoutineEnd,
  userTimeZone,
} from "./schedule-support.js";
/** Persist and enqueue a bot routine that wakes in the originating thread. */
export async function createScheduleFromTool(
  deps: ScheduleToolDeps,
  input: {
    spaceId: string;
    botId: string;
    userId: string;
    threadId: string;
    target?: { botId: string; threadId: string };
    name: string;
    prompt: string;
    inChat?: boolean;
    timezone?: string;
    schedule: Record<string, unknown>;
    /** The tool's `on`: events that start the routine besides its timing, or instead of it. */
    on?: unknown;
    endAt?: string;
    endTimezone?: string;
  },
) {
  const routineBotId = input.target?.botId ?? input.botId;
  const routineThreadId = input.target?.threadId ?? input.threadId;
  const name = input.name.trim();
  const prompt = input.prompt.trim();
  if (!name) return { error: "name is required." };
  if (!prompt) return { error: "prompt is required." };

  const conflict = await activeRoutineConflict(deps.prisma, {
    spaceId: input.spaceId,
    botId: routineBotId,
    threadId: routineThreadId,
    name,
  });
  if (conflict) return { error: conflict };

  if (input.timezone !== undefined) {
    const parsedTimezone = TimeZoneSchema.safeParse(input.timezone);
    if (!parsedTimezone.success) {
      return { error: parsedTimezone.error.issues.map((issue) => issue.message).join("; ") };
    }
  }
  const resolvedEvents = await routineEventsFor(deps, {
    spaceId: input.spaceId,
    botId: routineBotId,
    userId: input.userId,
    on: input.on,
    oneShot: ONE_SHOT_FIELDS.some((field) => isScheduleValueProvided(input.schedule[field])),
  });
  if ("error" in resolvedEvents) return { error: resolvedEvents.error };
  const { events } = resolvedEvents;
  if (input.schedule.watch !== undefined) {
    return createWatchFromTool(deps, { ...input, name, prompt, events });
  }
  // Only events start it: no timing, so nothing to wake.
  const eventsOnly = hasRoutineEvents(events) && !hasScheduleTiming(input.schedule);
  if (eventsOnly && isScheduleValueProvided(input.schedule.startAt)) {
    return { error: "startAt is only for repeating schedules." };
  }
  // The timing is checked again at the insert, in the zone it is saved in; checking it here
  // first means a routine that cannot be saved makes no key.
  if ((events.webhookEnabled || events.githubEnabled) && (!eventsOnly || input.endAt)) {
    const zone = input.timezone ?? (await userTimeZone(deps.prisma, input.userId));
    const timing = eventsOnly ? null : resolveScheduleTiming(input.schedule, zone);
    if (timing && !timing.ok) return { error: timing.error };
    const end = toolRoutineEnd(input.endAt, zone, {
      crons: timing?.ok ? [timing.cron] : [],
      watch: null,
      nextRunAt: timing?.ok ? timing.nextRunAt : null,
      events: true,
    });
    if ("error" in end) return end;
  }
  const keyError = await ensureWebhookKey(
    deps,
    { spaceId: input.spaceId, botId: routineBotId, userId: input.userId },
    events,
  );
  if (keyError) return { error: keyError };
  // A named zone needs no coordination with a zone change. The account's zone is read
  // under a share lock in the same transaction as the insert, so the two cannot cross.
  let wakeAt: Date | undefined;
  const insertRoutine = (client: Pick<Prisma.TransactionClient, "routine">, timezone: string) => {
    const resolved: ResolvedSchedule = eventsOnly
      ? { ok: true, cron: "", nextRunAt: new Date(0), oneShot: false }
      : resolveScheduleTiming(input.schedule, timezone);
    if (!resolved.ok) return { error: resolved.error } as const;
    const endAt =
      input.endAt && input.endTimezone
        ? routineEndInZone(new Date(input.endAt), input.endTimezone, timezone)?.toISOString()
        : input.endAt;
    const end = toolRoutineEnd(endAt, timezone, {
      crons: eventsOnly ? [] : [resolved.cron],
      watch: null,
      nextRunAt: eventsOnly ? null : resolved.nextRunAt,
      events: hasRoutineEvents(events),
    });
    if ("error" in end) return { error: end.error } as const;
    wakeAt = eventsOnly ? undefined : resolved.nextRunAt;
    return client.routine.create({
      data: {
        spaceId: input.spaceId,
        botId: routineBotId,
        userId: input.userId,
        threadId: routineThreadId,
        name,
        prompt,
        crons: eventsOnly ? [] : [resolved.cron],
        timezone,
        notify: true,
        inChat: input.inChat ?? false,
        active: true,
        ...events,
        nextRunAt: eventsOnly ? null : resolved.nextRunAt,
        endsAt: end.endsAt,
      },
    });
  };
  const row =
    input.timezone !== undefined
      ? await insertRoutine(deps.prisma, input.timezone)
      : await deps.prisma.$transaction(async (tx) => {
          const timezone = await sharedAccountZone(tx, input.userId);
          return insertRoutine(tx, timezone);
        });
  if ("error" in row) return { error: row.error };

  try {
    if (wakeAt) await deps.jobs.enqueue(routineWakeupJob(row.id, wakeAt));
  } catch {
    try {
      await deps.prisma.routine.delete({ where: { id: row.id } });
    } catch {
      // Do not soft-return while the row may still be active.
      await deps.prisma.routine.update({
        where: { id: row.id },
        data: { active: false, nextRunAt: null },
      });
    }
    return { error: "Could not schedule the reminder. Try again." };
  }

  try {
    await deps.events.append({
      spaceId: input.spaceId,
      threadId: routineThreadId,
      botId: routineBotId,
      type: "routine.created",
      payload: { name: row.name },
    });
  } catch {
    // Match routines.create: the reminder is live even if the thread signal fails.
  }
  await deps.events.publishSpaceChange?.(input.spaceId, "routines");
  await postRoutineNotice(deps, {
    spaceId: input.spaceId,
    threadId: routineThreadId,
    botId: routineBotId,
    change: "created",
    name: row.name,
    routine: { webhookEnabled: row.webhookEnabled, active: row.active },
  });

  return {
    ok: true as const,
    routineId: row.id,
    name: row.name,
    cron: row.crons[0],
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    oneShot: isOneShotRoutineCrons(row.crons),
    ...describeRoutineTiming(row),
    ...eventsResult(events),
  };
}

/** `schedule_create` tool arguments as createScheduleFromTool takes them. */
export function scheduleCreateFields(args: Record<string, unknown>) {
  return {
    name: String(args.name ?? ""),
    prompt: String(args.prompt ?? ""),
    inChat: args.inChat === true,
    timezone: args.timezone ? String(args.timezone) : undefined,
    schedule: compactScheduleInput({ ...scheduleTimingArgs(args), watch: args.watch }),
    on: isScheduleValueProvided(args.on) ? args.on : undefined,
    endAt: isScheduleValueProvided(args.endAt) ? String(args.endAt) : undefined,
  };
}

/**
 * What createScheduleFromTool refuses before it writes anything, apart from the watch checks
 * that need the bot's computer or tools. Checked before the approval gate as well, so a
 * routine that cannot be saved shows no approval card.
 */
export async function scheduleCreateError(
  deps: Pick<ScheduleToolDeps, "prisma" | "inboundEmailDomain">,
  input: { spaceId: string; botId: string; userId: string; threadId: string } & ReturnType<
    typeof scheduleCreateFields
  >,
): Promise<string | undefined> {
  const { prisma } = deps;
  const name = input.name.trim();
  if (!name) return "name is required.";
  if (!input.prompt.trim()) return "prompt is required.";
  const conflict = await activeRoutineConflict(prisma, { ...input, name });
  if (conflict) return conflict;
  if (input.timezone !== undefined) {
    const parsedTimezone = TimeZoneSchema.safeParse(input.timezone);
    if (!parsedTimezone.success) {
      return parsedTimezone.error.issues.map((issue) => issue.message).join("; ");
    }
  }
  const events = await routineEventsFor(deps, {
    ...input,
    oneShot: ONE_SHOT_FIELDS.some((field) => isScheduleValueProvided(input.schedule[field])),
  });
  if ("error" in events) return events.error;
  const timezone = async () => input.timezone ?? (await userTimeZone(prisma, input.userId));
  const endError = async (timing: { crons: string[]; watch: unknown; nextRunAt: Date | null }) => {
    if (input.endAt === undefined) return undefined;
    const zone = await timezone();
    const end = toolRoutineEnd(input.endAt, zone, {
      ...timing,
      events: hasRoutineEvents(events.events),
    });
    return "error" in end ? end.error : undefined;
  };
  if (input.schedule.watch !== undefined) {
    const parsed = scheduleWatch(input.schedule);
    if (!parsed.success) return parsed.error;
    return endError({ crons: [], watch: parsed.data, nextRunAt: firstWatchCheck() });
  }
  if (hasRoutineEvents(events.events) && !hasScheduleTiming(input.schedule)) {
    return isScheduleValueProvided(input.schedule.startAt)
      ? "startAt is only for repeating schedules."
      : endError({ crons: [], watch: null, nextRunAt: null });
  }
  const resolved = resolveScheduleTiming(input.schedule, await timezone());
  if (!resolved.ok) return resolved.error;
  return endError({ crons: [resolved.cron], watch: null, nextRunAt: resolved.nextRunAt });
}

/** The watch of a `schedule_create` call, which takes no other timing. */
function scheduleWatch(
  schedule: Record<string, unknown>,
): { success: true; data: RoutineWatch } | { success: false; error: string } {
  const others = Object.keys(schedule).filter((key) => key !== "watch");
  if (others.length) {
    const named =
      others.length > 1 ? `${others.slice(0, -1).join(", ")} or ${others.at(-1)}` : others[0];
    return {
      success: false,
      error: `A watch takes no schedule: it checks every watch.everyMinutes minutes (${ROUTINE_WATCH_MIN_MINUTES} to 1440). Call again without ${named}.`,
    };
  }
  // Some models send the object as JSON text; take it either way.
  let raw = schedule.watch;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {
        success: false,
        error: 'watch must be an object like {"kind":"files","paths":["inbox/"]}.',
      };
    }
  }
  const parsed = ScheduleWatchSchema.safeParse(raw);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues.map((issue) => issue.message).join("; ") };
  }
  return { success: true, data: parsed.data };
}

/** A routine that runs when something changes, from `schedule_create` with `watch`. */
async function createWatchFromTool(
  deps: ScheduleToolDeps,
  input: {
    spaceId: string;
    botId: string;
    userId: string;
    threadId: string;
    name: string;
    prompt: string;
    timezone?: string;
    schedule: Record<string, unknown>;
    events: RoutineEvents;
    endAt?: string;
  },
) {
  const parsed = scheduleWatch(input.schedule);
  if (!parsed.success) return { error: parsed.error };
  try {
    // Match routine editing's space boundary before creating unattended work.
    const bot = await deps.prisma.bot.findFirst({
      where: { id: input.botId, spaceId: input.spaceId, archivedAt: null },
      include: { computer: true },
    });
    if (!bot) return { error: "Bot not found." };
    await validateRoutineWatch(deps, parsed.data, input, bot.computer);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid change trigger." };
  }
  const nextRunAt = firstWatchCheck();
  if ((input.events.webhookEnabled || input.events.githubEnabled) && input.endAt) {
    const zone = input.timezone ?? (await userTimeZone(deps.prisma, input.userId));
    const end = toolRoutineEnd(input.endAt, zone, {
      crons: [],
      watch: parsed.data,
      nextRunAt,
      events: true,
    });
    if ("error" in end) return end;
  }
  const keyError = await ensureWebhookKey(deps, input, input.events);
  if (keyError) return { error: keyError };
  // As with a timed routine, a defaulted zone is read under a share lock in the same
  // transaction as the insert, so a zone change cannot cross the creation.
  const insertWatch = (client: Pick<Prisma.TransactionClient, "routine">, timezone: string) => {
    const end = toolRoutineEnd(input.endAt, timezone, {
      crons: [],
      watch: parsed.data,
      nextRunAt,
      events: hasRoutineEvents(input.events),
    });
    if ("error" in end) return { error: end.error } as const;
    return client.routine.create({
      data: {
        spaceId: input.spaceId,
        botId: input.botId,
        userId: input.userId,
        threadId: input.threadId,
        name: input.name,
        prompt: input.prompt,
        crons: [],
        timezone,
        notify: true,
        active: true,
        watch: parsed.data as Prisma.InputJsonValue,
        ...input.events,
        nextRunAt,
        endsAt: end.endsAt,
      },
    });
  };
  const row =
    input.timezone !== undefined
      ? await insertWatch(deps.prisma, input.timezone)
      : await deps.prisma.$transaction(async (tx) => {
          const timezone = await sharedAccountZone(tx, input.userId);
          return insertWatch(tx, timezone);
        });
  if ("error" in row) return { error: row.error };
  try {
    await deps.jobs.enqueue(routineWakeupJob(row.id, nextRunAt));
  } catch {
    await deps.prisma.routine
      .update({ where: { id: row.id }, data: { active: false, nextRunAt: null } })
      .catch(() => undefined);
    return { error: "Could not start the watch. Try again." };
  }
  try {
    await deps.events.append({
      spaceId: input.spaceId,
      threadId: input.threadId,
      botId: input.botId,
      type: "routine.created",
      payload: { name: row.name },
    });
  } catch {
    // The watch is live even if the thread signal fails.
  }
  await deps.events.publishSpaceChange?.(input.spaceId, "routines");
  await postRoutineNotice(deps, {
    spaceId: input.spaceId,
    threadId: input.threadId,
    botId: input.botId,
    change: "created",
    name: row.name,
    routine: { webhookEnabled: row.webhookEnabled, active: row.active },
  });
  return {
    ok: true as const,
    routineId: row.id,
    name: row.name,
    watch: parsed.data,
    ...(row.endsAt ? { endAt: describeRoutineTiming(row).endAt } : {}),
    note: `Takes a first reading now, then checks every ${parsed.data.everyMinutes} minutes and runs only when it changes.`,
    ...eventsResult(input.events),
  };
}

/**
 * List bot routines (every member's) from every chat. In a group, each says whether it posts
 * in that group (`inThisChat`), the only ones the group can change.
 */
export async function listSchedulesFromTool(
  deps: Pick<ScheduleToolDeps, "prisma">,
  input: { spaceId: string; botId: string; groupThreadId?: string },
) {
  const rows = await deps.prisma.routine.findMany({
    where: { spaceId: input.spaceId, botId: input.botId },
    orderBy: { createdAt: "desc" },
  });
  const lastRunErrors = await failurePausedRunErrors(deps.prisma, rows);
  return {
    ...(input.groupThreadId ? { note: GROUP_LIST_NOTE } : {}),
    routines: rows.map((row) => ({
      routineId: row.id,
      name: row.name,
      prompt: row.prompt,
      crons: row.crons,
      inChat: row.inChat,
      active: row.active,
      ...(lastRunErrors.has(row.id) ? { lastRunError: lastRunErrors.get(row.id) } : {}),
      nextRunAt: row.nextRunAt?.toISOString() ?? null,
      oneShot: isOneShotRoutineCrons(row.crons),
      ...(row.modelProvider && row.modelId
        ? { model: { provider: row.modelProvider, id: row.modelId } }
        : {}),
      ...describeRoutineTiming(row),
      ...(row.watch ? { watch: row.watch, lastCheck: parseRoutineWatchState(row.watchState) } : {}),
      ...(hasRoutineEvents(row) ? { on: routineEventsView(row) } : {}),
      ...(input.groupThreadId ? { inThisChat: row.threadId === input.groupThreadId } : {}),
    })),
  };
}

const GROUP_LIST_NOTE =
  "inThisChat marks the routines this group chat can change; change the others from the bot's own chat.";

/**
 * Why a group run cannot find a routine. One the bot has outside the group (`where`, without the
 * group's thread) can be changed from the bot's own chat, which reaches all of its routines.
 */
async function groupNotFoundError(
  prisma: ScheduleToolDeps["prisma"],
  where: Prisma.RoutineWhereInput,
) {
  const elsewhere = await prisma.routine.findFirst({ where, select: { id: true } });
  return {
    error: elsewhere
      ? "That routine is not this group chat's. Change it from the bot's own chat."
      : "Schedule not found.",
  };
}

/** Steers away from cancel and recreate: a new command watch asks the user again. */
const WATCH_RETIME_ERROR =
  "This routine is a watch: it has no schedule or timezone. Change how often it checks with everyMinutes instead; do not cancel and recreate it.";

/**
 * Edit one of this bot's routines in place: name, prompt, whether it runs in its chat, timing
 * (with startAt), a watch's interval, or active.
 * Scoped like cancel, so another bot's or another thread's routine reads as not found.
 */
export async function updateScheduleFromTool(
  deps: ScheduleToolDeps,
  input: {
    spaceId: string;
    botId: string;
    userId: string;
    /** The thread the change is announced in. */
    threadId: string;
    /** In a group, only that thread's routines. */
    scopeThreadId?: string;
    routineId: string;
    name?: string;
    prompt?: string;
    /** Changes to the stored prompt, in place of a whole new one. */
    promptEdits?: unknown;
    inChat?: boolean;
    active?: boolean;
    timezone?: string;
    schedule: Record<string, unknown>;
    /** A watch's new check interval, in minutes. */
    everyMinutes?: unknown;
    /** Replaces the routine's events; an empty object removes them. */
    on?: unknown;
    endAt?: string;
    /**
     * The name and prompt an approval was shown against, each only when the call edits that
     * field. A row that moved since then conflicts instead of being overwritten, like an
     * instruction change.
     */
    expected?: { name?: string; prompt?: string };
  },
  /** A preview answers what the save would change, or its error, and writes nothing. */
  options: { preview?: boolean } = {},
) {
  const routineId = input.routineId.trim();
  if (!routineId) return { error: "routineId is required." };
  const name = input.name?.trim();
  let prompt = input.prompt?.trim();
  const editsPrompt = input.promptEdits !== undefined;
  if (editsPrompt && input.prompt !== undefined)
    return { error: "Send either prompt or promptEdits, not both." };
  if (input.name !== undefined && !name) return { error: "name cannot be empty." };
  if (name && name.length > ROUTINE_NAME_MAX_LENGTH)
    return { error: `name must be at most ${ROUTINE_NAME_MAX_LENGTH} characters.` };
  if (input.prompt !== undefined && !prompt) return { error: "prompt cannot be empty." };

  const scope = {
    spaceId: input.spaceId,
    botId: input.botId,
    ...(input.scopeThreadId ? { threadId: input.scopeThreadId } : {}),
  };
  const existing = await deps.prisma.routine.findFirst({
    where: { ...scope, id: routineId, bot: { archivedAt: null } },
  });
  if (!existing) {
    return input.scopeThreadId
      ? groupNotFoundError(deps.prisma, {
          spaceId: input.spaceId,
          botId: input.botId,
          id: routineId,
          bot: { archivedAt: null },
        })
      : { error: "Schedule not found." };
  }
  // An approval saw the row as it reads here; a field this call writes that moved since
  // conflicts rather than being overwritten, so the saved change is never different from the
  // one that was shown.
  if (input.expected?.name !== undefined && input.expected.name !== existing.name) {
    return { error: "The schedule changed while saving. Call schedule_list and try again." };
  }
  if (input.expected?.prompt !== undefined && input.expected.prompt !== existing.prompt) {
    return { error: "The schedule changed while saving. Call schedule_list and try again." };
  }
  // A routine runs with its owner's accounts, so only they change what it does; anyone may pause
  // or resume it, which keeps it theirs.
  if (
    existing.userId !== input.userId &&
    (input.name !== undefined ||
      input.prompt !== undefined ||
      editsPrompt ||
      input.inChat !== undefined ||
      input.timezone !== undefined ||
      input.on !== undefined ||
      input.endAt !== undefined ||
      input.everyMinutes !== undefined ||
      Object.values(input.schedule).some(isScheduleValueProvided))
  ) {
    return {
      error:
        "Only the person who owns this routine can change it. You can still pause or resume it with active, or make the user their own copy with schedule_create.",
    };
  }

  if (editsPrompt) {
    const edited = editText(existing.prompt, input.promptEdits, "promptEdits", "the prompt");
    if (!edited.ok) return { error: edited.error };
    prompt = edited.text;
    if (!prompt.trim()) return { error: "prompt cannot be empty." };
    if (prompt === existing.prompt) return { error: "promptEdits change nothing." };
  }

  let timezone = existing.timezone;
  if (input.timezone !== undefined) {
    const parsed = TimeZoneSchema.safeParse(input.timezone);
    if (!parsed.success) {
      return { error: parsed.error.issues.map((issue) => issue.message).join("; ") };
    }
    timezone = parsed.data;
  }
  const end = routineEndFromText(input.endAt, timezone);
  if ("error" in end) return end;
  const endsAt =
    end.endsAt === undefined
      ? routineEndInZone(existing.endsAt, existing.timezone, timezone)
      : end.endsAt;
  const endChanged = endsAt?.getTime() !== existing.endsAt?.getTime();
  const hasTiming = SCHEDULE_TIMING_FIELDS.some((field) =>
    isScheduleValueProvided(input.schedule[field]),
  );
  const retime =
    hasTiming || isScheduleValueProvided(input.schedule.startAt) || timezone !== existing.timezone;
  const inChat = input.inChat === existing.inChat ? undefined : input.inChat;
  const existingWatch = parseRoutineWatch(existing.watch);
  let watch = existingWatch;
  if (input.everyMinutes !== undefined) {
    const retimed = watchWithInterval(existingWatch, input.everyMinutes);
    if ("error" in retimed) return retimed;
    watch = retimed.watch;
  }
  const watchChanged = watch?.everyMinutes !== existingWatch?.everyMinutes;
  if (
    !retime &&
    !watchChanged &&
    name === undefined &&
    prompt === undefined &&
    inChat === undefined &&
    input.active === undefined &&
    input.on === undefined &&
    input.endAt === undefined
  ) {
    return { error: "Nothing to update." };
  }
  if (retime && existing.watch != null) {
    return { error: WATCH_RETIME_ERROR };
  }
  if (inChat && existing.watch != null) {
    return { error: "A schedule that watches for changes runs alongside its chat." };
  }

  const active = input.active ?? existing.active;
  let crons = existing.crons;
  let nextRunAt = existing.nextRunAt;
  let carried: Date | null = null;
  const oneShot = isOneShotRoutineCrons(existing.crons);
  if (retime) {
    let timing = input.schedule;
    if (!hasTiming) {
      // startAt or a new timezone alone keeps the current repeat.
      if (existing.crons.length !== 1 || oneShot) {
        return {
          error: oneShot
            ? "Give runAt to move a one-time schedule."
            : "Give cron or every/unit along with startAt or timezone.",
        };
      }
      const cron = existing.crons[0] ?? "";
      timing = { ...input.schedule, cron };
      const due = existing.nextRunAt;
      if (!isScheduleValueProvided(input.schedule.startAt) && due && due.getTime() > Date.now()) {
        const moved = carriedRunAtForTimezone(cron, due, existing.timezone, timezone);
        carried = moved.carried;
        if (moved.startAt) timing = { ...timing, startAt: moved.startAt };
      }
    }
    const resolved = resolveScheduleTiming(timing, timezone);
    if (!resolved.ok) return { error: resolved.error };
    crons = [resolved.cron];
    nextRunAt = carried ?? resolved.nextRunAt;
    if (routineEnded(existing)) nextRunAt = runBeforeEnd(nextRunAt, endsAt);
  } else if (active && watchChanged) {
    nextRunAt = firstWatchCheck();
  } else if (
    active &&
    !(existing.active && existing.nextRunAt) &&
    (!routineEnded(existing) || endChanged)
  ) {
    // Resuming: a watch checks right away, a repeat picks its next occurrence from now.
    if (existing.watch != null) nextRunAt = firstWatchCheck();
    else if (oneShot) {
      if (!existing.nextRunAt || existing.nextRunAt.getTime() <= Date.now()) {
        return { error: "This one-time schedule has no time left; give a new runAt." };
      }
    } else {
      const next = nextCronDateAcross(crons, new Date(), timezone);
      nextRunAt = routineEnded(existing) ? runBeforeEnd(next, endsAt) : next;
    }
  }
  if (!active) nextRunAt = null;

  let events: RoutineEvents = {
    webhookEnabled: existing.webhookEnabled,
    githubEnabled: existing.githubEnabled,
    messageProvider: existing.messageProvider,
    emailSenders: RoutineEmailSendersSchema.safeParse(existing.emailSenders).data ?? null,
  };
  if (input.on !== undefined) {
    const resolved = await routineEventsFor(deps, {
      spaceId: input.spaceId,
      botId: input.botId,
      userId: input.userId,
      on: input.on,
      oneShot: isOneShotRoutineCrons(crons),
    });
    if ("error" in resolved) return { error: resolved.error };
    events = resolved.events;
  } else if (isOneShotRoutineCrons(crons) && hasRoutineEvents(events)) {
    return { error: "A one-time schedule takes no events; remove them with on {} first." };
  }
  if (crons.length === 0 && existing.watch == null && !hasRoutineEvents(events)) {
    return { error: "A routine needs a schedule or an event. Cancel it instead." };
  }
  const endError = routineEndError(
    { endsAt, crons, watch: existing.watch, nextRunAt, events: hasRoutineEvents(events) },
    {
      end: end.endsAt !== undefined && endChanged,
      nextRun: endChanged || nextRunAt?.getTime() !== existing.nextRunAt?.getTime(),
    },
  );
  if (endError) return { error: withNow(endError, timezone) };
  const eventsChanged =
    JSON.stringify(routineEventsView(events)) !== JSON.stringify(routineEventsView(existing));
  const timing = describeRoutineTiming({ crons, timezone, nextRunAt, endsAt });
  const result = {
    ok: true as const,
    routineId: existing.id,
    name: name ?? existing.name,
    active,
    crons,
    nextRunAt: nextRunAt?.toISOString() ?? null,
    oneShot: isOneShotRoutineCrons(crons),
    ...timing,
    ...(watch ? { everyMinutes: watch.everyMinutes } : {}),
    ...(eventsChanged || input.on !== undefined ? eventsResult(events) : {}),
    // An unchanged prompt is not echoed; an edited one appears only in `changes`, before and after.
    changes: routineChanges(
      {
        name: existing.name,
        prompt: existing.prompt,
        inChat: existing.inChat,
        active: existing.active,
        ...describeRoutineTiming(existing),
        everyMinutes: existingWatch?.everyMinutes,
        on: routineEventsView(existing),
      },
      {
        name: name ?? existing.name,
        prompt: prompt ?? existing.prompt,
        inChat: inChat ?? existing.inChat,
        active,
        ...timing,
        everyMinutes: watch?.everyMinutes,
        on: routineEventsView(events),
      },
    ),
  };
  // Everything above is a check or a read, so a preview stops here, short of each write, with
  // the answer the save would give: a card built from it can only show a change the save makes.
  if (options.preview) {
    // The save makes the bot's webhook key for the events a call sets, and answers when it cannot.
    if (input.on === undefined) return result;
    const key = webhookKeyStore(deps, events);
    return "error" in key ? { error: key.error } : result;
  }
  // Events the bot sends were checked against the bot's creator, so their key is made even when
  // they match what is saved: a routine saved elsewhere may have none.
  if (input.on !== undefined) {
    const keyError = await ensureWebhookKey(
      deps,
      { spaceId: input.spaceId, botId: input.botId, userId: input.userId },
      events,
    );
    if (keyError) return { error: keyError };
  }
  const timingChanged =
    retime ||
    watchChanged ||
    endChanged ||
    active !== existing.active ||
    nextRunAt?.getTime() !== existing.nextRunAt?.getTime();

  const expectedPrompt = editsPrompt ? existing.prompt : input.expected?.prompt;

  // The owner is part of the write, so a routine that changed hands since the read is left alone.
  // A name or prompt edit writes only those fields, so a run claimed meanwhile keeps its advance;
  // a timing edit applies only if no run advanced the routine since the read.
  const { count } = await deps.prisma.routine.updateMany({
    where: {
      ...scope,
      userId: existing.userId,
      id: existing.id,
      bot: { archivedAt: null },
      ...(timingChanged ? { active: existing.active, nextRunAt: existing.nextRunAt } : {}),
      // A watch added since the read keeps its routine alongside the chat; a new interval applies
      // only to the watch it was read with.
      ...(inChat ? { watch: { equals: Prisma.DbNull } } : {}),
      ...(watchChanged ? { watch: { equals: existing.watch as Prisma.InputJsonValue } } : {}),
      ...(input.expected?.name !== undefined ? { name: input.expected.name } : {}),
      ...(expectedPrompt !== undefined ? { prompt: expectedPrompt } : {}),
    },
    data: {
      ...(name === undefined ? {} : { name }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(inChat === undefined ? {} : { inChat }),
      ...(timingChanged ? { crons, timezone, active, nextRunAt } : {}),
      ...(watchChanged && watch ? { watch: watch as Prisma.InputJsonValue } : {}),
      ...(eventsChanged ? events : {}),
      ...(endChanged ? { endsAt } : {}),
    },
  });
  if (count === 0) {
    return {
      error:
        timingChanged || input.expected || editsPrompt
          ? "The schedule changed while saving. Call schedule_list and try again."
          : "Schedule not found.",
    };
  }
  await deps.events.publishSpaceChange?.(input.spaceId, "routines");

  if (timingChanged) {
    if (active && nextRunAt) await deps.jobs.enqueue(routineWakeupJob(existing.id, nextRunAt));
    else if (existing.active) await deps.jobs.cancel(routineJobKey(existing.id));
  }
  try {
    await deps.events.append({
      spaceId: input.spaceId,
      threadId: existing.threadId ?? input.threadId,
      botId: input.botId,
      type: "routine.updated",
      payload: { routineId: existing.id, active },
    });
  } catch {
    // The change is saved even if the thread signal fails.
  }
  const saved = {
    ...existing,
    ...(name === undefined ? {} : { name }),
    ...(prompt === undefined ? {} : { prompt }),
    ...(inChat === undefined ? {} : { inChat }),
    ...(timingChanged ? { crons, timezone, active, nextRunAt } : {}),
    ...(watchChanged ? { watch } : {}),
    ...(eventsChanged ? events : {}),
    endsAt,
  };
  if (routineEdited(existing, saved)) {
    await postRoutineNotice(deps, {
      spaceId: input.spaceId,
      threadId: existing.threadId,
      botId: input.botId,
      change: routineEditChange(existing, saved),
      name: saved.name,
      routine: { webhookEnabled: saved.webhookEnabled, active: saved.active },
    });
  }

  return result;
}

/** Cancel a bot routine, optionally restricted to the current group thread. */
export async function cancelScheduleFromTool(
  deps: ScheduleToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** In a group, only that thread's routines. */
    threadId?: string;
    routineId?: string;
    name?: string;
  },
) {
  const routineId = input.routineId?.trim();
  const name = input.name?.trim();
  if (!routineId && !name) {
    return { error: "Provide routineId or the exact schedule name to cancel." };
  }

  const scope = {
    spaceId: input.spaceId,
    botId: input.botId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
  };
  if (!routineId && (await deps.prisma.routine.count({ where: { ...scope, name: name! } })) > 1) {
    return { error: `More than one schedule is named "${name}". Pass routineId instead.` };
  }
  const existing = await deps.prisma.routine.findFirst({
    where: { ...scope, ...(routineId ? { id: routineId } : { name: name! }) },
  });
  if (!existing) {
    return input.threadId
      ? groupNotFoundError(deps.prisma, {
          spaceId: input.spaceId,
          botId: input.botId,
          ...(routineId ? { id: routineId } : { name: name! }),
        })
      : { error: "Schedule not found." };
  }

  // The scope is part of the delete, so the routine cannot change hands between the read and it.
  const { count } = await deps.prisma.routine.deleteMany({ where: { ...scope, id: existing.id } });
  if (count === 0) return { error: "Schedule not found." };
  await deps.events.publishSpaceChange?.(input.spaceId, "routines");
  await deps.jobs.cancel(routineJobKey(existing.id));
  await postRoutineNotice(deps, {
    spaceId: input.spaceId,
    threadId: existing.threadId,
    botId: input.botId,
    change: "deleted",
    name: existing.name,
  });
  return { ok: true as const, routineId: existing.id, name: existing.name };
}

// MCP event setup uses the routine editor's server discovery and validation.
const ScheduleWatchSchema = RoutineWatchSchema.safeExtend({
  kind: RoutineWatchSchema.shape.kind.exclude(["mcp"]),
});

/** The watch a `schedule_create` call asks for, including JSON tool input. */
export function watchFromTool(value: unknown): RoutineWatch | undefined {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  const parsed = ScheduleWatchSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Creating unattended shell work requires explicit approval, including JSON tool input. */
export function commandWatchFromTool(value: unknown): string | undefined {
  const watch = watchFromTool(value);
  return watch?.kind === "command" ? watch.command : undefined;
}
