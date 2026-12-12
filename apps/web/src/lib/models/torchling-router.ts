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
    "/api/v1/torchling/router" + (version ? "?source=" + encodeURIComponent(version) : ""),
    {
      headers,
      method: command ? "POST" : "GET",
      body: command ? JSON.stringify(command) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  const json = await response.json();
  if (!response.ok) throw Error(json.error || "未能读取路由设置");
  return json as T;
}

export function accountModelLabel(model: AccountModel, options: readonly AccountModel[]) {
  const duplicate = options.some((m) => m.id !== model.id && m.label === model.label);
  return duplicate ? model.label + " · " + model.connectionName : model.label;
}
export const enableModelDescription =
  "启用后，企业成员可在聊天中选用此模型，调用费用由这条连接承担。";
