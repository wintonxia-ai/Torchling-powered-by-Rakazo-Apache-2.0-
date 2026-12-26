import { DAY_MS, instantOfWallTime, wallTime } from "../primitives/time.js";

export const proactiveOrgDefaults = {
  monthlyProactiveCapCny: 100,
  monthlyProactiveTokenCap: 5_000_000,
  defaultUserMonthlyCapCny: 10,
  defaultUserMonthlyTokenCap: 300_000,
  defaultBotDailyCap: 2,
};

export type ProactiveOrgPolicy = typeof proactiveOrgDefaults;
export const proactiveDefaults = {
  quietEnabled: true,
  quietStartMin: 1320,
  quietEndMin: 480,
  quietWeekends: true,
  digestEnabled: true,
  morningDigestMin: 510,
  eveningDigestMin: 1110,
  botDailyProactiveCap: 2,
  monthlyProactiveCapCny: null as number | null,
  monthlyProactiveTokenCap: null as number | null,
  routineOfferEnabled: true,
  vipSenderRules: [] as string[],
};
export type ProactiveSettings = typeof proactiveDefaults;

export function effectiveProactiveLimits(settings: ProactiveSettings, org: ProactiveOrgPolicy) {
  return {
    monthlyProactiveCapCny: Math.min(
      settings.monthlyProactiveCapCny ?? org.defaultUserMonthlyCapCny,
      org.defaultUserMonthlyCapCny,
    ),
    monthlyProactiveTokenCap: Math.min(
      settings.monthlyProactiveTokenCap ?? org.defaultUserMonthlyTokenCap,
      org.defaultUserMonthlyTokenCap,
    ),
    botDailyProactiveCap: Math.min(settings.botDailyProactiveCap, org.defaultBotDailyCap),
  };
}

export function proactiveTimezone(value: string | null | undefined) {
  const fallback = "Asia/Shanghai";
  if (!value || /^[+-]/.test(value)) return fallback;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch (error) {
    if (error instanceof RangeError) return fallback;
    throw error;
  }
}

export function proactiveDay(now: Date, zone: string | null) {
  const tz = proactiveTimezone(zone);
  const wall = wallTime(now.getTime(), tz);
  const day = Math.floor(wall / DAY_MS) * DAY_MS;
  return {
    tz,
    day,
    minute: Math.floor((wall - day) / 60000),
    start: new Date(instantOfWallTime(day, tz)),
    end: new Date(instantOfWallTime(day + DAY_MS, tz)),
  };
}

export function isQuietHours(now: Date, zone: string | null, settings = proactiveDefaults) {
  if (!settings.quietEnabled) return false;
  const { day, minute } = proactiveDay(now, zone);
  const weekday = new Date(day).getUTCDay();
  if (settings.quietWeekends && (weekday === 0 || weekday === 6)) return true;
  const { quietStartMin: start, quietEndMin: end } = settings;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

// Return the next real wall-clock slot. A window entirely inside quiet hours
// stays muted. A repeated hour during the autumn clock change is delivered once.
export function nextBriefingWindow(now: Date, zone: string | null, settings = proactiveDefaults) {
  if (!settings.digestEnabled) return null;
  const { day, tz } = proactiveDay(now, zone);
  const slots = [settings.morningDigestMin, settings.eveningDigestMin].sort((a, b) => a - b);
  for (let i = 0; i <= 7; i++) {
    for (const slot of slots) {
      const at = new Date(instantOfWallTime(day + i * DAY_MS + slot * 60000, tz));
      if (at.getTime() + 60000 > now.getTime() && !isQuietHours(at, tz, settings)) return at;
    }
  }
  return null;
}

export type ProactiveSource =
  | "stale_task"
  | "followup_reminder"
  | "wave5_deadline"
  | "goal_cadence"
  | "routine_digest"
  | "evolution_proposal"
  | "mail_signal"
  | "drive_doc_change"
  | "budget_notice"
  | "approval_l2"
  | "takeover_l2"
  | "decision_l2"
  | "stuck_work_l2"
  | "hop_exhausted_l2"
  | "redline_l2"
  | "vip_overdue_l2";

export function classifyProactiveTier(source: string, text?: string) {
  if (text !== undefined && (!text.trim() || text.trim() === "NO_RESPONSE")) return "L0";
  switch (source) {
    case "approval_l2":
    case "takeover_l2":
    case "decision_l2":
    case "stuck_work_l2":
    case "hop_exhausted_l2":
    case "redline_l2":
    case "vip_overdue_l2":
      return "L2";
    case "stale_task":
    case "followup_reminder":
    case "wave5_deadline":
    case "goal_cadence":
    case "routine_digest":
    case "evolution_proposal":
    case "mail_signal":
    case "drive_doc_change":
    case "budget_notice":
      return "L1";
    default:
      return "L0";
  }
}

export function humanWaitExempt(evidence: {
  tier: string;
  status: string;
  gateReason: string;
  dispatchedAt: Date | null;
}) {
  if (evidence.status === "suppressed")
    return (
      evidence.gateReason === "suppressed_daily_cap" ||
      evidence.gateReason === "suppressed_proactive_budget"
    );
  return (
    evidence.status === "dispatched" &&
    !!evidence.dispatchedAt &&
    (evidence.tier === "L2" ||
      (evidence.tier === "L1" && evidence.gateReason === "buffered_quiet_hours"))
  );
}
