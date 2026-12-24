import {
  AgentIdSchema,
  DigestSchema,
  engineNames as engineLabels,
  localRuntimeLoopback,
  PermissionModeSchema,
  ReasoningEffortSchema,
  WriteApprovalSchema,
} from "@rakazo/contracts/stage-a";
import { z } from "zod";

const id = z.string().min(1);
const count = z.number().int().nonnegative();
const time = z.string().datetime();
const kind = z.enum(["local", "remote"]);
const effort = ReasoningEffortSchema;
export const modes = PermissionModeSchema.options;
const permission = PermissionModeSchema;
const agentId = AgentIdSchema;
const model = z.object({
  modelId: id,
  label: id,
  supportedReasoningEfforts: z.array(effort),
  defaultReasoningEffort: effort.nullable(),
});
const agent = z.object({
  agentId,
  displayName: id,
  milestone: z.enum(["m1_ready", "m2_pending"]),
  status: id,
  dispatchable: z.boolean(),
  fullAccessBotIds: z.array(id).optional(),
  fullAccessReason: id.nullish(),
  binaryVersion: z.string().nullable(),
  protocolVersion: z.string().nullable(),
  providerLabel: id,
  dataScopeNote: id,
  reason: z.string().nullable(),
  models: z.array(model).max(64),
  supportedPermissionModes: z.array(permission),
  defaultPermissionMode: permission.nullable(),
});
const node = z.object({
  deviceId: id,
  name: id,
  nodeKind: kind,
  platform: z.enum(["win32", "darwin", "linux"]),
  osVersion: z.string().nullable(),
  runtimeVersion: z.string().nullable(),
  minClientVersion: z.string().optional(),
  incompatible: z.enum(["protocol_incompatible", "client_withdrawn", "client_too_old"]).nullish(),
  online: z.boolean(),
  enabled: z.boolean(),
  isolationVerified: z.boolean(),
  capabilitiesFresh: z.boolean(),
  capabilityRevision: DigestSchema.optional(),
  lastHeartbeatAt: time.nullable(),
  lastCapabilitiesAt: time.nullable(),
  boundBotCount: count,
  agents: z.array(agent).max(8),
});
const target = z.object({
  deviceId: id,
  agentId,
  modelId: id,
  reasoningEffort: effort,
  permissionMode: permission,
});
const snapshot = target.extend({ deviceName: id });
const prior = snapshot.extend({
  agentId: agentId.nullable(),
  modelId: id.nullable(),
  reasoningEffort: effort.nullable(),
  permissionMode: permission.nullable(),
});
const health = z.enum([
  "node_revoked",
  "node_disabled",
  "node_offline",
  "legacy_binding",
  "profile_required",
  "agent_unavailable",
  "ready",
]);
const binding = prior
  .extend({
    bindingId: id,
    nodeKind: kind.nullable(),
    agentName: id.nullable(),
    revision: count,
    health,
    healthMessage: z.string().nullable(),
  })
  .refine(
    (b) =>
      b.health !== "ready" ||
      (b.agentId && b.agentName && b.modelId && b.permissionMode && b.reasoningEffort),
  );
const bot = z
  .object({
    botId: id,
    name: id,
    spaceId: id,
    spaceKind: z.enum(["private", "ai-organization"]),
    groupTitle: id,
    job: z.string().nullable(),
    color: z.string().nullable(),
    avatar: z.string().nullable(),
    revision: count,
    binding: binding.nullable(),
  })
  .refine((b) => !b.binding || b.binding.revision === b.revision);
export const catalogSchema = z
  .object({
    uid: id,
    homeSpaceId: id,
    runtimeAvailable: z.boolean(),
    canMutate: z.boolean(),
    approvals: z
      .array(z.strictObject({ card: WriteApprovalSchema, digest: DigestSchema }))
      .optional(),
    readOnlyReason: z.string().nullable(),
    limits: z.object({
      pairedLimit: z.literal(10),
      pairedCount: count.max(10),
      onlineLimit: z.literal(8),
      onlineCount: count.max(8),
      onlineLimitReached: z.boolean(),
    }),
    partialErrors: z.array(z.object({ scope: id, targetId: id, code: id, message: id })),
    nodes: z.array(node).max(10),
    bots: z.array(bot),
    retiredBots: z.array(
      z.object({
        botId: id,
        name: id,
        spaceId: id,
        groupTitle: id,
        status: z.literal("已卸任"),
        lastBoundDeviceName: z.string().nullable(),
      }),
    ),
  })
  .refine(
    (c) =>
      new Set([...c.bots, ...c.retiredBots].map((b) => b.botId)).size ===
        c.bots.length + c.retiredBots.length &&
      new Set(c.nodes.map((n) => n.deviceId)).size === c.nodes.length &&
      c.bots.every((b) => b.spaceKind !== "private" || b.spaceId === c.homeSpaceId),
  );
export const pairSchema = z
  .strictObject({
    pairCode: z
      .string()
      .regex(
        /^TLP-[0-9A-HJKMNP-TV-Z]{7}-[0-9A-HJKMNP-TV-Z]{7}-[0-9A-HJKMNP-TV-Z]{6}-[0-9A-HJKMNP-TV-Z]{6}$/,
      ),
    expiresAt: time,
    command: z.string().regex(/^torchling-runtime pair --server https?:\/\/[a-zA-Z0-9.:[\]-]+$/),
  })
  .refine(({ command, pairCode }) => {
    if (command.includes(pairCode)) return false;
    const address = command.slice("torchling-runtime pair --server ".length);
    try {
      return (
        new URL(address).origin === address &&
        (address.startsWith("https://") || localRuntimeLoopback(address, "http", true))
      );
    } catch {
      return false;
    }
  });
export const toggleSchema = z.object({ deviceId: id, enabled: z.boolean(), updatedAt: time });
export const revokeSchema = z.object({
  deviceId: id,
  revoked: z.literal(true),
  disconnected: z.boolean(),
});
export const probeSchema = z
  .object({
    deviceId: id,
    probeRequestId: z.string().uuid(),
    unchanged: z.boolean(),
    lastCapabilitiesAt: time,
    capabilitiesFresh: z.boolean(),
    node,
  })
  .refine((p) => p.node.deviceId === p.deviceId);
export const previewSchema = z.object({
  confirmationId: z.string().uuid(),
  expiresAt: time,
  action: z.enum(["bind", "replace", "unbind"]),
  before: prior.nullable(),
  after: snapshot.nullable(),
  activeWorkCount: count,
  fullAccessRef: DigestSchema.optional(),
  writeProof: DigestSchema.optional(),
  worktreeRef: DigestSchema.optional(),
  riskVersion: z.literal(1).optional(),
  rootAlias: z
    .string()
    .regex(/^授权目录 · [0-9a-f]{8}$/)
    .optional(),
  workIds: z.array(z.uuid()).max(100).optional(),
  blockingRuns: z.array(z.unknown()),
});
export const receiptSchema = z.object({
  botId: id,
  bindingId: id.nullable(),
  revision: count,
  result: z.enum(["bound", "replaced", "unbound"]),
  replayed: z.boolean(),
});
export type Catalog = z.infer<typeof catalogSchema>;
export type Bot = z.infer<typeof bot>;
export type Computer = z.infer<typeof node>;
export type Agent = z.infer<typeof agent>;
export type Target = z.infer<typeof target>;
export type Preview = z.infer<typeof previewSchema>;
export type Pair = z.infer<typeof pairSchema>;
export type Change = {
  requestId: string;
  botId: string;
  expectedRevision: number;
  target: Target | null;
};

export const intensity = {
  default: "默认",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
};
export const access = {
  read_only: "只读分析",
  full_access: "完全访问（本地读写与命令执行）",
  approve_writes: "按次审批写入",
  workspace_write_approved: "隔离工作树授权写入",
};
const states = {
  node_revoked: "目标电脑已撤销，请换绑或解绑",
  node_disabled: "目标电脑已停用",
  node_offline: "目标电脑离线",
  legacy_binding: "旧版绑定不可用，请先解绑",
  profile_required: "原绑定缺少配置，请重新确认或解绑",
  agent_unavailable: "智能体不可用，请重新探测或改配",
  ready: "已就绪",
};
export function status(b: Bot["binding"]) {
  return b ? states[b.health] : "尚未绑定";
}
export function chain(t: Preview["before"] | Bot["binding"]) {
  if (!t) return "尚未绑定";
  if ("health" in t && t.health === "legacy_binding") return "旧版绑定";
  return [
    t.deviceName,
    "agentName" in t ? t.agentName : t.agentId ? engineLabels[t.agentId] : null,
    t.modelId,
    t.reasoningEffort && intensity[t.reasoningEffort],
    t.permissionMode && access[t.permissionMode],
  ]
    .filter(Boolean)
    .join(" → ");
}
export function sameTarget(a: Preview["before"] | Target, b: Target | null) {
  return a && b
    ? a.deviceId === b.deviceId &&
        a.agentId === b.agentId &&
        a.modelId === b.modelId &&
        a.reasoningEffort === b.reasoningEffort &&
        a.permissionMode === b.permissionMode
    : a === b;
}
