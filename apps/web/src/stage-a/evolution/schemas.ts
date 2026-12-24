import { z } from "zod";

const text = z.string();
const id = text.min(1);
const digest = z.string().regex(/^[0-9a-f]{64}$/i);
const time = z.iso.datetime({ offset: true });
const count = z.int().nonnegative();
const kind = z.enum([
  "workflow",
  "skill",
  "member_bot",
  "position",
  "create_ai_org",
  "org_charter",
  "enterprise_standard",
]);
const state = z.enum(["pending", "confirmed", "rejected", "expired", "revoked", "superseded"]);
const revision = z.union([text, count]).nullable();
const scopeKind = z.enum(["ai_org", "personal_home"]).optional();
type Scoped = { scopeKind?: z.infer<typeof scopeKind>; kind: z.infer<typeof kind> };
function validScope(item: Scoped) {
  if (item.kind === "org_charter") return true;
  return (
    (item.scopeKind === "personal_home") ===
    (item.kind === "create_ai_org" || item.kind === "enterprise_standard")
  );
}
const summary = z.object({
  scopeKind,
  id: z.uuid(),
  kind,
  state,
  title: id,
  summary: text,
  targetRef: id,
  targetLabel: id,
  teamName: id,
  baseRevision: text.nullable(),
  baseDigest: digest.nullable(),
  diffDigest: digest,
  requiresScopeExpansion: z.boolean(),
  expiresAt: time,
  createdAt: time,
  canDecide: z.boolean(),
});
export type Proposal = z.infer<typeof summary>;
const page = z.object({
  scopeKind,
  serverNow: time,
  teamId: z.uuid().nullable(),
  nextCursor: id.nullable(),
});
function validPage(value: {
  scopeKind?: Scoped["scopeKind"];
  teamId: string | null;
  items: Scoped[];
}) {
  return (
    (value.scopeKind === "personal_home") === (value.teamId === null) &&
    value.items.every(
      (row) => (row.scopeKind ?? "ai_org") === (value.scopeKind ?? "ai_org") && validScope(row),
    )
  );
}
export const pendingPage = page
  .extend({
    enabled: z.boolean(),
    teamName: id,
    totalPending: count,
    items: z.array(summary),
  })
  .refine(validPage);
const decided = summary
  .extend({
    versionText: text.optional(),
    decision: z.enum(["confirmed", "rejected"]).nullable(),
    decidedAt: time.nullable(),
    eventId: z.uuid().nullable(),
    resultRef: text.nullable(),
    linkUrl: text.nullable(),
  })
  .refine((row) => row.state !== "pending" && !row.canDecide);
export const historyPage = page.extend({ total: count, items: z.array(decided) }).refine(validPage);
export type Historical = z.infer<typeof decided>;

const intent = z.object({
  status: z.enum(["pass", "revise", "conflict"]),
  basisRefs: z.array(text),
  findings: z.array(text),
  constraints: z.array(text),
  responsible: text.nullish(),
});
export type Intent = z.infer<typeof intent>;
const workflow = z.object({
  kind: z.literal("workflow"),
  mode: z.enum(["create", "update"]),
  workflowId: id.nullable(),
  workflowName: id,
  purpose: text,
  beforeEdition: count.nullable(),
  afterEdition: count,
  routeSourceBefore: text.nullable(),
  routeSourceAfter: text,
  enabledBefore: z.boolean().nullable(),
  enabledAfter: z.boolean(),
  nodesDiff: z.array(
    z.object({
      op: z.enum(["added", "removed", "modified", "unchanged"]),
      nodeId: id,
      name: text,
      assigneeBotId: id,
      assigneeBotName: text,
      duty: text,
      entry: text,
      handoff: text,
      before: z
        .object({ name: text, assigneeBotName: text, duty: text, entry: text, handoff: text })
        .partial()
        .optional(),
    }),
  ),
  inFlightCount: count,
  inFlightPolicy: text,
});
const skill = z.object({
  kind: z.literal("skill"),
  mode: z.enum(["create", "upgrade"]),
  skillId: id.nullable(),
  skillName: id,
  sourceLabel: text,
  beforeDigest: digest.nullable(),
  afterDigest: digest,
  fullBodyPreview: text,
  bodyDiffHunks: z.array(z.object({ op: z.enum(["add", "del", "ctx"]), line: text })),
  scopeBefore: z.array(text),
  scopeAfter: z.array(text),
  addedSpaces: z.array(text),
  requiresScopeExpansion: z.boolean(),
  remount: z.boolean(),
  targetBots: z.array(
    z.object({
      botId: id,
      botName: id,
      currentDigest: digest.nullable(),
      effect: z.enum(["mount", "remount", "stale_after_upgrade", "unchanged"]),
    }),
  ),
});
const member = z.object({
  kind: z.literal("member_bot"),
  mode: z.enum(["add", "attach"]),
  templateId: id,
  templateName: id,
  templateVersion: count,
  roleId: id,
  roleName: id,
  botId: id.nullable(),
  botName: id,
  initialDuties: text,
  dataAccessScope: text,
  actualTools: z.array(text),
  flags: z.object({
    fleetManagement: z.boolean(),
    crossSpaceCommunication: z.boolean(),
    dailyCheckIns: z.boolean(),
  }),
  existingPositionSummary: text.nullable(),
  modelCostBoundary: z.object({
    orgName: id,
    payer: id,
    modelPolicy: text,
    quotaPolicy: z.object({
      mode: z.enum(["inherited_org_limits", "explicit_caps"]),
      currency: text,
      rootCostMicrosCap: text.nullable(),
      payerDayCostMicrosCap: text.nullable(),
      payerMonthCostMicrosCap: text.nullable(),
      tokensCap: count.nullable(),
      summaryText: text,
    }),
  }),
  targetOrganization: z.object({
    teamId: z.uuid(),
    teamName: id,
    spaceId: id,
    currentMemberCount: count,
    memberRevision: count,
  }),
});
const position = z.object({
  kind: z.literal("position"),
  targetBotId: id,
  targetBotName: id,
  membershipKind: z.enum(["native", "external_link"]),
  isLeader: z.boolean(),
  rationale: text,
  beforeRevision: count,
  afterRevision: count,
  beforeDigest: digest,
  afterDigest: digest,
  totalLength: count.max(8192),
  maxLength: z.literal(8192),
  sixFieldsDiff: z
    .array(
      z.object({
        index: z.literal([1, 2, 3, 4, 5, 6]),
        label: id,
        readonly: z.boolean(),
        changed: z.boolean(),
        before: text,
        after: text,
      }),
    )
    .length(6)
    .refine(
      (fields) =>
        new Set(fields.map((f) => f.index)).size === 6 &&
        fields.every((f) => f.index !== 5 || f.readonly),
    ),
});
const orgKind = z.enum(["custom", "coding", "evolution"]);
const initialMember = z.object({
  templateId: id,
  templateName: id,
  templateVersion: count,
  roleId: id,
  roleName: id,
  customName: text.nullish(),
  botName: id,
  initialDuties: text.nullish(),
});
const blueprint = z.object({
  name: id,
  purpose: text,
  routeSource: z.enum(["task", "order", "cross"]),
  nodes: z
    .array(
      z.object({
        nodeId: id,
        name: id,
        assigneeSlot: count.max(15),
        assigneeBotName: id,
        duty: text,
        entry: text,
        handoff: text,
      }),
    )
    .min(1)
    .max(16),
  reviewNotice: id,
});
const createOrg = z
  .object({
    kind: z.literal("create_ai_org"),
    orgKind,
    orgName: id,
    positioning: id,
    charter: id,
    dedicatedSpaceName: id,
    usedSpacesBefore: count,
    maxSpacesPerMember: count,
    leader: initialMember,
    initialMembers: z.array(initialMember).max(15),
    initialWorkflowBlueprint: blueprint.nullish(),
  })
  .refine((d) => {
    const members = [d.leader, ...d.initialMembers];
    const nodes = d.initialWorkflowBlueprint?.nodes ?? [];
    return (
      members.every((m) => m.botName === (m.customName || m.templateName)) &&
      new Set(nodes.map((n) => n.nodeId)).size === nodes.length &&
      nodes.every((n) => members[n.assigneeSlot]?.botName === n.assigneeBotName)
    );
  });
const hunks = z.array(z.object({ op: z.enum(["add", "del", "ctx"]), line: text }));
const change = z.object({
  beforeRevision: count,
  afterRevision: count,
  beforeDigest: digest,
  afterDigest: digest,
  rationale: text,
  impactNotice: text,
});
const charter = change.extend({
  kind: z.literal("org_charter"),
  teamId: z.uuid(),
  teamName: id,
  isDefault: z.boolean(),
  beforeCharter: text,
  afterCharter: id,
  charterDiffHunks: hunks,
});
const standard = change.extend({
  kind: z.literal("enterprise_standard"),
  mode: z.enum(["publish", "toggle"]),
  beforeDigest: digest.nullable(),
  beforeVersion: text.nullable(),
  afterVersion: id,
  beforeEnabled: z.boolean().nullable(),
  afterEnabled: z.boolean(),
  title: id,
  scope: id,
  contentDiffHunks: hunks,
  fullContentPreview: id,
});
export const diffSummary = z.discriminatedUnion("kind", [
  workflow,
  skill,
  member,
  position,
  createOrg,
  charter,
  standard,
]);
export type EvolutionDiffSummary = z.infer<typeof diffSummary>;
const matched = (p: Scoped & { diffSummary: EvolutionDiffSummary }) =>
  validScope(p) && p.kind === p.diffSummary.kind;
export const previewSchema = summary
  .extend({
    serverNow: time,
    targetUrl: text,
    intentReview: intent.optional(),
    meta: z
      .strictObject({
        token: z.uuid(),
        kind: z.enum(["organization", "bot", "skill", "attach", "workflow"]),
        day: z.string(),
        remaining: z.int().nonnegative().nullable(),
        expiresAt: time,
        reviewer: z.string(),
        reviewNode: z.string().optional(),
        newBots: z.int().nonnegative(),
        reusedBots: z.int().nonnegative(),
      })
      .optional(),
    diffSummary,
  })
  .refine((p) => p.state === "pending" && matched(p));
export type Preview = z.infer<typeof previewSchema>;
export const recordSchema = decided
  .safeExtend({
    serverNow: time,
    deciderName: text.nullable(),
    rollbackRevision: revision,
    diffSummary,
  })
  .refine(matched);
export type EvolutionProposalRecord = z.infer<typeof recordSchema>;
const input = z.object({ requestId: z.uuid(), diffDigest: digest });
export const confirmBody = input
  .extend({
    confirm: z.literal(true),
    metaToken: z.uuid().optional(),
    confirmScopeExpansion: z.boolean().optional(),
  })
  .strict();
export const rejectBody = input.extend({ reason: text.optional() }).strict();
const receipt = z.object({
  replayed: z.boolean(),
  proposalId: z.uuid(),
  decisionId: z.uuid(),
  eventId: z.uuid(),
});
export const createdOrganization = z.object({
  teamId: z.uuid(),
  spaceId: id,
  leaderBotId: id,
  leaderThreadId: id,
  teamName: id,
  memberCount: count.min(1).max(16),
  orgKind,
});
export const confirmed = receipt
  .extend({
    versionText: text.optional(),
    applied: z.literal(true),
    kind,
    resultRef: id,
    rollbackRevision: revision,
    readbackStatus: z.enum(["verified", "unverified_after_commit"]),
    readbackDetail: z.object({ message: text, retryReadOnly: z.literal(true) }).optional(),
    readback: z.record(text, z.unknown()).refine((value) => !("rollbackSnapshot" in value)),
    linkUrl: text,
  })
  .refine(
    (r) =>
      r.kind !== "create_ai_org" ||
      r.readbackStatus !== "verified" ||
      (createdOrganization.safeParse(r.readback).success &&
        r.resultRef === "ai_org:" + r.readback.teamId),
  );
export const rejected = receipt.extend({ rejected: z.literal(true) });
export type Result = z.infer<typeof confirmed> | z.infer<typeof rejected>;
export const problem = z.object({
  ok: z.literal(false),
  code: id,
  message: text,
  currentState: state.nullish(),
  nextAction: text.nullish(),
});
