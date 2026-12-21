import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { recheckSessionOnUnauthorized } from "../../../../lib/query/rpc";
import type { Step, Task } from "../client";

type Interval = {
  node: string;
  label: string;
  visits: number;
  seconds: number;
  shortest: number;
  longest: number;
};
export type Metrics = {
  usageCount: number;
  inFlight: number;
  efficiency: {
    averageSeconds: number | null;
    firstPassRate: number | null;
    currentDwellSeconds: number | null;
    bottleneck: Interval | null;
    distribution: Interval[];
  };
};
export type Rating = {
  id: string;
  version: number;
  score: number;
  comment: string;
  at: string;
  state: "pending" | "notified" | "released";
  response: string | null;
  releasedVersion: number | null;
  respondedAt: string | null;
  metrics: Metrics;
};
export type Workflow = Metrics & {
  workflowId: string;
  version: number;
  name: string;
  purpose: string;
  enabled: boolean;
  roles: Record<string, string> | null;
  nodes: Step[];
  satisfaction: { average: number | null; count: number; people: number; latest: Rating | null };
};
export type Summary = { teamId: string; leader: string; workflows: Workflow[] };
export type Details = {
  workflow: Workflow;
  members: Record<string, string>;
  feedback: Rating[];
  tasks: (Pick<
    Task,
    "title" | "status" | "version" | "summary" | "history" | "enteredAt" | "updatedAt"
  > & { id: string; node: string })[];
  revisions: {
    version: number;
    at: string;
    reason: string;
    nodes: Step[];
    author: string;
    metrics: Metrics;
  }[];
};
export async function request<T>(
  teamId: string,
  path: string,
  signal?: AbortSignal,
  body?: object,
) {
  const limit = deadlineSignal(15000, signal);
  const response = await fetch(
    "/api/v1/torchling/ai-orgs/" + encodeURIComponent(teamId) + "/workflows" + path,
    {
      method: body ? "POST" : "GET",
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
      signal: limit,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  if (!response.ok) {
    const error = response.headers.get("content-type")?.includes("application/json")
      ? await readBoundedJsonResponse<{ message?: string }>(response, 4096, limit)
      : null;
    throw Error(error?.message ?? "暂时无法读取工作流");
  }
  return readBoundedJsonResponse<T>(response, 8 * 1024 * 1024, limit);
}
export function duration(seconds: number | null) {
  if (seconds === null) return "暂无";
  if (seconds < 60) return seconds + " 秒";
  if (seconds < 3600) return Math.round(seconds / 60) + " 分";
  if (seconds < 86400) return (seconds / 3600).toFixed(1) + " 小时";
  return (seconds / 86400).toFixed(1) + " 天";
}
export function rate(percent: number | null) {
  return percent === null ? "暂无" : percent + "%";
}
export function stars(w: Workflow) {
  return w.satisfaction.average === null ? "待评分" : "★ " + w.satisfaction.average.toFixed(1);
}
