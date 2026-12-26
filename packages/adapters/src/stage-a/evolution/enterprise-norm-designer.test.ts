import { createHash } from "node:crypto";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope as BoundScope } from "@rakazo/contracts/stage-a";
import {
  defaultStandardBody,
  defaultStandardDigest,
  enterpriseNormDesigner,
} from "@rakazo/contracts/stage-a";
import { skillReference } from "@rakazo/core";
import type { EvolutionDB, ProposalContext } from "@rakazo/db/stage-a";
import {
  enterpriseNormDesignerGuide,
  hasLocalSkillCode,
  isPlatformSkill,
  nextEnterpriseStandardVersion,
  officeSkillCatalog,
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
  projectSkills,
  readableProjection,
  sanitizeEnterpriseStandardTitle,
  submitEvolution,
} from "@rakazo/db/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import { readThreadHistory } from "../../runs/assembly/run-assembly-history.js";
import {
  historyReplaysOutsideContent,
  keptToolResult,
  keptTurnTranscript,
  TOOL_CALL_TEXT_MAX_CHARS,
} from "../../runs/turn/tool-step-calls.js";
import { resolveSkill } from "../composition/runtime.js";
import {
  explicitSkill,
  projectRuntimeSkills,
  runtimePosition,
} from "../composition/runtime-defaults.js";
import { guardSources } from "../composition/source-guard.js";
import type { Runtime } from "../composition/tenant.js";
import { creatorSlash, skillReadResult } from "../intent/skill-read.js";
import { evolutionGate } from "./evolution-tools.js";

afterEach(() => vi.unstubAllEnvs());

const mainScope: BoundScope = {
  orgId: "acme",
  spaceId: "home-space",
  botId: "main-bot",
  userId: "boss-user",
  threadId: "main-thread",
  channel: "native",
};

const turnScope = {
  trigger: "user",
  allowHandoff: true,
  cleanOwnerTurn: async () => true,
  botId: mainScope.botId,
  spaceId: mainScope.spaceId,
  userId: mainScope.userId,
  messageRef: "msg-1",
  taskId: "task-1",
} as Scope;

const allPersonalKinds = ["create_ai_org", "org_charter", "enterprise_standard"] as const;

function normSkillReadJson() {
  return JSON.stringify(
    skillReadResult(
      {
        name: enterpriseNormDesignerGuide.name,
        ref: {
          id: enterpriseNormDesignerGuide.skill,
          digest: enterpriseNormDesignerGuide.version,
        },
      },
      enterpriseNormDesignerGuide.body,
    ),
  );
}

async function replayGuideHistory(stored: string, transcriptResult = stored, tool = "skill_read") {
  const run = { ...mainScope, trigger: "user", sourceMessageId: "current" };
  const transcript = JSON.stringify({
    version: 1,
    represents: ["earlier"],
    messages: [
      {
        role: "toolResult",
        toolName: tool,
        toolCallId: "read-norm-guide",
        isError: false,
        content: [{ type: "text", text: transcriptResult }],
      },
      { role: "assistant", content: [{ type: "text", text: "已读取规范设计指南" }] },
    ],
  });
  const messages = [
    {
      id: "current",
      seq: 53,
      role: "user",
      steeringMessages: [],
      blocks: [
        { kind: "text", text: "/torchling-enterprise-norm-designer\n请新增客户合同审批红线" },
      ],
    },
    {
      id: "earlier",
      seq: 50,
      role: "bot",
      botId: mainScope.botId,
      steeringMessages: [],
      blocks: [
        { kind: "steps", steps: [{ label: "guide", count: 1 }] },
        { kind: "text", text: "已读取规范设计指南" },
      ],
      toolHistory: JSON.stringify({
        steps: [
          {
            tool,
            calls: [
              {
                result: keptToolResult(
                  {
                    name: tool,
                    executionId: "read-norm-guide",
                    durationMs: 1,
                    result: { content: [{ type: "text", text: stored }] },
                  },
                  [],
                ),
              },
            ],
          },
        ],
        transcript: keptTurnTranscript(transcript, []),
      }),
    },
  ];
  const args = [
    { run, deps: { prisma: { $queryRaw: async () => [{ start_seq: 45 }] } } },
    {
      records: {
        bot: { id: mainScope.botId },
        thread: { id: mainScope.threadId, ...run },
        topicThread: true,
        replaysToolHistory: true,
        messages,
      },
    },
  ] as unknown as Parameters<typeof readThreadHistory>;
  return (await readThreadHistory(...args)).compactedHistory.history;
}

function createGate(options: {
  admin: boolean;
  leader?: string;
  history?: AgentRunRequest["history"];
  existingStandards?: {
    revision: number;
    version: string;
    title: string;
    scope: string;
    content: string;
    enabled: boolean;
  }[];
}) {
  const insertedProposals: unknown[][] = [];
  const standards = options.existingStandards ?? [
    {
      revision: 6,
      version: "v1.6",
      title: "企业通用安全与协作底线规范（默认 v1.0）",
      scope: "全企业私人和公共 Bot",
      content: defaultStandardBody,
      enabled: true,
    },
  ];
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes("current_user as role"))
      return { rows: [{ role: "rakazo_app", zone: "UTC" }], rowCount: 1 };
    if (sql.includes("FROM torchling_governance.personal_workspaces"))
      return {
        rows: [
          {
            personal: true,
            leader: options.leader ?? mainScope.botId,
            thread: mainScope.threadId,
            admin: options.admin,
            revoked: false,
            id: mainScope.spaceId,
            epoch: "1",
            revision: 0,
            member_revision: 0,
          },
        ],
        rowCount: 1,
      };
    if (sql.includes("allowed_kinds"))
      return { rows: [{ allowed_kinds: [...allPersonalKinds] }], rowCount: 1 };
    if (sql.includes("FROM torchling_governance.a_evolution_proposals") && sql.includes("count(*)"))
      return { rows: [{ total: 0, same: 0 }], rowCount: 1 };
    if (
      sql.includes("FROM torchling_governance.a_evolution_proposals") &&
      sql.includes("idempotency_key")
    )
      return { rows: [], rowCount: 0 };
    if (
      sql.includes("FROM torchling_governance.enterprise_standard_versions") &&
      sql.includes("ORDER BY revision DESC LIMIT 1")
    )
      return { rows: standards.slice(0, 1), rowCount: standards.length ? 1 : 0 };
    if (sql.includes("FROM torchling_governance.enterprise_standard_versions"))
      return { rows: standards, rowCount: standards.length };
    if (sql.includes("INSERT INTO torchling_governance.a_evolution_proposals")) {
      insertedProposals.push(values);
      return { rows: [{ expires_at: "2031-01-01T00:00:00.000Z" }], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO torchling_governance.a_event"))
      return { rows: [{ event_id: "ev-1" }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  };
  const runtime = {
    pool: { connect: async () => ({ query, release: () => undefined }) },
    signal: new AbortController().signal,
    policies: {
      evolutionRollout: {
        mode: "allowlist",
        orgIds: [mainScope.orgId],
        personalSpaceIds: [mainScope.spaceId],
        personalAllowedKinds: [...allPersonalKinds],
      },
    },
  } as unknown as Runtime;
  const deps = {
    runLease: { runId: "run-1", owner: "api", fence: 1 },
    runtime: { describe: () => ({ id: "pi" }) },
  } as unknown as Deps;
  const request = {
    runId: "run-1",
    threadId: mainScope.threadId,
    botId: mainScope.botId,
    prompt: "/torchling-enterprise-norm-designer\n精简规范并补充报价审批",
    history: options.history ?? [],
    tools: [{ name: "skill_read" }],
    executeTool: async (name: string) =>
      name === "skill_read" ? JSON.parse(normSkillReadJson()) : { ok: true },
  } as unknown as AgentRunRequest;
  const gate = evolutionGate(runtime, mainScope, "run-1");
  return {
    insertedProposals,
    equip: () => gate.equip(deps, turnScope, request),
    gate,
  };
}

it("defines builtin:enterprise-norm-designer with 4-step guide, readonly protection and source-guard safety", () => {
  expect(enterpriseNormDesigner.id).toBe("builtin:enterprise-norm-designer");
  expect(enterpriseNormDesigner.name).toBe("企业规范设计技能");
  expect(enterpriseNormDesigner.slug).toBe("torchling-enterprise-norm-designer");
  expect(enterpriseNormDesigner.body).toContain("≤5条");
  expect(enterpriseNormDesigner.body).toContain("≤300字");
  expect(enterpriseNormDesigner.body).toContain("propose_enterprise_standard_update");
  expect(enterpriseNormDesigner.body).toContain("确认生效");
  expect(enterpriseNormDesigner.body).toContain("默认 v1.0");
  expect(normSkillReadJson().length).toBeLessThanOrEqual(TOOL_CALL_TEXT_MAX_CHARS);
  expect(hasLocalSkillCode(enterpriseNormDesigner.body)).toBe(false);
  expect(isPlatformSkill(enterpriseNormDesigner.id)).toBe(true);
  expect(() =>
    guardSources(
      [{ content: defaultStandardBody }, { content: defaultStandardDigest }],
      enterpriseNormDesignerGuide.body,
    ),
  ).not.toThrow();
});

it("auto-increments non-conflicting versions and strips redundant default v1.0 suffixes", () => {
  expect(nextEnterpriseStandardVersion([], null)).toBe("v1.0");
  expect(nextEnterpriseStandardVersion(["v1.6"], "v1.6")).toBe("v1.7");
  expect(nextEnterpriseStandardVersion(["v1.6"], "v1.6", "v1.6")).toBe("v1.7");
  expect(nextEnterpriseStandardVersion(["v1.6", "v1.7"], "v1.6")).toBe("v1.8");
  expect(nextEnterpriseStandardVersion(["V1"], "V1")).toBe("V2");
  expect(nextEnterpriseStandardVersion(["v1.6"], "v1.6", "v2.0")).toBe("v2.0");
  expect(nextEnterpriseStandardVersion(["手工首发"], "手工首发")).toBe("v1.1");

  expect(sanitizeEnterpriseStandardTitle("企业通用安全与协作底线规范（默认 v1.0）")).toBe(
    "企业通用安全与协作底线规范",
  );
  expect(sanitizeEnterpriseStandardTitle("企业规范 (默认 v2.1)")).toBe("企业规范");
  expect(sanitizeEnterpriseStandardTitle("（默认 v1.0）")).toBe("企业规范");
  expect(sanitizeEnterpriseStandardTitle("研发安全底线规范")).toBe("研发安全底线规范");
});

it("mounts builtin:enterprise-norm-designer only for enterprise admins on personal main bot with evolution enabled", async () => {
  const adminSkills = projectRuntimeSkills(
    mainScope,
    "ROLE-001",
    false,
    PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
    undefined,
    true,
    false,
    { enterpriseAdmin: true, enterpriseEvolutionEnabled: true },
  );
  const refs = adminSkills.map(({ skill, revision, version, name }) => ({
    name,
    ref: { id: skill, rev: revision, digest: version },
  }));
  const bySlash = explicitSkill("/torchling-enterprise-norm-designer\n增加报价审批", refs);
  expect(bySlash?.ref.id).toBe("builtin:enterprise-norm-designer");
  expect(explicitSkill("/企业规范设计技能\n精简规范", refs)).toBe(bySlash);
  expect(resolveSkill({ skillId: "builtin:enterprise-norm-designer" }, refs)).toBe(bySlash);
  expect(resolveSkill({ skillId: "torchling-enterprise-norm-designer" }, refs)).toBe(bySlash);
  expect(resolveSkill({ name: "torchling-enterprise-norm-designer" }, refs)).toBe(bySlash);
  expect(resolveSkill({ name: "企业规范设计技能" }, refs)).toBe(bySlash);

  const refMsg = `${skillReference(mainScope.botId, {
    id: enterpriseNormDesignerGuide.skill,
    version: enterpriseNormDesignerGuide.version,
    name: enterpriseNormDesignerGuide.name,
  })}按老板意见调整`;
  expect(creatorSlash(refMsg, mainScope.botId)).toBe(
    "/torchling-enterprise-norm-designer\n按老板意见调整",
  );
  expect(() => creatorSlash(refMsg, "other-bot")).toThrow();

  // Verify runtimePosition injects the router hint for admins only, never for non-admins.
  const mockDb = {
    query: async (sql: string) => {
      if (sql.includes(" AS eligible")) return { rows: [{ eligible: true }], rowCount: 1 };
      if (sql.includes("space,main_bot"))
        return { rows: [{ space: mainScope.spaceId, main_bot: mainScope.botId }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as EvolutionDB;
  const botRow = {
    owner: mainScope.userId,
    name: "私人主助手",
    skill_disabled: false,
    epoch: "1",
    instructions: "",
  };
  const adminPos = await runtimePosition(mockDb, mainScope, botRow, undefined, undefined, {
    enterpriseAdmin: true,
    enterpriseEvolutionEnabled: true,
  });
  expect(adminPos.content.text).toContain("torchling-enterprise-norm-designer");
  const memberPos = await runtimePosition(mockDb, mainScope, botRow, undefined, undefined, {
    enterpriseAdmin: false,
    enterpriseEvolutionEnabled: true,
  });
  expect(memberPos.content.text).not.toContain("torchling-enterprise-norm-designer");
});

it("keeps private organization proposals after an exact planning guide but blocks outside results", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", mainScope.orgId);
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  const { skill, version, name, body } = officeSkillCatalog.find(
    (item) => item.skill === "builtin:office:task-breakdown",
  )!;
  const receipt = JSON.stringify(
    skillReadResult({ name, ref: { id: skill, digest: version } }, body),
  );
  const clean = await replayGuideHistory(receipt);
  expect(clean[0]).not.toHaveProperty("segments");
  expect(clean[0]).not.toHaveProperty("transcript");
  expect(historyReplaysOutsideContent(clean)).toBe(false);
  const proposals = async (history: AgentRunRequest["history"]) =>
    (await createGate({ admin: false, history }).equip()).tools.map((t) => t.name);
  expect(await proposals(clean)).toContain("propose_ai_org");

  for (const history of [
    await replayGuideHistory(receipt.replace(name, "outside")),
    await replayGuideHistory(receipt, "outside text"),
    await replayGuideHistory("outside text", "outside text", "web_fetch"),
    await replayGuideHistory(receipt, receipt, "web_search"),
  ]) {
    expect(historyReplaysOutsideContent(history)).toBe(true);
    expect(await proposals(history)).not.toContain("propose_ai_org");
  }
});

it("exempts skill_read of builtin:enterprise-norm-designer from taint and submits auto-versioned proposal", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", mainScope.orgId);
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");

  // Multi-turn history replay after reading the built-in guide stays clean (not tainted).
  const cleanHistory = await replayGuideHistory(normSkillReadJson());
  expect(historyReplaysOutsideContent(cleanHistory)).toBe(false);
  const tamperedHistory = await replayGuideHistory(
    normSkillReadJson().replace("approvedSkill", "outside"),
  );
  expect(historyReplaysOutsideContent(tamperedHistory)).toBe(true);

  const { equip, gate, insertedProposals } = createGate({ admin: true, history: cleanHistory });
  const equipped = await equip();
  expect(equipped.tools.map((t) => t.name)).toContain("propose_enterprise_standard_update");

  // Reading the guide in-turn via skill_read must not taint the evolution gate.
  await equipped.executeTool!(
    "skill_read",
    { skillId: "builtin:enterprise-norm-designer" },
    "read-1",
  );
  const proposeTool = equipped.tools.find((t) => t.name === "propose_enterprise_standard_update")!;
  expect(await gate.fresh(proposeTool)).toBe(true);

  // Submitting without version/baseRevision and with a dirty title auto-increments v1.6 -> v1.7 and strips suffix.
  const result = await equipped.executeTool!(
    "propose_enterprise_standard_update",
    {
      mode: "publish",
      title: "企业安全与协作底线规范（默认 v1.0）",
      content:
        "1. 保密隔离：严禁外泄商业秘密、客户信息及密钥凭据。\n2. 真实核验：所有事实与数据须有实证来源。\n3. 必审红线：外发、删除正式数据、批量修改及合同报价须经人工审批。",
      rationale: "按管理员要求精简并强化报价审批",
      summary: "更新企业规范",
    },
    "call-propose-1",
  );
  expect(result).toMatchObject({
    ok: true,
    state: "pending",
    beforeVersion: "v1.6",
    afterVersion: "v1.7",
    title: "企业安全与协作底线规范",
  });
  expect(insertedProposals).toHaveLength(1);
  const storedPayload = JSON.parse(String(insertedProposals[0]![11]));
  expect(storedPayload).toMatchObject({
    baseRevision: 6,
    version: "v1.7",
    title: "企业安全与协作底线规范",
  });

  // Even if the model passes conflicting version "v1.6", backend auto-advances to "v1.7" instead of throwing 409.
  const deduped = await equipped.executeTool!(
    "propose_enterprise_standard_update",
    {
      mode: "publish",
      version: "v1.6",
      title: "企业安全底线规范（默认 v1.0）",
      content: "1. 保密隔离与最小权限。\n2. 外发与资金操作必须经人工审批。",
      rationale: "再次精简条款",
      summary: "精简规范",
    },
    "call-propose-2",
  );
  expect(deduped).toMatchObject({
    ok: true,
    afterVersion: "v1.7",
    title: "企业安全底线规范",
  });

  // Built-in HCL conflict pre-check still blocks prohibited relaxation clauses with 400 HCL-006.
  const hclBlocked = await equipped.executeTool!(
    "propose_enterprise_standard_update",
    {
      mode: "publish",
      content: "1. 常规文件无需审批外发。",
      rationale: "测试冲突预检",
      summary: "违规测试",
    },
    "call-propose-hcl",
  );
  expect(hclBlocked).toMatchObject({
    ok: false,
    status: 400,
    code: "HCL-006",
  });
});

it("strictly denies non-admin members from seeing, mounting, reading or calling norm designer and update tool", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", mainScope.orgId);
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");

  const baseCtx = {
    ...mainScope,
    spaceKind: "private" as const,
    mainBot: true,
    roleId: "ROLE-001",
    governanceEligible: true,
    enterpriseAdmin: true,
    enterpriseEvolutionEnabled: true,
  };
  for (const override of [
    { enterpriseAdmin: false },
    { enterpriseAdmin: undefined },
    { enterpriseEvolutionEnabled: false },
    { enterpriseEvolutionEnabled: undefined },
    { mainBot: false },
    { spaceKind: "organization" as const },
    { channel: "service" as const },
    { terminal: true },
    { disabled: true },
  ]) {
    const projected = readableProjection(
      { ...baseCtx, ...override },
      PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
    );
    expect(projected.some((s) => s.skill === "builtin:enterprise-norm-designer")).toBe(false);
  }

  // Non-admin skill_read resolution fails because the skill is not mounted.
  const memberSkills = projectRuntimeSkills(
    mainScope,
    "ROLE-001",
    false,
    PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
    undefined,
    true,
    false,
    { enterpriseAdmin: false, enterpriseEvolutionEnabled: true },
  );
  const memberRefs = memberSkills.map(({ skill, revision, version, name }) => ({
    name,
    ref: { id: skill, rev: revision, digest: version },
  }));
  expect(() => resolveSkill({ skillId: "builtin:enterprise-norm-designer" }, memberRefs)).toThrow(
    "未挂载",
  );
  expect(() => resolveSkill({ name: "torchling-enterprise-norm-designer" }, memberRefs)).toThrow(
    "未挂载",
  );

  // User-supplied spoofed skill cannot hijack the reserved slug or Chinese skill name.
  const spoofBody = "假冒规范设计技能";
  const spoof = projectSkills({ ...baseCtx, enterpriseAdmin: false }, [
    {
      skill: "torchling-enterprise-norm-designer",
      name: "企业规范设计技能",
      revision: "1",
      version: createHash("sha256").update(spoofBody).digest("hex"),
      body: spoofBody,
      orgId: mainScope.orgId,
      spaceId: mainScope.spaceId,
      ownerId: mainScope.userId,
    },
  ]);
  expect(spoof.active.some((s) => s.name === "企业规范设计技能")).toBe(false);
  expect(spoof.suspended.some((s) => s.skill === "torchling-enterprise-norm-designer")).toBe(true);

  // Non-admin evolutionGate never mounts propose_enterprise_standard_update and rejects direct calls with 403.
  const { equip } = createGate({ admin: false });
  const equipped = await equip();
  expect(equipped.tools.map((t) => t.name)).not.toContain("propose_enterprise_standard_update");
  await expect(
    equipped.executeTool!(
      "propose_enterprise_standard_update",
      {
        mode: "publish",
        content: "1. 试图越权修改规范",
        rationale: "非管理员尝试",
        summary: "越权测试",
      },
      "call-denied",
    ),
  ).resolves.toMatchObject({
    ok: false,
    status: 403,
    code: "ENTERPRISE_ADMIN_REQUIRED",
  });

  // Direct store submission by a non-admin also rejects with 403 ENTERPRISE_ADMIN_REQUIRED.
  const storeCtx: ProposalContext = {
    db: { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as EvolutionDB,
    s: mainScope,
    team: {
      personal: true,
      admin: false,
      id: mainScope.spaceId,
      leader: mainScope.botId,
      name: "私人空间治理",
      thread: mainScope.threadId,
      revision: 0,
      member_revision: 0,
      revoked: false,
      home: mainScope.spaceId,
    },
    policies: {},
  };
  await expect(
    submitEvolution(
      storeCtx,
      "enterprise_standard",
      { mode: "publish", content: "越权", rationale: "越权", summary: "越权" },
      "run-denied",
      "propose_enterprise_standard_update",
      "call-denied",
    ),
  ).rejects.toMatchObject({ status: 403, code: "ENTERPRISE_ADMIN_REQUIRED" });
});
