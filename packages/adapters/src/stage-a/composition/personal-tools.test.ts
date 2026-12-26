import type { AgentRunRequest, AgentRuntimeEvent, ConnectorTool } from "@rakazo/adapter-kit";
import type { Effect, ExecutionContext, Scope } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as fixture } from "@rakazo/contracts/stage-a/fixtures";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createApprovedEffectReplayQueue,
  isApprovalPausedResult,
} from "../../approvals/approval-effect.js";
import type { Deps, Scope as TurnScope } from "../../models/torchling-router/turn-routing.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { applyTool } from "../../runs/tools/run-tools.js";
import { spaceTools } from "../../storage/storage.tool-definition.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { searchHistoryThisChat } from "../../tools/builtin-memory.tool-definition.js";
import { scheduleCreateWithTeammates } from "../../tools/builtin-work.tool-definition.js";
import { checkAction } from "../access/check-action.js";
import { currentAccess, toolDecision } from "../access/dispatch-guard.js";
import { body, entry, expiry, limit, ref, scope, signal, subject } from "../access/fixture.js";
import { PositionCache } from "../access/position.prompt.js";
import { dispatch } from "../intent/dispatch.js";
import { evaluatePolicy } from "./effective-policy.js";
import type { PhaseOneServices } from "./mount.js";
import { mountPhaseOne } from "./mount.js";
import {
  explicitLocalIntent,
  isPersonalTool,
  personalScope,
  personalTurn,
} from "./personal-tools.js";
import { phaseOneRuntime } from "./runtime.js";
import type { facts } from "./tenant.js";

const model = ref("main");
const disk = "00000000-0000-4000-8000-000000000001";
const otherDisk = "00000000-0000-4000-8000-000000000002";
const prompt = "每天九点提醒我起床";
const reminder = {
  name: "起床",
  prompt: "提醒我起床",
  cron: "0 9 * * *",
  timezone: "Asia/Shanghai",
};
const write = { space: disk, action: "mkdir", name: "笔记" };
const position = await new PositionCache().resolve(
  scope,
  [entry("A")],
  { required: true },
  "zh",
  limit,
  async (r) => body(r.id),
);
const home = {
  row: { owner: scope.userId, owner_id: null, epoch: "1" },
  member: { role: "member", space_role: "owner", policy: { mode: "run_all", ask: [] } },
  identity: subject.identity,
  skills: [],
  position,
  personalMain: true,
};
const outbound = vi.fn();
const pool = {} as Pool;
const tools = [...builtinAgentTools.filter((t) => isPersonalTool(t.name)), ...spaceTools];

vi.mock("@rakazo/db/stage-a", async (original) => ({
  ...(await original<typeof import("@rakazo/db/stage-a")>()),
  append: vi.fn(),
}));
vi.mock("@rakazo/db", async (original) => {
  const db = await original<typeof import("@rakazo/db")>();
  return {
    ...db,
    recordAuditEvent: vi.fn(),
    pinnedTaskRole: async () => null,
    taskSkillContext: async () => ({
      roles: [],
      skills: [],
      tools: [],
      unavailableRequiredRoles: [],
    }),
    startPrivateWorkflow: Object.assign(
      (...args: Parameters<typeof db.startPrivateWorkflow>) => db.startPrivateWorkflow(...args),
      {
        ...db.startPrivateWorkflow,
        intent: {
          ...db.startPrivateWorkflow.intent,
          billingPorts: () => ({
            reserve: async () => ref("hold"),
            settle: async () => ref("receipt"),
          }),
        },
      },
    ),
  };
});
vi.mock("../../routines/routine-notice.js", () => ({ postRoutineNotice: vi.fn() }));
vi.mock("./evidence.js", () => ({ observer: () => ({ usage: vi.fn(), sent: vi.fn() }) }));
vi.mock("./billing.js", async (original) => {
  const real = await original<typeof import("./billing.js")>();
  return {
    ...real,
    account: (...args: Parameters<typeof real.account>) => ({
      ...real.account(...args),
      billing: async (_tx: unknown, fn: (db: object) => Promise<unknown>) => fn({}),
      finish: async () => ({ receipt: { usage: { costMicros: null } }, signal, tx: {} }),
    }),
  };
});
vi.mock("./source-guard.js", async (original) => ({
  ...(await original<typeof import("./source-guard.js")>()),
  activeSources: async () => [],
}));
vi.mock("./tenant.js", async (original) => {
  const real = await original<typeof import("./tenant.js")>();
  return {
    ...real,
    context: async (_r: unknown, s: Scope, runId: string) => {
      const { actorMode: _, ...base } = subject;
      const ctx = ExecutionContextSchema.parse({
        ...base,
        scope: s,
        trace: { ...base.trace, runId },
        position,
        eligibleModels: [model],
        selectedModel: model,
        permission: { ...fixture.before.permission, actorMode: "position", validUntil: expiry },
      });
      return {
        ctx,
        choice: { model, vision: false, isAiOrg: false, personalMain: home.personalMain },
        skills: [],
        mode: null,
        zone: "Asia/Shanghai",
      };
    },
    authority: async () => home,
    resolveModel: async () => ({ model, vision: false }),
    transaction: async (_pool: unknown, _s: unknown, work: (db: object) => Promise<unknown>) =>
      work({ query: async () => ({ rows: [], rowCount: 0 }) }),
    verify: async (ctxRuntime: unknown, ctx: ExecutionContext, e: Effect) => {
      if (e.action === "send") outbound(ctxRuntime);
      return checkAction(
        { ...ctx, actorMode: "position" },
        e,
        real.facts(ctx.scope, home as unknown as Parameters<typeof facts>[1], e, model),
      );
    },
  };
});
let service: PhaseOneServices;
vi.mock("./mount.js", async (original) => {
  const real = await original<typeof import("./mount.js")>();
  return {
    ...real,
    withStageAServices(bound: PhaseOneServices, work: () => Promise<unknown>) {
      service = bound;
      return real.withStageAServices(bound, work);
    },
  };
});
mountPhaseOne(pool);
const bounds = { ...fixture.snapshot.ceilings, currency: "USD" };
const runWithServices = phaseOneRuntime({
  pool,
  org: scope.orgId,
  key: "test",
  signal,
  policies: {
    org: scope.orgId,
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

beforeEach(() => {
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", scope.orgId);
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  home.personalMain = true;
  outbound.mockClear();
});

type Row = { id: string; status: string; kind: string; request: unknown; idempotencyKey: string };
function turn(
  options: {
    trigger?: string;
    disabled?: string[];
    offered?: ConnectorTool[];
    paired?: boolean;
    text?: string;
    allowed?: boolean;
    files?: boolean;
    diskOwner?: string;
    diskKind?: string;
    permission?: string;
    ask?: string;
    externalMail?: boolean;
  } = {},
) {
  const { userId, botId, spaceId, threadId, orgId } = scope;
  const trigger = options.trigger ?? "user";
  const helper = trigger === BACKGROUND_HELPER_TRIGGER;
  const runId = subject.trace.runId;
  const run = {
    id: runId,
    botId,
    threadId,
    spaceId,
    userId,
    trigger,
    delegatedFromRunId: helper ? "parent" : null,
  };
  const text = options.text ?? prompt;
  const offered = options.offered ?? tools;
  const disabled = options.disabled ?? [];
  const created = vi.fn(async ({ data }: { data: object }) => ({ ...data, id: "routine" }));
  const enqueue = vi.fn();
  const pause = vi.fn(async () => ({ continuationRunId: null }));
  const stored = new Map<string, Row>();
  const externalEffect = {
    findUnique: async ({ where }: { where: { idempotencyKey: string } }) =>
      stored.get(where.idempotencyKey) ?? null,
    findMany: async () => [],
    create: async ({ data }: { data: Row }) => {
      const row = { ...data, id: "effect" + stored.size };
      stored.set(data.idempotencyKey, row);
      return { ...row };
    },
    updateMany: async ({ where, data }: { where: { id: string; status: string }; data: Row }) => {
      const row = [...stored.values()].find((r) => r.id === where.id && r.status === where.status);
      if (!row) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  };
  const storage = vi.fn(async (op: unknown) =>
    op === "catalog"
      ? {
          org: orgId,
          uid: userId,
          spaces: [
            {
              id: disk,
              kind: options.diskKind ?? "private",
              native: options.diskOwner ?? spaceId,
              name: "个人",
              permission: options.permission ?? "manage",
            },
            {
              id: otherDisk,
              kind: "project",
              native: "project",
              name: "项目",
              permission: "manage",
            },
          ],
        }
      : { ok: true },
  );
  const save = vi.fn();
  const recall = vi.fn(async () => ({ ok: true, value: [] }));
  const client = {
    user: { findUnique: async () => ({ timezone: "Asia/Shanghai" }) },
    scratchpadItem: {
      create: vi.fn(async ({ data }: { data: object }) => ({
        ...data,
        id: "note",
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    },
    externalEffect,
    bot: { findFirst: vi.fn(async () => ({ disabledBuiltinTools: disabled })) },
    run: { updateMany: async () => ({ count: 1 }), findFirst: async () => ({ id: runId }) },
    routine: { findMany: async () => [], create: created },
    steeringMessage: { findFirst: async () => null },
    attempt: { count: async () => 1 },
    $queryRaw: async (parts: TemplateStringsArray, ...args: unknown[]) => {
      const sql = parts.join("?");
      if (sql.includes("files(")) return [{ data: await storage(args[1]) }];
      if (sql.includes("public_bot_catalog")) return [{ allowed: options.allowed ?? true }];
      if (sql.includes("set_config")) return [{ ok: true }];
      if (sql.includes("org_action_policy"))
        return [{ policy: { mode: "run_all", ask: [], never: [], connectors: [] } }];
      return [];
    },
  };
  const prisma = {
    ...client,
    $transaction: async (fn: (tx: typeof client) => unknown) => fn(client),
  };
  const deps = {
    prisma,
    userDevices: {},
    memory: { read: async () => ({ documents: [] }), commit: save },
    jobs: { enqueue },
    events: { append: vi.fn(), pauseRunForInput: pause },
  };
  const ctx = {
    run,
    runId,
    task: { prompt: text },
    context: { signal },
    deps,
    thread: {
      id: threadId,
      userId,
      spaceId,
      botId: helper ? null : botId,
      helperBotId: helper ? botId : null,
    },
    bot: {
      id: botId,
      name: "助手",
      spaceId,
      userId,
      disabledBuiltinTools: disabled,
      parentBotId: null,
      spawnKey: null,
    },
    source: { ownerStartedRun: true, userComputerOwner: userId },
    tools: {
      offered,
      builtins: offered,
      disabled: new Set(disabled),
      connector: new Map(),
      connectedPlugins: [],
      approvedReplays: createApprovedEffectReplayQueue([]),
    },
    memory: { semantic: { recall }, scope: { botId, userId, spaceId } },
    trust: {
      externalMail: options.externalMail,
      receivedOutsideMessage: async () => !!options.externalMail,
      loadApprovalRules: async () =>
        options.ask
          ? [{ matchKind: "tool", matchValue: options.ask, effect: "require_approval" }]
          : [],
      loadTrustedSites: async () => new Set(["example.test"]),
      searchResultUrls: new Set(),
      loadAutoReviewPreference: async () => ({ skipApprovals: true }),
    },
    state: {
      tainted: helper,
      taintedBeyondOwnComputer: helper,
      approval: {},
      reply: {},
      outsideText: "",
      effects: {
        counts: new Map(),
        consumedIds: new Set(),
        occurrences: [],
        pendingTurnCheckpoints: new Map(),
      },
    },
    providers: {
      web: {
        describe: () => ({ id: "fake" }),
        search: async () => [{ url: "https://example.test/", title: "天气" }],
        fetch: async () => ({ url: "https://example.test/", text: "天气" }),
      },
    },
    attempt: { id: "attempt" },
    secrets: [],
    computer: { checkpoint: { flush: async () => {} } },
    settleRunningHelpers: async () => {},
  } as unknown as RunContext;
  const request: AgentRunRequest = {
    runId,
    botId,
    threadId,
    model: { id: model.id, provider: "scripted", contextWindow: 128000, maxTokens: 4096 },
    instructions: "",
    history: [],
    prompt: text,
    tools: offered,
    executeTool: (name, args, id) => applyTool(ctx, name, args, id),
  };
  const binding: TurnScope = {
    userId,
    botId,
    spaceId,
    messageRef: "msg",
    taskId: "task",
    trigger,
    personalTurn: personalTurn(ctx, !!options.paired, !!options.files),
  };
  const execute = async (work: (sent: AgentRunRequest) => Promise<void>) => {
    const runtime = {
      describe: () => ({ capabilities: { scripted: true } }),
      async *run(sent: AgentRunRequest): AsyncIterable<AgentRuntimeEvent> {
        await work(sent);
        yield { type: "done", text: "完成" };
      },
    };
    await runWithServices(async () => {
      for await (const event of dispatch(
        { prisma, runtime } as unknown as Deps,
        binding,
        request,
        text,
        { signal },
      ))
        expect(["text", "done"]).toContain(event.type);
    });
    expect(outbound).toHaveBeenCalled();
  };
  return {
    execute,
    binding,
    ctx,
    created,
    enqueue,
    pause,
    stored,
    storage,
    request,
    client,
    save,
    recall,
  };
}
const reads = [
  "web_search",
  "web_fetch",
  "schedule_list",
  "scratchpad_list",
  "recall_memory",
  "reflect_memory",
  "search_history",
  "read_history",
  "ask_user",
  "message_user",
  "render_plot",
  "run_subagent",
];
const writes = [
  "schedule_create",
  "schedule_update",
  "schedule_cancel",
  "remember",
  "save_memory",
  "forget_memory",
  "update_preferences",
  "scratchpad_add",
  "scratchpad_update",
  "scratchpad_complete",
  "scratchpad_remove",
  "space_write",
];
const local = [
  "user_computer_list",
  "user_computer_shell",
  "user_computer_observe",
  "user_computer_act",
];

it("sends the exact native matrix and authorizes live reads and controlled writes", async () => {
  await turn().execute(async (sent) => {
    expect(sent.tools.map((t) => t.name).sort()).toEqual(
      [...reads, ...writes, "space_list", "space_read", "attachment_read"].sort(),
    );
    expect(sent.instructions).toContain("schedule_create");
    expect(sent.instructions).not.toContain("torchling-draft-handoff");
    const access = currentAccess()!;
    const wire = await access.decode(
      JSON.stringify({
        messages: [
          { role: "system", content: sent.instructions },
          { role: "user", content: sent.prompt },
        ],
        tools: sent.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.inputSchema },
        })),
      }),
      { provider: sent.model.provider, modelId: sent.model.id },
      signal,
      { api: "openai-completions", tail: [] },
    );
    expect(wire.step.tools).toEqual(access.initial.step.tools);
    for (const name of [...reads, ...writes]) {
      const check = await toolDecision(
        access,
        name,
        name === "space_write" ? write : {},
        "call",
        "tool",
      );
      expect(check?.decision, name).toBe(name === "forget_memory" ? "confirm" : "allow");
    }
  });
});
it("creates the daily reminder via dispatch, the production native gate, commit and schedule handler", async () => {
  const f = turn();
  await f.execute(async (sent) => {
    const answer = await sent.executeTool!("schedule_create", reminder, "create");
    expect(answer).toMatchObject({ ok: true, cron: "0 9 * * *", timezone: "Asia/Shanghai" });
  });
  expect(f.created).toHaveBeenCalledExactlyOnceWith({
    data: expect.objectContaining({
      userId: scope.userId,
      botId: scope.botId,
      spaceId: scope.spaceId,
      threadId: scope.threadId,
      crons: ["0 9 * * *"],
      active: true,
      notify: true,
    }),
  });
  expect(f.enqueue).toHaveBeenCalledOnce();
  expect([...f.stored.values()][0]?.status).toBe("completed");
  expect(f.pause).not.toHaveBeenCalled();
});
it.each(["web_search", "web_fetch"])(
  "demands a human card after %s even in run-all mode",
  async (name) => {
    const f = turn();
    await f.execute(async (sent) => {
      const result = await sent.executeTool!(
        name,
        name === "web_search" ? { query: "实时温度" } : { url: "https://example.test" },
        "read",
      );
      expect(result).toMatchObject(
        name === "web_search" ? { results: [{ title: "天气" }] } : { text: "天气" },
      );
      for (const writeName of writes) {
        const verdict = await toolDecision(
          currentAccess()!,
          writeName,
          writeName === "space_write" ? write : {},
          "write",
          "tool",
        );
        expect(verdict?.layers[3].result, writeName).toBe("ask");
      }
      expect(
        isApprovalPausedResult(await sent.executeTool!("schedule_create", reminder, "create")),
      ).toBe(true);
    });
    expect(f.pause).toHaveBeenCalledOnce();
    expect(f.created).not.toHaveBeenCalled();
    expect(f.enqueue).not.toHaveBeenCalled();
  },
);
const memo = { operations: [{ action: "add", content: "用户偏爱绿茶" }] };
it("runs memory, scratchpad, retrieval and helper requests through the actual native handlers", async () => {
  const f = turn();
  await f.execute(async (sent) => {
    expect(await sent.executeTool!("remember", memo, "save")).toMatchObject({ ok: true });
    expect(await sent.executeTool!("scratchpad_add", { title: "备茶" }, "add")).toMatchObject({
      item: { title: "备茶", botId: scope.botId },
    });
    expect(await sent.executeTool!("recall_memory", { query: "饮料" }, "recall")).toMatchObject({
      ok: true,
    });
    // The transaction sees an existing helper nonce. The handler returns its idempotent success.
    expect(
      await sent.executeTool!("run_subagent", { task: "查天气", name: "天气" }, "delegate"),
    ).toMatchObject({ ok: true });
  });
  expect(f.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      scope: "bot",
      botId: scope.botId,
      content: expect.stringContaining("用户偏爱绿茶"),
    }),
    expect.anything(),
  );
  expect(f.recall).toHaveBeenCalledOnce();
  expect(f.client.scratchpadItem.create).toHaveBeenCalledOnce();
});
it.each(["space_read", "attachment_read", "file", "external_mail", "tainted"])(
  "pauses real memory and storage writes on %s",
  async (source) => {
    for (const [name, args] of [
      ["remember", memo],
      ["space_write", write],
    ] as const) {
      const f = turn({ files: source === "file", externalMail: source === "external_mail" });
      if (source === "tainted") f.ctx.state.tainted = true;
      await f.execute(async (sent) => {
        if (source === "space_read" || source === "attachment_read") {
          const reading = sent.executeTool!(source, {}, "file");
          await reading;
          expect(f.ctx.state.tainted).toBe(true);
        }
        expect(isApprovalPausedResult(await sent.executeTool!(name, args, "save"))).toBe(true);
      });
      expect(f.pause).toHaveBeenCalledOnce();
      expect(f.save).not.toHaveBeenCalled();
      expect(f.storage.mock.calls.every(([op]) => op === "catalog")).toBe(true);
    }
  },
);
it("honors standing approval rules and does not silently send a URL to an unknown site", async () => {
  for (const [name, args] of [
    ["schedule_create", reminder],
    ["web_fetch", { url: "https://untrusted.test" }],
  ] as const) {
    const f = turn({ ask: "schedule_create" });
    await f.execute(async (sent) => {
      const answer = await sent.executeTool!(name, args, "call");
      expect(isApprovalPausedResult(answer), name + JSON.stringify(answer)).toBe(true);
    });
    expect(f.pause).toHaveBeenCalledOnce();
    expect(f.created).not.toHaveBeenCalled();
  }
});
it("checks the live private disk UUID at tool and commit and never forwards a project write", async () => {
  const f = turn();
  await f.execute(async (sent) => {
    await expect(
      sent.executeTool!("space_write", { ...write, space: otherDisk }, "outside"),
    ).rejects.toThrow("授权");
    expect(await sent.executeTool!("space_write", write, "inside")).toEqual({ ok: true });
  });
  expect(f.storage.mock.calls.filter(([op]) => op === "mkdir")).toHaveLength(1);
});
it("does not grant writes from another workspace, a read grant or a project disk", async () => {
  for (const options of [{ diskOwner: "other" }, { permission: "access" }, { diskKind: "project" }])
    await turn(options).execute(async (sent) =>
      expect(sent.tools.some((t) => t.name === "space_write")).toBe(false),
    );
});
it("uses the offered schema variant, never a routed, disabled, missing or substituted builtin", async () => {
  const search = tools.find((t) => t.name === "web_search")!;
  const fetch = tools.find((t) => t.name === "web_fetch")!;
  const f = turn({
    disabled: ["web_search", "schedule_create"],
    offered: [
      search,
      scheduleCreateWithTeammates,
      searchHistoryThisChat,
      { ...fetch, inputSchema: {} },
      { ...fetch, route: { connectorId: "third", toolName: fetch.name } },
    ],
  });
  f.request.tools = [...f.request.tools, tools.find((t) => t.name === "remember")!];
  await f.execute(async (sent) => {
    expect(sent.tools.map((t) => t.name)).toEqual(["search_history"]);
    expect(await sent.executeTool!("schedule_create", reminder, "call")).toMatchObject({
      code: "FORBIDDEN",
    });
  });
  await turn({ offered: [scheduleCreateWithTeammates] }).execute(async (sent) => {
    expect(sent.tools).toEqual([scheduleCreateWithTeammates]);
  });
});
it("rechecks disabled builtins after assembly", async () => {
  const f = turn();
  await f.execute(async (sent) => {
    f.client.bot.findFirst.mockResolvedValue({ disabledBuiltinTools: ["schedule_create"] });
    await expect(sent.executeTool!("schedule_create", reminder, "call")).rejects.toThrow("授权");
  });
  expect(f.created).not.toHaveBeenCalled();
});
it("requires explicit local intent and a paired device and upgrades all local tools on taint", async () => {
  const text = "请操作本机 Chrome";
  for (const options of [
    { text },
    { text: "不要操作本机，查气温", paired: true },
    { text, paired: true },
  ]) {
    await turn({ ...options, files: true }).execute(async (sent) => {
      const names = sent.tools.filter((t) => local.includes(t.name)).map((t) => t.name);
      expect(names.sort()).toEqual(
        options.paired && options.text === text ? [...local].sort() : [],
      );
      for (const name of names)
        expect(
          (await toolDecision(currentAccess()!, name, {}, "call", "tool"))?.layers[3].result,
        ).toBe("ask");
    });
  }
  expect(explicitLocalIntent("查看我的电脑")).toBe(true);
  expect(explicitLocalIntent("请查实时温度")).toBe(false);
});
it("admits only a read subset on a real helper thread, including against forged direct calls", async () => {
  const f = turn({ trigger: BACKGROUND_HELPER_TRIGGER, paired: true, text: "操作本机" });
  await f.execute(async (sent) => {
    const names = sent.tools.map((t) => t.name);
    expect(names.sort()).toEqual(reads.slice(0, 8).sort());
    expect(await sent.executeTool!("web_search", { query: "实时温度" }, "read")).toMatchObject({
      results: [{ title: "天气" }],
    });
    for (const name of [
      ...writes,
      ...local,
      "run_subagent",
      "propose_ai_org",
      "message_bot",
      "comfy_generate_2d",
    ])
      expect(await sent.executeTool!(name, {}, "nested")).toMatchObject({ code: "FORBIDDEN" });
    expect(await applyTool(f.ctx, "remember", {}, "nested")).toHaveProperty("error");
  });
});
it("excludes the personal matrix from restricted assemble calls even with a complete incoming catalog", async () => {
  const f = turn({ paired: true, text: "使用本机 Chrome" });
  const order = {
    goal: ref("goal"),
    criteria: ref("criteria"),
    review: ref("review"),
    constraints: [],
    pin: vi.fn(),
  };
  for (const partial of [
    { order },
    { publicConversation: "service" },
    { skillCase: true },
    { ownPromptOnly: true },
    { trigger: "created" },
    { trigger: "routine" },
    { supervision: true },
    { discussion: true },
    { peerMessage: { text: "other" } },
  ] as const) {
    await runWithServices(async () => {
      const scopeInput = { ...f.binding, ...partial };
      const bound = await service.resolveTurn(
        scopeInput,
        f.ctx.runId,
        scope.threadId,
        signal,
        f.request,
      );
      try {
        const { toolNames } = await bound.assemble(f.request, bound.ctx, signal);
        expect(toolNames.filter(isPersonalTool), JSON.stringify(partial)).toEqual([]);
        if ("supervision" in partial)
          expect(
            toolNames.every((name) =>
              ["space_list", "space_read", "attachment_read"].includes(name),
            ),
          ).toBe(true);
      } finally {
        await bound.release?.();
      }
    });
  }
});
it("refuses unverified owners and all non-native or restricted contexts", async () => {
  const f = turn();
  for (const channel of ["live_meeting", "supervision", "group", "consult", "service"] as const)
    expect(personalScope(f.binding, { ...scope, channel })).toBe(false);
  f.ctx.bot.userId = "other";
  expect(personalTurn(f.ctx, true, false)).toBeUndefined();
  for (const allowed of [false, true]) {
    home.personalMain = !allowed;
    await turn({ allowed }).execute(async (sent) =>
      expect(sent.tools.some((t) => isPersonalTool(t.name))).toBe(false),
    );
  }
});
it("keeps reads read-only, asks on every tainted write and preserves explicit denials", () => {
  for (const name of reads)
    expect(
      evaluatePolicy({ action: name, tainted: true, layers: { enterprise: { readOnly: true } } })
        .decision,
    ).toBe("allow");
  for (const action of [...writes, ...local, "shell", "browser_act"]) {
    for (const source of ["web", "file", "parsedFile", "mail", "external_mail"]) {
      const input = { action, personal: true, sources: [{ source }] };
      expect(evaluatePolicy(input).decision, action).toBe("manual_confirm");
      expect(
        evaluatePolicy({ ...input, layers: { enterprise: { deny: [action] } } }).decision,
      ).toBe("deny");
      expect(
        evaluatePolicy({ ...input, layers: { enterprise: { readOnly: true } } }).decision,
      ).toBe("deny");
      expect(evaluatePolicy({ ...input, connector: true }).decision).toBe("deny");
    }
  }
});
