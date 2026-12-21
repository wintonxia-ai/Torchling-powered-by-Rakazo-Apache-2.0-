import { expect, it } from "vitest";
import { dayKey, mailDay, monthCells, monthTitle, shiftMonth, stateNote, timeRange } from "./model";

it("says what an unusable authorization means and shows nothing else", () => {
  expect(stateNote("connected")).toBeNull();
  expect(stateNote("pending")).toContain("等待授权");
  expect(stateNote("expired")).toContain("重新连接");
  expect(stateNote("revoked")).toContain("之前的授权不再可用");
});

it("builds a Monday-first six-week grid around the month", () => {
  const cells = monthCells(2026, 11);
  expect(cells).toHaveLength(42);
  const first = cells[0];
  if (!first) throw new Error("missing first cell");
  expect(dayKey(first.date)).toBe("2026-11-30");
  expect(first.inMonth).toBe(false);
  expect(cells.filter((cell) => cell.inMonth)).toHaveLength(31);
  expect(cells.some((cell) => cell.inMonth && dayKey(cell.date) === "2026-12-13")).toBe(true);
});

it("moves between months across a year boundary and titles the month", () => {
  expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
  expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
  expect(monthTitle(2026, 11)).toBe("2026年12月");
});

it("labels a message day in the viewer's local time", () => {
  const now = new Date(2026, 11, 13, 18, 0);
  expect(mailDay(new Date(2026, 11, 13, 10, 16).toISOString(), now)).toBe("今天 10:16");
  expect(mailDay(new Date(2026, 11, 12, 23, 0).toISOString(), now)).toBe("昨天");
  expect(mailDay(new Date(2026, 11, 10, 9, 0).toISOString(), now)).toBe("12/10");
  expect(mailDay("not-a-date", now)).toBe("");
});

it("formats an event window", () => {
  expect(
    timeRange({
      startsAt: new Date(2026, 11, 13, 10, 0).toISOString(),
      endsAt: new Date(2026, 11, 13, 11, 30).toISOString(),
    }),
  ).toBe("10:00 至 11:30");
  expect(timeRange({ startsAt: "x", endsAt: "y", allDay: true })).toBe("全天");
});
