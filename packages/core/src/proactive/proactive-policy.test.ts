import { describe, expect, it } from "vitest";
import {
  classifyProactiveTier,
  effectiveProactiveLimits,
  humanWaitExempt,
  isQuietHours,
  nextBriefingWindow,
  proactiveDay,
  proactiveDefaults,
  proactiveOrgDefaults,
  proactiveTimezone,
} from "./proactive-policy.js";

describe("local proactive calendar", () => {
  it("uses a closed start and open end across midnight and weekends", () => {
    expect(isQuietHours(new Date("2026-01-09T13:59:59Z"), null)).toBe(false);
    expect(isQuietHours(new Date("2026-01-09T14:00Z"), "invalid/zone")).toBe(true);
    expect(isQuietHours(new Date("2026-01-10T04:00Z"), "Asia/Shanghai")).toBe(true);
    expect(isQuietHours(new Date("2026-01-11T23:59Z"), null)).toBe(true);
    expect(isQuietHours(new Date("2026-01-12T00:00Z"), null)).toBe(false);
    expect(isQuietHours(new Date("2026-01-12T00:00Z"), "America/New_York")).toBe(true);
    expect(proactiveTimezone("+05:00")).toBe("Asia/Shanghai");
  });
  it("honors weekday windows, a disabled switch and DST", () => {
    const at = new Date("2026-03-08T16:00Z");
    const zone = "America/New_York";
    const { start, end } = proactiveDay(at, zone);
    expect(end.getTime() - start.getTime()).toBe(23 * 3600000);
    const settings = {
      ...proactiveDefaults,
      quietWeekends: false,
      quietStartMin: 720,
      quietEndMin: 780,
    };
    expect(isQuietHours(at, zone, settings)).toBe(true);
    expect(isQuietHours(at, zone, { ...settings, quietEnabled: false })).toBe(false);
    expect(isQuietHours(end, zone, settings)).toBe(false);
  });
  it("defers Friday night to Monday morning and avoids muted windows", () => {
    const at = new Date("2026-01-09T14:01Z");
    expect(nextBriefingWindow(at, null)).toEqual(new Date("2026-01-12T00:30Z"));
    expect(nextBriefingWindow(at, null, { ...proactiveDefaults, quietEndMin: 600 })).toEqual(
      new Date("2026-01-12T10:30Z"),
    );
    expect(nextBriefingWindow(at, null, { ...proactiveDefaults, digestEnabled: false })).toBeNull();
    expect(nextBriefingWindow(at, null, { ...proactiveDefaults, quietStartMin: 480 })).toBeNull();
  });
});
it("defaults to silence and lets only defined urgent sources through", () => {
  for (const kind of ["bot_message", "handoff", "routine_event", "watch_unchanged", "unknown_l2"])
    expect(classifyProactiveTier(kind)).toBe("L0");
  expect(classifyProactiveTier("routine_digest", " NO_RESPONSE ")).toBe("L0");
  expect(classifyProactiveTier("routine_digest", " ")).toBe("L0");
  expect(classifyProactiveTier("stale_task")).toBe("L1");
  for (const kind of [
    "approval_l2",
    "takeover_l2",
    "decision_l2",
    "stuck_work_l2",
    "hop_exhausted_l2",
    "redline_l2",
    "vip_overdue_l2",
  ])
    expect(classifyProactiveTier(kind)).toBe("L2");
});
it("clamps existing preferences even after an administrator lowers policy", () => {
  expect(
    effectiveProactiveLimits(
      { ...proactiveDefaults, monthlyProactiveCapCny: 99, monthlyProactiveTokenCap: 0 },
      { ...proactiveOrgDefaults, defaultBotDailyCap: 0 },
    ),
  ).toEqual({ monthlyProactiveCapCny: 10, monthlyProactiveTokenCap: 0, botDailyProactiveCap: 0 });
});
it("requires a dispatched receipt or a documented brake for human-wait exemption", () => {
  const e = {
    tier: "L2",
    status: "dispatched",
    gateReason: "immediate",
    dispatchedAt: new Date(0),
  };
  expect(humanWaitExempt(e)).toBe(true);
  expect(humanWaitExempt({ ...e, dispatchedAt: null })).toBe(false);
  expect(humanWaitExempt({ ...e, tier: "L1", gateReason: "buffered_quiet_hours" })).toBe(true);
  expect(
    humanWaitExempt({ ...e, tier: "L1", status: "pending", gateReason: "buffered_quiet_hours" }),
  ).toBe(false);
  expect(humanWaitExempt({ ...e, status: "suppressed", gateReason: "suppressed_daily_cap" })).toBe(
    true,
  );
  expect(
    humanWaitExempt({ ...e, status: "suppressed", gateReason: "suppressed_proactive_budget" }),
  ).toBe(true);
  expect(humanWaitExempt({ ...e, status: "suppressed", gateReason: "snoozed" })).toBe(false);
});
