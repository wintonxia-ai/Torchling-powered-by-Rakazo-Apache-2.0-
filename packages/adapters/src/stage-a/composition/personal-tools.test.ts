import type { AgentRunRequest, AgentRuntimeEvent, ConnectorTool } from "@rakazo/adapter-kit";
import type { Effect, ExecutionContext, Scope } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as fixture } from "@rakazo/contracts/stage-a/fixtures";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import { approvalEffectKey } from "@rakazo/core/node/approval-effect-key";
import type { Pool } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createApprovedEffectReplayQueue,
  isApprovalPausedResult,
} from "../../approvals/approval-effect.js";
import { isMeetingChat } from "../../meetings/meeting-chat.js";
import type { Deps, Scope as TurnScope } from "../../models/torchling-router/turn-routing.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { SUBAGENT_HIDDEN_TOOLS, selectNativeTools } from "../../runs/tools/run-tool-selection.js";
import { applyTool } from "../../runs/tools/run-tools.js";
import { spaceTools } from "../../storage/storage.tool-definition.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { searchHistoryThisChat } from "../../tools/builtin-memory.tool-definition.js";
import { scheduleCreateWithTeammates } from "../../tools/builtin-work.tool-definition.js";
import { nativePath, privateMain, readNativeRequest } from "../../tools/native-work/bridge.js";
import {
  nativeReads,
  nativeTools,
  nativeWrites,
} from "../../tools/native-work/native-work.tool-definition.js";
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
  isHelperRead,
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
const tools = [
  ...builtinAgentTools.filter((t) => isPersonalTool(t.name)),
  ...spaceTools,
  ...nativeTools,
];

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

// Scope checks pass the thread alone. Tool selection also passes the active run.
function personalBotHomeRows(params: unknown[], allowed: boolean) {
  const identity = [scope.botId, scope.orgId, scope.userId, scope.spaceId, scope.threadId];
  expect([
    [...identity, null],
    [...identity, subject.trace.runId],
  ]).toContainEqual(params);
  return allowed ? [{ allowed: true, sharedHome: null }] : [];
}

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
  const transitions: string[] = [];
  const stored = new Map<string, Row>();
  const externalEffect = {
    findUnique: async ({ where }: { where: { idempotencyKey: string } }) =>
      stored.get(where.idempotencyKey) ?? null,
    findMany: async () => [],
    create: async ({ data }: { data: Row }) => {
      const row = { ...data, id: `effect${stored.size}` };
      stored.set(data.idempotencyKey, row);
      return { ...row };
    },
    updateMany: async ({ where, data }: { where: { id: string; status: string }; data: Row }) => {
      const row = [...stored.values()].find((r) => r.id === where.id && r.status === where.status);
      if (!row) return { count: 0 };
      transitions.push(data.status);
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
      if (sql.includes("private_skill_workspaces")) return home.personalMain ? [{ id: botId }] : [];
      if (sql.includes("torchling_governance.personal_bot_home("))
        return personalBotHomeRows(args, options.allowed ?? true);
      if (sql.includes("files(")) return [{ data: await storage(args[1]) }];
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
  const thread = {
    id: threadId,
    userId,
    spaceId,
    botId: helper ? null : botId,
    helperBotId: helper ? botId : null,
    groupId: null,
    externalConversationId: null,
  };
  const meetingChat = isMeetingChat(run, thread, {
    id: "msg",
    role: "user",
    threadId,
    blocks: [{ kind: "text", text }],
  });
  const semanticSave = vi.fn(async () => ({ ok: true, value: "saved" }));
  const ctx = {
    run,
    runId,
    fence: 8,
    task: { prompt: text },
    context: { signal },
    deps,
    thread,
    bot: {
      id: botId,
      name: "助手",
      spaceId,
      userId,
      disabledBuiltinTools: disabled,
      parentBotId: null,
      spawnKey: null,
    },
    source: { ownerStartedRun: true, userComputerOwner: userId, meetingChat },
    tools: {
      offered,
      builtins: offered,
      disabled: new Set(disabled),
      connector: new Map(),
      connectedPlugins: [],
      approvedReplays: createApprovedEffectReplayQueue([]),
    },
    memory: { semantic: { recall, save: semanticSave }, scope: { botId, userId, spaceId } },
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
    transitions,
    stored,
    storage,
    request,
    client,
    save,
    semanticSave,
    recall,
  };
}
const reads = [
  "web_search",
  "web_fetch",
  "schedule_list",
  "recall_memory",
  "reflect_memory",
  "search_history",
  "read_history",
  "ask_user",
  "message_user",
  "render_plot",
  "run_subagent",
  "list_secrets",
  ...nativeReads,
];
const writes = [
  "schedule_create",
  "schedule_update",
  "schedule_cancel",
  "remember",
  "save_memory",
  "forget_memory",
  "update_preferences",
  "space_write",
  "request_secret",
  "forget_secret",
  ...nativeWrites,
];
const secretAsk = {
  label: "GitHub",
  purpose: "api_key",
  credential: { name: "github", origin: "https://github.com", auth: { type: "bearer" } },
};
function personalArgs(name: string) {
  if (name === "space_write") return write;
  if (name === "request_secret") return secretAsk;
  if (name === "forget_secret") return { name: "github" };
  return {};
}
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
    expect(sent.instructions).toContain("request_secret");
    expect(sent.instructions).toContain("严禁引导用户在聊天正文发送明文密码");
    expect(sent.instructions).not.toContain("torchling-draft-handoff");
    expect(sent.tools.filter((t) => t.name === "request_secret")).toHaveLength(1);
    expect(sent.tools.filter((t) => t.name === "list_secrets")).toHaveLength(1);
    expect(sent.tools.filter((t) => t.name === "forget_secret")).toHaveLength(1);
    expect(new Set(sent.tools.map((t) => t.name)).size).toBe(sent.tools.length);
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
      const check = await toolDecision(access, name, personalArgs(name), "call", "tool");
      expect(check?.decision, name).toBe(
        name === "forget_memory" || name === "forget_secret" ? "confirm" : "allow",
      );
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
          personalArgs(writeName),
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
it("runs memory, retrieval and helper requests through the actual native handlers", async () => {
  const f = turn();
  await f.execute(async (sent) => {
    expect(await sent.executeTool!("remember", memo, "save")).toMatchObject({ ok: true });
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
});

it("never mounts legacy task tools even when an older client supplies all five", async () => {
  const legacy = builtinAgentTools.filter((t) => t.name.startsWith("scratchpad_"));
  expect(legacy).toHaveLength(5);
  const f = turn({
    offered: [...tools.filter((t) => !t.name.startsWith("scratchpad_")), ...legacy],
  });
  await f.execute(async (sent) => {
    expect(sent.tools.filter((t) => t.name.startsWith("scratchpad_"))).toEqual([]);
    for (const tool of legacy) {
      expect(isPersonalTool(tool.name)).toBe(false);
      expect(await sent.executeTool!(tool.name, {}, "legacy")).toMatchObject({ code: "FORBIDDEN" });
    }
  });
  expect(f.client.scratchpadItem.create).not.toHaveBeenCalled();
  expect(isHelperRead("scratchpad_list")).toBe(false);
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
    expect(names.sort()).toEqual(reads.slice(0, 7).sort());
    expect(await sent.executeTool!("web_search", { query: "实时温度" }, "read")).toMatchObject({
      results: [{ title: "天气" }],
    });
    for (const name of [
      ...writes,
      ...nativeReads,
      ...local,
      "run_subagent",
      "propose_ai_org",
      "message_bot",
      "comfy_generate_2d",
      "list_secrets",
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
        expect(toolNames.filter(isPersonalTool), JSON.stringify(partial)).toEqual(
          "publicConversation" in partial ? ["web_search"] : [],
        );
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
    await turn({ allowed }).execute(async (sent) => {
      expect(sent.tools.some((t) => isPersonalTool(t.name))).toBe(false);
      for (const t of nativeTools)
        expect(await sent.executeTool!(t.name, {}, "denied")).toMatchObject({ code: "FORBIDDEN" });
    });
  }
});
it("keeps reads read-only, asks on every tainted write and preserves explicit denials", () => {
  for (const name of reads)
    expect(
      evaluatePolicy({
        action: name,
        personal: nativeReads.includes(name) || name === "list_secrets",
        tainted: true,
        layers: { enterprise: { readOnly: true } },
      }).decision,
    ).toBe("allow");
  for (const action of [...writes, ...local, "shell", "browser_act"]) {
    for (const source of ["web", "file", "parsedFile", "mail", "external_mail"]) {
      const input = { action, personal: true, sources: [{ source }] };
      expect(evaluatePolicy({ ...input, personal: true }).decision, action).toBe("manual_confirm");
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

const newTask = { title: "示例任务", dueAt: "2030-01-01T09:00" };
const newEvent = {
  title: "示例日程",
  startAt: "2030-01-01T09:00",
  endAt: "2030-01-01T10:00",
  location: "A",
  notes: "B",
};
const newDraft = { to: "recipient@example.invalid", subject: "示例主题", body: "示例正文" };

for (const trigger of ["user", "follow_up"]) {
  it.each([
    ["schedule_create", reminder],
    ["remember", memo],
    ["save_memory", { content: "用户偏爱绿茶" }],
    ["web_search", { query: "实时温度" }],
    ["torchling_task_create", newTask],
    ["torchling_schedule_create", newEvent],
    ["torchling_mail_draft", newDraft],
  ] as const)(
    `${trigger} private chat can read meeting records and still execute %s`,
    async (name, args) => {
      const f = turn({ trigger });
      expect(f.ctx.source.meetingChat).toBe(true);
      const gateway = nativeGateway();
      await f.execute(async (sent) => {
        expect(sent.tools.map((t) => t.name)).toContain(name);
        expect(await sent.executeTool!(name, args, "direct")).toMatchObject(
          name === "web_search" ? { results: [{ title: "天气" }] } : { ok: true },
        );
      });
      expect(f.pause).not.toHaveBeenCalled();
      if (name === "schedule_create") expect(f.created).toHaveBeenCalledOnce();
      if (name === "remember") expect(f.save).toHaveBeenCalledOnce();
      if (name === "save_memory") expect(f.semanticSave).toHaveBeenCalledOnce();
      if (nativeWrites.includes(name)) expect(gateway).toHaveBeenCalledOnce();
    },
  );
}
it("rejects the real live meeting channel even for a meeting-readable private chat", () => {
  const f = turn();
  const live = { ...scope, channel: "live_meeting" as const };
  expect(f.ctx.source.meetingChat).toBe(true);
  expect(personalScope(f.binding, live)).toBe(false);
  expect(f.binding.personalTurn!(live, f.ctx.runId, "user")).toBeUndefined();
});
it.each([
  ["thread", { groupId: "group" }],
  ["thread", { externalConversationId: "external" }],
  ["source", { messagingChannelRun: true }],
  ["source", { ownerComputerRoutine: true }],
  ["bot", { parentBotId: "parent" }],
  ["bot", { spawnKey: "child" }],
] as const)("rejects restricted %s %j even with meeting history access", (field, patch) => {
  const f = turn();
  Object.assign(f.ctx[field], patch);
  expect(f.ctx.source.meetingChat).toBe(true);
  expect(personalTurn(f.ctx, false, false)).toBeUndefined();
});
it("rejects private writes on a non-main assistant with meeting history access", async () => {
  home.personalMain = false;
  const f = turn();
  expect(f.ctx.source.meetingChat).toBe(true);
  await f.execute(async (sent) => {
    expect(sent.tools.filter((t) => isPersonalTool(t.name))).toEqual([]);
    for (const name of writes)
      expect(await sent.executeTool!(name, {}, "blocked")).toMatchObject({ code: "FORBIDDEN" });
  });
});
it("rejects subagent writes from an otherwise authorized meeting-readable private turn", async () => {
  const f = turn();
  const gateway = nativeGateway();
  await f.execute(async (sent) => {
    for (const [name, args] of [
      ["schedule_create", reminder],
      ["remember", memo],
      ["save_memory", { content: "偏好" }],
      ["torchling_task_create", newTask],
      ["torchling_schedule_create", newEvent],
      ["torchling_mail_draft", newDraft],
    ] as const)
      expect(
        await sent.executeTool!(name, args, JSON.stringify(["pi-tool", "helper", "call"])),
      ).toHaveProperty("error");
  });
  expect(gateway).not.toHaveBeenCalled();
  expect(f.stored.size).toBe(0);
});
function nativeGateway() {
  vi.stubEnv("API_URL", "https://api.invalid");
  vi.stubEnv("ENCRYPTION_KEY", "test-only".repeat(6));
  const gateway = vi.fn(async (url: URL, init: RequestInit) => {
    expect(String(url)).toBe(`https://api.invalid${nativePath}`);
    expect(currentDbContext()).toEqual({
      kind: "tenant",
      spaceId: scope.spaceId,
      userId: scope.userId,
    });
    const request = readNativeRequest(
      String(init.body),
      new Headers(init.headers).get("X-Torchling-Signature") ?? undefined,
    );
    expect(request).toMatchObject({ scope, runId: subject.trace.runId, fence: 8 });
    return Response.json(
      request?.name === "torchling_mail_list"
        ? { ok: true, source: "external_mail", tainted: true, items: [] }
        : { ok: true, name: request?.name },
    );
  });
  vi.stubGlobal("fetch", gateway);
  return gateway;
}

it.each([
  ["torchling_task_list", { status: "open", keyword: "示例", spaceId: "project" }],
  ["torchling_task_create", newTask],
  ["torchling_schedule_list", { from: "2030-01-01", to: "2030-01-08" }],
  ["torchling_schedule_create", newEvent],
  ["torchling_mail_list", { unread: true, limit: 20 }],
  ["torchling_mail_draft", newDraft],
] as const)(
  "runs %s through dispatch, assembly, live authorization, commit and the signed handler",
  async (name, args) => {
    const f = turn();
    const gateway = nativeGateway();
    const selected = await selectNativeTools(
      f.ctx as never,
      { bot: f.ctx.bot, conversationThread: f.ctx.thread } as never,
      true,
      false,
    );
    expect(selected.map((t) => t.name)).toContain(name);
    expect(SUBAGENT_HIDDEN_TOOLS.has(name)).toBe(true);
    await f.execute(async (sent) => {
      expect(sent.tools.map((t) => t.name)).toContain(name);
      const answer = await sent.executeTool!(name, args, "call");
      expect(answer).toMatchObject({ ok: true });
      expect(gateway).toHaveBeenCalledOnce();
      expect(JSON.parse(String(gateway.mock.calls[0]?.[1].body))).toMatchObject({ name, args });
    });
    expect(f.pause).not.toHaveBeenCalled();
    if (nativeWrites.includes(name))
      expect([...f.stored.values()]).toMatchObject([{ status: "completed", kind: name }]);
    else expect(f.stored.size).toBe(0);
  },
);

it.each([
  ["torchling_task_create", newTask],
  ["torchling_schedule_create", newEvent],
  ["torchling_mail_draft", newDraft],
  ["schedule_create", reminder],
  ["space_write", write],
] as const)(
  "requires a human card for %s after reading external mail in run-all mode",
  async (name, args) => {
    const f = turn();
    const gateway = nativeGateway();
    await f.execute(async (sent) => {
      const reading = sent.executeTool!("torchling_mail_list", {}, "mail");
      expect(f.ctx.state).toMatchObject({
        tainted: true,
        taintedBeyondOwnComputer: true,
        taintSource: "external_mail",
      });
      expect(await reading).toMatchObject({ source: "external_mail", tainted: true });
      expect((await toolDecision(currentAccess()!, name, args, "write", "tool"))?.decision).toBe(
        "confirm",
      );
      expect(isApprovalPausedResult(await sent.executeTool!(name, args, "write"))).toBe(true);
    });
    expect(gateway).toHaveBeenCalledOnce();
    expect(f.pause).toHaveBeenCalledOnce();
    expect(f.created).not.toHaveBeenCalled();
    expect(f.storage.mock.calls.every(([op]) => op === "catalog")).toBe(true);
  },
);

it("rejects forged principals, invitees, mailbox overrides and send flags before forwarding", async () => {
  const f = turn();
  const gateway = nativeGateway();
  await f.execute(async (sent) => {
    expect(
      await sent.executeTool!(
        "torchling_task_create",
        newTask,
        JSON.stringify(["pi-tool", "helper", "call"]),
      ),
    ).toHaveProperty("error");
    for (const [name, args] of [
      ["torchling_task_create", { ...newTask, assigneeId: "other" }],
      ["torchling_schedule_create", { ...newEvent, attendees: ["other"] }],
      ["torchling_schedule_list", { spaceId: "project" }],
      ["torchling_mail_list", { userId: "other" }],
      ["torchling_mail_list", { limit: 21 }],
      ["torchling_mail_draft", { ...newDraft, send: true }],
    ] as const)
      expect(await sent.executeTool!(name, args, "invalid")).toHaveProperty("error");
  });
  for (const t of nativeTools) {
    expect(await applyTool(f.ctx, t.name, {}, "unbound")).toHaveProperty("error");
    expect(evaluatePolicy({ action: t.name, personal: false }).decision).toBe("deny");
  }
  expect(gateway).not.toHaveBeenCalled();
});

it("refuses native tools before selection for a group, another employee, a project or bound work", async () => {
  const f = turn();
  const records = { bot: f.ctx.bot, conversationThread: f.ctx.thread };
  const select = (overrides: object, bound = false) =>
    selectNativeTools(f.ctx as never, { ...records, ...overrides } as never, true, bound);
  expect(await select({}, true)).toEqual([]);
  expect(await select({ conversationThread: { ...f.ctx.thread, groupId: "group" } })).toEqual([]);
  expect(await select({ bot: { ...f.ctx.bot, userId: "other" } })).toEqual([]);
  home.personalMain = false;
  expect(await select({})).toEqual([]);
});

// This fixture models the access predicates actually present in the parameterized query.
// A missing predicate makes its negative case return a row and fail the authorization test.
function nativeScopeFixture(computerState: string | null, deniedPredicate?: string) {
  const f = turn();
  Object.assign(f.ctx.bot, {
    computerId: computerState === null ? null : "computer",
    computer: { state: computerState },
  });
  const query = vi.fn(async (parts: TemplateStringsArray, ...params: unknown[]) => {
    const sql = parts.join("?").replace(/\s+/g, " ");
    expect(currentDbContext()).toMatchObject({
      kind: "tenant",
      userId: scope.userId,
      spaceId: scope.spaceId,
    });
    if (sql.includes("torchling_governance.personal_bot_home("))
      return personalBotHomeRows(params, true);
    expect(sql).not.toMatch(/computers|computerId|computerSwitching|c\.state/i);
    expect(params).toEqual([scope.orgId, scope.userId, scope.spaceId, scope.botId]);
    for (const fragment of [
      "private_skill_workspaces h",
      "m.role IN ('owner','admin','member')",
      'u."deactivatedAt" IS NULL',
      's."pausedAt" IS NULL',
      's."deletingAt" IS NULL',
      'b."userId"=h.uid',
      'b."spaceId"=h.space',
      "b.id=h.main_bot",
      't."groupId" IS NULL',
      't."externalConversationId" IS NULL',
    ])
      expect(sql).toContain(fragment);
    return deniedPredicate && sql.includes(deniedPredicate) ? [] : [{ id: scope.botId }];
  });
  Object.assign(f.ctx.deps.prisma, { $queryRaw: query });
  return {
    f,
    query,
    select: () =>
      selectNativeTools(
        f.ctx as never,
        { bot: f.ctx.bot, conversationThread: f.ctx.thread } as never,
        true,
        false,
      ),
  };
}

it("retains the one-shot binding instructions through Stage A without changing effect classification", async () => {
  const { select } = nativeScopeFixture(null);
  const native = await select();
  const f = turn({
    offered: [...tools.filter((t) => !native.some((n) => n.name === t.name)), ...native],
  });
  await f.execute(async (sent) => {
    expect(sent.tools.find((t) => t.name === "torchling_task_create")?.description).toContain(
      "followupRoutineId",
    );
    expect(nativeWrites).toContain("torchling_goal_list");
    expect(nativeReads).not.toContain("torchling_goal_list");
  });
});

it.each(["suspended", "booting", "error", null])(
  "offers all six native tools for the private main without a usable computer (%s)",
  async (state) => {
    const { f, select, query } = nativeScopeFixture(state);
    expect(await privateMain(f.ctx.deps.prisma, scope)).toBe(true);
    expect((await select()).map((t) => t.name)).toEqual(nativeTools.map((t) => t.name));
    expect(query).toHaveBeenCalledTimes(4);
  },
);
it.each([
  ["archived", 'b."archivedAt" IS NULL'],
  ["child", 'b."parentBotId" IS NULL'],
  ["spawned", 'b."spawnKey" IS NULL'],
  [
    "peer",
    'NOT EXISTS(SELECT 1 FROM public.space_members o WHERE o."spaceId"=s.id AND o."userId"<>h.uid)',
  ],
  ["secondary", "h.main_bot=?"],
  ["revoked", "bot_access_workspace(h.org,h.uid,b.id,h.space) IS NOT NULL"],
])("still refuses a %s assistant or workspace", async (_reason, predicate) => {
  const { f, select } = nativeScopeFixture(null, predicate);
  expect(await privateMain(f.ctx.deps.prisma, scope)).toBe(false);
  expect(await select()).toEqual([]);
});

for (const [name, args, write] of [
  ["torchling_task_list", {}, false],
  ["torchling_task_create", newTask, true],
] as const) {
  it.each([
    ["ENCRYPTION_KEY", undefined],
    ["ENCRYPTION_KEY", "weak"],
    ["ENCRYPTION_KEY", "replace-with-64-random-hex-characters"],
    ["API_URL", "not a URL"],
    ["API_URL", "file:///wrong"],
    ["API_URL", "https://someone@api.invalid"],
    ["API_URL", "mailto:other@example.invalid"],
  ] as const)(`${name} fails before claiming with invalid %s (%s)`, async (key, value) => {
    const f = turn();
    const gateway = nativeGateway();
    vi.stubEnv(key, value);
    const error = { error: "内部业务工具暂未就绪，请稍后再试或联系管理员。" };
    await f.execute(async (sent) => {
      expect(await sent.executeTool!(name, args, "bad-config")).toEqual(error);
    });
    expect(gateway).not.toHaveBeenCalled();
    expect(f.transitions).toEqual(write ? ["completed"] : []);
    expect([...f.stored.values()]).toMatchObject(
      write ? [{ status: "completed", result: error }] : [],
    );
  });

  it.each([
    "offline",
    "connection refused",
    "redirect",
    "timeout",
    "bad JSON",
    "missing receipt",
    "HTTP 503",
    "cancel",
  ])(`${name} handles %s with a settled effect and no retry`, async (failure) => {
    const f = turn();
    const caller = new AbortController();
    const cancelled = new Error("user cancelled");
    Object.assign(f.ctx.context, { signal: caller.signal });
    const expiry = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const timer = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => (ms === 20000 ? expiry.signal : timeout(ms)));
    const gateway = nativeGateway();
    gateway.mockImplementationOnce(async (_url, init) => {
      if (failure === "cancel") caller.abort(cancelled);
      if (failure === "timeout") expiry.abort(new DOMException("deadline", "TimeoutError"));
      init.signal!.throwIfAborted();
      if (failure === "connection refused") throw new TypeError("connect ECONNREFUSED");
      if (failure === "bad JSON") return new Response("{");
      if (failure === "missing receipt") return Response.json({});
      if (failure === "HTTP 503") return new Response(null, { status: 503 });
      throw new TypeError(failure === "redirect" ? "unexpected redirect" : "getaddrinfo ENOTFOUND");
    });
    try {
      await f.execute(async (sent) => {
        const result = sent.executeTool!(name, args, "network");
        if (failure === "cancel") await expect(result).rejects.toBe(cancelled);
        else if (write)
          expect(await result).toMatchObject({
            uncertain: true,
            error: expect.stringContaining("Verify the destination"),
          });
        else expect(await result).toEqual({ error: "业务服务暂不可用。" });
      });
      expect(timer).toHaveBeenCalledWith(20000);
      expect(gateway).toHaveBeenCalledOnce();
      expect(gateway.mock.calls[0]![1].redirect).toBe("error");
      expect(f.transitions).toEqual(write ? ["executing", "uncertain"] : []);
      expect([...f.stored.values()]).toMatchObject(
        write ? [{ status: "uncertain", result: { uncertain: true } }] : [],
      );
    } finally {
      timer.mockRestore();
    }
  });
}

it.each(["approved", "uncertain"])(
  "does not reclaim or resend a %s native write during replay",
  async (status) => {
    const f = turn();
    const gateway = nativeGateway();
    const kind = "torchling_task_create";
    const runId = f.ctx.runId;
    const idempotencyKey = approvalEffectKey(runId, kind, newTask);
    const row = {
      id: "prior",
      status,
      kind,
      spaceId: scope.spaceId,
      runId,
      request: newTask,
      idempotencyKey,
      result:
        status === "uncertain" ? { uncertain: true, error: "verify before retry" } : undefined,
    };
    f.stored.set(idempotencyKey, row);
    Object.assign(f.ctx.tools, { approvedReplays: createApprovedEffectReplayQueue([row]) });
    if (status === "approved") vi.stubEnv("ENCRYPTION_KEY", undefined);
    await f.execute(async (sent) => {
      expect(await sent.executeTool!(kind, newTask, "replay")).toEqual(
        status === "approved"
          ? { error: "内部业务工具暂未就绪，请稍后再试或联系管理员。" }
          : row.result,
      );
    });
    expect(gateway).not.toHaveBeenCalled();
    expect(f.transitions).toEqual([]);
    expect(row.status).toBe(status);
  },
);

it("keeps helperReads free of vault credential names", () => {
  expect(isHelperRead("list_secrets")).toBe(false);
  expect(isHelperRead("request_secret")).toBe(false);
  expect(isHelperRead("forget_secret")).toBe(false);
});

it.each(["web_search", "web_fetch", "external_mail"] as const)(
  "asks before request_secret and forget_secret after %s taint",
  async (source) => {
    const f = turn({ externalMail: source === "external_mail" });
    await f.execute(async (sent) => {
      if (source !== "external_mail") {
        await sent.executeTool!(
          source,
          source === "web_search" ? { query: "实时温度" } : { url: "https://example.test" },
          "read",
        );
      }
      expect(
        (await toolDecision(currentAccess()!, "request_secret", secretAsk, "ask", "tool"))
          ?.decision,
      ).toBe("confirm");
      expect(
        (
          await toolDecision(
            currentAccess()!,
            "forget_secret",
            { name: "github" },
            "forget",
            "tool",
          )
        )?.decision,
      ).toBe("confirm");
      expect(
        evaluatePolicy({ action: "request_secret", personal: true, tainted: true }).decision,
      ).toBe("manual_confirm");
      expect(
        evaluatePolicy({ action: "forget_secret", personal: true, tainted: true }).decision,
      ).toBe("manual_confirm");
      expect(
        evaluatePolicy({ action: "request_secret", personal: false, tainted: true }).decision,
      ).toBe("deny");
    });
  },
);

it.each([
  ["thread", { groupId: "group" }],
  ["thread", { externalConversationId: "external" }],
  ["source", { messagingChannelRun: true }],
  ["bot", { parentBotId: "parent" }],
  ["bot", { spawnKey: "child" }],
] as const)("does not mount vault tools for restricted %s %j", async (field, patch) => {
  const f = turn();
  Object.assign(f.ctx[field], patch);
  expect(personalTurn(f.ctx, false, false)).toBeUndefined();
});

it("refuses vault tools on a non-main assistant and on service or supervision channels", async () => {
  home.personalMain = false;
  await turn().execute(async (sent) => {
    for (const name of ["list_secrets", "request_secret", "forget_secret"]) {
      expect(sent.tools.some((tool) => tool.name === name)).toBe(false);
      expect(await sent.executeTool!(name, personalArgs(name), "blocked")).toMatchObject({
        code: "FORBIDDEN",
      });
    }
  });
  const f = turn();
  for (const channel of ["service", "supervision", "group"] as const) {
    expect(personalScope(f.binding, { ...scope, channel })).toBe(false);
    expect(f.binding.personalTurn!({ ...scope, channel }, f.ctx.runId, "user")).toBeUndefined();
  }
});
