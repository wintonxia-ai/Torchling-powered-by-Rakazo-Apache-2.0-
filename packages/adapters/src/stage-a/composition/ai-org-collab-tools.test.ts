import type { AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import type { Scope, StepRequest } from "@rakazo/contracts/stage-a";
import { ToolDefinitionSchema } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as fixture } from "@rakazo/contracts/stage-a/fixtures";
import { isBotDispatchReceipt, toolResultTaintsRun } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import * as dbModule from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messageBot } from "../../messaging/bot-messages.js";
import { planDelegation } from "../../models/torchling-router/delegation-plan.js";
import { runTorchlingTurn } from "../../models/torchling-router/route.js";
import type { Deps } from "../../models/torchling-router/turn-routing.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { checkAction } from "../access/check-action.js";
import { toolDecision } from "../access/dispatch-guard.js";
import { subject } from "../access/fixture.js";
import { systemSlot } from "../access/position.prompt.js";
import { digest, reference } from "../intent/digest.js";
import { fundedTool } from "../intent/effects.js";
import { buildStepRequest } from "../schedule/step-request.js";
import { evaluatePolicy } from "./effective-policy.js";
import type { PhaseOneServices } from "./mount.js";
import { mountPhaseOne } from "./mount.js";
import { renderOrgWorkflowContext } from "./org-workflow-context.js";
import { phaseOneRuntime } from "./runtime.js";
import { AI_ORG_COLLAB_TOOL_NAMES, facts as tenantFacts } from "./tenant.js";
import { connectTurn } from "./turn.js";

const model = reference("mimo-v2.6-flash", "1", "mimo-v2.6-flash");
const permission = { ...fixture.before.permission, validUntil: "2099-01-01T00:00:00Z" };
const bounds = { ...fixture.snapshot.ceilings, currency: "USD" };
const signal = new AbortController().signal;
const verified = vi.fn(async (_ctx: unknown, _step: StepRequest) => permission);

const state = vi.hoisted(() => ({
  isAiOrg: true,
  workflow: null as string | null,
}));

vi.mock("@rakazo/db", async (original) => {
  const actual = await original<typeof import("@rakazo/db")>();
  return {
    ...actual,
    effectiveTaskRoles: vi.fn(async () => [
      { id: "ROLE-002", key: "role:plan", name: "方案设计师", duties: "起草方案" },
    ]),
    executionTaskRoles: vi.fn(async () => [
      { id: "ROLE-002", key: "role:plan", name: "方案设计师", duties: "起草方案" },
    ]),
    pinnedTaskRole: vi.fn(async () => null),
    taskSkillContext: vi.fn(async () => ({
      roles: [],
      skills: [],
      unavailableRequiredRoles: [],
      tools: [],
    })),
    startPrivateWorkflow: Object.assign(
      (...args: Parameters<typeof actual.startPrivateWorkflow>) =>
        actual.startPrivateWorkflow(...args),
      {
        ...actual.startPrivateWorkflow,
        intent: {
          ...actual.startPrivateWorkflow.intent,
          checkEntry: vi.fn(async () => true),
          billingPorts: () => ({
            reserve: async () => reference("hold", "1", "hold"),
            settle: async () => reference("receipt", "1", "receipt"),
          }),
        },
      },
    ),
  };
});

vi.mock("./tenant.js", async (original) => ({
  ...(await original()),
  context: async (_runtime: unknown, scope: Scope, runId: string) => ({
    ctx: {
      ...fixture.before,
      scope,
      trace: { ...fixture.before.trace, runId },
      position: null,
      purpose: "chat",
      skills: [],
      permission,
      eligibleModels: [model],
      selectedModel: model,
    },
    choice: {
      model,
      vision: false,
      isAiOrg: state.isAiOrg,
      workflow: state.workflow,
    },
    skills: [],
    zone: "Asia/Shanghai",
    mode: null,
  }),
  resolveModel: async () => ({ model, vision: false }),
  verify: async () => permission,
  transaction: async (_pool: unknown, _scope: unknown, work?: (db: unknown) => Promise<unknown>) =>
    work ? [] : [],
}));

vi.mock("./mount.js", async (original) => {
  const actual = await original<typeof import("./mount.js")>();
  return {
    ...actual,
    withStageAServices(services: PhaseOneServices, work: () => Promise<unknown>) {
      const wrapped: PhaseOneServices = {
        ...services,
        verifyOutbound: verified,
        route: [
          async () => ({
            vision: false,
            candidates: [
              {
                model,
                access: true,
                outbound: true,
                capabilities: ["text"],
                paths: ["conversation"],
                purposes: ["chat"],
                tier: "default",
                main: true,
              },
            ],
            current: async () => true,
          }),
          async () => {},
        ],
        estimate: async (ctx) => ({
          operation: {
            orgId: ctx.scope.orgId,
            actor: ctx.scope.userId,
            rootId: ctx.rootId,
            operationId: ctx.trace.inferenceId,
            action: "inference",
            digest: digest(ctx.trace.inferenceId),
          },
          bounds,
          tx: {} as never,
        }),
        billing: async (_tx, fn) =>
          fn({
            reserve: async () => reference("hold", "1", "hold"),
            settle: async () => ({ settled: true }),
          } as never),
        attempt: async (ctx, step) => ({
          tx: {} as never,
          ports: {
            verifyOutbound: verified,
            resolveExecutionContext: async () => ctx,
            checkAction: async () => permission,
            renderPosition: async () => ({ six: [], digest: "" }) as never,
          },
          decode: async () => ({ ctx, step, system: systemSlot(ctx, step) }),
          resolve: async () => {
            throw Error("unexpected");
          },
          facts: async () => {
            throw Error("unexpected");
          },
          finish: async () => ({
            tx: {} as never,
            receipt: {
              v: 1 as const,
              operationId: ctx.trace.inferenceId,
              rootId: ctx.rootId,
              receiptRef: reference("receipt", "1", "receipt"),
              status: "confirmed" as const,
              usage: {
                tokens: 2,
                costMicros: "0",
                currency: "USD",
                steps: 1,
                calls: 1,
                elapsedMs: 1,
                slots: 0,
              },
            },
            signal,
          }),
        }),
      };
      return actual.withStageAServices(wrapped, work);
    },
  };
});

const fakePool = {} as Pool;
mountPhaseOne(fakePool);

const runWithServices = phaseOneRuntime({
  pool: fakePool,
  org: "org",
  key: "test",
  signal,
  policies: {
    org: "org",
    billing: {
      bounds,
      caps: {
        root: bounds,
        orgDay: bounds,
        orgMonth: bounds,
        payerDay: bounds,
        payerMonth: bounds,
      },
      timeZone: "UTC",
      warningPercent: 90,
      models: [],
    },
  },
});

const messageBotTool = builtinAgentTools.find((t) => t.name === "message_bot")!;
const handoffTool = builtinAgentTools.find((t) => t.name === "handoff_to_bot")!;

const fourSeatPeers = [
  { id: "bot-a", name: "统筹主席", main: true, self: true },
  { id: "bot-b", name: "方案设计师", main: false, self: false },
  { id: "bot-c", name: "交付执行席", main: false, self: false },
  { id: "bot-d", name: "质量审校席", main: false, self: false },
];

function makeAiOrgPrisma(options: { isAiOrg?: boolean; privateWorkspace?: boolean } = {}) {
  return {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
      if (sql.includes("personal_workspaces")) {
        return options.privateWorkspace ? [{ ok: true }] : [];
      }
      if (sql.includes("ai_organizations") && sql.includes("ai_org_members")) {
        return options.isAiOrg === false ? [] : fourSeatPeers;
      }
      return [];
    }),
    $executeRaw: vi.fn(async () => 1),
  } as unknown as PrismaClient;
}

afterEach(() => {
  state.isAiOrg = true;
  state.workflow = null;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("R1-A-01: AI organization cross-bot collaboration tools", () => {
  it("keeps canonical message_bot and handoff_to_bot in AI org turns and rejects spoofed or private-space mounts", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const sent: AgentRunRequest[] = [];
    const deps = {
      prisma: makeAiOrgPrisma({ isAiOrg: true }),
      runtime: {
        describe: () => ({ capabilities: { scripted: true } }),
        async *run(request: AgentRunRequest): AsyncIterable<AgentRuntimeEvent> {
          sent.push(request);
          yield { type: "done", text: "ok" };
        },
      },
    } as unknown as Deps;

    const spoofedTool = {
      ...messageBotTool,
      name: "message_bot",
      inputSchema: { type: "object", properties: { hijacked: { type: "string" } } },
    };
    const routedTool = {
      ...handoffTool,
      route: {
        connectorId: "slack",
        connectionId: "conn-1",
        resourceId: "res-1",
        toolName: "handoff_to_bot",
      },
    };

    const baseRequest: AgentRunRequest = {
      runId: "run-ai-org-1",
      threadId: "thread-a",
      botId: "bot-a",
      model: { provider: "xiaomi", id: "mimo-v2.6-flash", contextWindow: 128000, maxTokens: 4096 },
      prompt: "请按内部工作流推进本次任务并交给方案设计师",
      history: [],
      instructions: "",
      tools: [messageBotTool, handoffTool],
      executeTool: vi.fn(async () => ({ ok: true })),
    };

    // 1. AI organization turn keeps message_bot and handoff_to_bot
    await runWithServices(async () => {
      for await (const _e of runTorchlingTurn(
        deps,
        {
          userId: "u-1",
          spaceId: "space-ai-org",
          botId: "bot-a",
          taskId: "task-1",
          messageRef: "msg-1",
          trigger: "user",
          allowHandoff: true,
        },
        baseRequest,
        baseRequest.prompt,
        { signal },
      )) {
        // drain
      }
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tools.map((t) => t.name)).toEqual(["message_bot", "handoff_to_bot"]);
    expect(sent[0]!.instructions).toContain("message_bot");

    // 2. Spoofed schema or routed connector tool is strictly stripped
    sent.length = 0;
    await runWithServices(async () => {
      for await (const _e of runTorchlingTurn(
        deps,
        {
          userId: "u-1",
          spaceId: "space-ai-org",
          botId: "bot-a",
          taskId: "task-2",
          messageRef: "msg-2",
          trigger: "user",
          allowHandoff: true,
        },
        { ...baseRequest, runId: "run-ai-org-2", tools: [spoofedTool, routedTool] },
        baseRequest.prompt,
        { signal },
      )) {
        // drain
      }
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tools).toEqual([]);

    // 3. Private workspace still strips message_bot on implicit turns
    state.isAiOrg = false;
    sent.length = 0;
    const privateDeps = {
      ...deps,
      prisma: makeAiOrgPrisma({ isAiOrg: false, privateWorkspace: true }),
    } as unknown as Deps;
    await runWithServices(async () => {
      for await (const _e of runTorchlingTurn(
        privateDeps,
        {
          userId: "u-1",
          spaceId: "space-private",
          botId: "bot-a",
          taskId: "task-3",
          messageRef: "msg-3",
          trigger: "user",
          allowHandoff: true,
        },
        { ...baseRequest, runId: "run-private-1", tools: [messageBotTool, handoffTool] },
        "帮我梳理一下周报结构",
        { signal },
      )) {
        // drain
      }
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tools).toEqual([]);
  });

  it("supports explicit delegation in AI org and blocks cross-space targets in dispatch", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const executeSpy = vi.fn(async () => ({ ok: true }));
    const events: AgentRuntimeEvent[] = [];
    const deps = {
      prisma: makeAiOrgPrisma({ isAiOrg: true }),
      runtime: {
        describe: () => ({ capabilities: { scripted: true } }),
        async *run(request: AgentRunRequest): AsyncIterable<AgentRuntimeEvent> {
          // Simulate model invoking message_bot to teammate vs cross-space bot
          const res = await request.executeTool?.(
            "message_bot",
            { bot_id: "bot-b", message: "请起草初稿", intent: "request" },
            "call-1",
          );
          await expect(
            request.executeTool?.(
              "message_bot",
              { bot_id: "bot-foreign", message: "越权外发", intent: "request" },
              "call-2",
            ),
          ).rejects.toThrow("目标 Bot 不在当前 AI 组织有效协作范围内");
          yield { type: "done", text: JSON.stringify(res) };
        },
      },
    } as unknown as Deps;

    const baseRequest: AgentRunRequest = {
      runId: "run-ai-org-explicit",
      threadId: "thread-a",
      botId: "bot-a",
      model: { provider: "xiaomi", id: "mimo-v2.6-flash", contextWindow: 128000, maxTokens: 4096 },
      prompt: "交给 方案设计师：起草系统架构说明",
      history: [],
      instructions: "",
      tools: [messageBotTool],
      executeTool: executeSpy,
    };

    // 1. Explicit delegation in AI org dispatches to matching seat without work-order checkEntry
    await runWithServices(async () => {
      for await (const e of runTorchlingTurn(
        deps,
        {
          userId: "u-1",
          spaceId: "space-ai-org",
          botId: "bot-a",
          taskId: "task-explicit",
          messageRef: "msg-explicit",
          trigger: "user",
          allowHandoff: true,
        },
        baseRequest,
        baseRequest.prompt,
        { signal },
      )) {
        events.push(e);
      }
    });
    expect(executeSpy).toHaveBeenCalledWith(
      "message_bot",
      { bot_id: "bot-b", message: "起草系统架构说明", intent: "request" },
      "delegate-run-ai-org-explicit",
    );
    expect(events.some((e) => e.type === "done" && (e.text ?? "").includes("方案设计师"))).toBe(
      true,
    );
    expect(dbModule.startPrivateWorkflow.intent.checkEntry).not.toHaveBeenCalled();

    // 2. Runtime model-initiated message_bot works for same-org peer and rejects foreign bot
    executeSpy.mockClear();
    await runWithServices(async () => {
      for await (const _e of runTorchlingTurn(
        deps,
        {
          userId: "u-1",
          spaceId: "space-ai-org",
          botId: "bot-a",
          taskId: "task-model-call",
          messageRef: "msg-model-call",
          trigger: "user",
          allowHandoff: true,
        },
        { ...baseRequest, runId: "run-model-call", prompt: "请协同完成方案" },
        "请协同完成方案",
        { signal },
      )) {
        // drain
      }
    });
    expect(executeSpy).toHaveBeenCalledExactlyOnceWith(
      "message_bot",
      { bot_id: "bot-b", message: "请起草初稿", intent: "request" },
      "call-1",
    );
  });

  it("permits AI org collab tools in tenant facts while enforcing owner, target ref and org policy constraints", async () => {
    const scope: Scope = {
      orgId: "org",
      userId: "u-1",
      spaceId: "space-ai-org",
      botId: "bot-a",
      threadId: "thread-a",
      channel: "native",
    };
    const identity = reference("u-1", "1", scope);
    const appointment = reference("bot:bot-a", "1", "pos");
    const auth: Parameters<typeof tenantFacts>[1] = {
      member: { role: "member", space_role: "owner", policy: { mode: "auto_review", ask: [] } },
      row: { owner: "u-1", owner_id: "u-1", epoch: "1" },
      identity,
      position: { appointment },
      skills: [],
    } as unknown as Parameters<typeof tenantFacts>[1];
    const effect = {
      operationId: "op-1",
      action: "message_bot",
      target: identity,
      contentDigest: digest({ bot_id: "bot-b" }),
      count: 1,
      bytes: 32,
      reversible: false,
    };

    const allowedFacts = tenantFacts(scope, auth, effect, model, false, false, false, true);
    expect(allowedFacts.enabled).toBe(true);
    expect(allowedFacts.access).toContain("message_bot");
    expect(allowedFacts.space).toBe("ai");
    expect(allowedFacts.participant).toBe(true);
    const decision = checkAction(
      {
        ...subject,
        purpose: "chat",
        actorMode: "position",
        scope,
        identity,
        authEpoch: "1",
        selectedModel: model,
        position: { appointment, additions: [], contentDigest: "d" },
        skills: [],
      },
      effect,
      allowedFacts,
    );
    expect(decision.allowed).toBe(true);
    expect(AI_ORG_COLLAB_TOOL_NAMES.has("message_bot")).toBe(true);
    expect(AI_ORG_COLLAB_TOOL_NAMES.has("handoff_to_bot")).toBe(true);

    const ctx = {
      ...fixture.before,
      ...subject,
      scope,
      identity,
      authEpoch: "1",
      selectedModel: model,
      position: {
        ...fixture.before.position!,
        appointment,
        additions: [],
        contentDigest: digest(appointment),
      },
      skills: [],
      permission: { ...permission, actorMode: "position" as const },
    };
    // Only the database inputs are synthetic. The one-shot classification, tenant facts,
    // mandatory risk binding and final access decision all run through the production chain.
    async function authorize(name: string, funded: boolean, ask = false, owner_id = "u-1") {
      const turn = connectTurn({
        initial: { ctx, step: {} as StepRequest, system: "" },
        tx: {} as never,
        ports: {} as never,
        signal,
        decode: async () => {
          throw Error("no outbound request");
        },
        resolve: async (_, input) => ({
          args: {
            scope,
            actor: scope.userId,
            operationId: input.id,
            action: input.name,
            objects: [identity],
            recipients: [],
            count: 1,
            bytes: 32,
            contentDigest: digest(input.args),
            impact: input.phase,
            reversible: false,
            expiresAt: permission.validUntil,
            decider: scope.userId,
          },
          policy: {
            ref: reference("policy", "1", identity),
            batch: 5,
            largeBytes: 65536,
            mandatory: ["tool", "commit"],
            ...(funded ? { [fundedTool]: input.name } : {}),
          },
        }),
        facts: async (_, e) =>
          tenantFacts(
            scope,
            {
              ...auth,
              row: { ...auth.row, owner_id },
              member: { ...auth.member, policy: { mode: "auto_review", ask: ask ? [name] : [] } },
            },
            e,
            model,
            false,
            false,
            false,
            true,
          ),
      });
      return toolDecision(turn, name, { bot_id: "bot-b" }, "call-id", "tool");
    }
    for (const action of ["message_bot", "handoff_to_bot"]) {
      expect(await authorize(action, true)).toMatchObject({ allowed: true });
      expect(await authorize(action, false)).toMatchObject({ allowed: false, decision: "confirm" });
      expect(await authorize(action, true, true)).toMatchObject({
        allowed: false,
        decision: "confirm",
      });
      expect(await authorize(action, true, false, "other")).toMatchObject({ allowed: false });
      for (const source of ["external_mail", "web", "file", "live_meeting_transcript"])
        expect(evaluatePolicy({ action, write: true, sources: [{ source }] }).decision).toBe(
          "deny",
        );
      expect(evaluatePolicy({ action, write: true, tainted: true }).decision).toBe("deny");
      expect(toolResultTaintsRun(action)).toBe(false);
      const receipt = { ok: true, botId: "bot-b", note: "sent" };
      expect(isBotDispatchReceipt(action, receipt, new Set(["bot-b"]))).toBe(true);
      expect(isBotDispatchReceipt(action, receipt, new Set(["bot-c"]))).toBe(false);
      expect(
        isBotDispatchReceipt(action, { ...receipt, body: "outside" }, new Set(["bot-b"])),
      ).toBe(false);
    }

    // Cross-user owner_id mismatch is strictly denied
    const crossUserFacts = tenantFacts(
      scope,
      { ...auth, row: { ...auth.row, owner_id: "u-other" } },
      effect,
      model,
      false,
      false,
      false,
      true,
    );
    expect(crossUserFacts.enabled).toBe(false);
    expect(crossUserFacts.access).toEqual([]);

    // Non-AI-org (private space without owner_id) is NOT permitted via aiOrgCollab
    const nonAiOrgFacts = tenantFacts(
      scope,
      { ...auth, row: { ...auth.row, owner_id: null } },
      effect,
      model,
      false,
      false,
      false,
      true,
    );
    expect(nonAiOrgFacts.enabled).toBe(false);

    // Tampered target ref is strictly denied
    const tamperedRefFacts = tenantFacts(
      scope,
      auth,
      { ...effect, target: reference("u-other", "1", "x") },
      model,
      false,
      false,
      false,
      true,
    );
    expect(tamperedRefFacts.enabled).toBe(false);

    // Enterprise org_action_policy.ask still takes precedence
    const askedFacts = tenantFacts(
      scope,
      {
        ...auth,
        member: {
          ...auth.member,
          policy: { mode: "auto_review", ask: ["message_bot"] },
        },
      },
      effect,
      model,
      false,
      false,
      false,
      true,
    );
    expect(askedFacts.confirmation.ask).toBe(true);
  });

  it("allows AI org question consultation via aiOrgRoutingPeers and non-leader B->C request handoff in planDelegation", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");

    // 1. planDelegation admits non-leader seat B -> C within the same active AI org
    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
        if (sql.includes("FROM public.runs r")) {
          expect(sql).toContain("a.paused_at IS NULL");
          expect(sql).not.toMatch(/FOR SHARE OF [\w,]*\b(?:a|am)\b/);
          expect(sql).toContain("FOR UPDATE OF r FOR SHARE OF m,u,b,s");
          return [{ task: "task-b", message: "msg-b", main: true, ai_org_id: "ai-org-1" }];
        }
        if (sql.includes("FROM torchling_governance.task_delegations")) return [];
        if (sql.includes("JOIN torchling_governance.ai_org_members tm")) {
          expect(sql).toContain("o.paused_at IS NULL");
          expect(sql).toMatch(/FOR SHARE OF b$/);
          return [{ space: "space-ai-org" }];
        }
        if (sql.includes("INSERT INTO torchling_governance.task_delegations")) {
          return [
            {
              id: "plan-bc",
              decision: "admitted",
              decision_reason: "AI 组织成员身份、同空间成员与执行岗位校验通过。",
              executor: "bot-c",
              sent_message: null,
              engineering_turn: null,
              executor_space: "space-ai-org",
              role_key: "role:plan",
              role_name: "方案设计师",
              task_digest: "digest",
              kind: "bot",
            },
          ];
        }
        return [];
      }),
      $executeRaw: vi.fn(async () => 1),
    };
    const planned = await planDelegation(
      tx as unknown as Parameters<typeof planDelegation>[0],
      "org",
      {
        id: "run-b",
        threadId: "thread-b",
        spaceId: "space-ai-org",
        userId: "u-1",
        botId: "bot-b",
      },
      { id: "bot-c", kind: "bot", key: "k-bc", task: "请执行交付验收准备" },
    );
    expect("plan" in planned && planned.plan?.decision).toBe("admitted");

    // 2. messageBot(intent: "question") falls back to aiOrgRoutingPeers when privateRoutingPeers is empty
    const qTx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
        if (sql.includes("private_skill_workspaces")) return [];
        if (sql.includes("ai_organizations") && sql.includes("ai_org_members")) {
          expect(sql).toContain("o.paused_at IS NULL");
          expect(sql).toMatch(/FOR SHARE OF m,u,s,b,t$/);
          return fourSeatPeers;
        }
        return [{ id: "thread-a" }];
      }),
      $executeRaw: vi.fn(async () => 1),
      space: { findUnique: vi.fn(async () => ({ deletingAt: null })) },
      run: {
        findFirst: vi.fn(async () => ({ id: "run-a", bot: { disabledBuiltinTools: [] } })),
        findUnique: vi.fn(async () => ({ status: "running" })),
        create: vi.fn(async () => ({ id: "run-q-target" })),
      },
      bot: { findFirst: vi.fn(async () => ({ id: "bot-b" })) },
      task: { create: vi.fn(async () => ({ id: "task-q" })) },
      message: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: "msg-q", seq: 2 })),
        update: vi.fn(async () => ({})),
      },
      event: { create: vi.fn(async () => ({ seq: 9 })) },
      thread: { update: vi.fn(async () => ({})) },
    };
    const qPrisma = {
      bot: {
        findMany: vi.fn(async () => [
          { id: "bot-b", name: "方案设计师", threads: [{ id: "thread-b" }] },
        ]),
      },
      message: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(qTx)),
    } as unknown as PrismaClient;

    const sent = await messageBot(
      {
        prisma: qPrisma,
        events: { notify: vi.fn(async () => {}) },
        jobs: { enqueue: vi.fn(async () => {}) },
      } as never,
      {
        id: "run-a",
        spaceId: "space-ai-org",
        threadId: "thread-a",
        botId: "bot-a",
        userId: "u-1",
      },
      { id: "bot-a", name: "统筹主席" },
      { bot_id: "bot-b", message: "请确认当前方案边界", intent: "question" },
    );
    expect(sent).toMatchObject({ ok: true, botId: "bot-b", name: "方案设计师" });
  });

  it("renders bot_id and message_bot guidance in org workflow context while passing buildStepRequest", () => {
    const flow = {
      organization: "研发交付中心",
      version: 1,
      members: [
        { bot: "11111111-1111-4111-8111-111111111111", name: "统筹主席", leader: true },
        { bot: "22222222-2222-4222-8222-222222222222", name: "方案设计师", leader: false },
      ],
      nodes: [
        {
          nodeId: "n1",
          name: "明确目标",
          assigneeBotId: "11111111-1111-4111-8111-111111111111",
          entry: "用户需求",
          duty: "拆分任务",
          handoff: "交由方案设计师",
        },
        {
          nodeId: "n2",
          name: "起草方案",
          assigneeBotId: "22222222-2222-4222-8222-222222222222",
          entry: "拆分清单",
          duty: "编写技术方案",
          handoff: "交回统筹主席验收",
        },
      ],
    };

    const legacy = renderOrgWorkflowContext(flow, "11111111-1111-4111-8111-111111111111");
    expect(legacy).toBeTruthy();
    expect(legacy).not.toContain("22222222-2222-4222-8222-222222222222");

    const withIds = renderOrgWorkflowContext(flow, "11111111-1111-4111-8111-111111111111", {
      includeBotIds: true,
    });
    expect(withIds).toBeTruthy();
    expect(withIds).toContain("bot_id: 22222222-2222-4222-8222-222222222222");
    expect(withIds).toContain("message_bot");
    expect(() =>
      buildStepRequest(
        [
          fixture.initial.layers[0],
          fixture.initial.layers[1],
          null,
          { goal: "答复当前问题", procedure: withIds!, constraints: [], evidence: [] },
          [],
          [],
          [],
          [{ source: "conversation", trust: "untrusted", body: "按流程交给方案设计师" }],
        ],
        [
          ToolDefinitionSchema.parse({
            name: messageBotTool.name,
            description: messageBotTool.description,
            inputSchema: messageBotTool.inputSchema,
          }),
          ToolDefinitionSchema.parse({
            name: handoffTool.name,
            description: handoffTool.description,
            inputSchema: handoffTool.inputSchema,
          }),
        ],
      ),
    ).not.toThrow();
  });
});
