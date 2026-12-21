export type RouterConfig = { base: string | null; version: string; revision: number };
export type RouterModel = { id: string; label: string; modelId: string; provider: string };
export type AccountModel = RouterModel & { connectionName: string };
export type RouterSnapshot = {
  config: RouterConfig;
  models: RouterModel[];
  candidates: AccountModel[];
  versions: { version: string; digest: string }[];
};

export async function callRouter<T = RouterSnapshot>(
  space: string,
  command?: object,
  version?: string,
): Promise<T> {
  const headers: Record<string, string> = { "x-rakazo-space-id": space };
  if (command) headers["content-type"] = "application/json";
  const response = await fetch(
    `/api/v1/torchling/router${version ? `?source=${encodeURIComponent(version)}` : ""}`,
    {
      headers,
      method: command ? "POST" : "GET",
      body: command ? JSON.stringify(command) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  const action = command ? "保存路由设置" : "读取路由设置";
  if (response.status === 401) throw Error("登录已失效，请重新登录炬灵");
  if (response.status === 503) throw Error("路由服务暂不可用，请稍后重试");
  const failure = `${action}失败（HTTP ${response.status}），请刷新后重试`;
  const json = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw Error(failure);
    throw error;
  });
  if (!response.ok || !json || typeof json !== "object") {
    if (response.status < 500 && !response.ok && typeof json?.error === "string")
      throw Error(json.error);
    throw Error(failure);
  }
  return json as T;
}

export function accountModelLabel(model: AccountModel, options: readonly AccountModel[]) {
  const duplicate = options.some((m) => m.id !== model.id && m.label === model.label);
  return duplicate ? `${model.label}（${model.connectionName}）` : model.label;
}
export const enableModelDescription =
  "用于平台智能路由，调用费用由该连接承担。聊天中的手动选项仅来自主模型和备用模型。";
