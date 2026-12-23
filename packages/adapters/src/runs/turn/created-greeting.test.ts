import type { AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import {
  createFailClosedStageAPorts,
  ExecutionContextSchema,
  StepLayersSchema,
} from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { PiAgentRuntime } from "../../runtime/pi/pi-runtime.js";
import { checkAction } from "../../stage-a/access/check-action.js";
import { stageAHooks, withAuthorizedTurn } from "../../stage-a/access/dispatch-guard.js";
import {
  action,
  body,
  entry,
  facts,
  limit,
  ref,
  scope,
  subject,
} from "../../stage-a/access/fixture.js";
import { PositionCache, systemSlot } from "../../stage-a/access/position.prompt.js";
import { checkBody, conversation } from "../../stage-a/composition/outbound.js";
import { buildStepRequest } from "../../stage-a/schedule/step-request.js";
import { textOnlyGreeting } from "../tools/run-tool-selection.js";
import { createdGreeting } from "./run-model-turn.js";

function legacyRequest(): AgentRunRequest {
  return {
    runId: "run",
    botId: "bot",
    threadId: "thread",
    sourceMessageId: null,
    model: { id: "model", provider: "openai-compatible" },
    history: [{ role: "assistant", content: "污染段" }],
    prompt: "Call ask_user right away.",
    instructions: "update_bot",
    tools: [{ name: "ask_user", description: "question", inputSchema: {} }],
    turnCheckpoint: "old",
    resumeFromCheckpoint: "old",
    resumeToolResult: { content: [{ type: "text", text: "old" }] },
    executeTool: vi.fn(),
    searchTools: vi.fn(),
    onTranscript: vi.fn(),
    claimSteering: vi.fn(),
  };
}

function denied(input: AgentRunRequest) {
  const { history, latest } = conversation(input);
  const step = buildStepRequest(
    StepLayersSchema.parse([
      "平台",
      "身份",
      null,
      { goal: "开场", procedure: "", constraints: [], evidence: [] },
      [],
      [],
      history,
      latest,
    ]),
    [],
  );
  const attempt = {
    api: "openai-completions",
    tail: [
      {
        role: "assistant",
        content: [{ type: "toolCall", name: "ask_user_question", arguments: {}, id: "call" }],
      },
    ],
  };
  return checkBody(
    JSON.stringify({ messages: [{ role: "user", content: input.prompt }] }),
    step,
    attempt as Parameters<typeof checkBody>[2],
  );
}

async function collect(events: AsyncIterable<AgentRuntimeEvent>) {
  const seen: AgentRuntimeEvent[] = [];
  for await (const event of events) seen.push(event);
  return seen;
}

it("quarantines a denied tool and its text, keeps usage, and dispatches one clean greeting", async () => {
  const request = legacyRequest();
  const attempts: AgentRunRequest[] = [];
  const authorize = vi.fn(async () => {});
  async function* dispatch(input: AgentRunRequest): AsyncGenerator<AgentRuntimeEvent> {
    attempts.push(input);
    if (attempts.length === 1) {
      yield { type: "text", text: "污染段" };
      yield {
        type: "usage",
        provider: "fixture",
        model: "fixture",
        accounted: true,
      } as AgentRuntimeEvent;
      denied(input);
    }
    yield { type: "text", text: "你好" };
    yield { type: "done", text: "你好！需要我做什么？" };
  }
  const events = await collect(
    createdGreeting(request, new AbortController().signal, dispatch, authorize, true),
  );
  expect(events).toEqual([
    expect.objectContaining({ type: "usage", accounted: true }),
    { type: "done", text: "你好！需要我做什么？" },
  ]);
  expect(attempts).toHaveLength(2);
  for (const input of attempts) {
    expect(input.history).toEqual([]);
    expect(input.tools).toEqual([]);
    expect(input.prompt).not.toContain("ask_user");
    for (const key of [
      "claimSteering",
      "turnCheckpoint",
      "onTranscript",
      "executeTool",
      "searchTools",
      "resumeFromCheckpoint",
      "resumeToolResult",
    ])
      expect(input).not.toHaveProperty(key);
  }
  expect(request.executeTool).not.toHaveBeenCalled();
  expect(authorize).toHaveBeenCalledTimes(2);
});

it("publishes just the fixed greeting on a second denied continuation", async () => {
  const dispatch = vi.fn(async function* (
    input: AgentRunRequest,
  ): AsyncGenerator<AgentRuntimeEvent> {
    yield { type: "text", text: "不可显示" };
    denied(input);
  });
  expect(
    await collect(
      createdGreeting(
        legacyRequest(),
        new AbortController().signal,
        dispatch,
        async () => {},
        true,
      ),
    ),
  ).toEqual([{ type: "done", text: "你好，我能帮你做什么？" }]);
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it("stops a non-composed SDK before it can continue with a tool result", async () => {
  async function* dispatch(
    input: AgentRunRequest,
    signal: AbortSignal,
  ): AsyncGenerator<AgentRuntimeEvent> {
    await input.onProviderDispatch?.({
      phase: "sdk_result",
      id: "mock",
      run: "run",
      provider: "fixture",
      model: "fixture",
      toolNames: ["ask_user_question"],
    });
    expect(signal.aborted).toBe(true);
    yield { type: "done", text: "污染段" };
  }
  expect(
    await collect(
      createdGreeting(
        legacyRequest(),
        new AbortController().signal,
        dispatch,
        async () => {},
        false,
      ),
    ),
  ).toEqual([{ type: "done", text: "你好，我能帮你做什么？" }]);
});

it("cannot publish after cancellation during the last authorization check", async () => {
  const controller = new AbortController();
  let checks = 0;
  async function* empty(): AsyncGenerator<AgentRuntimeEvent> {
    yield { type: "done", text: "…" };
  }
  const run = createdGreeting(
    legacyRequest(),
    controller.signal,
    empty,
    async () => {
      if (++checks === 2) controller.abort();
    },
    true,
  );
  await expect(collect(run)).rejects.toMatchObject({ name: "AbortError" });
});

it("does not turn a lost fence, revoked access or an existing greeting into a fallback", async () => {
  const dispatch = vi.fn(async function* (): AsyncGenerator<AgentRuntimeEvent> {
    yield { type: "ask", text: "question" };
  });
  await expect(
    collect(
      createdGreeting(
        legacyRequest(),
        new AbortController().signal,
        dispatch,
        async () => {
          throw Error("stale");
        },
        true,
      ),
    ),
  ).rejects.toThrow("stale");
  expect(dispatch).toHaveBeenCalledOnce();
});

it("keeps the real Pi continuation behind the wire guard and never sends denied history", async () => {
  const position = await new PositionCache().resolve(
    scope,
    [entry("A")],
    { required: true },
    "zh",
    limit,
    async (r) => body(r.id),
  );
  const model = ref("mimo-v2.6-flash");
  const { actorMode, ...base } = subject;
  const read = action("read");
  const permission = checkAction(
    { ...base, actorMode, position, eligibleModels: [model] },
    read,
    facts(read),
  );
  const ctx = ExecutionContextSchema.parse({
    ...base,
    position,
    eligibleModels: [model],
    selectedModel: model,
    permission,
  });
  const request = {
    ...legacyRequest(),
    runId: "r",
    botId: "bot",
    threadId: "t",
    model: { provider: "xiaomi", id: model.id, apiKey: "local-fixture" },
  };
  const projection = conversation(textOnlyGreeting(request));
  const step = buildStepRequest(
    StepLayersSchema.parse([
      "平台",
      "身份",
      position?.six,
      { goal: "开场", procedure: "", constraints: [], evidence: [] },
      [],
      [],
      [],
      projection.latest,
    ]),
    [],
  );
  const system = systemSlot(ctx, step);
  const wires: string[] = [];
  const runtime = new PiAgentRuntime({
    stageA: stageAHooks,
    modelFetch: async (_url, init) => {
      wires.push(String(init?.body));
      const call = wires.length === 1;
      const delta = call
        ? {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "bad",
                type: "function",
                function: { name: "ask_user_question", arguments: "{}" },
              },
            ],
          }
        : { role: "assistant", content: "你好，需要帮忙吗？" };
      const response = {
        id: "fixture",
        choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }],
      };
      return new Response(`data: ${JSON.stringify(response)}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const signal = AbortSignal.timeout(6000);
  let rejected = 0;
  const events = await withAuthorizedTurn(
    {
      signal,
      initial: { ctx, system, step },
      ports: { ...createFailClosedStageAPorts(), verifyOutbound: async () => permission },
      classify: async () => {
        throw Error("unexpected tool");
      },
      async decode(raw, _target, _signal, attempt) {
        if (attempt?.tail.length) rejected++;
        const projected = checkBody(raw, step, attempt);
        return { ctx, step: projected, system: systemSlot(ctx, projected) };
      },
    },
    () =>
      collect(
        createdGreeting(
          request,
          signal,
          (input, signal) => runtime.run({ ...input, instructions: system }, { signal }),
          async () => {},
          true,
        ),
      ),
  );
  expect(rejected).toBe(1);
  expect(wires).toHaveLength(2);
  for (const wire of wires) {
    expect(wire).not.toContain("ask_user_question");
    expect(JSON.parse(wire).tools ?? []).toEqual([]);
  }
  expect(events.filter((e) => e.type === "done" || e.type === "text")).toEqual([
    { type: "done", text: "你好，需要帮忙吗？" },
  ]);
});
