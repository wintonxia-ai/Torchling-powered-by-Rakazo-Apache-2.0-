import {
  externalClient,
  externalId,
  externalNode,
  taskPolicy,
} from "@rakazo/contracts/external-ai-org";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { z } from "zod";

export type BotChoice = {
  id: string;
  name: string;
  botScope?: BotScope;
  projectId?: string;
  projectSpaceId?: string;
  projectSpaceName?: string;
  custodianUserId?: string;
  custodianName?: string;
  externalPublishAuthorized?: boolean;
  hasPolicy?: boolean;
  boundSkills?: string[];
  version?: number;
  scope?: string;
};

const version = z.int().positive();
const target = { clientId: externalId, expectedVersion: version };
const percent = z.int().min(0).max(100);
export const botScope = z.enum(["enterprise_public", "project_public"]);
export type BotScope = z.infer<typeof botScope>;
const adminAction = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("policy"),
    botId: externalId,
    policy: taskPolicy,
    botScope: botScope.optional(),
  }),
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
  z.strictObject({ action: z.literal("candidates") }),
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("authorizeProjectBot"),
    botId: externalId,
    authorized: z.boolean(),
    expectedVersion: version,
  }),
  z.strictObject({
    action: z.literal("reassignCustodian"),
    botId: externalId,
    custodianUserId: externalId,
    expectedVersion: version,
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
const candidateRow = z.object({
  botId: z.string().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  botName: z.string().optional(),
  botScope: botScope.optional(),
  scope: z.string().optional(),
  projectSpaceId: z.string().optional(),
  projectSpaceName: z.string().optional(),
  projectId: z.string().optional(),
  custodianUserId: z.string().optional(),
  custodianName: z.string().optional(),
  externalPublishAuthorized: z.boolean().optional(),
  hasPolicy: z.boolean().optional(),
  boundSkills: z.array(z.string()).optional(),
  boundSkillIds: z.array(z.string()).optional(),
  version: z.int().positive().optional(),
});
const serviceRow = z.object({
  clientId: externalId,
  name: z.string().optional(),
  status: z.enum(["draft", "published", "offline"]),
  version,
  edition: version.nullable().optional(),
  canaryPercent: percent.optional(),
  nodes: z.array(externalNode).optional(),
  botScopes: z.array(botScope).optional(),
});
export type ServiceSummary = z.infer<typeof serviceRow>;

const errors: Record<string, string> = {
  INVALID_BODY: "请核对必填项、标识和数值范围。",
  INVALID_CONFIGURATION: "请核对 Ed25519 公钥、工具地址及域名白名单。",
  PUBLIC_BOT_POLICY_REQUIRED:
    "请先为已授权对外服务的 Bot 配置严格任务策略，绑定 1 至 2 个已核验的专属技能。",
  BOT_POLICY_REQUIRED:
    "请先为已授权对外服务的 Bot 配置严格任务策略，绑定 1 至 2 个已核验的专属技能。",
  FORBIDDEN: "无权访问，请核对企业权限、客户端和对外服务 Bot 资格。",
  VERSION_CONFLICT: "版本或标识冲突，请重新查询并核对最新配置。",
  EXTERNAL_DUTY_ACTIVE: "该 Bot 仍在对外服务中，请先补位替换成员，或先整组下线。",
  BODY_TOO_LARGE: "配置超过 512 KiB，请精简后重试。",
  SERVICE_UNAVAILABLE: "对外服务暂不可用，请稍后重试。",
};
export class ServiceError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(Object.hasOwn(errors, code) ? errors[code] : "请求未完成，请重新查询。");
  }
}

function publicEndpoint(value: string) {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
}

function asScope(row: z.infer<typeof candidateRow>, fallback: BotScope): BotScope {
  if (row.botScope) return row.botScope;
  if (row.scope === "project_public" || row.scope === "project") return "project_public";
  if (row.projectSpaceId || row.projectId) return "project_public";
  return fallback;
}

function asCandidate(row: z.infer<typeof candidateRow>, fallback: BotScope): BotChoice | null {
  const id = row.botId ?? row.id;
  const name = row.name ?? row.botName;
  if (!id || !name) return null;
  const scope = asScope(row, fallback);
  return {
    id,
    name,
    botScope: scope,
    projectId: row.projectId,
    projectSpaceId: row.projectSpaceId ?? row.projectId,
    projectSpaceName: row.projectSpaceName,
    custodianUserId: row.custodianUserId,
    custodianName: row.custodianName,
    externalPublishAuthorized:
      scope === "project_public" ? row.externalPublishAuthorized === true : true,
    hasPolicy: row.hasPolicy,
    boundSkills: row.boundSkills ?? row.boundSkillIds ?? [],
    version: row.version,
  };
}

function rowsOf(data: unknown, keys: string[]) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const record = data as Record<string, unknown>;
  for (const key of keys) {
    if (Array.isArray(record[key])) return record[key];
  }
  return [];
}

export function readCandidates(data: unknown): BotChoice[] | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const grouped =
    Array.isArray(record.enterprisePublic) || Array.isArray(record.projectPublic)
      ? [
          ...(Array.isArray(record.enterprisePublic)
            ? record.enterprisePublic.map((row) => [row, "enterprise_public"] as const)
            : []),
          ...(Array.isArray(record.projectPublic)
            ? record.projectPublic.map((row) => [row, "project_public"] as const)
            : []),
        ]
      : rowsOf(data, ["bots", "candidates", "publicBots", "items"]).map(
          (row) => [row, "enterprise_public"] as const,
        );
  if (
    !Array.isArray(data) &&
    !grouped.length &&
    !("bots" in record) &&
    !("candidates" in record) &&
    !("publicBots" in record) &&
    !("enterprisePublic" in record) &&
    !("projectPublic" in record) &&
    !("items" in record)
  )
    return null;
  const parsed: BotChoice[] = [];
  for (const [row, fallback] of grouped) {
    const checked = candidateRow.safeParse(row);
    if (!checked.success) continue;
    const bot = asCandidate(checked.data, fallback);
    if (bot) parsed.push(bot);
  }
  return parsed;
}

export function readServices(data: unknown): ServiceSummary[] | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const source = rowsOf(data, ["services", "clients", "items"]);
  if (
    !Array.isArray(data) &&
    !source.length &&
    !("services" in record) &&
    !("clients" in record) &&
    !("items" in record)
  )
    return null;
  return source.flatMap((row) => {
    const checked = serviceRow.safeParse(row);
    return checked.success ? [checked.data] : [];
  });
}

export function enterpriseFallback(
  bots: readonly (BotChoice & { projectId?: string; scope?: string })[],
) {
  return bots
    .filter((bot) => !bot.projectId && bot.scope !== "project" && bot.botScope !== "project_public")
    .map((bot) => ({ ...bot, botScope: "enterprise_public" as const }));
}

export function selectableBots(bots: readonly BotChoice[]) {
  return bots.filter(
    (bot) => bot.botScope !== "project_public" || bot.externalPublishAuthorized === true,
  );
}

export function botChoiceLabel(bot: BotChoice) {
  if (bot.botScope === "project_public") {
    const space = bot.projectSpaceName || "项目空间";
    return `[项目公共] ${bot.name}（${space}）`;
  }
  return `[企业公共] ${bot.name}`;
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

export type ServiceResult =
  | { version: number }
  | Snapshot
  | z.infer<typeof service>
  | { bots: BotChoice[] }
  | { services: ServiceSummary[] };

export async function externalService(spaceId: string, input: AdminAction): Promise<ServiceResult> {
  const cmd = prepareAction(input);
  if (!spaceId || /[,\s]/u.test(spaceId)) throw new ServiceError("FORBIDDEN", 403);
  const body = JSON.stringify(
    cmd.action === "policy" ? { action: cmd.action, botId: cmd.botId, policy: cmd.policy } : cmd,
  );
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
    throw new ServiceError(error.success ? error.data.code : "UNKNOWN", response.status);
  }
  if (cmd.action === "candidates") {
    const bots = readCandidates(data);
    if (!bots) throw new ServiceError("INVALID_RESPONSE");
    return { bots };
  }
  if (cmd.action === "list") {
    const services = readServices(data);
    if (!services) throw new ServiceError("INVALID_RESPONSE");
    return { services };
  }
  if (
    cmd.action === "policy" ||
    cmd.action === "authorizeProjectBot" ||
    cmd.action === "reassignCustodian"
  )
    return z.object({ version }).parse(data);
  const result = cmd.action === "audit" ? audit.parse(data) : service.parse(data);
  if (result.clientId !== (cmd.action === "create" ? cmd.client.clientId : cmd.clientId))
    throw new ServiceError("INVALID_RESPONSE");
  return result;
}
