import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { postInputs } from "@rakazo/contracts/public-ledger";
import type { Scope, StepRequest } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as fixture } from "@rakazo/contracts/stage-a/fixtures";
import type { Pool } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { runTorchlingTurn } from "../../models/torchling-router/route.js";
import type { Deps } from "../../models/torchling-router/turn-routing.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { projectTools } from "../../tools/project-work/project-work.tool-definition.js";
import { reference } from "../intent/digest.js";
import type { PhaseOneServices } from "./mount.js";
import { phaseOneRuntime } from "./runtime.js";

const model = reference("model", "1", "model");
const permission = { ...fixture.before.permission, validUntil: "2099-01-01T00:00:00Z" };

// Bind the production turn to offline identity and billing ports. Keep assembly,
// window fitting, step construction, dispatch and encoding on the real path.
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
    choice: { model, vision: false, isProjectBot: scope.botId === "project" },
    skills: [],
  }),
  verify: async () => permission,
  transaction: async () => [],
}));

let bound: PhaseOneServices;
vi.mock("./mount.js", () => ({
  withStageAServices(services: PhaseOneServices, work: () => Promise<unknown>) {
    bound = services;
    return work();
  },
}));

const verified = vi.fn(async (_ctx: unknown, _step: StepRequest) => permission);
runTorchlingTurn.intent.mountRouter({
  verifyDm: async (proof) => ({ ...proof, active: true }),
  resolve: async (...args) => ({
    ...(await bound.resolveTurn(...args)),
    reserve: async () => reference("hold", "1", "hold"),
  }),
  ports: {
    selectModel: async () => ({ modelRef: model, routeReceipt: model }),
    readSkill: vi.fn(),
    fitWindow: vi.fn(),
    buildStepRequest: (...args) => bound.buildStepRequest(...args),
    verifyOutbound: verified,
  },
});

const bounds = { ...fixture.snapshot.ceilings, currency: "USD" };
const signal = new AbortController().signal;
const run = phaseOneRuntime({
  pool: {} as Pool,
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
const sandbox = (["write_draft", "append_ledger", "archive_receipt"] as const).map((op) => ({
  name: `post_space_${op}`,
  description: op,
  readOnly: false,
  inputSchema: postInputs[op].toJSONSchema({ io: "input" }),
}));
const unknown = { name: "post_space_delete", description: "other", inputSchema: {} };
const webSearch = builtinAgentTools.find((tool) => tool.name === "web_search")!;
const dm = { publicConversation: "thread", dmTurnId: "thread:1", dmHolder: "holder", dmFence: "1" };

const projectOffered = [
  ...projectTools,
  ...sandbox,
  webSearch,
  { ...webSearch, name: "web_fetch" },
  ...[
    "space_write",
    "attachment_read",
    "local_browser_open",
    "computer_observe",
    "list_secrets",
    "torchling_mail_list",
    "torchling_schedule_list",
  ].map((name) => ({ ...unknown, name })),
];
it.each([
  { channel: "project-service", scope: dm, tools: projectOffered, expected: projectTools },
  {
    channel: "project-supervision",
    scope: { supervision: true as const },
    tools: projectOffered,
    expected: projectTools,
  },
  { channel: "service-post", scope: dm, tools: projectOffered, expected: [...sandbox, webSearch] },
  { channel: "native-project-tasks-denied", scope: {}, tools: projectTools.slice(2), expected: [] },
  { channel: "service", scope: dm, tools: [...sandbox, unknown], expected: sandbox },
  {
    channel: "service (partial)",
    scope: dm,
    tools: sandbox.slice(1, 2),
    expected: sandbox.slice(1, 2),
  },
  { channel: "service (no grant)", scope: dm, tools: [], expected: [] },
  { channel: "native", scope: {}, tools: sandbox, expected: [] },
  { channel: "consult", scope: { peerMessage: { text: "hello" } }, tools: sandbox, expected: [] },
  { channel: "supervision", scope: { supervision: true as const }, tools: sandbox, expected: [] },
])(
  "retains only mounted service sandbox schemas for $channel",
  async ({ channel, scope, tools, expected }) => {
    const botId = channel.startsWith("project-") ? "project" : "bot";
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    verified.mockClear();
    const sent: AgentRunRequest[] = [];
    const deps = {
      prisma: { $queryRaw: async () => [] },
      runtime: {
        describe: () => ({ capabilities: { scripted: true } }),
        async *run(request: AgentRunRequest) {
          sent.push(request);
          if (channel.startsWith("project-")) {
            const read = request.executeTool!("space_read", {}, "first");
            await expect(
              request.executeTool!("torchling_project_task_create", {}, "second"),
            ).resolves.toMatchObject({ status: 403, error: expect.stringContaining("本轮已读取") });
            await read;
          }
          yield { type: "done", text: "ok" };
        },
      },
    } as unknown as Deps;
    const request: AgentRunRequest = {
      runId: "thread:1",
      threadId: "thread",
      botId,
      model: { provider: "test", id: model.id, contextWindow: 65536, maxTokens: 4096 },
      prompt: "hello",
      history: [],
      instructions: "",
      tools,
      executeTool: vi.fn(),
    };
    const actor = {
      userId: "user",
      spaceId: "space",
      botId,
      taskId: request.runId,
      messageRef: "1",
      ...scope,
    };
    await run(async () => {
      for await (const event of runTorchlingTurn(deps, actor, request, request.prompt, { signal }))
        expect(event.type).toBe("done");
    });
    expect(verified).toHaveBeenCalledOnce();
    expect(verified.mock.calls[0]?.[1].tools).toStrictEqual(
      expected.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    );
    expect(sent.map((r) => r.tools)).toStrictEqual([expected]);
  },
);

it("lets an authorized public service bot execute mounted web_search and refuses web_fetch", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  verified.mockClear();
  const executeTool = vi.fn(async (name: string) =>
    name === "web_search"
      ? { results: [{ title: "天气", url: "https://example.test/w" }] }
      : { error: "no" },
  );
  const sent: AgentRunRequest[] = [];
  const deps = {
    prisma: { $queryRaw: async () => [] },
    runtime: {
      describe: () => ({ capabilities: { scripted: true } }),
      async *run(request: AgentRunRequest) {
        sent.push(request);
        await expect(
          request.executeTool!("web_search", { query: "天气" }, "search"),
        ).resolves.toEqual({
          results: [{ title: "天气", url: "https://example.test/w" }],
        });
        await expect(
          request.executeTool!("web_fetch", { url: "https://example.test" }, "fetch"),
        ).resolves.toMatchObject({ code: "FORBIDDEN" });
        yield { type: "done", text: "ok" };
      },
    },
  } as unknown as Deps;
  const request: AgentRunRequest = {
    runId: "thread:1",
    threadId: "thread",
    botId: "bot",
    model: { provider: "test", id: model.id, contextWindow: 65536, maxTokens: 4096 },
    prompt: "hello",
    history: [],
    instructions: "",
    tools: [webSearch, { ...webSearch, name: "web_fetch" }],
    executeTool,
  };
  await run(async () => {
    for await (const event of runTorchlingTurn(
      deps,
      {
        userId: "user",
        spaceId: "space",
        botId: "bot",
        taskId: request.runId,
        messageRef: "1",
        ...dm,
      },
      request,
      request.prompt,
      { signal },
    ))
      expect(event.type).toBe("done");
  });
  expect(sent[0]?.tools.map((tool) => tool.name)).toEqual(["web_search"]);
  expect(executeTool).toHaveBeenCalledWith("web_search", { query: "天气" }, "search");
});
