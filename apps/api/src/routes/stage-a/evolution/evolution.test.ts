import { randomUUID } from "node:crypto";
import type { Pool, PrismaClient } from "@rakazo/db";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import { evolutionDigest } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountTorchlingGroups } from "../../torchling-groups/index.js";
import { capture, cardFields, versionFields } from "./audit.js";
import {
  evolutionBase,
  mountEvolutionProposals,
  persistExpiry,
  readbackOf,
  replayOf,
} from "./index.js";
import type { Apply, Session, Stored } from "./schemas.js";
import {
  auditSummary,
  confirmInput,
  evolutionDiffSummary,
  frozen,
  rejectInput,
  summary,
} from "./schemas.js";
import { newSkillId, verifyCommitted } from "./skill-apply.js";

const id = randomUUID(),
  team = randomUUID(),
  requestId = randomUUID(),
  digest = "a".repeat(64);
const s = {
  orgId: "o",
  spaceId: "s",
  userId: "u",
  botId: "b",
  threadId: "t",
  channel: "native" as const,
};
const session = { actor: { userId: "u", spaceId: "s" }, sessionId: "session" } as Session;
const origin = "https://fixture.invalid";
const headers = {
  Cookie: "session=local",
  "x-rakazo-space-id": "s",
  Origin: origin,
  "Content-Type": "application/json",
};
const payload = { summary: "校对" };
const diff = {
  kind: "skill",
  mode: "create",
  skillName: "核对",
  skillId: null,
  sourceLabel: "本组织",
  beforeDigest: null,
  afterDigest: digest,
  fullBodyPreview: "私人正文".repeat(22000),
  bodyDiffHunks: [{ op: "add", line: "私人正文" }],
  scopeBefore: [],
  scopeAfter: ["s"],
  addedSpaces: [],
  requiresScopeExpansion: false,
  remount: true,
  targetBots: [{ botId: "b", botName: "负责人", currentDigest: null, effect: "mount" }],
};
const row: Stored = {
  id,
  kind: "skill",
  state: "pending",
  ai_org_id: team,
  thread_id: "t",
  owner_id: "u",
  required_approver_id: "u",
  original_human_id: "u",
  proposer_bot_id: "b",
  target_ref: "skill:key",
  created_at: new Date(0),
  expires_at: new Date(100),
  payload_json: payload,
  payload_digest: evolutionDigest(payload),
  base_digest: digest,
  base_revision: "4",
  diff_summary: diff,
  diff_digest: evolutionDigest([digest, diff, payload]),
  requires_scope_expansion: false,
};
const command = {
  confirm: true as const,
  requestId,
  diffDigest: row.diff_digest,
  confirmScopeExpansion: false,
};
const decision = {
  id: randomUUID(),
  request_id: requestId,
  diff_digest: row.diff_digest,
  decision: "confirmed" as const,
  actor_id: "u",
  audit_event_id: randomUUID(),
  scope_expansion_confirmed: false,
  result_ref: "skill:id",
  rollback_revision: null,
  decided_at: new Date(),
  reason: "",
  decider: "负责人",
  readback_json: {
    receipt: { skillId: "id", rollbackSnapshot: "secret" },
    rollbackSnapshot: { content: "secret" },
  },
};
it("keeps a full diff out of the inbox and the event ledger", () => {
  expect(frozen(row)).toEqual(diff);
  expect(summary(row, "组")).toMatchObject({
    kind: "skill",
    teamName: "组",
    baseRevision: "4",
    canDecide: true,
  });
  expect(JSON.stringify(summary(row, "组"))).not.toContain("私人正文");
  expect(auditSummary(row).length).toBeLessThanOrEqual(8000);
  expect(auditSummary(row)).not.toContain("私人正文");
});
it("rejects modified frozen records", () => {
  expect(() =>
    frozen({ ...row, diff_summary: { ...diff, afterDigest: "b".repeat(64) } }),
  ).toThrow();
  expect(() => frozen({ ...row, payload_json: { summary: "修改" } })).toThrow();
});
it("parses a six-field position and a workflow node change", () => {
  const position = {
    kind: "position",
    targetBotId: "b",
    targetBotName: "负责人",
    membershipKind: "native",
    isLeader: true,
    rationale: "调整",
    beforeRevision: 4,
    afterRevision: 5,
    beforeDigest: digest,
    afterDigest: digest,
    totalLength: 68,
    maxLength: 8192,
    sixFieldsDiff: Array.from({ length: 6 }, (_, i) => ({
      index: i + 1,
      label: "岗位",
      readonly: i === 4,
      changed: false,
      before: "",
      after: "",
    })),
  };
  expect(evolutionDiffSummary.parse(position)).toEqual(position);
  const workflow = {
    kind: "workflow",
    mode: "update",
    workflowId: id,
    workflowName: "检查",
    purpose: "交付",
    beforeEdition: 2,
    afterEdition: 3,
    routeSourceBefore: null,
    routeSourceAfter: "order",
    enabledBefore: true,
    enabledAfter: true,
    nodesDiff: [
      {
        nodeId: "a",
        op: "modified",
        name: "审批",
        assigneeBotId: "a",
        assigneeBotName: "甲",
        duty: "审核",
        entry: "材料",
        handoff: "交接",
        before: { name: "审查" },
      },
    ],
    inFlightCount: 1,
    inFlightPolicy: "保持原版",
  };
  expect(evolutionDiffSummary.parse(workflow)).toEqual(workflow);
  for (const [preview, path] of [
    [position, "/w/org/ai-orgs"],
    [workflow, "/w/org/ai-workflow"],
  ] as const) {
    const parsed = evolutionDiffSummary.parse(preview);
    const diffDigest = evolutionDigest([digest, parsed, payload]);
    const replay = replayOf(
      {
        ...row,
        kind: parsed.kind,
        state: "confirmed",
        space_id: "s",
        diff_summary: parsed,
        diff_digest: diffDigest,
      },
      { ...decision, diff_digest: diffDigest, result_ref: "target:review" },
      { ...command, diffDigest },
      "u",
    );
    if (!("linkUrl" in replay)) throw Error("missing link");
    const url = new URL(replay.linkUrl, origin);
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get("target")).toBe("target:review");
    if (parsed.kind === "workflow") {
      expect(url.searchParams.get("orgId")).toBe(team);
      expect(url.searchParams.get("spaceId")).toBe("s");
    } else expect(url.searchParams.get("panel")).toBe("positions");
  }
});
it("requires per-payer quotas in member previews", () => {
  const quotaPolicy = {
    mode: "inherited_org_limits",
    currency: "USD",
    rootCostMicrosCap: null,
    payerDayCostMicrosCap: null,
    payerMonthCostMicrosCap: null,
    tokensCap: null,
    summaryText: "沿用组织额度",
  };
  const member = {
    kind: "member_bot",
    mode: "attach",
    templateId: "BOT-003",
    templateName: "分析师",
    templateVersion: 1,
    roleId: "ROLE-003",
    roleName: "分析师",
    botId: "b",
    botName: "分析",
    initialDuties: "核查",
    dataAccessScope: "本组",
    actualTools: [],
    flags: { fleetManagement: false, crossSpaceCommunication: true, dailyCheckIns: false },
    existingPositionSummary: "原岗位",
    modelCostBoundary: { orgName: "组", payer: "负责人", modelPolicy: "组织", quotaPolicy },
    targetOrganization: {
      teamId: team,
      teamName: "组",
      spaceId: "s",
      currentMemberCount: 3,
      memberRevision: 4,
    },
  };
  expect(evolutionDiffSummary.parse(member)).toEqual(member);
  expect(
    evolutionDiffSummary.safeParse({
      ...member,
      modelCostBoundary: { ...member.modelCostBoundary, quotaPolicy: undefined },
    }).success,
  ).toBe(false);
});
it("denies mixed actions and implicit approvals", () => {
  expect(confirmInput.safeParse({ ...command, confirm: false }).success).toBe(false);
  expect(rejectInput.safeParse(command).success).toBe(false);
  expect(
    confirmInput.parse({ requestId, confirm: true, diffDigest: digest }).confirmScopeExpansion,
  ).toBe(false);
});
it("returns one immutable receipt for an exact confirmed replay", () => {
  const confirmed = { ...row, state: "confirmed" };
  expect(readbackOf(decision.readback_json)).toEqual({ skillId: "id" });
  const result = replayOf(confirmed, decision, command, "u");
  expect(result).toMatchObject({ applied: true, replayed: true, decisionId: decision.id });
  expect(result).toMatchObject({
    linkUrl: `/w/capability/skills?teamId=${team}&proposalId=${id}&target=skill%3Aid`,
  });
  expect(JSON.stringify(result)).not.toContain("secret");
  for (const change of [
    { requestId: randomUUID() },
    { diffDigest: digest },
    { confirmScopeExpansion: true },
  ]) {
    expect(() => replayOf(confirmed, decision, { ...command, ...change }, "u")).toThrow();
  }
  expect(() => replayOf(confirmed, decision, command, "other")).toThrow();
});
it("distinguishes rejections and refuses a competing confirmation", () => {
  const rejected = { ...row, state: "rejected" };
  const reject = { ...decision, decision: "rejected" as const, result_ref: null, reason: "重写" };
  const input = rejectInput.parse({ requestId, diffDigest: row.diff_digest, reason: " 重写 " });
  const result = replayOf(rejected, reject, input, "u");
  expect(result).toMatchObject({ rejected: true, replayed: true });
  expect(result).not.toHaveProperty("applied");
  expect(() => replayOf(rejected, reject, command, "u")).toThrow();
  expect(() => replayOf(rejected, reject, { ...input, reason: "不同" }, "u")).toThrow();
});
it("records expiry only on the first persisted transition", async () => {
  let pending = 1;
  const query = vi.fn(async (sql: string) =>
    sql.startsWith("UPDATE")
      ? { rowCount: pending-- }
      : { rows: [{ event_id: randomUUID(), seq: "1" }] },
  );
  const db = { query } as unknown as EvolutionDB;
  expect(await persistExpiry(db, s, row)).toBe(true);
  expect(await persistExpiry(db, s, row)).toBe(false);
  expect(query.mock.calls.filter(([sql]) => sql.startsWith("INSERT INTO"))).toHaveLength(1);
});
it.each(["timeout", "mismatch"])("keeps post-commit %s failures read-only", async (reason) => {
  const read = vi.fn(async () => {
    if (reason === "timeout") throw Error("late");
    return false;
  });
  expect(await verifyCommitted(read)).toEqual({
    readbackStatus: "unverified_after_commit",
    readbackDetail: { message: "已提交，生效未核实", retryReadOnly: true },
  });
  expect(read).toHaveBeenCalledTimes(1);
});
it("only confirms verified reads", async () =>
  expect(await verifyCommitted(async () => true)).toEqual({ readbackStatus: "verified" }));
function router(revoked = false) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("FROM torchling_governance.ai_organizations a"))
      return { rows: [{ id: team, name: "组", leader: "b", thread: "t", revoked }] };
    if (sql.includes("a_evolution_decisions")) return { rows: [decision] };
    if (sql.includes("count(*) AS total")) return { rows: [{ total: 1 }] };
    if (sql.includes("a_evolution_proposals")) return { rows: [{ ...row, state: "confirmed" }] };
    return { rows: [] };
  });
  const app = new Hono();
  const pool = { connect: async () => ({ query, release: () => undefined }) } as unknown as Pool;
  mountEvolutionProposals(app, { org: "o", session: async () => session, origin, pool });
  return { app, query };
}
it("keeps authorized history and records available during shutdown", async () => {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "0");
  const { app, query } = router();
  const history = await app.request(evolutionBase + "/history?teamId=" + team, { headers });
  expect(await history.json()).toMatchObject({
    total: 1,
    items: [{ id, canDecide: false, decision: "confirmed" }],
  });
  const record = await app.request(evolutionBase + "/" + id + "/record", { headers });
  expect(record.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await record.json()).toMatchObject({ id, diffSummary: diff, deciderName: "负责人" });
  expect(query.mock.calls.some(([sql]) => /UPDATE|INSERT|DELETE/.test(sql))).toBe(false);
  expect((await app.request(evolutionBase + "/" + id + "/preview", { headers })).status).toBe(403);
});
it("does not disclose history to a revoked owner", async () => {
  const { app } = router(true);
  expect((await app.request(evolutionBase + "/" + id + "/record", { headers })).status).toBe(403);
});
it.each([
  { Origin: "https://other.invalid" },
  { Cookie: "" },
  { Authorization: "Bearer synthetic" },
  { "x-rakazo-space-id": "elsewhere" },
  { "Content-Type": "text/plain" },
])("refuses unsafe writes before database access %j", async (bad) => {
  const { app, query } = router();
  const r = await app.request(evolutionBase + "/" + id + "/confirm", {
    headers: { ...headers, ...bad } as Record<string, string>,
    method: "POST",
    body: JSON.stringify(command),
  });
  expect(await r.json()).toMatchObject({ ok: false, code: "ACCESS_REVOKED" });
  expect(query).not.toHaveBeenCalled();
});

it("assigns stable skill identifiers admissible in the next turn's position index", () => {
  const ids = Array.from({ length: 16 }, () => newSkillId());
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^evo[0-9a-f]{32}$/);
});

it("denies another owner's private Bot position via the HTTP confirmation route", async () => {
  const privatePayload = {
    targetBotId: "other-private-bot",
    changes: { positioning: "新岗位" },
    rationale: "调整",
  };
  const snapshot = {
    kind: "position",
    targetBotId: privatePayload.targetBotId,
    targetBotName: "私人助理",
    membershipKind: "native",
    isLeader: false,
    rationale: privatePayload.rationale,
    beforeRevision: 4,
    afterRevision: 5,
    beforeDigest: digest,
    afterDigest: digest,
    totalLength: 68,
    maxLength: 8192,
    sixFieldsDiff: Array.from({ length: 6 }, (_, i) => ({
      index: i + 1,
      label: "岗位",
      readonly: i === 4,
      changed: i === 0,
      before: "旧",
      after: "新",
    })),
  };
  const diffDigest = evolutionDigest([row.base_digest, snapshot, privatePayload]);
  const pending = {
    ...row,
    kind: "position",
    expires_at: new Date(Date.now() + 60000),
    payload_json: privatePayload,
    payload_digest: evolutionDigest(privatePayload),
    diff_summary: snapshot,
    diff_digest: diffDigest,
    target_ref: "position:other-private-bot",
  };
  const read = vi.fn(async (sql: string, ...args: unknown[]) => {
    if (sql.includes("current_user=session_user")) return [{ ok: 1 }];
    if (sql.includes("SELECT * FROM torchling_governance.a_evolution_proposals")) return [pending];
    if (sql.includes("membership_instance_id")) {
      expect(args).toEqual(["o", "s", "u", privatePayload.targetBotId]);
      expect(sql).toContain('b."userId"=a.owner_id');
      return [];
    }
    if (sql.includes("FROM torchling_governance.ai_organizations a"))
      return [{ id: team, name: "组", leader: "b", thread: "t", revoked: false }];
    if (sql.includes("a_evolution_rollout")) return [{ allowed_kinds: ["position"] }];
    if (sql.includes("set_config") || sql.includes("SET state='expired'")) return [];
    throw Error("unexpected query before owner consent");
  });
  const app = new Hono();
  const pool = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ $queryRawUnsafe: read }),
  };
  mountEvolutionProposals(app, {
    org: "o",
    origin,
    session: async () => session,
    pool: {} as Pool,
    evolutionPool: pool as unknown as import("@rakazo/db").PrismaClient,
    policies: {
      evolutionRollout: {
        mode: "allowlist",
        orgIds: ["o"],
        spaceIds: ["s"],
        aiOrgIds: [team],
        allowedKinds: ["position"],
      },
    },
  });
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  try {
    const response = await app.request(evolutionBase + "/" + id + "/confirm", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...command, diffDigest }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, code: "OWNER_CONSENT_REQUIRED" });
    expect(read.mock.calls.some(([sql]) => sql.startsWith("INSERT"))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

const priorDigest = "b".repeat(64);
const orgId = randomUUID();
it.each([
  [
    {
      kind: "workflow",
      objectRef: "workflow:delivery",
      before: null,
      after: 9,
      beforeEdition: null,
      afterEdition: 1,
    },
    "流程版本 1（物理版本 9）",
  ],
  [
    {
      kind: "workflow",
      objectRef: "workflow:delivery",
      before: 9,
      after: 14,
      beforeEdition: 2,
      afterEdition: 3,
    },
    "流程版本 2 → 3（物理版本 9 → 14）",
  ],
  [
    { kind: "skill", objectRef: "skill:review", before: null, after: 1, beforeDigest: null },
    "技能版本 第 1 版 · aaaaaaaaaaaa",
  ],
  [
    { kind: "skill", objectRef: "skill:review", before: 2, after: 3, beforeDigest: priorDigest },
    "技能版本 第 2 版 · bbbbbbbbbbbb → 第 3 版 · aaaaaaaaaaaa",
  ],
  [
    {
      kind: "skill",
      objectRef: "skill:review",
      before: null,
      after: null,
      beforeDigest: priorDigest,
    },
    "技能版本 bbbbbbbbbbbb → aaaaaaaaaaaa",
  ],
  [
    {
      kind: "position",
      objectRef: "position:lead",
      before: 0,
      after: 1,
      beforeDigest: priorDigest,
    },
    "岗位修订 0 → 1",
  ],
  [
    {
      kind: "position",
      objectRef: "position:lead",
      before: 2,
      after: 3,
      beforeDigest: priorDigest,
    },
    "岗位修订 2 → 3",
  ],
  [
    {
      kind: "member_bot",
      objectRef: "bot:qa",
      before: 1,
      after: 2,
      memberRevision: 9,
      teamId: orgId,
    },
    "组织修订 1 → 2",
  ],
  [
    {
      kind: "member_bot",
      objectRef: "bot:qa",
      before: 3,
      after: 4,
      memberRevision: 12,
      teamId: orgId,
    },
    "组织修订 3 → 4",
  ],
] as const)("links the paired events to the verified receipt %s", (input, versionText) => {
  const proof = { ...input, format: 1, digest },
    change = "evo_" + input.kind;
  const event = {
    proof,
    change,
    subject: input.objectRef,
    hash: digest,
    before: input.before?.toString() ?? null,
    after: input.after?.toString() ?? null,
    difference: "private",
  };
  expect(versionFields(input.kind, proof)).toEqual({ versionText });
  expect(cardFields(event)).toEqual({ change, versionText });
  for (const mismatch of [
    { proof: undefined },
    { subject: orgId },
    { after: "999" },
    { hash: priorDigest },
    { proof: { ...proof, format: 0 } },
  ])
    expect(cardFields({ ...event, ...mismatch })).toEqual({ change });
});
it("omits an unproven historical version and keeps ordinary organization changes intact", () => {
  const row = { before: "1", after: "2", change: "charter", difference: "章程调整" };
  expect(cardFields({ ...row, proof: null, subject: orgId, hash: digest })).toEqual(row);
  expect(versionFields("position", undefined)).toEqual({});
  expect(
    versionFields("member_bot", {
      kind: "member_bot",
      format: 1,
      before: 3,
      after: 3,
      memberRevision: 2,
      teamId: orgId,
      objectRef: "bot:b",
      digest,
    }),
  ).toEqual({});
});
it("uses the verified bot result for position confirmations and keeps legacy subjects distinct", async () => {
  const position = {
    kind: "position",
    targetBotId: "lead",
    beforeRevision: 1,
    afterRevision: 2,
    beforeDigest: priorDigest,
    afterDigest: digest,
  };
  const context = { plan: { result: { diff: position } } } as unknown as Apply;
  const prepared = {
    resultRef: "bot:lead",
    rollbackRevision: "1",
    readback: { revision: 2, contentDigest: digest },
    publish: vi.fn(),
  };
  const proof = await capture(context, prepared);
  expect(proof.objectRef).toBe(prepared.resultRef);
  const event = {
    change: "evo_position",
    subject: prepared.resultRef,
    proof,
    hash: digest,
    before: "1",
    after: "2",
    difference: null,
  };
  expect(cardFields(event)).toEqual({ change: event.change, versionText: "岗位修订 1 → 2" });
  expect(cardFields({ ...event, subject: "position:lead" })).toEqual({ change: event.change });
  for (const resultRef of ["position:lead", "bot:other"]) {
    await expect(capture(context, { ...prepared, resultRef })).rejects.toThrow();
  }
});

function inboxFixture() {
  const app = new Hono();
  const spaceId = "team-space";
  const seats = Array.from({ length: 4 }, (_, i) => ({
    id: "seat-" + i,
    teamId: team,
    bot_kind: "project",
    can_invite: true,
  }));
  const admitted: unknown[] = [];
  const group = {
    group_id: "group",
    name: "小组 · 协作群",
    role: "owner",
    management_frozen: false,
  };
  let existing = false;
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("AS ai_org"))
      return {
        rows: [
          { id: "u", member_key: "owner", space_name: "小组", ai_org: true, can_create: true },
        ],
      };
    if (sql.includes("org_member_directory")) return { rows: seats };
    if (sql.includes("ai_org_members")) {
      expect(params).toEqual(["o", spaceId, "u", true]);
      expect(sql).toContain("a.owner_id=$3");
      expect(sql).toContain("a.paused_at IS NULL");
      expect(sql).toContain("a.archived_at IS NULL");
      expect(sql).toContain("m.link_space_id IS NULL");
      expect(sql).toContain("g.request_id=a.id");
      expect(sql).not.toContain("dissolved_at");
      return { rows: existing ? [] : seats };
    }
    if (sql.includes("INSERT INTO torchling_governance.group_conversations")) {
      expect(params.slice(4)).toEqual([group.name, "u", team]);
      const rowCount = existing ? 0 : 1;
      existing = true;
      return { rowCount, rows: [] };
    }
    if (sql.includes("INSERT INTO torchling_governance.group_participants"))
      admitted.push(params[3]);
    if (sql.includes("INSERT INTO torchling_governance.group_invites"))
      return { rows: [{ expires_at: new Date() }] };
    if (sql.includes("AS total")) return { rows: [{ total: admitted.length }] };
    if (sql.includes("group_bots(")) return { rows: seats };
    if (
      sql.includes("FROM torchling_governance.group_conversations") ||
      sql.includes("SELECT participant_id,subject_id")
    )
      return { rows: [group] };
    return { rows: [] };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  mountTorchlingGroups(
    app,
    pool,
    origin,
    {} as PrismaClient,
    async () => ({ ...session, actor: { ...session.actor, spaceId } }),
    {} as never,
  );
  return { app, spaceId, admitted, query, pool };
}

it("repairs a missing organization group once and preserves removed seats on later inbox reads", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "o");
  try {
    const { app, admitted, query } = inboxFixture();
    const inbox = () => app.request("/api/torchling/groups");
    expect(await (await inbox()).json()).toMatchObject({
      items: [{ groupId: "group", active: true }],
    });
    expect(admitted).toEqual(["seat-0", "seat-1", "seat-2", "seat-3"]);
    admitted.pop();
    expect((await inbox()).status).toBe(200);
    expect(admitted).toHaveLength(3);
    expect(
      query.mock.calls.filter(([sql]) =>
        sql.includes("INSERT INTO torchling_governance.group_conversations"),
      ),
    ).toHaveLength(1);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("creates the group after a confirmed proposal commits and deduplicates confirmation retries", async () => {
  const { app, spaceId, pool, query, admitted } = inboxFixture();
  const snapshot = {
    kind: "create_ai_org",
    orgKind: "custom",
    orgName: "小组",
    positioning: "协作",
    charter: "章程",
    dedicatedSpaceName: "小组",
    usedSpacesBefore: 1,
    maxSpacesPerMember: 32,
    leader: {
      templateId: "t",
      templateName: "模板",
      templateVersion: 1,
      roleId: "r",
      roleName: "负责人",
      customName: null,
      botName: "召集人",
      initialDuties: "分工",
    },
    initialMembers: [],
    initialWorkflowBlueprint: null,
  };
  const diffDigest = evolutionDigest([digest, snapshot, payload]);
  const read = async (sql: string) => {
    if (sql.includes("current_user=session_user")) return [{ personal: true }];
    if (sql.includes("personal_workspaces h"))
      return [{ personal: true, leader: "b", thread: "t", epoch: "1" }];
    if (sql.includes("a_evolution_proposals"))
      return [
        {
          ...row,
          state: "confirmed",
          kind: snapshot.kind,
          scope_kind: "personal_home",
          diff_summary: snapshot,
          diff_digest: diffDigest,
        },
      ];
    if (sql.includes("a_governance_rollout")) return [{ allowed_kinds: [snapshot.kind] }];
    if (sql.includes("a_evolution_decisions"))
      return [
        {
          ...decision,
          diff_digest: diffDigest,
          result_ref: "ai_org:" + team,
          readback_json: { receipt: { teamId: team, spaceId, leaderBotId: "b" } },
        },
      ];
    return [];
  };
  const committed = vi.fn();
  const evolutionPool = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const result = await fn({ $queryRawUnsafe: read });
      committed();
      return result;
    },
  } as unknown as PrismaClient;
  mountEvolutionProposals(app, {
    org: "o",
    origin,
    session: async () => session,
    pool,
    evolutionPool,
    policies: {
      evolutionRollout: {
        orgIds: ["o"],
        personalSpaceIds: ["s"],
        personalAllowedKinds: [snapshot.kind],
      },
    },
  });
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  try {
    const confirm = () =>
      app.request(evolutionBase + "/" + id + "/confirm", {
        method: "POST",
        headers,
        body: JSON.stringify({ ...command, diffDigest }),
      });
    expect(await (await confirm()).json()).toMatchObject({ applied: true, kind: snapshot.kind });
    expect(committed).toHaveBeenCalledBefore(query);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("org_member_directory"), [
      session.sessionId,
      team,
    ]);
    expect((await confirm()).status).toBe(200);
    expect(admitted).toHaveLength(4);
  } finally {
    vi.unstubAllEnvs();
  }
});
