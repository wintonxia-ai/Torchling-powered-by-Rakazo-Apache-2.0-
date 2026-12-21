// @vitest-environment jsdom

import { expect, it } from "vitest";
import {
  denyContent,
  isAuthorizedActive,
  isolationKey,
  shanghaiDay,
  todayAuthorizedRecords,
} from "./model";
import type { ReplayRecord } from "./types";

const nowMs = 1765000000000;

function record(overrides: Partial<ReplayRecord>): ReplayRecord {
  return {
    id: "r-1",
    customer: "客户甲",
    user: "u-10001",
    project: "项目甲",
    scenario: "场景甲",
    assistant: "助手甲",
    at: new Date(nowMs - 3_600_000).toISOString(),
    authorizedUntil: null,
    ...overrides,
  };
}

it("maps the same UTC day across the Shanghai day boundary at 16:00Z", () => {
  expect(shanghaiDay("2026-12-13T15:59:00Z")).toBe("2026-12-13");
  expect(shanghaiDay("2026-12-13T16:00:00Z")).toBe("2026-12-14");
  expect(shanghaiDay("2026-12-13T16:30:00Z")).toBe("2026-12-14");
});

it("treats a null or future deadline as active and a past one as expired", () => {
  expect(isAuthorizedActive(record({ authorizedUntil: null }), nowMs)).toBe(true);
  expect(
    isAuthorizedActive(record({ authorizedUntil: new Date(nowMs + 60_000).toISOString() }), nowMs),
  ).toBe(true);
  expect(
    isAuthorizedActive(record({ authorizedUntil: new Date(nowMs - 60_000).toISOString() }), nowMs),
  ).toBe(false);
});

it("keeps only records from the current Shanghai day whose authorization is still active", () => {
  const fresh = record({ id: "fresh" });
  const staleDay = record({ id: "stale-day", at: new Date(nowMs - 86_400_000).toISOString() });
  const expired = record({
    id: "expired",
    authorizedUntil: new Date(nowMs - 60_000).toISOString(),
  });
  const kept = todayAuthorizedRecords([fresh, staleDay, expired], nowMs);
  expect(kept.map((item) => item.id)).toEqual(["fresh"]);
});

it("denies dual-line content with the dual-line copy", () => {
  for (const reason of ["line1", "line2"] as const) {
    expect(denyContent(reason)).toEqual({
      title: "无法打开双线内容",
      body: "客户通道不能进入内部管理员调试或双线回放。请返回项目助手会话。",
      sub: "双线仅限内部授权角色",
    });
  }
});

it("denies takeover with the takeover copy", () => {
  expect(denyContent("takeover")).toEqual({
    title: "无法进入人工接管",
    body: "客户通道不能进入内部人工接管。请返回项目助手会话。",
    sub: "接管仅限内部授权角色",
  });
});

it("denies previous-day content with the day copy", () => {
  expect(denyContent("day")).toEqual({
    title: "上日内容不可回放",
    body: "按北京时间 Asia/Shanghai，当日 00:00 起不可重放、恢复或导出上日客户内容。",
    sub: "日界已过",
  });
});

it("denies replay with the replay copy", () => {
  expect(denyContent("replay")).toEqual({
    title: "无法查看回放",
    body: "客户通道不能打开内部回放列表。请返回项目助手会话。",
    sub: "回放仅限内部授权角色",
  });
});

it("composes the isolation key from customer, user, project and scenario with slashes", () => {
  expect(isolationKey(record({}))).toBe("客户甲 / u-10001 / 项目甲 / 场景甲");
});
