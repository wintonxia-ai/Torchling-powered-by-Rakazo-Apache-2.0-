import { z } from "zod";

const label = (size: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .regex(/^[^\0\p{Surrogate}]+$/u);
const id = label(200);
const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,47}$/);
const revision = z.int().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.iso.datetime();
const kind = z.enum(["ai_org", "space", "personal", "team", "department", "project"]);
const policy = z.strictObject({
  mode: z.enum(["start_space_members", "designated_principals"]),
  principalIds: z.array(id).max(100),
});
const xy = { x: z.number().finite(), y: z.number().finite() };
const node = z.strictObject({
  nodeId: key,
  title: label(120),
  spaceId: id,
  spaceKind: kind,
  partyKey: id,
  assigneeBotId: id.nullable(),
  assigneeUserId: id.nullable(),
  duty: label(500),
  joinMode: z.enum(["all", "any"]),
  initiatorPolicy: policy.nullable(),
});
const fields = z.enum(["title", "summary", "objective", "artifact_ref", "structured_json"]);
const edge = z.strictObject({
  edgeId: key,
  fromNodeId: key,
  toNodeId: key,
  contract: label(300),
  allowedFields: z
    .array(fields)
    .min(1)
    .max(5)
    .refine((x) => x.includes("title")),
  requireReview: z.boolean(),
  conditionLabel: z.string().max(120),
});
export const canonicalCrossGraph = z.strictObject({
  nodes: z.array(node).min(2).max(24),
  edges: z.array(edge).max(48),
});
export const crossGraph = canonicalCrossGraph.extend({
  nodes: z.array(node.extend(xy)).min(2).max(24),
  edges: z.array(edge).min(1).max(48),
});
export const crossPayload = z.strictObject({
  title: label(120),
  objective: label(2000).optional(),
  summary: label(2000).optional(),
  artifactRef: id.optional(),
  structured_json: z.record(z.string(), z.json()).optional(),
});
export const crossLayout = z.record(key, z.strictObject(xy));
const flow = { flowId: z.uuid() };
const version = { ...flow, authVersion: revision };
const change = { ...version, layoutRevision: revision };
const sign = { ...version, graphDigest: digest, spaceIds: z.array(id).min(1).max(24) };
const design = {
  name: label(80),
  description: z.string().max(400).default(""),
  publishImmediately: z.boolean().default(false),
  graph: crossGraph,
};
const run = { ...flow, runId: z.uuid() };
const step = { ...run, runRevision: revision, idempotencyKey: z.uuid() };
export const crossWorkflowCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), ...design }),
  z.strictObject({ action: z.literal("update"), ...change, ...design }),
  z.strictObject({
    action: z.literal("save_layout"),
    ...change,
    layout: z.union([
      crossLayout,
      z
        .array(z.strictObject({ nodeId: key, ...xy }))
        .min(2)
        .max(24)
        .refine((nodes) => new Set(nodes.map((n) => n.nodeId)).size === nodes.length)
        .transform((nodes) =>
          Object.fromEntries(nodes.map(({ nodeId, x, y }) => [nodeId, { x, y }])),
        ),
    ]),
  }),
  z.strictObject({
    action: z.enum(["enable", "resume"]),
    ...version,
    layoutRevision: revision.optional(),
    graphDigest: digest.optional(),
  }),
  z.strictObject({ action: z.literal("confirm_peer"), ...sign }),
  z.strictObject({ action: z.literal("reject_peer"), ...sign, reason: label(300) }),
  z.strictObject({ action: z.enum(["pause", "archive"]), ...change }),
  z.strictObject({ action: z.literal("disconnect_and_pause"), ...change, edgeId: key }),
  z.strictObject({
    action: z.literal("start"),
    ...flow,
    startNodeId: key,
    idempotencyKey: z.uuid().optional(),
    starterBotId: id.optional(),
    authVersion: revision.optional(),
    artifactVersion: revision.optional(),
    payload: crossPayload,
  }),
  z.strictObject({
    action: z.literal("advance"),
    ...step,
    edgeId: key,
    fromNodeId: key.optional(),
    payload: crossPayload.optional(),
    artifactVersion: revision.optional(),
  }),
  z
    .strictObject({
      action: z.literal("approve"),
      ...step,
      edgeId: key.optional(),
      deliveryId: z.uuid().optional(),
    })
    .refine((c) => !!c.deliveryId || !!c.edgeId),
  z.strictObject({ action: z.literal("complete_node"), ...step, nodeId: key }),
  z.strictObject({ action: z.enum(["resume_run", "cancel_run"]), ...step }),
  z.strictObject({
    action: z.literal("revoke_artifact"),
    idempotencyKey: z.uuid().optional(),
    ...run,
    runRevision: revision.optional(),
  }),
]);
export const crossArtifactRequest = z.strictObject({
  ...run,
  nodeId: key,
  edgeId: key,
  artifactVersion: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(Number),
});
const status = z.enum(["draft", "pending_peer", "active", "paused", "archived"]);
const party = z.strictObject({
  spaceId: id,
  spaceKind: kind,
  partyKey: id,
  name: id,
  ownerId: id,
  ownerName: id,
  ownedByMe: z.boolean(),
  assignees: z.array(
    z.strictObject({ kind: z.enum(["user", "bot"]), id, name: id, isLeader: z.boolean() }),
  ),
});
const consent = z.strictObject({
  spaceId: id,
  decision: z.enum(["approved", "rejected"]),
  signerName: id,
  signerAuthority: z.enum(["enterprise_admin", "space_owner", "legacy_import"]),
  signedAt: date,
});
const grantActive = z.boolean();
const readonlySubgraph = z.strictObject({
  nodes: z.array(
    z
      .strictObject({
        nodeId: key,
        title: id,
        spaceId: id.optional(),
        spaceLabel: id,
        assigneeLabel: id,
        duty: label(500),
        isAuthorizedMemberNode: z.boolean(),
        ...xy,
      })
      .refine((n) => n.isAuthorizedMemberNode === !!n.spaceId),
  ),
  edges: z.array(edge.omit({ conditionLabel: true }).extend({ grantActive })),
});
const delivery = z.strictObject({
  deliveryId: z.uuid(),
  edgeId: key,
  fromNodeId: key,
  toNodeId: key,
  targetSpaceId: id.optional(),
  deliveryState: z.enum([
    "pending_review",
    "delivered",
    "superseded_any",
    "paused_by_revoke",
    "cancelled",
  ]),
  approvalState: z.enum(["not_required", "pending", "approved", "rejected"]),
  deliveredPayload: crossPayload,
  artifactVersion: revision.nullable().optional(),
  canDownload: z.boolean().optional(),
});
const available = z.strictObject({
  kind: z.enum(["advance", "approve", "complete_node", "cancel_run", "resume_run"]),
  edgeId: key.optional(),
  deliveryId: z.uuid().optional(),
  nodeId: key.optional(),
  fromNodeId: key.optional(),
  toNodeId: key.optional(),
  toNodeTitle: id.optional(),
  requiresReview: z.boolean().optional(),
});
const live = z.strictObject({
  id: z.uuid(),
  title: id,
  state: z.enum(["running", "waiting_review", "paused_by_revoke", "completed", "cancelled"]),
  pauseReason: z.string().nullable(),
  workflowAuthVersion: revision,
  activeNodeIds: z.array(key),
  completedNodeIds: z.array(key),
  startedByName: id,
  startedAt: date,
  revision,
  artifactVersion: revision.nullable(),
  canRevokeArtifact: z.boolean(),
  deliveries: z.array(delivery),
  availableActions: z.array(available),
});
const base = z.strictObject({
  id: z.uuid(),
  name: id,
  description: z.string(),
  status,
  authVersion: revision,
  layoutRevision: revision,
  graphDigest: digest,
  consents: z.array(consent),
  pendingSpaces: z.array(z.strictObject({ spaceId: id, spaceName: id, ownerName: id })),
  myPendingSpaces: z.array(id),
  activeGrantCount: z.int().nonnegative(),
  permissions: z.strictObject({
    canEdit: z.boolean(),
    canEnable: z.boolean(),
    canConfirmPeer: z.boolean(),
    canRejectPeer: z.boolean(),
    canPause: z.boolean(),
    canStart: z.boolean(),
    canViewAudit: z.boolean(),
    canArchive: z.boolean().optional(),
  }),
  activeRuns: z.array(live),
  updatedAt: date,
});
export const crossWorkflowView = z.strictObject({
  canCreate: z.boolean(),
  isEnterpriseAdmin: z.boolean(),
  spaces: z.array(party),
  flows: z.array(
    z.union([
      base.extend({
        involvedSpaceIds: z.array(id),
        graph: z.strictObject({
          nodes: z.array(node.extend({ ...xy, spaceName: id, assigneeLabel: id })),
          edges: z.array(edge.extend({ grantActive })),
        }),
      }),
      base.extend({
        status: z.literal("pending_peer"),
        viewScope: z.literal("participant_subgraph"),
        readonlySubgraph,
        consents: z.array(z.never()),
        activeRuns: z.array(z.never()),
        permissions: base.shape.permissions.extend({
          canEdit: z.literal(false),
          canEnable: z.literal(false),
          canPause: z.literal(false),
          canStart: z.literal(false),
          canViewAudit: z.literal(false),
          canArchive: z.literal(false).optional(),
        }),
      }),
      base.extend({
        viewScope: z.literal("participant_subgraph"),
        readonlySubgraph,
        consents: z.array(z.never()),
        pendingSpaces: z.array(z.never()),
        myPendingSpaces: z.array(z.never()),
      }),
    ]),
  ),
});
export const crossAuditCursor = z.tuple([date, z.enum(["audit", "block"]), revision]);
export const crossAuditPage = z.strictObject({
  ...flow,
  items: z.array(
    z.strictObject({
      sourceKind: z.enum(["audit", "block"]),
      seq: revision,
      eventId: z.uuid(),
      action: id,
      allowed: z.boolean(),
      actorName: id,
      summaryZh: label(300),
      createdAt: date,
      detail: z.record(z.string(), z.json()),
    }),
  ),
  nextCursor: z.string().nullable(),
});
export const crossReceipt = z.strictObject({
  ...change,
  status: z.literal(200),
  workflowStatus: status,
  graphDigest: digest.optional(),
  activeGrantCount: z.int().nonnegative(),
  pendingSpaceIds: z.array(id).optional(),
  peerExpiresAt: date.optional(),
  pausedRunCount: z.int().nonnegative().optional(),
  pausedRunIds: z.array(z.uuid()).optional(),
  removedEdgeIds: z.array(key).optional(),
  message: z.string(),
});
export const crossError = z.strictObject({
  status: z.int(),
  code: z.enum([
    "SAME_SPACE_EDGE_FORBIDDEN",
    "UNREACHABLE_ALL_MERGE",
    "GRAPH_CYCLE_DETECTED",
    "INVALID_GRAPH",
    "CROSS_SPACE_FLOW_REQUIRED",
    "CROSS_SPACE_AUTH_REVOKED",
    "WORKFLOW_DESIGN_FORBIDDEN",
    "FORBIDDEN_WORKFLOW_SPACE",
    "HANDOFF_LOOP_DETECTED",
    "HANDOFF_DEPTH_EXCEEDED",
    "RUN_SNAPSHOT_INCOMPATIBLE",
    "IDEMPOTENCY_CONFLICT",
    "LOCK_TIMEOUT_RETRY",
    "LEGACY_ACTION_RETIRED",
    "STALE_REVISION",
    "INVALID_PAYLOAD",
    "INVALID_CURSOR",
  ]),
  message: z.string(),
  invalidEdgeIds: z.array(key).optional(),
});
export type CrossCommand = z.infer<typeof crossWorkflowCommand>;
export type CrossGraph = z.infer<typeof canonicalCrossGraph>;
export type CrossPayload = z.infer<typeof crossPayload>;
export type CrossView = z.infer<typeof crossWorkflowView>;
export type CrossArtifact = z.infer<typeof crossArtifactRequest>;
export type CrossError = z.infer<typeof crossError>;
