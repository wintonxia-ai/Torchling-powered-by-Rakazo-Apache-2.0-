import { deadlineSignal } from "@rakazo/core";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
export class TerminalReviewError extends Error {
  constructor(
    message: string,
    readonly status: string,
    readonly botId: string,
    readonly attempt: string,
    readonly workId: string,
  ) {
    super(message);
  }
}
export const root = "/api/torchling/devices";
export type Probe = {
  enabled: true;
  localEnabled: boolean;
  runtime: { runtimeId: string; appVersion: string; hostLabel: string };
  targets: {
    id: string;
    host: string;
    hostId: string;
    name: string;
    agent: string;
    paused: boolean;
    online: boolean;
  }[];
  unavailable: string[];
  repos: { repoId: string; label: string; botId?: string }[];
};
export class UnverifiedRuntime extends Error {}
export async function localJson<T>(space: string, url: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: deadlineSignal(url.endsWith("/execution/dispatch") ? 110000 : 35000),
    method: body ? "POST" : "GET",
    headers: {
      "x-rakazo-space-id": space,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw Error("网络或请求异常，请检查连接后重试。");
  });
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  const data =
    [403, 404].includes(response.status) && !response.headers?.get("content-type")?.includes("json")
      ? null
      : await response.json();
  if (url.endsWith("/execution") && !body) {
    if (response.status === 403)
      throw Error(
        data?.code === "UNVERIFIED_RUNTIME"
          ? "本机小助手待连接，请先在「连接电脑与选择本地工具」核实连接。"
          : "当前账号无权查看本机执行记录。",
      );
    if (response.status === 404) throw Error("本工作单暂无本机执行记录。");
  }
  if (!data) throw Error("暂时无法读取本机状态，请重试。");
  if (
    response.status === 403 &&
    data.code === "UNVERIFIED_RUNTIME" &&
    url.endsWith("/harness") &&
    !body
  )
    throw new UnverifiedRuntime();
  if (!response.ok && typeof data.code === "string" && data.code.startsWith("TERMINAL_REVIEW_"))
    throw new TerminalReviewError(data.error, data.status, data.botId, data.attempt, data.workId);
  if (!response.ok) throw new Error(data.error || "无法核实本机状态");
  return data;
}
export const probe = (space: string) => localJson<Probe>(space, `${root}/local-orca/probe`);
