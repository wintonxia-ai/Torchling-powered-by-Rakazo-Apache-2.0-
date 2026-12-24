/** The two read-only entries this phase covers. */
export type ConnectedSection = "mail" | "calendar";

/** What the server may say about a connection row. */
export type AccountState = "connected" | "pending" | "expired" | "revoked";

/**
 * Display data for one account. The server decides which section a row belongs to and what its
 * state is; the client only chooses which account to show.
 */
export type SectionAccount = {
  id: string;
  displayName: string;
  providerLabel: string;
  state: AccountState;
};

/** What a state other than connected tells the reader, and what it never shows: old content. */
export function stateNote(state: AccountState): string | null {
  switch (state) {
    case "connected":
      return null;
    case "pending":
      return "正在等待授权完成。如果同意页已关闭，请重新连接。";
    case "expired":
      return "授权已过期或连接异常，需要重新连接。";
    case "revoked":
      return "连接已断开，之前的授权不再可用。";
  }
}

export const mailFolders = [
  { id: "inbox", label: "收件箱" },
  { id: "starred", label: "星标邮件" },
  { id: "drafts", label: "草稿箱" },
  { id: "sent", label: "已发送" },
  { id: "deleted", label: "已删除" },
  { id: "spam", label: "垃圾邮件" },
] as const;

export type MailFolder = (typeof mailFolders)[number]["id"];

export function folderLabel(folder: MailFolder): string {
  return mailFolders.find((entry) => entry.id === folder)?.label ?? "收件箱";
}

export function sameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

export function timeOf(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** "今天 10:16", "昨天", or "12/10" for an instant in the viewer's local time. */
export function mailDay(iso: string, now: Date): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (sameDay(date, now)) return `今天 ${timeOf(date)}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(date, yesterday)) return "昨天";
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function timeRange(event: { startsAt: string; endsAt: string; allDay?: boolean }): string {
  if (event.allDay) return "全天";
  const start = new Date(event.startsAt);
  const end = new Date(event.endsAt);
  return `${timeOf(start)} 至 ${timeOf(end)}`;
}

export const weekdays = ["一", "二", "三", "四", "五", "六", "日"] as const;

export type MonthCell = { date: Date; inMonth: boolean };

/** 42 local days, Monday first, covering the month and the adjacent days shown around it. */
export function monthCells(year: number, month: number): MonthCell[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const cells: MonthCell[] = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(year, month, 1 - offset + index);
    cells.push({ date, inMonth: date.getMonth() === month });
  }
  return cells;
}

export function monthTitle(year: number, month: number): string {
  return `${year}年${month + 1}月`;
}

export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  const shifted = new Date(year, month + delta, 1);
  return { year: shifted.getFullYear(), month: shifted.getMonth() };
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function eventDayKey(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dayKey(date);
}

export function dayLabel(date: Date): string {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** The read-only content window for one month, in the viewer's local time. */
export function monthWindow(year: number, month: number): { from: string; to: string } {
  return {
    from: new Date(year, month, 1).toISOString(),
    to: new Date(year, month + 1, 1).toISOString(),
  };
}

export const workLayers = {
  taskDue: "任务截止",
  execBlocks: "执行时段",
  milestones: "里程碑",
  goalDue: "目标到期",
  routines: "例行触发",
};
export type LayerName = keyof typeof workLayers;
export type ScheduleRow = {
  spaceTimezone?: string;
  spaceId: string;
  name?: string;
  title?: string;
  workId?: string;
  taskNo?: string;
  goalId?: string;
  goalNo?: string;
  milestoneId?: string;
  routineId?: string;
  dateVersion: number;
  canReschedule?: boolean;
  dueLocalDate?: string;
  dueSpaceTz?: string;
  plannedLocalDate?: string;
  spaceTz?: string;
  riskFlags?: unknown[];
  nextRunAt?: string;
  timezone?: string;
  conversation?: import("../tasks/types").ConversationTarget;
};
export type ExecutionBlock = ScheduleRow & {
  blockId: string;
  startUtc: string;
  endUtc: string;
  originTz: string;
  durationMs: number;
  viewerSegments: {
    viewerDate: string;
    segmentStartUtc: string;
    segmentEndUtc: string;
    countedOnceKey: string;
  }[];
};
export type ScheduleFeed = {
  spaceTimezone?: string;
  uid?: string;
  ok: boolean;
  viewerTz: string;
  googleCalendarDependency?: boolean;
  layers: {
    taskDue?: ScheduleRow[];
    goalDue?: ScheduleRow[];
    milestones?: ScheduleRow[];
    routines?: ScheduleRow[];
    execBlocks?: ExecutionBlock[];
    unscheduled?: ScheduleRow[];
  };
  unscheduled?: ScheduleRow[];
};
export type WorkBlock = {
  layer: LayerName;
  objectType: "task" | "goal" | "milestone" | "routine";
  objectId: string;
  fieldKind: "due_date" | "exec_block" | "goal_due" | "milestone_date" | "next_run";
  spaceId: string;
  code: string;
  title: string;
  day: string;
  hour: number;
  time: string;
  zone: string;
  dateVersion: number;
  canReschedule: boolean;
  planned?: string;
  risk?: boolean;
  blockId?: string;
  startUtc?: string;
  durationMs?: number;
  viewerTz: string;
  goalId?: string;
  conversation?: ScheduleRow["conversation"];
};
export function isoDay(day: Date) {
  return [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, "0"),
    String(day.getDate()).padStart(2, "0"),
  ].join("-");
}
export function localParts(utc: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "longOffset",
  }).formatToParts(new Date(utc));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: [get("year"), get("month"), get("day")].join("-"),
    time: `${get("hour")}:${get("minute")}`,
    offset: get("timeZoneName").replace("GMT", "UTC"),
  };
}
// Resolve wall time by round-tripping the offsets on both sides of a transition.
// A gap has no candidates. A repeated hour must be disambiguated by the user.
export function wallInstants(local: string, zone: string) {
  const base = Date.parse(`${local}:00Z`);
  if (!Number.isFinite(base)) return [];
  const offsets = new Set<number>();
  for (const delta of [-86400000, 0, 86400000]) {
    const stamp = base + delta;
    const part = localParts(new Date(stamp).toISOString(), zone);
    offsets.add(Date.parse(`${part.day}T${part.time}:00Z`) - stamp);
  }
  return [...offsets]
    .map((offset) => new Date(base - offset).toISOString())
    .sort()
    .flatMap((utc) => {
      const p = localParts(utc, zone);
      return `${p.day}T${p.time}` === local ? [{ utc, offset: p.offset }] : [];
    });
}
export function scheduleBlocks(feed: ScheduleFeed) {
  const { layers, viewerTz } = feed;
  const blocks: WorkBlock[] = [];
  function project(row: ScheduleRow, layer: LayerName): WorkBlock {
    const milestone = layer === "milestones",
      routine = layer === "routines",
      goal = layer === "goalDue";
    const objectId =
      (milestone ? row.milestoneId : goal ? row.goalId : routine ? row.routineId : row.workId) ??
      "";
    const run = routine && row.nextRunAt ? localParts(row.nextRunAt, viewerTz) : null;
    return {
      layer,
      objectId,
      objectType: milestone ? "milestone" : goal ? "goal" : routine ? "routine" : "task",
      fieldKind: milestone
        ? "milestone_date"
        : goal
          ? "goal_due"
          : routine
            ? "next_run"
            : layer === "execBlocks"
              ? "exec_block"
              : "due_date",
      spaceId: row.spaceId,
      code: (goal || milestone ? row.goalNo : row.taskNo) ?? "",
      title: row.title ?? row.name ?? workLayers[layer],
      day: run?.day ?? (milestone ? row.plannedLocalDate : row.dueLocalDate) ?? "",
      hour: run ? Number(run.time.slice(0, 2)) : -1,
      time: run?.time ?? "",
      zone:
        row.spaceTimezone ??
        feed.spaceTimezone ??
        row.dueSpaceTz ??
        row.spaceTz ??
        row.timezone ??
        "",
      dateVersion: row.dateVersion,
      canReschedule:
        !routine &&
        row.canReschedule === true &&
        !!objectId &&
        !!row.spaceId &&
        (layer === "execBlocks" ||
          !!(row.spaceTimezone ?? feed.spaceTimezone ?? row.dueSpaceTz ?? row.spaceTz)) &&
        row.dateVersion > 0,
      planned: row.plannedLocalDate,
      risk: !!row.riskFlags?.length,
      viewerTz,
      goalId: row.goalId,
      conversation: row.conversation,
    };
  }
  for (const key of ["taskDue", "milestones", "goalDue", "routines"] as const)
    for (const row of layers[key] ?? []) blocks.push(project(row, key));
  for (const row of layers.unscheduled ?? feed.unscheduled ?? [])
    blocks.push(project(row, row.goalId && !row.workId ? "goalDue" : "taskDue"));
  const due = new Map(blocks.filter((b) => b.layer === "taskDue").map((b) => [b.objectId, b]));
  for (const row of layers.execBlocks ?? []) {
    const task = due.get(row.workId ?? "");
    const base = project(row, "execBlocks");
    for (const segment of row.viewerSegments) {
      const { segmentStartUtc: start, segmentEndUtc: end, viewerDate: day } = segment;
      if (!(Date.parse(start) < Date.parse(end))) continue;
      const a = localParts(start, viewerTz),
        b = localParts(end, viewerTz);
      const time = `${a.time}–${b.day === day ? b.time : "24:00"}`;
      blocks.push({
        ...base,
        day,
        hour: Number(a.time.slice(0, 2)),
        time,
        zone: row.originTz,
        spaceId: row.spaceId ?? task?.spaceId ?? "",
        title: row.title ?? task?.title ?? base.title,
        blockId: row.blockId,
        startUtc: row.startUtc,
        durationMs: Date.parse(row.endUtc) - Date.parse(row.startUtc),
      });
    }
  }
  const unique = new Map<string, WorkBlock>();
  for (const block of blocks) {
    const key = JSON.stringify([
      block.spaceId,
      block.layer,
      block.objectId,
      block.blockId,
      block.day,
    ]);
    if (!unique.has(key)) unique.set(key, block);
  }
  return [...unique.values()];
}

export type NativeEvent = {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  allDay: boolean;
  notes: string;
  revision: number;
  own: boolean;
  seriesId: string | null;
  seriesRevision?: number;
  occurrenceKey: string | null;
  meetingId: string | null;
  response: string | null;
  reminded: boolean;
  source?: "external_mail";
  tainted?: true;
};

type Invitee = { email: string; isExternal: boolean };
type InvitationMethod = "REQUEST" | "CANCEL";
export type InvitationPreview = {
  title: string;
  method: InvitationMethod;
  startIso: string;
  endIso: string;
  tzid: string;
  rrule: string | null;
  attendees: Invitee[];
  previewDigest: string;
  proof: string;
  expiresAt: number;
};
export type InvitationState = {
  pending: { method: InvitationMethod; previewDigest: string; recipients: string[] } | null;
  delivery: {
    deliveryId: string;
    revision: number;
    method: InvitationMethod;
    status: "sent" | "partial_failed" | "cancelled" | "failed";
    attendees: (Invitee & {
      deliveryStatus: "pending" | "sent" | "failed" | "skipped";
      partstat: "NEEDS-ACTION" | "ACCEPTED" | "DECLINED" | "TENTATIVE";
      replySequence: number;
      repliedAt?: string | null;
    })[];
  } | null;
};
