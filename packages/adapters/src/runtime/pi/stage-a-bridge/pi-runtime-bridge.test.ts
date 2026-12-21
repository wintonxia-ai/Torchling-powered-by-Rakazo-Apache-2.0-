import type { AssistantMessage, Context, Model, ToolCall } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { expect, it, vi } from "vitest";
import { builtinAgentTools } from "../../../tools/builtin.tool-definition.js";
import type { StageAPiHooks } from "./hooks.js";
import { checkOutboundSystem, resumedSystemPrompt, serializedEvidence } from "./hooks.js";

const fake = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("@earendil-works/pi-ai/providers/all", () => ({
  builtinModels: () => ({
    getModel: (provider: string, id: string) => ({
      provider,
      id,
      name: id,
      api: "openai-completions",
      baseUrl: "https://models.invalid/v1",
      reasoning: false,
      input: ["text", "image"],
      contextWindow: 32768,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }),
    streamSimple: (...args: unknown[]) => fake.stream(...args),
  }),
}));
vi.mock("../models/pi-local-provider.js", () => ({
  registerLocalProvider: (models: unknown) => models,
}));
vi.mock("../models/pi-openai-compatible-provider.js", () => ({
  OPENAI_COMPATIBLE_PROVIDER_ID: "openai-compatible",
  registerOpenAiCompatibleCatalog: (models: unknown) => models,
  registerOpenAiCompatibleRuntime: (models: unknown) => models,
}));

import { PiAgentRuntime } from "../pi-runtime.js";

/**
 * Each model call answers with the next step: a call to list_files at `path`, a question for
 * "ask", or the reply.
 */
function script(steps: Array<string | undefined>) {
  fake.stream.mockImplementation((target: Model<"openai-completions">) => {
    if (steps.length === 0) throw new Error("Unexpected model call");
    const path = steps.shift();
    const call: Pick<ToolCall, "name" | "arguments"> =
      path === "ask"
        ? { name: "ask_user", arguments: { question: "Which plan?", options: ["Basic", "Pro"] } }
        : { name: "list_files", arguments: { path: path ?? "" } };
    const message: AssistantMessage = {
      role: "assistant",
      api: target.api,
      provider: target.provider,
      model: target.id,
      content: path
        ? [{ type: "toolCall", id: `call-${path}`, ...call }]
        : [{ type: "text", text: "Done." }],
      stopReason: path ? "toolUse" : "stop",
      timestamp: 1,
      usage: {
        input: 4,
        output: 2,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 6,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = new AssistantMessageEventStream();
    stream.push({ type: "done", reason: message.stopReason as "stop" | "toolUse", message });
    stream.end(message);
    return stream;
  });
}

function request(stopping: AbortController, stopAt?: string): AgentRunRequest {
  return {
    botId: "bot",
    threadId: "thread",
    runId: "stage-a-bridge-test",
    prompt: "Look through the folders",
    instructions: "",
    history: [],
    tools: builtinAgentTools.filter((tool) => ["list_files", "ask_user"].includes(tool.name)),
    model: { provider: "test", id: "main", apiKey: "fake-key" },
    yieldSignal: stopping.signal,
    executeTool: vi.fn(async (_name: string, args: Record<string, unknown>) => {
      // The process starts stopping while this step's tool call is running.
      if (args.path === stopAt) stopping.abort();
      return { entries: [`${args.path}/file.txt`] };
    }),
  };
}

/** Exercise checkpoint hand-back without contacting an external service. */
async function run(input: AgentRunRequest, hooks?: StageAPiHooks) {
  const events: AgentRuntimeEvent[] = [];
  for await (const event of new PiAgentRuntime({ stageA: hooks }).run(input, {})) {
    events.push(event);
    if (event.type === "yielded") event.answer(true);
  }
  return events;
}

function sent() {
  return fake.stream.mock.calls.map(([, ctx]) => {
    const c = ctx as Context;
    return {
      systemPrompt:
        c.messages.find((message) => message.role === "system")?.content ?? c.systemPrompt,
      messages: c.messages.map(({ role, content }) => ({ role, content })),
      tools: c.tools,
    };
  });
}

it("keeps a non-Stage A tool turn identical with empty hooks and checks both attempts when supplied", async () => {
  const input = () => ({ ...request(new AbortController()), instructions: "stable" });
  const capture = async (hooks?: StageAPiHooks) => {
    fake.stream.mockReset();
    script(["one", undefined]);
    const events = await run(input(), hooks);
    return {
      events: events.map((event) =>
        "callId" in event ? { ...event, callId: expect.any(String) } : event,
      ),
      wire: sent(),
    };
  };
  const baseline = await capture();
  expect(baseline.wire).toHaveLength(2);
  expect(await capture({})).toEqual(baseline);
  const beforeOutbound = vi.fn(() => true as const);
  const refreshSession = vi.fn(() => "unused");
  expect(await capture({ beforeOutbound, refreshSession })).toEqual(baseline);
  expect(refreshSession).not.toHaveBeenCalled();
  expect(beforeOutbound.mock.calls).toHaveLength(2);
  expect(beforeOutbound).toHaveBeenLastCalledWith(
    expect.objectContaining({ modelId: "main", systemPrompt: "stable" }),
    expect.any(AbortSignal),
  );
});
it("keeps the stored system slot by default and refreshes it before restored output is sent", async () => {
  for (const enabled of [false, true]) {
    fake.stream.mockReset();
    script(["first", undefined]);
    const first = { ...request(new AbortController(), "first"), instructions: "saved" };
    const checkpoint = (await run(first)).find((e) => e.type === "yielded");
    if (checkpoint?.type !== "yielded") throw new Error("Missing checkpoint");
    const refreshSession = vi.fn(() => "current");
    const input = {
      ...request(new AbortController()),
      instructions: "new",
      turnCheckpoint: checkpoint.checkpoint,
    };
    const events = await run(input, enabled ? { refreshSession } : undefined);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "Done." });
    expect(sent()[1]?.systemPrompt).toBe(enabled ? "current" : "saved");
    expect(sent()[1]?.messages.at(-1)?.role).toBe("toolResult");
    expect(refreshSession).toHaveBeenCalledTimes(enabled ? 1 : 0);
  }
});
it("blocks the actual provider stream on a failed final check", async () => {
  fake.stream.mockReset();
  script([undefined]);
  await expect(
    run(request(new AbortController()), {
      beforeOutbound() {
        throw new Error("blocked by stage A");
      },
    }),
  ).rejects.toThrow();
  expect(fake.stream).not.toHaveBeenCalled();
});
it("does not resolve a backup on Stage A policy denial", async () => {
  fake.stream.mockReset();
  const input = request(new AbortController());
  const resolveFallbackModel = vi.fn(async () => ({ ...input.model, id: "spare" }));
  const beforeOutbound = vi.fn(() => {
    throw Error("stage A denied");
  });
  await expect(
    run(
      { ...input, fallbackModels: [{ provider: "test", id: "spare" }], resolveFallbackModel },
      { beforeOutbound },
    ),
  ).rejects.toThrow();
  expect(beforeOutbound).toHaveBeenCalledOnce();
  expect(resolveFallbackModel).not.toHaveBeenCalled();
  expect(fake.stream).not.toHaveBeenCalled();
});
it("counts final system slots and digests exact wire bytes", () => {
  const body = JSON.stringify({ system: "a", input: [{ role: "developer", content: "a" }] });
  const evidence = serializedEvidence(body);
  expect(evidence.systemCount).toBe(2);
  expect(Object.isFrozen(evidence)).toBe(true);
  expect(evidence.wireDigest).not.toBe(serializedEvidence(body + " ").wireDigest);
});
it("never accepts a blank refresh or a cancelled guard", () => {
  const c = new AbortController();
  expect(() =>
    resumedSystemPrompt({ refreshSession: () => "  " }, "run", "current", "stale", c.signal),
  ).toThrow();
  c.abort();
  const check = vi.fn(() => true as const);
  expect(() =>
    checkOutboundSystem({ beforeOutbound: check }, "run", "m", "p", "s", c.signal),
  ).toThrow();
  expect(check).not.toHaveBeenCalled();
});
