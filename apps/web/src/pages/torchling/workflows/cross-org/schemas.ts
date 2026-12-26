import { z } from "zod";

const key = z.string().min(1);
const revision = z.number().int().nonnegative();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.iso.datetime({ offset: true });
const status = z.enum(["draft", "pending_peer", "active", "paused", "archived"]);
const field = z.enum(["title", "summary", "objective", "artifact_ref", "structured_json"]);
const spaceRef = { spaceId: key, spaceKind: key, partyKey: key };
const assignee = z.object({
  kind: z.enum(["user", "bot"]),
  id: key,
  name: key,
  isLeader: z.boolean().optional(),
});
export const spaceSchema = z.object({
  ...spaceRef,
  name: key,
  ownerId: key,
  ownerName: key,
  ownedByMe: z.boolean(),
  assignees: z.array(assignee),
});
export type Space = z.infer<typeof spaceSchema>;
const coords = { x: z.number(), y: z.number() };
const point = { ...coords, nodeId: key, title: key, duty: z.string() };
const node = z.object({
  ...point,
  ...spaceRef,
  assigneeBotId: key.nullable(),
  assigneeUserId: key.nullable(),
  joinMode: z.enum(["all", "any"]),
  initiatorPolicy: z
    .object({
      mode: z.enum(["start_space_members", "designated_principals"]),
      principalIds: z.array(key),
    })
    .nullable(),
});
const line = z.object({
  edgeId: key,
  fromNodeId: key,
  toNodeId: key,
  contract: z.string(),
  allowedFields: z
    .array(field)
    .min(1)
    .max(5)
    .refine((fields) => fields.includes("title")),
  requireReview: z.boolean(),
  conditionLabel: z.string(),
});
const graph = z.object({
  nodes: z.array(node).min(2).max(24),
  edges: z.array(line).min(1).max(48),
});
const full = z.object({
  nodes: z.array(node.extend({ spaceName: key, assigneeLabel: key })).max(24),
  edges: z.array(line.extend({ grantActive: z.boolean() })).max(48),
});
const masked = z.strictObject({
  nodes: z
    .array(
      z
        .strictObject({
          ...point,
          spaceId: key.optional(),
          spaceLabel: key,
          assigneeLabel: key,
          isAuthorizedMemberNode: z.boolean(),
        })
        .refine((n) => n.isAuthorizedMemberNode === !!n.spaceId),
    )
    .max(24),
  edges: z
    .array(line.extend({ grantActive: z.boolean(), conditionLabel: z.string().optional() }))
    .max(48),
});
export type Graph = z.infer<typeof full>;
export type Node = Graph["nodes"][number];
export type Edge = Graph["edges"][number];
export type ReadonlyGraph = z.infer<typeof masked>;
export type DisplayGraph = Graph | ReadonlyGraph;
export type DisplayNode = DisplayGraph["nodes"][number];
export type DisplayEdge = DisplayGraph["edges"][number];
export type AllowedField = z.infer<typeof field>;
const payload = z.strictObject({
  title: key,
  summary: z.string().optional(),
  objective: z.string().optional(),
  artifactRef: key.optional(),
  structured_json: z.record(z.string(), z.json()).optional(),
});
const delivery = z.object({
  deliveryId: key,
  edgeId: key,
  fromNodeId: key,
  toNodeId: key,
  targetSpaceId: key.optional(),
  deliveryState: z.enum([
    "delivered",
    "pending_review",
    "paused_by_revoke",
    "cancelled",
    "superseded_any",
  ]),
  approvalState: z.enum(["not_required", "pending", "approved", "rejected"]),
  deliveredPayload: payload.nullish(),
  artifactVersion: revision.nullish(),
  canDownload: z.boolean().optional(),
});
const runAction = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("advance"),
    edgeId: key,
    fromNodeId: key,
    toNodeId: key,
    toNodeTitle: key.optional(),
    requiresReview: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("approve"), deliveryId: key, edgeId: key.optional() }),
  z.object({ kind: z.literal("complete_node"), nodeId: key }),
  z.object({ kind: z.enum(["cancel_run", "resume_run", "revoke_artifact"]) }),
]);
export const runsSchema = z.array(
  z.object({
    id: key,
    title: key,
    state: z.enum(["running", "waiting_review", "paused_by_revoke", "completed", "cancelled"]),
    pauseReason: z.string().nullable(),
    workflowAuthVersion: revision,
    effectiveAuthVersion: revision.optional(),
    activeNodeIds: z.array(key),
    completedNodeIds: z.array(key),
    startedByName: key,
    startedAt: instant,
    revision,
    artifactVersion: revision.nullable(),
    canRevokeArtifact: z.boolean(),
    deliveries: z.array(delivery),
    availableActions: z.array(runAction),
  }),
);
export type Run = z.infer<typeof runsSchema>[number];
const permissions = z.object({
  canEdit: z.boolean(),
  canEnable: z.boolean(),
  canConfirmPeer: z.boolean(),
  canRejectPeer: z.boolean(),
  canPause: z.boolean(),
  canStart: z.boolean(),
  canViewAudit: z.boolean(),
  canArchive: z.boolean().optional(),
});
const common = {
  id: key,
  name: key,
  description: z.string(),
  status,
  authVersion: revision,
  layoutRevision: revision,
  graphDigest: digest,
  consents: z.array(
    z.object({
      spaceId: key,
      decision: z.enum(["approved", "rejected"]),
      signerName: key,
      signerAuthority: z.enum(["enterprise_admin", "space_owner", "legacy_import"]),
      signedAt: instant,
    }),
  ),
  pendingSpaces: z.array(z.object({ spaceId: key, spaceName: key, ownerName: key })),
  myPendingSpaces: z.array(key),
  activeGrantCount: revision,
  permissions,
  updatedAt: instant,
  peerExpiresAt: instant.nullish(),
};
const flowSchema = z
  .union([
    z.object({
      ...common,
      involvedSpaceIds: z.array(key),
      graph: full,
      viewScope: z.literal("full").optional(),
      readonlySubgraph: z.never().optional(),
    }),
    z.object({
      ...common,
      status: z.enum(["active", "paused", "pending_peer"]),
      viewScope: z.literal("participant_subgraph"),
      readonlySubgraph: masked,
      graph: z.never().optional(),
      permissions: permissions.extend({
        canEdit: z.literal(false),
        canEnable: z.literal(false),
        canPause: z.literal(false),
        canViewAudit: z.literal(false),
        canArchive: z.literal(false).optional(),
      }),
    }),
  ])
  .refine((f) => {
    const g = f.graph ?? f.readonlySubgraph;
    if (f.readonlySubgraph) {
      if (f.status === "pending_peer") {
        const local = new Set(g.nodes.map((n) => n.spaceId));
        if (
          f.permissions.canStart ||
          f.consents.length ||
          f.pendingSpaces.some((p) => !local.has(p.spaceId)) ||
          f.myPendingSpaces.some((id) => !local.has(id))
        )
          return false;
      } else if (f.permissions.canConfirmPeer || f.permissions.canRejectPeer) return false;
    }
    const ids = new Set(g.nodes.map((n) => n.nodeId));
    return (
      ids.size === g.nodes.length &&
      new Set(g.edges.map((e) => e.edgeId)).size === g.edges.length &&
      g.edges.every((e) => ids.has(e.fromNodeId) && ids.has(e.toNodeId))
    );
  });
export type Flow = z.infer<typeof flowSchema>;
export const directorySchema = z.object({
  canCreate: z.boolean(),
  isEnterpriseAdmin: z.boolean(),
  spaces: z.array(spaceSchema),
});
const menu = z.object({ id: key, name: key });
const raw = z.object({ flows: z.array(menu.passthrough()) });
// These slices share a GET. A malformed delivery must not take down the graph, or vice versa.
export function decodeCenter(value: unknown) {
  const directory = directorySchema.safeParse(value).data;
  const { flows } = raw.parse(value);
  return {
    directory,
    flows: flows.map((item) => ({
      id: item.id,
      name: item.name,
      flow: flowSchema.safeParse(item).data,
      runs: runsSchema.safeParse(item.activeRuns).data,
    })),
  };
}
export const centerSchema = directorySchema.extend({
  flows: z.array(z.intersection(flowSchema, z.object({ activeRuns: runsSchema }))),
});
export const auditSchema = z.object({
  flowId: key,
  items: z.array(
    z.object({
      sourceKind: z.enum(["audit", "block"]),
      seq: revision,
      eventId: key,
      action: key,
      allowed: z.boolean(),
      actorName: key,
      summaryZh: key,
      createdAt: instant,
      detail: z.record(z.string(), z.unknown()),
    }),
  ),
  nextCursor: key.nullable(),
});
export type Audit = z.infer<typeof auditSchema>;
const version = { flowId: key, authVersion: revision, layoutRevision: revision };
const peer = {
  flowId: key,
  authVersion: revision,
  graphDigest: digest,
  spaceIds: z.array(key).min(1),
};
const design = { name: key, description: z.string(), graph, publishImmediately: z.boolean() };
const run = { flowId: key, runId: key, runRevision: revision, idempotencyKey: key };
export const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), ...design }),
  z.object({ action: z.literal("update"), ...version, ...design }),
  z.object({
    action: z.literal("save_layout"),
    ...version,
    layout: z.array(z.object({ nodeId: key, ...coords })),
  }),
  z.object({ action: z.literal("confirm_peer"), ...peer }),
  z.object({ action: z.literal("reject_peer"), ...peer, reason: key }),
  z.object({ action: z.enum(["enable", "pause", "resume", "archive"]), ...version }),
  z.object({ action: z.literal("disconnect_and_pause"), ...version, edgeId: key }),
  z.object({
    action: z.literal("start"),
    flowId: key,
    startNodeId: key,
    payload,
    idempotencyKey: key,
  }),
  z.object({ action: z.literal("advance"), ...run, edgeId: key, fromNodeId: key, payload }),
  z.object({ action: z.literal("approve"), ...run, deliveryId: key }),
  z.object({ action: z.literal("complete_node"), ...run, nodeId: key }),
  z.object({ action: z.enum(["resume_run", "cancel_run", "revoke_artifact"]), ...run }),
]);
export type Command = z.infer<typeof commandSchema>;
export type Send = (command: Command) => void;
export const resultSchema = z.object({
  status: z.literal(200).optional(),
  flowId: key,
  workflowStatus: status.optional(),
  authVersion: revision.optional(),
  layoutRevision: revision.optional(),
  graphDigest: digest.optional(),
  activeGrantCount: revision.optional(),
  pendingSpaceIds: z.array(key).optional(),
  peerExpiresAt: instant.optional(),
  pausedRunCount: revision.optional(),
  pausedRunIds: z.array(key).optional(),
  removedEdgeIds: z.array(key).optional(),
  message: z.string().optional(),
  runId: key.optional(),
  runRevision: revision.optional(),
});
export const failureSchema = z.object({
  status: z.number().int(),
  code: key,
  message: key,
  invalidEdgeIds: z.array(key).optional(),
});
const exchange = z.object({ request: commandSchema, response: resultSchema });
export const exampleSchema = z.union([
  centerSchema,
  exchange,
  failureSchema,
  auditSchema,
  z.object({ rejectPeer: exchange, disconnectLastEdge: exchange }),
]);

// An incomplete directory or a retired assignee must never make an internal key the label.
export function label(value?: string | null, fallback = "未命名") {
  return (
    value
      ?.trim()
      .replace(
        /(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{32,}|(?:spc|user|bot|art|n|e|run|flow|space)_[a-z0-9_-]+)/gi,
        "…",
      ) || fallback
  );
}
export function spaceLabel(n: DisplayNode) {
  return label("spaceName" in n ? n.spaceName : n.spaceLabel);
}
export function nodeLabel(g: DisplayGraph, id: string) {
  return label(g.nodes.find((n) => n.nodeId === id)?.title, "相关节点");
}
export function versions(f: Flow) {
  return { flowId: f.id, authVersion: f.authVersion, layoutRevision: f.layoutRevision };
}
