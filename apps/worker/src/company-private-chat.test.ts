import type { AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import * as adapters from "@rakazo/adapters";
import type { Pool, PrismaClient } from "@rakazo/db";
import * as db from "@rakazo/db";
import { expect, it, vi } from "vitest";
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
    const query = async (sql: string) => {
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
