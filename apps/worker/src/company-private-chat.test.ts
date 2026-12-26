import type { AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import * as adapters from "@rakazo/adapters";
import { resetWebSearchTracking, WEB_SEARCH_LIMIT_MESSAGE } from "@rakazo/adapters";
import { readProjectRequest } from "@rakazo/adapters/stage-a";
import type { Pool, PrismaClient } from "@rakazo/db";
import * as db from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";
import type { PrivateLive } from "./company-private-chat.js";
import {
  classifyPrivateFailure,
  publicServiceInstructions,
  runPrivateChats,
} from "./company-private-chat.js";

import { workerBudget } from "./stage-a-composition/lease.js";

it("reserves one lease and two independent query slots under the eight-client cap", () => {
  expect(workerBudget(8, true, true)).toEqual({ resident: 5, leases: 1, queries: 2 });
  expect(() => workerBudget(7, true, true)).toThrow(/at least 8/);
  expect(workerBudget(6, true, false)).toEqual({ resident: 4, leases: 0, queries: 2 });
  expect(workerBudget(13, true, true)).toEqual({ resident: 5, leases: 4, queries: 4 });
});

it("distinguishes the Stage-A budget stop from a revoked project turn", () => {
  expect(classifyPrivateFailure(Error("预算封顶或已停止"))).toBe("quota");
  expect(classifyPrivateFailure({ code: "COST_STOP" })).toBe("quota");
  expect(classifyPrivateFailure(Error("本轮已停止"))).toBe("denied");
  expect(classifyPrivateFailure({ status: 403 })).toBe("denied");
});

it("keeps public duties, instructions, notes and skills distinct", () => {
  const prompt = publicServiceInstructions({
    responsibilities: "接待访客",
    instructions: "核对预约",
    brief: "工作日",
    skills: "查阅手册",
  });
  for (const text of [
    "岗位职责：接待访客",
    "岗位指令：核对预约",
    "简介与备注）：工作日",
    "岗位技能与执行步骤：查阅手册",
  ])
    expect(prompt).toContain(text);
});
it.each([{ responsibilities: "仅处理报修" }, { instructions: "核对工单" }])(
  "guards either source of authority %j",
  (bot) => {
    const prompt = publicServiceInstructions(bot);
    for (const text of ["固定职责纪律", "已授权", "跨模块", "礼貌拒绝", "引导", "不得编造"])
      expect(prompt).toContain(text);
  },
);
it("does not invent duties from blank fields or memo text", () => {
  expect(
    publicServiceInstructions({ responsibilities: "  ", instructions: null, brief: "备注" }),
  ).not.toContain("固定职责纪律");
});

it.each([
  { path: "default", project: false, selected: null, billing: "organization" },
  { path: "selected", project: true, selected: "choice", billing: "organization" },
  { path: "scripted", project: false, selected: null, billing: "deployment" },
  { path: "unmeasured", project: false, selected: null, billing: "organization" },
])(
  "records $billing usage for the $path private chat model",
  async ({ path, project, selected, billing }) => {
    const stop = new AbortController();
    const turn = {
      seq: "1",
      topic: project ? "abcdef01-2345" : "home",
      mixed_summary: !project,
      rolling_summary: "其他话题摘要",
      compacted_seq: "10",
      conversation: "dm",
      prompt: "hello",
      model_connection: selected,
      bot: "bot",
      member_id: "member",
      org: "org",
      space: "space",
    };
    const connection = {
      id: selected ?? "default",
      provider: "openai-compatible",
      modelId: "deepseek-chat",
    };
    const query = async (sql: string, params?: unknown[]) => {
      if (sql.includes("own_workbench_exclusions")) {
        expect(sql).toContain("left(t.nonce::text,13)");
        expect(params?.slice(-2)).toEqual([null, turn.topic]);
      }
      if (sql.includes("FOR UPDATE OF t")) return { rows: [turn] };
      if (sql.includes("platform_reply_models"))
        return { rows: path === "scripted" ? [] : [connection] };
      if (sql.includes(project ? db.projectChatAccessSql : "public_chat_state"))
        return { rows: [{ space: turn.space, project }], rowCount: 1 };
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const complete = vi.fn(async () => stop.abort());
    const live: PrivateLive = {
      claim: async () => ({
        runRef: "run",
        epoch: "1",
        signal: stop.signal,
        authorize: async () => true,
        emit: vi.fn(),
        release: vi.fn(),
        finish: async () => true,
        complete,
      }),
    };
    vi.spyOn(db, "boundTorchSkills").mockResolvedValue([]);
    vi.spyOn(adapters, "resolveOrganizationModelKey").mockResolvedValue({
      connectionId: `organization:${connection.id}`,
      billing: "organization",
      redact: [],
    });
    const record = vi.spyOn(db, "recordUsage").mockResolvedValue(undefined);
    const dispatch = vi
      .spyOn(adapters, "runTorchlingTurn")
      .mockImplementation(async function* (_deps, _scope, request) {
        const usage = {
          type: "usage" as const,
          provider: request.model.provider,
          model: request.model.id,
          inputTokens: 1000,
          outputTokens: 200,
        };
        if (path === "default") {
          await request.onUsage?.(usage);
          yield { ...usage, accounted: true };
        } else if (path !== "unmeasured") yield usage;
        yield { type: "done" as const, text: "reply" };
      });
    const runtime = {
      describe: () => ({ capabilities: { scripted: true } }),
    } as unknown as AgentRuntime;
    await runPrivateChats(
      pool,
      runtime,
      {
        prisma: {} as PrismaClient,
        secretStore: {} as SecretStore,
        mcpAllowPrivateEndpoint: false,
        live,
        leasePool: pool,
      },
      stop.signal,
      () => {
        throw Error("unexpected worker failure");
      },
    );
    expect(complete).toHaveBeenCalledWith(expect.anything(), "reply", 1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[1]).toMatchObject({
      billing,
      provider: path === "scripted" ? "scripted" : connection.provider,
      model: path === "scripted" ? "scripted" : connection.modelId,
      callId: path === "unmeasured" ? "dm:1:unmeasured" : "dm:1:1",
    });
    expect(dispatch.mock.calls[0]?.[2].model.billing).toBe(billing);
    expect(JSON.stringify(dispatch.mock.calls[0]?.[2])).not.toContain("其他话题摘要");
  },
);

it("records only allowed diagnostic fields when the database refuses a turn", async () => {
  const stop = new AbortController();
  const diagnostic = vi.fn();
  const pool = {
    connect: async () => {
      throw Object.assign(Error("private prompt"), { code: "23505", detail: "private parameter" });
    },
  };
  await runPrivateChats(
    pool as unknown as Pool,
    {} as AgentRuntime,
    {
      live: {} as PrivateLive,
      leasePool: pool as unknown as Pool,
      prisma: {} as PrismaClient,
      secretStore: {} as SecretStore,
      mcpAllowPrivateEndpoint: false,
      diagnostic,
    },
    stop.signal,
    () => stop.abort(),
  );
  expect(diagnostic.mock.calls).toEqual([
    [
      {
        turnId: "unclaimed",
        historyTurns: 0,
        stage: "claim",
        code: "failed",
        sqlstate: "23505",
        attempt: 1,
        elapsedMs: expect.any(Number),
      },
    ],
  ]);
});

it("separates pool saturation, unavailable providers and unknown failures", () => {
  expect(classifyPrivateFailure(Error("timeout exceeded when trying to connect"))).toBe("busy");
  for (const code of ["53300", "ETIMEDOUT", "ECONNRESET"])
    expect(classifyPrivateFailure({ code })).toBe("busy");
  expect(classifyPrivateFailure({ response: { status: 429 } })).toBe("unavailable");
  expect(classifyPrivateFailure(Error("no response"), 503)).toBe("unavailable");
  expect(classifyPrivateFailure(Error("unknown"))).toBe("failed");
});

it.each(["project", "service", "interrupted"])(
  "filters Stage-A %s frames before emit and rechecks the exact saved answer",
  async (path) => {
    const project = path === "project";
    const stop = new AbortController();
    const turn = {
      seq: "1",
      conversation: "dm",
      prompt: "报价",
      bot: "bot",
      member_id: "member",
      org: "org",
      space: "space",
    };
    const writes: unknown[][] = [];
    const query = async (statement: string, args: unknown[] = []) => {
      if (args[0] === "0") return { rows: [turn] };
      if (args.length === 3 && (args[1] === "done" || args[1] === "failed")) {
        writes.push(args);
        return { rows: [{ state: args[1] }] };
      }
      if (statement.includes(project ? db.projectChatAccessSql : "public_chat_state"))
        return { rows: [{ space: turn.space, project }], rowCount: 1 };
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const complete = vi.fn(async () => stop.abort());
    const emit = vi.fn();
    const live: PrivateLive = {
      claim: async () => ({
        runRef: "run",
        epoch: "1",
        signal: stop.signal,
        authorize: async () => true,
        emit,
        release: async () => true,
        finish: async () => true,
        complete,
      }),
    };
    vi.spyOn(db, "boundTorchSkills").mockResolvedValue([]);
    vi.spyOn(db, "recordUsage").mockResolvedValue(undefined);
    const intro = "报价 1,280万元，31.4%，500kW/1MWh，2026-12-24。\n";
    const key = "sk-proj-AAAA1111BBBB2222CCCC3333DDDD4444";
    const marker = "[H05-LIVE-20261224]";
    vi.spyOn(adapters, "runTorchlingTurn").mockImplementation(async function* () {
      yield { type: "text", text: `${intro}sk-pro` };
      if (path === "interrupted") throw Error("interrupted");
      yield { type: "text", text: `${key.slice(6)}\n13800` };
      yield { type: "text", text: `000000${marker}` };
      // A replacement only on done must not bypass the durable check.
      yield { type: "done", text: project ? `终稿\n${key}\n13800000000${marker}` : undefined };
    });
    await runPrivateChats(
      pool,
      { describe: () => ({ capabilities: { scripted: true } }) } as unknown as AgentRuntime,
      {
        prisma: {} as PrismaClient,
        secretStore: {} as SecretStore,
        mcpAllowPrivateEndpoint: false,
        live,
        leasePool: pool,
      },
      stop.signal,
      () => {
        throw Error("unexpected worker failure");
      },
    );
    const frames = emit.mock.calls.map(([frame]) => frame);
    for (const [index, frame] of frames.entries()) {
      expect(frame).toMatchObject({ kind: "delta", seq: String(index + 1) });
      expect(frame.text).not.toMatch(/sk-pro|j-AAAA|4444|13800|000000/);
    }
    const masks = `[redacted:credential]\n[redacted:identity]${marker}`;
    const interrupted = path === "interrupted";
    const saved = interrupted ? null : (project ? "终稿\n" : intro) + masks;
    expect(frames.map((f) => f.text).join("")).toBe(saved ?? intro);
    expect(writes).toEqual([["1", interrupted ? "failed" : "done", saved]]);
    expect(complete).toHaveBeenCalledWith(expect.anything(), saved, frames.length + 1);
  },
);

it("ignores stale model_connection on public service turns and keeps platform policy routing", async () => {
  const stop = new AbortController();
  const modelQueryParams: unknown[][] = [];
  const turn = {
    seq: "1",
    conversation: "dm",
    prompt: "hello",
    model_connection: "tampered-user-choice",
    bot: "pub-bot",
    member_id: "member",
    org: "org",
    space: "space",
  };
  const connection = {
    id: "default-org-model",
    provider: "openai-compatible",
    modelId: "deepseek-chat",
  };
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes("FOR UPDATE OF t")) return { rows: [turn] };
    if (sql.includes("platform_reply_models")) {
      modelQueryParams.push(params);
      return { rows: [connection] };
    }
    if (sql.includes("public_chat_state"))
      return { rows: [{ space: turn.space, project: false }], rowCount: 1 };
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const complete = vi.fn(async () => stop.abort());
  const live: PrivateLive = {
    claim: async () => ({
      runRef: "run",
      epoch: "1",
      signal: stop.signal,
      authorize: async () => true,
      emit: vi.fn(),
      release: vi.fn(),
      finish: async () => true,
      complete,
    }),
  };
  vi.spyOn(db, "boundTorchSkills").mockResolvedValue([]);
  vi.spyOn(adapters, "resolveOrganizationModelKey").mockResolvedValue({
    connectionId: `organization:${connection.id}`,
    billing: "organization",
    redact: [],
  });
  vi.spyOn(db, "recordUsage").mockResolvedValue(undefined);
  const dispatch = vi.spyOn(adapters, "runTorchlingTurn").mockImplementation(async function* () {
    yield { type: "done" as const, text: "ok" };
  });
  await runPrivateChats(
    pool,
    { describe: () => ({ capabilities: { scripted: true } }) } as unknown as AgentRuntime,
    {
      prisma: {} as PrismaClient,
      secretStore: {} as SecretStore,
      mcpAllowPrivateEndpoint: false,
      live,
      leasePool: pool,
    },
    stop.signal,
    () => {
      throw Error("unexpected worker failure");
    },
  );
  expect(modelQueryParams).toEqual([["org", null]]);
  expect(dispatch.mock.calls[0]?.[1]).toMatchObject({ directModel: false });
});

it.each(["read", "write", "offline"] as const)(
  "binds the project worker to one signed %s turn without a retry",
  async (mode) => {
    vi.stubEnv("API_URL", "https://internal.invalid");
    vi.stubEnv("ENCRYPTION_KEY", mode === "offline" ? "" : "local-fixture".repeat(6));
    const stop = new AbortController();
    const row = {
      seq: "7",
      conversation: "dm",
      prompt: "项目任务",
      bot: "bot",
      member_id: "member",
      org: "org",
      space: "project",
    };
    const query = async (sql: string) => {
      if (sql.includes("FOR UPDATE OF t")) return { rows: [row] };
      if (sql.includes(db.projectChatAccessSql))
        return { rows: [{ space: row.space, project: true }], rowCount: 1 };
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const complete = vi.fn(async () => stop.abort());
    const live: PrivateLive = {
      claim: async () => ({
        runRef: "holder",
        epoch: "9",
        signal: stop.signal,
        authorize: async () => true,
        emit: vi.fn(),
        release: async () => true,
        finish: async () => true,
        complete,
      }),
    };
    vi.spyOn(db, "boundTorchSkills").mockResolvedValue([]);
    const fetch = vi.fn(async (_url: URL, _init: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const results: unknown[] = [];
    const call = vi
      .spyOn(adapters, "runTorchlingTurn")
      .mockImplementation(async function* (_deps, _scope, request) {
        const execute = request.executeTool;
        if (execute) {
          const first = execute(
            mode === "read" ? "space_read" : "torchling_project_task_create",
            {},
            "call",
          );
          results.push(await execute("torchling_project_task_create", {}, "second"));
          results.push(await first);
        }
        if (!stop.signal.aborted) throw Error("timeout");
        yield { type: "done", text: "unreachable" };
      });
    await runPrivateChats(
      pool,
      { describe: () => ({ capabilities: { scripted: true } }) } as unknown as AgentRuntime,
      {
        live,
        prisma: {} as PrismaClient,
        secretStore: {} as SecretStore,
        leasePool: pool,
        mcpAllowPrivateEndpoint: false,
      },
      stop.signal,
      () => stop.abort(),
    );
    expect(call).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]?.[2].tools).toEqual(mode === "offline" ? [] : adapters.projectTools);
    if (mode === "offline") {
      expect(fetch).not.toHaveBeenCalled();
      return;
    }
    expect(results).toMatchObject([{ status: mode === "read" ? 403 : 409 }, { ok: true }]);
    expect(fetch).toHaveBeenCalledOnce();
    const [, init] = fetch.mock.calls[0]!;
    expect(
      readProjectRequest(
        String(init.body),
        new Headers(init.headers).get("X-Torchling-Signature") ?? undefined,
      ),
    ).toMatchObject({
      scope: {
        orgId: "org",
        channel: "service",
        userId: "member",
        spaceId: "project",
        threadId: "dm",
        botId: "bot",
      },
      runId: "dm:7",
      turnId: "dm:7",
      messageRef: "7",
      holder: "holder",
      fence: "9",
      toolCallId: "call",
      name: mode === "read" ? "space_read" : "torchling_project_task_create",
    });
  },
);

afterEach(() => {
  resetWebSearchTracking();
  vi.unstubAllEnvs();
});

async function runServiceTurn(options: {
  prompt?: string;
  reply?: string;
  emitted?: string[];
  saved?: (answer: string | null) => void;
  project?: boolean;
  authorize?: boolean;
  admitted?: boolean;
  execute?: (request: {
    tools: { name: string }[];
    executeTool?: (name: string, args: Record<string, unknown>, id: string) => Promise<unknown>;
  }) => Promise<void>;
}) {
  const stop = new AbortController();
  const turn = {
    seq: "1",
    conversation: "dm",
    prompt: options.prompt ?? "hello",
    bot: "bot",
    member_id: "member",
    org: "org",
    space: "space",
  };
  const project = options.project === true;
  const query = async (sql: string) => {
    if (sql.includes("FOR UPDATE OF t")) return { rows: [turn] };
    if (sql.includes(project ? db.projectChatAccessSql : "public_chat_state"))
      return options.admitted === false
        ? { rows: [], rowCount: 0 }
        : { rows: [{ space: turn.space, project }], rowCount: 1 };
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const complete = vi.fn(async (_tx: unknown, answer: string | null) => {
    options.saved?.(answer);
    stop.abort();
  });
  const live: PrivateLive = {
    claim: async () => ({
      runRef: "run",
      epoch: "1",
      signal: stop.signal,
      authorize: async () => options.authorize !== false,
      emit: async (frame) => {
        if (frame.kind === "delta") options.emitted?.push(frame.text);
      },
      release: async () => true,
      finish: async () => true,
      complete,
    }),
  };
  vi.spyOn(db, "boundTorchSkills").mockResolvedValue([]);
  vi.spyOn(db, "recordUsage").mockResolvedValue(undefined);
  vi.spyOn(adapters, "resolveOrganizationModelKey").mockResolvedValue({
    connectionId: "organization:default",
    billing: "organization",
    redact: [],
  });
  let captured:
    | {
        tools: { name: string }[];
        executeTool?: (name: string, args: Record<string, unknown>, id: string) => Promise<unknown>;
      }
    | undefined;
  vi.spyOn(adapters, "runTorchlingTurn").mockImplementation(
    async function* (_deps, _scope, request) {
      captured = request;
      if (options.reply) yield { type: "text", text: "已创建项目任务。\n任务号 1234" };
      if (options.execute) await options.execute(request);
      if (options.reply) yield { type: "text", text: "5678\n" };
      yield { type: "done" as const, text: options.reply ?? "ok" };
    },
  );
  await runPrivateChats(
    pool,
    { describe: () => ({ capabilities: { scripted: true } }) } as unknown as AgentRuntime,
    {
      prisma: {} as PrismaClient,
      secretStore: {} as SecretStore,
      mcpAllowPrivateEndpoint: false,
      live,
      leasePool: pool,
    },
    stop.signal,
    () => {
      throw Error("unexpected worker failure");
    },
  );
  return captured;
}

it("mounts read-only web_search on an authorized public service bot", async () => {
  const request = await runServiceTurn({});
  expect(request?.tools.map((tool) => tool.name)).toEqual(["web_search"]);
  expect(
    request?.tools.some((tool) =>
      ["request_secret", "list_secrets", "forget_secret"].includes(tool.name),
    ),
  ).toBe(false);
});

it("does not mount web_search on a project bot", async () => {
  vi.stubEnv("API_URL", "https://internal.invalid");
  vi.stubEnv("ENCRYPTION_KEY", "local-fixture".repeat(6));
  const request = await runServiceTurn({ project: true });
  expect(request?.tools.some((tool) => tool.name === "web_search")).toBe(false);
  expect(
    request?.tools.some((tool) =>
      ["request_secret", "list_secrets", "forget_secret"].includes(tool.name),
    ),
  ).toBe(false);
});

it("refuses public web_search when the caller is no longer authorized", async () => {
  await runServiceTurn({
    authorize: false,
    execute: async (request) => {
      await expect(request.executeTool!("web_search", { query: "天气" }, "search")).rejects.toThrow(
        "本轮已停止",
      );
    },
  });
});

it("does not start a public bot turn for an out-of-audience caller", async () => {
  const request = await runServiceTurn({ admitted: false });
  expect(request).toBeUndefined();
});

it("executes public web_search and enforces the five-call turn limit", async () => {
  const search = vi
    .spyOn(adapters, "authorizedWebSearchFromTool")
    .mockImplementation(async (_base, _deps, context, args) =>
      adapters.webSearchFromTool(
        {
          describe: () => ({
            id: "fake",
            contractVersion: "1",
            adapterVersion: "0",
            capabilities: { search: true, fetch: false, readability: false },
          }),
          search: async () => [{ title: "Hit", url: "https://example.test/hit", snippet: "ok" }],
        },
        context,
        args,
      ),
    );
  const results: unknown[] = [];
  await runServiceTurn({
    execute: async (request) => {
      for (let i = 0; i < 6; i += 1) {
        results.push(await request.executeTool!("web_search", { query: `q${i}` }, `s${i}`));
      }
      results.push(await request.executeTool!("web_fetch", { url: "https://example.test" }, "f"));
    },
  });
  expect(search).toHaveBeenCalledTimes(6);
  expect(
    results.slice(0, 5).every((item) => item && typeof item === "object" && "results" in item),
  ).toBe(true);
  expect(results[5]).toEqual({ error: WEB_SEARCH_LIMIT_MESSAGE });
  expect(results[6]).toEqual({ error: "此会话未提供该工具" });
});

it.each(["no-tool", "offline", "denied", "timeout", "invalid", "success", "replay"])(
  "keeps fabricated task numbers out of project deltas and completion on %s",
  async (mode) => {
    vi.stubEnv("API_URL", "https://internal.invalid");
    vi.stubEnv("ENCRYPTION_KEY", mode === "offline" ? "" : "local-fixture".repeat(6));
    const id = "e2f8ea30-6e4e-4279-82e3-d7278f75ee8f";
    const fetch = vi.fn(async () => {
      if (mode === "timeout") throw new DOMException("timeout", "TimeoutError");
      if (mode === "denied") return Response.json({ ok: true, workId: id }, { status: 403 });
      return Response.json({
        ok: true,
        workId: mode === "invalid" ? "12345678" : id,
        replayed: mode === "replay",
      });
    });
    vi.stubGlobal("fetch", fetch);
    const emitted: string[] = [];
    const saved = vi.fn();
    await runServiceTurn({
      project: true,
      prompt: "确认",
      reply: "已创建项目任务。任务号 12345678",
      emitted,
      saved,
      execute: async (request) => {
        expect(emitted).toEqual([]);
        if (mode !== "no-tool" && mode !== "offline")
          await request.executeTool!(
            "torchling_project_task_create",
            { title: "验收", dueAt: "2030-05-01T10:00" },
            "create",
          );
      },
    });
    const text = emitted.join("");
    expect(saved).toHaveBeenCalledExactlyOnceWith(text);
    expect(text).not.toContain("12345678");
    expect(fetch).toHaveBeenCalledTimes(mode === "no-tool" || mode === "offline" ? 0 : 1);
    if (mode === "success" || mode === "replay") expect(text).toContain("quick=" + id);
    else {
      expect(text).not.toContain(id);
      expect(text).not.toContain("已创建");
      expect(text).toContain("未");
    }
  },
);
