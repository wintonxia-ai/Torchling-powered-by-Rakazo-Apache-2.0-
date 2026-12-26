import { deadlineSignal, ResponseBodyTooLargeError, readBoundedJsonResponse } from "@rakazo/core";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { displayText } from "../connected/wave5/schedule-work-api";
import type { Command } from "./cross-org/schemas";
import { auditSchema, commandSchema, decodeCenter, resultSchema } from "./cross-org/schemas";

const endpoint = "/api/v1/torchling/organization-workflows";
export class WorkflowError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
export const denied = (error: unknown) =>
  error instanceof WorkflowError && [401, 403].includes(error.status);

async function request(path: string, signal?: AbortSignal, body?: object, source?: string) {
  const limit = deadlineSignal(15000, signal);
  const response = await fetch(endpoint + path, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: limit,
    headers: {
      "content-type": "application/json",
      ...(source ? { "x-rakazo-space-id": source } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  if (!response.ok) {
    let error: { code?: unknown; message?: unknown } | null = null;
    if (response.headers.get("content-type")?.includes("application/json")) {
      try {
        error = await readBoundedJsonResponse(response, 4096, limit);
      } catch (cause) {
        if (!(cause instanceof SyntaxError || cause instanceof ResponseBodyTooLargeError))
          throw cause;
      }
    }
    throw new WorkflowError(
      response.status,
      typeof error?.message === "string" && error.message.trim()
        ? error.message
        : response.status === 403
          ? "无权访问此工作流"
          : "操作未完成，请重试。",
      typeof error?.code === "string" ? error.code : undefined,
    );
  }
  return { response, limit };
}
// Keep the internal team route independent of the enterprise directory.
export async function workflows<T>(
  signal?: AbortSignal,
  body?: object,
  target?: { teamId: string; spaceId: string },
  source?: string,
) {
  const { response, limit } = await request(
    target ? `?${new URLSearchParams(target)}` : "",
    signal,
    body,
    source,
  );
  return readBoundedJsonResponse<T>(response, 4 * 1024 * 1024, limit);
}
async function read(path: string, signal?: AbortSignal, body?: object, source?: string) {
  const { response, limit } = await request(path, signal, body, source);
  return readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, limit);
}
export async function fetchCrossOrgCenter(signal: AbortSignal) {
  return decodeCenter(await read("", signal));
}
export async function sendCrossOrg(command: Command, source?: string, signal?: AbortSignal) {
  const checked = commandSchema.safeParse(command);
  if (!checked.success) throw Error("请检查流程及交接内容");
  const result = resultSchema.safeParse(await read("", signal, checked.data, source));
  if (!result.success || ("flowId" in command && command.flowId !== result.data.flowId))
    throw new WorkflowError(409, "请刷新最新画布确认结果");
  return result.data;
}
export async function fetchCrossOrgAudit(
  flowId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({ limit: "30" });
  if (cursor) params.set("cursor", cursor);
  const page = auditSchema.parse(
    await read(`/${encodeURIComponent(flowId)}/audit?${params}`, signal),
  );
  if (page.flowId !== flowId) throw new WorkflowError(403, "无权查看此记录");
  return page;
}
export async function downloadArtifact(
  flowId: string,
  runId: string,
  nodeId: string,
  edgeId: string,
  version: number,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({
    flowId,
    runId,
    nodeId,
    edgeId,
    artifactVersion: String(version),
  });
  const { response } = await request(`?${query}`, signal);
  const blob = await response.blob();
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "交付产物";
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
export const live = {
  gcTime: 0,
  staleTime: 0,
  retry: false,
  refetchOnReconnect: true,
  refetchOnWindowFocus: "always" as const,
};
export function time(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export type Step = {
  nodeId: string;
  name: string;
  duty: string;
  assigneeBotId: string;
  entry: string;
  handoff: string;
};
export const states = {
  pending: "待接手",
  running: "进行中",
  blocked: "受阻",
  waiting_review: "待审核",
  completed: "已完成",
};
export function workTitle(title: string) {
  const text = title.trim();
  return !text ||
    /^(?:(?:Bot\s*任务|工作单)[\s·:：-]*[a-z0-9]{6}|[a-f0-9]{6}|(?=[a-z0-9]*\d)[a-z0-9]{6})$/i.test(
      text,
    )
    ? "未命名工作单"
    : text;
}

export type Task = {
  revision: number;
  instanceId: string;
  version: number;
  nodes: Step[];
  title: string;
  taskId: string;
  currentNodeId: string;
  summary: string;
  enteredAt: string;
  updatedAt: string;
  status: keyof typeof states;
  history: {
    at: string;
    status: keyof typeof states;
    summary: string;
    name: string;
    action?: string;
    version?: number;
    fromNodeId?: string;
    nodeId?: string;
  }[];
};
export type Internal = {
  teamId: string;
  spaceId: string;
  aiLeaderBotId: string;
  nodes: Step[];
  version: number;
  members: { id: string; name: string; color: string }[];
  tasks: Task[];
  revisions: { version: number; reason: string; author: string; at: string; nodes: Step[] }[];
};

export function inFlightTasks(data: Internal) {
  return data.tasks.filter((task) => task.status !== "completed");
}

export function trackingTitle(task: Task) {
  const name = workTitle(displayText(task.title));
  if (name !== "未命名工作单" && name !== "〔内部记录〕") return name;
  const step = task.nodes.find((node) => node.nodeId === task.currentNodeId);
  const summary = displayText(task.summary).trim();
  return [step?.name ?? states[task.status], summary || time(task.enteredAt)].join(" · ");
}
