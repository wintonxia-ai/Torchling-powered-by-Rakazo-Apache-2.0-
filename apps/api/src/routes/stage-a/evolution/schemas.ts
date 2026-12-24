import type { Actor } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import type {
  EvolutionDB,
  EvolutionKind,
  EvolutionPlan,
  ProposalContext,
} from "@rakazo/db/stage-a";
import { drift, EvolutionError, evolutionDigest, evolutionPlan } from "@rakazo/db/stage-a";
import { z } from "zod";

const str = z.string(),
  uuid = z.uuid(),
  digest = str.regex(/^[a-f0-9]{64}$/),
  bool = z.boolean(),
  count = z.int().nonnegative(),
  strings = z.array(str);
export const confirmInput = z.strictObject({
  requestId: uuid,
  diffDigest: digest,
  confirm: z.literal(true),
  metaToken: uuid.optional(),
  confirmScopeExpansion: bool.optional().default(false),
});
export const rejectInput = z.strictObject({
  requestId: uuid,
  diffDigest: digest,
  reason: str.trim().max(600).default(""),
});
export const listInput = z.strictObject({
  scopeKind: z.enum(["personal_home", "ai_org"]).default("ai_org"),
  spaceId: str.min(1).optional(),
  teamId: uuid.optional(),
  threadId: str.min(1).optional(),
  leader: str.min(1).optional(),
  cursor: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const quotaPolicy = z.strictObject({
  mode: z.enum(["inherited_org_limits", "explicit_caps"]),
  currency: str,
  rootCostMicrosCap: str.nullable(),
  payerDayCostMicrosCap: str.nullable(),
  payerMonthCostMicrosCap: str.nullable(),
  tokensCap: count.nullable(),
  summaryText: str,
});
const initialMember = z.strictObject({
  templateId: str,
  templateName: str,
  templateVersion: count,
  roleId: str,
  roleName: str,
  customName: str.nullable(),
  botName: str,
  initialDuties: str,
});
const hunks = z.array(z.strictObject({ op: z.enum(["ctx", "del", "add"]), line: str }));
export const evolutionDiffSummary = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("create_ai_org"),
    orgKind: z.enum(["custom", "coding", "evolution"]),
    orgName: str,
    positioning: str,
    charter: str,
    dedicatedSpaceName: str,
    usedSpacesBefore: count,
    maxSpacesPerMember: z.literal(32),
    leader: initialMember,
    initialMembers: z.array(initialMember).max(15),
    initialWorkflowBlueprint: z
      .strictObject({
        name: str,
        purpose: str,
        routeSource: z.enum(["task", "order", "cross"]),
        reviewNotice: str,
        nodes: z
          .array(
            z.strictObject({
              nodeId: str,
              name: str,
              assigneeSlot: count,
              assigneeBotName: str,
              duty: str,
              entry: str,
              handoff: str,
            }),
          )
          .min(1)
          .max(16),
      })
      .nullable(),
  }),
  z.strictObject({
    kind: z.literal("org_charter"),
    teamId: uuid,
    teamName: str,
    isDefault: bool,
    beforeRevision: count,
    afterRevision: count,
    beforeDigest: digest,
    afterDigest: digest,
    beforeCharter: str,
    afterCharter: str,
    charterDiffHunks: hunks,
    rationale: str,
    impactNotice: str,
  }),
  z.strictObject({
    kind: z.literal("enterprise_standard"),
    mode: z.enum(["publish", "toggle"]),
    beforeRevision: count,
    afterRevision: count,
    beforeVersion: str.nullable(),
    afterVersion: str,
    beforeEnabled: bool,
    afterEnabled: bool,
    title: str,
    scope: str,
    beforeDigest: digest,
    afterDigest: digest,
    contentDiffHunks: hunks,
    fullContentPreview: str,
    rationale: str,
    impactNotice: str,
  }),
  z.strictObject({
    kind: z.literal("workflow"),
    mode: z.enum(["create", "update"]),
    workflowId: uuid.nullable(),
    workflowName: str,
    purpose: str,
    beforeEdition: count.nullable(),
    afterEdition: count,
    routeSourceBefore: str.nullable(),
    routeSourceAfter: str,
    enabledBefore: bool.nullable(),
    enabledAfter: bool,
    nodesDiff: z.array(
      z.strictObject({
        op: z.enum(["added", "removed", "modified", "unchanged"]),
        nodeId: str,
        name: str,
        assigneeBotId: str,
        assigneeBotName: str,
        duty: str,
        entry: str,
        handoff: str,
        before: z.record(str, z.unknown()).optional(),
      }),
    ),
    inFlightCount: count,
    inFlightPolicy: str,
  }),
  z.strictObject({
    kind: z.literal("skill"),
    mode: z.enum(["create", "upgrade"]),
    skillId: str.nullable(),
    skillName: str,
    sourceLabel: str,
    beforeDigest: digest.nullable(),
    afterDigest: digest,
    fullBodyPreview: str,
    bodyDiffHunks: z.array(z.strictObject({ op: z.enum(["add", "del", "ctx"]), line: str })),
    scopeBefore: strings,
    scopeAfter: strings,
    addedSpaces: strings,
    requiresScopeExpansion: bool,
    remount: bool,
    targetBots: z.array(
      z.strictObject({
        botId: str,
        botName: str,
        currentDigest: digest.nullable(),
        effect: z.enum(["mount", "remount", "stale_after_upgrade", "unchanged"]),
      }),
    ),
  }),
  z.strictObject({
    kind: z.literal("member_bot"),
    mode: z.enum(["add", "attach"]),
    templateId: str,
    templateName: str,
    templateVersion: count,
    roleId: str,
    roleName: str,
    botId: str.nullable(),
    botName: str,
    initialDuties: str,
    dataAccessScope: str,
    actualTools: strings,
    flags: z.strictObject({
      fleetManagement: bool,
      crossSpaceCommunication: bool,
      dailyCheckIns: bool,
    }),
    existingPositionSummary: str.nullable(),
    modelCostBoundary: z.strictObject({ orgName: str, payer: str, modelPolicy: str, quotaPolicy }),
    targetOrganization: z.strictObject({
      teamId: uuid,
      teamName: str,
      spaceId: str,
      currentMemberCount: count,
      memberRevision: count,
    }),
  }),
  z.strictObject({
    kind: z.literal("position"),
    targetBotId: str,
    targetBotName: str,
    membershipKind: z.enum(["native", "external_link"]),
    isLeader: bool,
    rationale: str,
    beforeRevision: count,
    afterRevision: count,
    beforeDigest: digest,
    afterDigest: digest,
    totalLength: count,
    maxLength: z.literal(8192),
    sixFieldsDiff: z
      .array(
        z.strictObject({
          index: z.int().min(1).max(6),
          label: str,
          readonly: bool,
          changed: bool,
          before: str,
          after: str,
        }),
      )
      .length(6),
  }),
]);
export type EvolutionDiffSummary = z.infer<typeof evolutionDiffSummary>;
export type Session = { actor: Actor; sessionId: string };
export type Stored = {
  id: string;
  kind: EvolutionKind;
  state: string;
  ai_org_id: string | null;
  space_id?: string;
  scope_kind?: "ai_org" | "personal_home";
  admin_epoch?: string | bigint | null;
  owner_id: string;
  thread_id: string;
  proposer_bot_id: string;
  required_approver_id: string;
  original_human_id: string;
  idempotency_key?: string;
  payload_json: unknown;
  payload_digest: string;
  diff_summary: unknown;
  diff_digest: string;
  base_digest: string;
  base_revision: string;
  requires_scope_expansion: boolean;
  target_ref: string;
  created_at: Date;
  expires_at: Date;
};
export type ProposalApply = ProposalContext & {
  tx: Prisma.TransactionClient;
  session: Session;
  row: Stored;
  plan: EvolutionPlan;
  decisionId: string;
  requestId: string;
};
type LegacyPlan = EvolutionPlan & {
  result: Exclude<
    EvolutionPlan["result"],
    { diff: { kind: "org_charter" | "enterprise_standard" | "create_ai_org" } }
  >;
};
export type Apply = ProposalApply & { plan: LegacyPlan };
export function isLegacyApply(c: ProposalApply): c is Apply {
  const k = c.plan.result.diff.kind;
  return k === "workflow" || k === "skill" || k === "member_bot" || k === "position";
}
export type Prepared = {
  resultRef: string;
  rollbackRevision: string | null;
  readback: Record<string, unknown>;
  rollbackSnapshot?: unknown;
  review?: {
    id: string;
    basis_digest: string;
    preview_digest: string;
    workflowId: string;
    edition: number;
    version: number;
    contentDigest: string;
  };
  publish: (eventId: string) => Promise<void>;
  charterDigest?: string;
  standard?: { revision: number; version: string; enabled: boolean; digest: string };
};
export function diffMismatch() {
  return new EvolutionError(409, "DIGEST_MISMATCH", "差异摘要不一致，请刷新后核对。");
}
export function frozen(row: Stored) {
  const diff = evolutionDiffSummary.parse(row.diff_summary);
  if (
    diff.kind !== row.kind ||
    evolutionDigest(row.payload_json) !== row.payload_digest ||
    evolutionDigest([row.base_digest, diff, row.payload_json]) !== row.diff_digest ||
    row.requires_scope_expansion !== (diff.kind === "skill" && diff.requiresScopeExpansion)
  )
    throw diffMismatch();
  return diff;
}
export async function recompute(c: ProposalContext, row: Stored) {
  const before = frozen(row);
  const current = await evolutionPlan(c, row.kind, row.payload_json);
  if (
    before.kind === "member_bot" &&
    before.mode === "attach" &&
    current.baseDigest !== row.base_digest &&
    before.targetOrganization.memberRevision === c.team.member_revision
  )
    throw new EvolutionError(409, "PERMISSION_DRIFT", "已有成员权限或岗位变化，请重新核对。");
  if (current.baseRevision !== row.base_revision || current.baseDigest !== row.base_digest)
    throw drift();
  if (current.diffDigest !== row.diff_digest) throw diffMismatch();
  return current;
}
export function summary(row: Stored, teamName: string) {
  const diff = frozen(row);
  const labels = {
    workflow: "内部工作流",
    skill: "技能",
    member_bot: "组织成员",
    position: "岗位调整",
    create_ai_org: "新建 AI 组织",
    org_charter: "调整组织纲领",
    enterprise_standard: "企业规范",
  };
  const label =
    diff.kind === "workflow"
      ? diff.workflowName
      : diff.kind === "skill"
        ? diff.skillName
        : diff.kind === "member_bot"
          ? diff.botName
          : diff.kind === "position"
            ? diff.targetBotName
            : diff.kind === "org_charter"
              ? diff.teamName
              : diff.kind === "create_ai_org"
                ? diff.orgName
                : diff.title;
  const payload = z
    .object({ summary: str.optional(), rationale: str.optional() })
    .parse(row.payload_json);
  return {
    id: row.id,
    scopeKind: row.scope_kind ?? "ai_org",
    kind: row.kind,
    state: row.state,
    title:
      labels[row.kind] +
      (["create_ai_org", "org_charter", "enterprise_standard"].includes(row.kind) ? "：" : " · ") +
      label,
    summary: payload.summary ?? payload.rationale ?? "",
    targetRef: row.target_ref,
    targetLabel: label,
    teamName,
    baseRevision: row.base_revision,
    baseDigest: row.base_digest,
    diffDigest: row.diff_digest,
    requiresScopeExpansion: row.requires_scope_expansion,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    canDecide: row.state === "pending",
  };
}
export function auditSummary(row: Stored) {
  if (
    row.kind === "create_ai_org" ||
    row.kind === "org_charter" ||
    row.kind === "enterprise_standard"
  ) {
    const diff = frozen(row);
    if (diff.kind === "create_ai_org")
      return (
        "已建立组织「" + diff.orgName + "」，共 " + (1 + diff.initialMembers.length) + " 名成员。"
      );
    if (diff.kind === "org_charter")
      return "已将「" + diff.teamName + "」的组织纲领调整为第 " + diff.afterRevision + " 版。";
    if (diff.kind === "enterprise_standard")
      return (
        "已" +
        (diff.mode === "publish" ? "发布" : diff.afterEnabled ? "启用" : "停用") +
        "企业规范「" +
        diff.title +
        "」。"
      );
  }
  return JSON.stringify({
    proposalId: row.id,
    kind: row.kind,
    baseRevision: row.base_revision,
    diffDigest: row.diff_digest,
    requiresScopeExpansion: row.requires_scope_expansion,
  }).slice(0, 8000);
}
// All SQL comes from static server statements. Preserve PostgreSQL positional parameters,
// including repeated placeholders. Prisma cannot decode PostgreSQL's void type.
export function transactionAdapter(tx: Prisma.TransactionClient): EvolutionDB {
  const query = async (sql: string, args: unknown[] = []) => {
    const values = args.map((x) =>
      x !== null && typeof x === "object" && !Array.isArray(x) && !(x instanceof Date)
        ? JSON.stringify(x)
        : x,
    );
    if (
      /^\s*SELECT\s+pg_(advisory_xact_lock|notify)\b/i.test(sql) ||
      (/^\s*(UPDATE|INSERT|DELETE)\b/i.test(sql) && !/\bRETURNING\b/i.test(sql))
    ) {
      const rowCount = await tx.$executeRawUnsafe(sql, ...values);
      return { rows: [], rowCount };
    }
    const rows = await tx.$queryRawUnsafe<unknown[]>(sql, ...values);
    return { rows, rowCount: rows.length };
  };
  return { query: query as EvolutionDB["query"] };
}
