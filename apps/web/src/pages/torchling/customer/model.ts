import { t } from "@lingui/core/macro";
import type { DenyReason, ReplayRecord } from "./types";

const shanghaiDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" });

export function shanghaiDay(iso: string): string {
  return shanghaiDate.format(new Date(iso));
}

export function isShanghaiToday(iso: string, nowMs: number): boolean {
  return shanghaiDay(iso) === shanghaiDay(new Date(nowMs).toISOString());
}

export function isAuthorizedActive(record: ReplayRecord, nowMs: number): boolean {
  return record.authorizedUntil === null || Date.parse(record.authorizedUntil) > nowMs;
}

export function todayAuthorizedRecords(records: ReplayRecord[], nowMs: number): ReplayRecord[] {
  return records.filter(
    (record) => isShanghaiToday(record.at, nowMs) && isAuthorizedActive(record, nowMs),
  );
}

export function isolationKey(record: ReplayRecord): string {
  return `${record.customer} / ${record.user} / ${record.project} / ${record.scenario}`;
}

export function denyContent(reason: DenyReason): { title: string; body: string; sub: string } {
  if (reason === "line1" || reason === "line2")
    return {
      title: t`无法打开双线内容`,
      body: t`客户通道不能进入内部管理员调试或双线回放。请返回项目助手会话。`,
      sub: t`双线仅限内部授权角色`,
    };
  if (reason === "takeover")
    return {
      title: t`无法进入人工接管`,
      body: t`客户通道不能进入内部人工接管。请返回项目助手会话。`,
      sub: t`接管仅限内部授权角色`,
    };
  if (reason === "day")
    return {
      title: t`上日内容不可回放`,
      body: t`按北京时间 Asia/Shanghai，当日 00:00 起不可重放、恢复或导出上日客户内容。`,
      sub: t`日界已过`,
    };
  return {
    title: t`无法查看回放`,
    body: t`客户通道不能打开内部回放列表。请返回项目助手会话。`,
    sub: t`回放仅限内部授权角色`,
  };
}
