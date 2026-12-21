import {
  externalClient,
  externalId,
  externalNode,
  taskPolicy,
} from "@rakazo/contracts/external-ai-org";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { z } from "zod";

const version = z.int().positive();
const target = { clientId: externalId, expectedVersion: version };
const percent = z.int().min(0).max(100);
const adminAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("policy"), botId: externalId, policy: taskPolicy }),
  z.strictObject({
    action: z.literal("create"),
    requestId: z.uuid(),
    name: z.string().trim().min(1).max(60),
    charter: z.string().trim().min(1).max(4000),
    nodes: z.array(externalNode).min(1).max(16),
    client: externalClient,
  }),
  z.strictObject({ action: z.literal("audit"), clientId: externalId }),
  z.strictObject({
    action: z.literal("replace"),
    ...target,
    botId: externalId,
    replacementId: externalId,
    replacementName: z.string().trim().min(1).max(120),
  }),
  z.strictObject({ action: z.literal("publish"), ...target, canaryPercent: percent }),
  z.strictObject({
    action: z.literal("offline"),
    ...target,
    offlineNotice: z.string().max(500).optional(),
  }),
]);

export type AdminAction = z.output<typeof adminAction>;
const state = {
  clientId: externalId,
  status: z.enum(["draft", "published", "offline"]),
  version,
  edition: version.nullable(),
};
const service = z.object({ ...state, aiOrgId: z.uuid() });
const audit = z.object({
  ...state,
  canaryPercent: percent,
  nodes: z.array(externalNode),
  turns: z.int().nonnegative(),
  tokens: z.int().nonnegative(),
  costMicros: z.int().nonnegative(),
});
export type Snapshot = z.infer<typeof audit>;

const errors: Record<string, string> = {
  INVALID_BODY: "请核对必填项、标识和数值范围。",
  INVALID_CONFIGURATION: "请核对 Ed25519 公钥、工具地址及域名白名单。",
  PUBLIC_BOT_POLICY_REQUIRED:
    "请先为在岗公共 Bot 配置严格任务策略，绑定 1 至 2 个已核验的专属技能。",
  FORBIDDEN: "无权访问，请核对企业权限、客户端和公共 Bot 台账。",
  VERSION_CONFLICT: "版本或标识冲突，请重新查询并核对最新配置。",
  BODY_TOO_LARGE: "配置超过 512 KiB，请精简后重试。",
  SERVICE_UNAVAILABLE: "对外服务暂不可用，请稍后重试。",
};
export class ServiceError extends Error {
  constructor(readonly code: string) {
    super(Object.hasOwn(errors, code) ? errors[code] : "请求未完成，请重新查询。");
  }
}

function publicEndpoint(value: string) {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
}

export function prepareAction(input: unknown) {
  const checked = adminAction.safeParse(input);
  if (!checked.success) throw new ServiceError("INVALID_BODY");
  const cmd = checked.data;
  if (cmd.action === "create") {
    const { client, nodes } = cmd;
    const { publicKey, tools, callbackBase, allowedToolHosts } = client;
    // A single Ed25519 SubjectPublicKeyInfo, including its fixed DER header.
    const pem = publicKey.match(
      /^-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END PUBLIC KEY-----$/u,
    );
    if (
      !pem ||
      !/^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/u.test(
        pem[1]!.replace(/[\r\n]/gu, ""),
      ) ||
      (callbackBase && !publicEndpoint(callbackBase)) ||
      tools.some(
        (t) =>
          !publicEndpoint(t.endpointUrl) ||
          !allowedToolHosts.includes(new URL(t.endpointUrl).hostname),
      )
    )
      throw new ServiceError("INVALID_CONFIGURATION");
    if (
      new Set(nodes.map((n) => n.nodeId)).size !== nodes.length ||
      new Set(tools.map((t) => t.toolId)).size !== tools.length
    )
      throw new ServiceError("INVALID_BODY");
  }
  return cmd;
}

export async function externalService(
  spaceId: string,
  input: AdminAction,
): Promise<{ version: number } | Snapshot | z.infer<typeof service>> {
  const cmd = prepareAction(input);
  if (!spaceId || /[,\s]/u.test(spaceId)) throw new ServiceError("FORBIDDEN");
  const body = JSON.stringify(cmd);
  if (new TextEncoder().encode(body).length > 524288) throw new ServiceError("BODY_TOO_LARGE");
  const signal = deadlineSignal(20000);
  const response = await fetch("/api/v1/torchling/org/external-services", {
    method: "POST",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "X-Rakazo-Space-Id": spaceId, "Content-Type": "application/json" },
    body,
    signal,
  });
  const data = await readBoundedJsonResponse<unknown>(response, 524288, signal);
  if (response.status !== 200) {
    const error = z.object({ code: z.string() }).safeParse(data);
    throw new ServiceError(error.success ? error.data.code : "UNKNOWN");
  }
  if (cmd.action === "policy") return z.object({ version }).parse(data);
  const result = cmd.action === "audit" ? audit.parse(data) : service.parse(data);
  if (result.clientId !== (cmd.action === "create" ? cmd.client.clientId : cmd.clientId))
    throw new ServiceError("INVALID_RESPONSE");
  return result;
}
