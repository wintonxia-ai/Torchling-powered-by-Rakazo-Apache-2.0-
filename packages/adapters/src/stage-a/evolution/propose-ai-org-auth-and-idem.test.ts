import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope as BoundScope, ExecutionContext, StageATx } from "@rakazo/contracts/stage-a";
import {
  buildRegisteredStep,
  ExecutionContextSchema,
  StepLayersSchema,
} from "@rakazo/contracts/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import { runTorchlingTurn } from "../../models/torchling-router/route.js";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import type { Runtime } from "../composition/tenant.js";
import { reference } from "../intent/digest.js";
import { external } from "../intent/effects.js";
import { skillPort } from "../intent/skill-read.js";
import { evolutionGate } from "./evolution-tools.js";
import { evolutionDefinition } from "./tool-definitions.js";

const ORG = "org-daqing";
const SPACE = "bbbbbbbb-1111-4111-8111-111111111111";
const USER = "member-jia";
const BOT = "main-bot-jia";
const THREAD = "thread-jia";
const MODEL = reference("qwen-main", "1", "qwen-main");
const SKILL_REF = reference("platform:gov:org-creator", "1", "a".repeat(64));
const PASS = { result: "pass" as const, reason: "通过" };

function makePermission(validUntil: string, overrides: Record<string, unknown> = {}) {
  return {
    layers: [PASS, PASS, PASS, PASS] as const,
    allowed: true,
    decision: "allow" as const,
    reason: "允许",
    nextAction: null,
    actorMode: "position" as const,
    action: {
      operationId: "op-1",
      action: "send",
      target: reference(USER, "1", USER),
      contentDigest: reference("payload", "1", "payload").digest,
      count: 1,
      bytes: 64,
      reversible: false,
    },
    policyRev: "1",
    resourceRevs: [],
    validUntil,
    ...overrides,
  };
}

function makeCtx(validUntil: string, scopePatch: Partial<BoundScope> = {}): ExecutionContext {
  return ExecutionContextSchema.parse({
    v: 1,
    scope: {
      orgId: ORG,
      spaceId: SPACE,
      userId: USER,
      botId: BOT,
      threadId: THREAD,
      channel: "native",
      ...scopePatch,
    },
    trace: {
      messageId: "msg-1",
      turnId: "run-1",
      runId: "run-1",
      inferenceId: "inf-1",
      requestId: "req-1",
      stepId: "run-1",
    },
    identity: reference(USER, "1", USER),
    position: null,
    purpose: "chat",
    basis: [],
    requiredEvidence: [],
    skills: [SKILL_REF],
    permission: makePermission(validUntil),
    eligibleModels: [MODEL],
    selectedModel: MODEL,
    selectedPath: "conversation",
    rootId: "run-1",
    ancestors: [],
    authEpoch: "1",
  });
}

let activeVerifyOutbound: (
  ctx: ExecutionContext,
  step: unknown,
  signal: AbortSignal,
) => Promise<ReturnType<typeof makePermission>>;
let activeResolve: () => Promise<
  Parameters<typeof runTorchlingTurn.intent.mountRouter>[0]["resolve"] extends (
    ...args: never[]
  ) => Promise<infer R>
    ? R
    : never
>;

runTorchlingTurn.intent.mountRouter({
  verifyDm: async (proof) => ({ ...proof, active: true }),
  resolve: async () => activeResolve(),
  ports: {
    selectModel: async () => ({ modelRef: MODEL, routeReceipt: MODEL }),
    readSkill: skillPort(async (_ctx, ref) => ({
      ref,
      active: true,
      equipped: true,
      permitted: true,
      authEpoch: "1",
      body: "org creator guide",
    })),
    fitWindow: async (_model, layers) => ({
      layers,
      usage: {
        tokens: 100,
        currency: "CNY",
        costMicros: "0",
        slots: 0,
        steps: 1,
        calls: 1,
        elapsedMs: 1,
      },
    }),
    buildStepRequest: async (layers, names) =>
      buildRegisteredStep(
        layers,
        names,
        new Map(
          names.map((name) => [name, { name, description: name, inputSchema: { type: "object" } }]),
        ),
      ),
    verifyOutbound: (ctx, step, signal) => activeVerifyOutbound(ctx, step, signal),
  },
});

function createDbFixture(
  options: { admin?: boolean; liveRun?: boolean; usedSpaces?: number } = {},
) {
  const inserted: { sql: string; values: unknown[] }[] = [];
  const proposals = new Map<
    string,
    { id: string; state: string; payload_digest: string; kind: string; target_ref: string }
  >();
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    if (sql.includes("current_user as role"))
      return { rows: [{ role: "rakazo_app", zone: "UTC" }], rowCount: 1 };
    if (sql.includes("FROM torchling_governance.personal_workspaces"))
      return {
        rows: [
          {
            id: SPACE,
            home: SPACE,
            leader: BOT,
            thread: THREAD,
            name: "私人空间治理",
            personal: true,
            revision: 0,
            member_revision: 0,
            admin: options.admin ?? false,
            epoch: "1",
            revoked: false,
          },
        ],
        rowCount: 1,
      };
    if (sql.includes("FROM public.runs"))
      return { rows: [], rowCount: options.liveRun === false ? 0 : 1 };
    if (sql.includes("a_governance_rollout"))
      return {
        rows: [{ allowed_kinds: ["create_ai_org", "org_charter", "enterprise_standard"] }],
        rowCount: 1,
      };
    if (sql.includes("FROM public.space_members"))
      return { rows: [{ used: options.usedSpaces ?? 4, deleting: false }], rowCount: 1 };
    if (
      sql.includes("FROM torchling_governance.a_evolution_proposals") &&
      sql.includes("idempotency_key")
    ) {
      const key = String(values[4]);
      const found = proposals.get(key);
      return {
        rows: found ? [{ ...found, expires_at: "2031-01-01T00:00:00.000Z" }] : [],
        rowCount: found ? 1 : 0,
      };
    }
    if (sql.includes("FROM torchling_governance.a_evolution_proposals") && sql.includes("count(*)"))
      return { rows: [{ total: proposals.size, same: proposals.size }], rowCount: 1 };
    if (sql.includes("INSERT INTO torchling_governance.a_evolution_proposals")) {
      inserted.push({ sql, values });
      const id = String(values[4]);
      const kind = String(values[5]);
      const target_ref = String(values[10]);
      const payload_digest = String(values[12]);
      const key = String(values[17]);
      proposals.set(key, { id, state: "pending", payload_digest, kind, target_ref });
      return { rows: [{ expires_at: "2031-01-01T00:00:00.000Z" }], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO torchling_governance.a_event"))
      return { rows: [{ event_id: "ev-1" }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  return { query, inserted, proposals };
}

const VALID_PROPOSAL_ARGS = {
  name: "网站设计中心",
  positioning: "承接网站设计",
  charter: "优先验证可用性并由本人具名复核",
  leader: { templateId: "BOT-004", initialDuties: "统筹网站设计交付与验收" },
  initialMembers: [{ templateId: "BOT-005", initialDuties: "负责页面视觉与交互细化" }],
  summary: "建立网站设计中心组织",
};

function setupHarness(
  options: {
    nowMs?: number;
    ctxValidUntilMs?: number;
    admin?: boolean;
    liveRun?: boolean;
    cleanOwner?: () => boolean;
    ctxScopePatch?: Partial<BoundScope>;
    verifyOutboundImpl?: (
      ctx: ExecutionContext,
      step: unknown,
      signal: AbortSignal,
    ) => Promise<ReturnType<typeof makePermission>>;
    history?: AgentRunRequest["history"];
  } = {},
) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");

  let clock = options.nowMs ?? Date.parse("2026-12-24T13:45:00.000Z");
  vi.spyOn(Date, "now").mockImplementation(() => clock);

  const db = createDbFixture({ admin: options.admin, liveRun: options.liveRun });
  const signal = new AbortController().signal;
  const boundScope: BoundScope = {
    orgId: ORG,
    spaceId: SPACE,
    userId: USER,
    botId: BOT,
    threadId: THREAD,
    channel: "native",
  };
  const runtime = {
    pool: { connect: async () => ({ query: db.query, release: () => undefined }) },
    org: ORG,
    key: "test-key",
    signal,
    policies: {
      evolutionRollout: {
        mode: "allowlist",
        orgIds: [ORG],
        personalSpaceIds: [SPACE],
        personalAllowedKinds: ["create_ai_org", "org_charter", "enterprise_standard"],
      },
    },
  } as unknown as Runtime;

  const verifyCalls = vi.fn(
    options.verifyOutboundImpl ??
      (async () => makePermission(new Date(clock + 60_000).toISOString())),
  );
  activeVerifyOutbound = verifyCalls;

  const evolution = evolutionGate(runtime, boundScope, "run-1");
  const initialValidUntil = new Date(options.ctxValidUntilMs ?? clock + 60_000).toISOString();
  const initialCtx = makeCtx(initialValidUntil, options.ctxScopePatch);

  activeResolve = async () => ({
    ctx: initialCtx,
    tx: {} as StageATx,
    required: [],
    evolution,
    model: async () => ({ provider: "test", id: MODEL.id }),
    toolSkill: async () => ({ ref: SKILL_REF, name: "torchling-org-creator" }),
    assemble: async (step) => ({
      layers: StepLayersSchema.parse([
        "system",
        "identity",
        null,
        { goal: "goal", constraints: [], procedure: "", evidence: [] },
        [],
        [],
        [],
        [external("file", "帮我建一个网站设计中心组织")],
      ]),
      reserveOut: 1000,
      toolNames: step.tools.map((t) => t.name),
    }),
    encode: (_step, raw) => raw,
    reserve: async () => reference("hold", "1", "hold"),
  });

  const scope: Scope = {
    userId: USER,
    spaceId: SPACE,
    botId: BOT,
    taskId: "task-1",
    messageRef: "msg-1",
    trigger: "user",
    allowHandoff: true,
    cleanOwnerTurn: async () => (options.cleanOwner ? options.cleanOwner() : true),
  };

  const request: AgentRunRequest = {
    botId: BOT,
    runId: "run-1",
    threadId: THREAD,
    model: { provider: "test", id: MODEL.id },
    history: options.history ?? [],
    prompt: "帮我建一个网站设计中心组织",
    instructions: "",
    tools: [],
    executeTool: vi.fn(),
  };

  const runWithToolInvocation = async (
    invoke: (
      executeTool: NonNullable<AgentRunRequest["executeTool"]>,
      tools: AgentRunRequest["tools"],
    ) => Promise<unknown>,
  ) => {
    let outcome: unknown;
    const deps = {
      prisma: { $queryRaw: async () => [] },
      runLease: { runId: "run-1", owner: "api-1", fence: 1 },
      runtime: {
        describe: () => ({ id: "pi", capabilities: { scripted: true } }),
        async *run(outbound: AgentRunRequest) {
          outcome = await invoke(outbound.executeTool!, outbound.tools);
          yield { type: "done", text: "done" };
        },
      },
    } as unknown as Deps;
    for await (const _event of runTorchlingTurn(deps, scope, request, request.prompt, { signal })) {
      // consume stream
    }
    return outcome;
  };

  return {
    db,
    verifyCalls,
    advanceClock(ms: number) {
      clock += ms;
    },
    runWithToolInvocation,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  { label: "新话题（空历史）", history: [] as AgentRunRequest["history"] },
  {
    label: "旧话题（已有对话历史）",
    history: [
      { role: "user" as const, content: "帮我梳理网站设计中心岗位" },
      { role: "assistant" as const, content: "好的，已整理初步岗位结构。" },
    ],
  },
])(
  "普通成员个人主 Bot 在 $label 超过 60s 授权窗口后调用 propose_ai_org 仍能自动刷新授权并生成提案",
  async ({ history }) => {
    const h = setupHarness({ history });
    const result = await h.runWithToolInvocation(async (executeTool, tools) => {
      const names = tools.map((t) => t.name);
      expect(names).toContain("propose_ai_org");
      expect(names).not.toContain("propose_enterprise_standard_update");
      // 模拟模型思考 / 前置 skill_read + inspect_personal_governance_state 耗时 65 秒（超过初始 60s 窗口）
      h.advanceClock(65_000);
      const skillRes = await executeTool("skill_read", { skillId: SKILL_REF.id }, "call-skill");
      expect(skillRes).toMatchObject({ skillId: SKILL_REF.id, body: "org creator guide" });
      return executeTool(
        "propose_ai_org",
        { ...VALID_PROPOSAL_ARGS, idempotencyKey: "org_design-网站中心-01" },
        "call-propose",
      );
    });
    expect(result).toMatchObject({
      ok: true,
      state: "pending",
      replayed: false,
    });
    // 初始 1 次 + 65s 后自动刷新 1 次
    expect(h.verifyCalls).toHaveBeenCalledTimes(2);
    expect(h.db.inserted).toHaveLength(1);
    // 写入 DB 的 idempotency_key 必须是合法小写 UUID（满足 Postgres ::uuid 绑定）
    expect(String(h.db.inserted[0]!.values[17])).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  },
);

it("真正过期、被吊销、伪造 actorMode 或跨用户越权时仍严格拒绝", async () => {
  // 1) 真正过期：verifyOutbound 返回已过期的 validUntil -> 必须报「工具授权已过期」
  const expiredStart = Date.parse("2026-12-24T13:45:00.000Z");
  const expiredHarness = setupHarness({
    nowMs: expiredStart,
    ctxValidUntilMs: expiredStart + 60_000,
    verifyOutboundImpl: async () => makePermission(new Date(expiredStart + 60_000).toISOString()),
  });
  await expect(
    expiredHarness.runWithToolInvocation(async (executeTool) => {
      expiredHarness.advanceClock(65_000);
      return executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-expired");
    }),
  ).rejects.toThrow("工具授权已过期");

  // 2) 运行中被吊销/会话失效：verifyOutbound 返回 allowed=false -> 严格拒绝
  let revoked = false;
  const revokedStart = Date.parse("2026-12-24T13:45:00.000Z");
  const revokedHarness = setupHarness({
    nowMs: revokedStart,
    verifyOutboundImpl: async () =>
      revoked
        ? makePermission(new Date(revokedStart + 120_000).toISOString(), {
            allowed: false,
            decision: "deny",
            reason: "组织权限或会话已失效",
          })
        : makePermission(new Date(revokedStart + 60_000).toISOString()),
  });
  await expect(
    revokedHarness.runWithToolInvocation(async (executeTool) => {
      revoked = true;
      revokedHarness.advanceClock(65_000);
      return executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-revoked");
    }),
  ).rejects.toThrow("组织权限或会话已失效");

  // 3) 篡改 actorMode -> 严格拒绝
  let tamperMode = false;
  const tamperStart = Date.parse("2026-12-24T13:45:00.000Z");
  const tamperHarness = setupHarness({
    nowMs: tamperStart,
    verifyOutboundImpl: async () =>
      makePermission(new Date(tamperStart + 120_000).toISOString(), {
        actorMode: tamperMode ? "delegate" : "position",
      }),
  });
  await expect(
    tamperHarness.runWithToolInvocation(async (executeTool) => {
      tamperMode = true;
      tamperHarness.advanceClock(65_000);
      return executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-tamper");
    }),
  ).rejects.toThrow("执行上下文与持有人不符");

  // 4) 初始权限已过期 -> 启动阶段直接拒绝
  const preExpiredStart = Date.parse("2026-12-24T13:45:00.000Z");
  const preExpired = setupHarness({
    nowMs: preExpiredStart,
    ctxValidUntilMs: preExpiredStart - 1_000,
  });
  await expect(
    preExpired.runWithToolInvocation(async (executeTool) =>
      executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-pre-expired"),
    ),
  ).rejects.toThrow("执行权限已撤回");

  // 5) 刷新校验抛出签名/会话/身份失效异常 -> 严格拒绝且不落库
  let throwOnRefresh = false;
  const throwStart = Date.parse("2026-12-24T13:45:00.000Z");
  const throwHarness = setupHarness({
    nowMs: throwStart,
    verifyOutboundImpl: async () => {
      if (throwOnRefresh) throw Error("授权已失效，账户资料、任职或权限有变化。");
      return makePermission(new Date(throwStart + 60_000).toISOString());
    },
  });
  await expect(
    throwHarness.runWithToolInvocation(async (executeTool) => {
      throwOnRefresh = true;
      throwHarness.advanceClock(65_000);
      return executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-throw");
    }),
  ).rejects.toThrow("授权已失效");
  expect(throwHarness.db.inserted).toHaveLength(0);

  // 6) 跨用户 / 跨空间上下文不匹配 -> 直接拒绝
  const crossUser = setupHarness({ ctxScopePatch: { userId: "other-user" } });
  await expect(
    crossUser.runWithToolInvocation(async (executeTool) =>
      executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-cross-user"),
    ),
  ).rejects.toThrow("执行上下文与持有人不符");

  const crossSpace = setupHarness({ ctxScopePatch: { spaceId: "other-space" } });
  await expect(
    crossSpace.runWithToolInvocation(async (executeTool) =>
      executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-cross-space"),
    ),
  ).rejects.toThrow("执行上下文与持有人不符");

  // 7) 跨用户 reviewerRef、普通成员调用企业规范、以及回合中租约/洁净态失效 -> 403 拒绝
  let ownerClean = true;
  const memberHarness = setupHarness({ admin: false, cleanOwner: () => ownerClean });
  const responses = await memberHarness.runWithToolInvocation(async (executeTool) => {
    const crossReviewer = await executeTool(
      "propose_ai_org",
      { ...VALID_PROPOSAL_ARGS, reviewerRef: "other-user" },
      "call-cross-reviewer",
    );
    const enterpriseStd = await executeTool(
      "propose_enterprise_standard_update",
      {
        mode: "publish",
        baseRevision: 0,
        version: "V1",
        content: "x",
        rationale: "r",
        summary: "s",
      },
      "call-ent",
    );
    ownerClean = false;
    const tainted = await executeTool("propose_ai_org", VALID_PROPOSAL_ARGS, "call-tainted");
    return { crossReviewer, enterpriseStd, tainted };
  });
  expect(responses).toMatchObject({
    crossReviewer: { ok: false, status: 403, code: "ACCESS_REVOKED" },
    enterpriseStd: { code: "FORBIDDEN" },
    tainted: { ok: false, status: 403 },
  });
});

it("idempotencyKey 兼容常见合法格式与缺省值，拒绝超长与非法控制字符，且 schema 含清晰提示", async () => {
  const def = evolutionDefinition("create_ai_org", true);
  const props = (def.inputSchema as { properties?: Record<string, Record<string, unknown>> })
    .properties;
  expect(props?.idempotencyKey).toMatchObject({
    type: "string",
    minLength: 1,
    maxLength: 128,
  });
  expect(props?.idempotencyKey?.format).toBeUndefined();
  expect(String(props?.idempotencyKey?.description ?? "")).toContain("可选");

  const validKeys: (string | undefined)[] = [
    undefined,
    "550e8400-e29b-41d4-a716-446655440000",
    "550E8400-E29B-41D4-A716-446655440001",
    "create-ai-org-web-01",
    "org_design_2026_01",
    "建组_网站设计中心-01",
  ];
  for (const key of validKeys) {
    const h = setupHarness();
    const res = await h.runWithToolInvocation(async (executeTool) =>
      executeTool(
        "propose_ai_org",
        key === undefined ? VALID_PROPOSAL_ARGS : { ...VALID_PROPOSAL_ARGS, idempotencyKey: key },
        "call-valid-key",
      ),
    );
    expect(res).toMatchObject({ ok: true, state: "pending" });
  }

  const invalidKeys = [
    "",
    "   ",
    "a".repeat(129),
    "bad\nkey",
    "bad\rkey",
    "bad\0key",
    "bad\tkey",
    "bad\x1bkey",
    "bad\x7fkey",
    "bad\ud800key",
  ];
  const h = setupHarness();
  await h.runWithToolInvocation(async (executeTool) => {
    for (const bad of invalidKeys) {
      const res = await executeTool(
        "propose_ai_org",
        { ...VALID_PROPOSAL_ARGS, idempotencyKey: bad },
        "call-bad-key",
      );
      expect(res).toMatchObject({
        ok: false,
        status: 400,
        code: "INVALID_INPUT",
        field: "idempotencyKey",
      });
    }
  });
});
