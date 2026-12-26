import { once } from "node:events";
import { createServer } from "node:http";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import {
  createFailClosedStageAPorts,
  ExecutionContextSchema,
  StepLayersSchema,
  ToolDefinitionSchema,
} from "@rakazo/contracts/stage-a";
import { positionLabels } from "@rakazo/db";
import { createLogger, createTestSink, getLogger, installLogger } from "@rakazo/logging";
import { expect, it, vi } from "vitest";
import { approvalPausedToolResult } from "../../approvals/approval-effect.js";
import type { TurnCheckpoint } from "../../runs/turn/turn-checkpoint.js";
import { PiAgentRuntime } from "../../runtime/pi/pi-runtime.js";
import { withdrawTool } from "../../runtime/pi/stage-a-bridge/hooks.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { nativeTools } from "../../tools/native-work/native-work.tool-definition.js";
import { checkAction } from "../access/check-action.js";
import { currentAccess, stageAHooks, withAuthorizedTurn } from "../access/dispatch-guard.js";
import {
  action,
  body,
  entry,
  facts,
  limit,
  ref,
  scope,
  signal,
  subject,
} from "../access/fixture.js";
import { PositionCache, systemSlot } from "../access/position.prompt.js";
import { planSteps } from "../schedule/planner.js";
import { ample, group, levels5, ctx as planning, state } from "../schedule/samples.js";
import { buildStepRequest } from "../schedule/step-request.js";
import { authorized, withStageAServices } from "./mount.js";
import { checkBody, conversation, encodeConversation, logToolReplyMismatch } from "./outbound.js";
import { guardSources } from "./source-guard.js";
import { beginDispatch, usageEvidence, usageWriter } from "./usage-evidence.js";

type Row = { role: string; content: string; tool_call_id?: string; tool_calls?: unknown[] };
type Payload = { messages: Row[]; extra?: unknown };
const prior = [
  { role: "user", id: "one", content: "第一轮问题" },
  { role: "assistant", id: "two", content: "先前答复" },
  { role: "user", id: "three", content: "补充背景" },
] as const;
const sources = [
  {
    content:
      "企业标准长段落用于核对企业验收范围及说明\n\n禁止随意更改验证结果和审查依据" +
      "核对每一条企业标准的适用范围和对应版本".repeat(4),
  },
  { content: "组织纲领要求逐条确认责任事项\n\n所有组织成员依据统一计划执行" },
];
const atoms = Array.from({ length: 12 }, (_, i) => ({
  id: "rule-" + i,
  requirement: "核对条款[" + i + "]",
  passWhen: "已核对",
  evidenceKind: "凭据",
}));
const tool = {
  name: "skill_read",
  description: "读取",
  inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
};

function approvedArgs(name: string, index = 0) {
  if (name === "remember") return { operations: [{ action: "add", content: "偏好绿茶" }] };
  if (name === "web_search") return { query: "public catalog" };
  if (name === "schedule_create")
    return { name: "reminder", prompt: "check", inChat: false, delayMinutes: 10 };
  if (name === "web_fetch") return { url: "https://example.test/" + String(index) };
  if (name === "torchling_task_create") return { title: "示例任务", dueAt: "2030-01-01T09:00" };
  return { name: "a" };
}
async function loopback(
  useTool = false,
  mimo?: "plain" | "thinking" | "compat-thinking",
  preamble?: string,
  approval?: {
    name: string;
    parallel?: boolean;
    localErrors?: number;
    before?: string[];
    batch?: boolean;
    hit?: boolean;
    reconcile?: () => Promise<boolean>;
  },
) {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions" || req.method !== "POST")
      return res.writeHead(404).end();
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(Buffer.from(part));
    requests.push(Buffer.concat(chunks).toString());
    const before = approval?.before ?? [];
    const name = before[requests.length - 1] ?? approval?.name ?? tool.name;
    const call =
      useTool &&
      requests.length <= (approval?.localErrors ? 3 : approval?.batch ? 1 : 1 + before.length);
    const delta = call
      ? {
          role: "assistant",
          ...(preamble !== undefined ? { content: preamble } : {}),
          ...(mimo === "thinking" || mimo === "compat-thinking"
            ? { reasoning_content: "fixture thought" }
            : {}),
          tool_calls: (approval?.parallel || approval?.batch
            ? ["call_A", "call_B"]
            : ["call_A"]
          ).map((id, index) => {
            const toolName = approval?.batch && index === 1 ? approval.name : name;
            return {
              index,
              id: requests.length === 1 ? id : id + String(requests.length),
              type: "function",
              function: {
                name: toolName,
                arguments: JSON.stringify(approvedArgs(toolName, index)),
              },
            };
          }),
        }
      : { role: "assistant", content: "已完成" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      "data: " +
        JSON.stringify({
          id: "fixture",
          ...(approval?.localErrors || approval?.before
            ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
            : {}),
          choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }],
        }) +
        "\n\ndata: [DONE]\n\n",
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const { port } = address;
  const attempts = vi.fn();
  const initialPrompt = "请核对";
  const executeTool = vi.fn(async () => ({ content: "技能资料" }));
  let tainted = false;
  const usageCounts: number[] = [];
  const withdrawn = (name: string) => tainted && name === "generate_image";
  const checkpoints = new Map<string, () => string>();
  let checkpoint: string | undefined;
  const applied = vi.fn(async (name: string, args: unknown, id: string) => ({
    ok: true,
    name,
    args,
    id,
  }));
  async function run(
    history: AgentRunRequest["history"],
    work = false,
    mutate?: (data: Payload) => void,
    tools = approval
      ? [...builtinAgentTools, ...nativeTools]
          .filter(
            (t) =>
              t.name === approval.name ||
              approval.before?.includes(t.name) ||
              (approval.before && !checkpoint && t.name === "generate_image"),
          )
          .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
      : useTool
        ? [tool]
        : [],
  ) {
    const position = await new PositionCache().resolve(
      scope,
      [entry("A")],
      { required: true },
      "zh",
      limit,
      async (r) => body(r.id),
    );
    const isMimo = mimo === "plain" || mimo === "thinking";
    const model = ref(
      isMimo ? "mimo-v2.6-flash" : mimo === "compat-thinking" ? "qwen4-35b-a3b" : "deepseek-chat",
    );
    const { actorMode, ...base } = subject;
    const actor = { ...base, actorMode, position, eligibleModels: [model] };
    const read = action("read");
    const factsForRead = facts(read);
    const permission = checkAction(actor, read, factsForRead);
    const ctx = ExecutionContextSchema.parse({
      ...base,
      position,
      eligibleModels: [model],
      selectedModel: model,
      permission,
    });
    const sourceMessageId = "current";
    const projected = conversation({
      history: [...history, { role: "user", content: initialPrompt, id: sourceMessageId }],
      prompt: checkpoint ? "已确认本次操作" : initialPrompt,
      sourceMessageId,
    });
    const step = buildStepRequest(
      StepLayersSchema.parse([
        "平台",
        "身份",
        position?.six,
        { goal: "核对", procedure: "", constraints: work ? atoms : [], evidence: [] },
        [],
        [],
        projected.history,
        projected.latest,
      ]),
      tools.map((t) => ToolDefinitionSchema.parse(t)),
    );
    const system = systemSlot(ctx, step);
    let paused: string | undefined;
    const paid = tools.some((t) => t.name === "generate_image");
    const currentStep = () =>
      tainted && paid
        ? buildStepRequest(
            step.layers,
            step.tools.filter((t) => !withdrawn(t.name)),
          )
        : step;
    const input: AgentRunRequest = {
      ...(paid && { [withdrawTool]: withdrawn }),
      botId: "bot",
      threadId: "t",
      runId: "r",
      instructions: system,
      sourceMessageId,
      ...encodeConversation(step),
      tools,
      ...(approval
        ? {
            turnCheckpoint: checkpoint,
            onCheckpoint: async (capture: () => string, id: string) => {
              checkpoints.set(id, capture);
            },
            executeTool: async (name: string, args: unknown, id: string) => {
              if (name === "web_search") {
                tainted = true;
                return {
                  results: approval.hit
                    ? [{ title: "example", url: "https://example.test/0" }]
                    : [],
                };
              }
              if (
                checkpoint &&
                JSON.parse(id).at(-1) === JSON.parse(checkpoint).pendingToolCallId
              ) {
                if (name === "web_fetch") tainted = true;
                if (name === "schedule_create") return { error: "Denied by user", denied: true };
                return applied(name, args, id);
              }
              if (checkpoint && !approval.before) return applied(name, args, id);
              paused ??= id;
              return approvalPausedToolResult();
            },
          }
        : { executeTool }),
      model: isMimo
        ? { provider: "xiaomi", id: model.id, apiKey: "local-fixture" }
        : {
            provider: "openai-compatible",
            id: model.id,
            allowPrivateEndpoint: true,
            baseUrl: "http://127.0.0.1:" + port + "/v1",
            contextWindow: 128000,
            maxTokens: 4096,
          },
    };
    const sentTools: (typeof step.tools)[] = [];
    const start = Date.now();
    const receipts: object[] = [];
    if ((checkpoint && approval?.localErrors) || approval?.before) {
      input.onUsage = usageWriter(
        { usageRecord: { findMany: async () => receipts } } as never,
        async (event) => {
          receipts.push({ ...event, id: "measured-" + receipts.length });
        },
      );
      for (let i = 0; i < (approval.localErrors ?? 0); i++) {
        const callId = "refused-" + i;
        const local = beginDispatch(ctx, input.onUsage);
        local.callId = callId;
        local.error = true;
        receipts.push({
          id: callId,
          callId,
          usageSource: "pi-normalized",
          providerRequestId: null,
          costSource: null,
        });
      }
    }
    await withAuthorizedTurn(
      {
        signal,
        async sent() {
          sentTools.push(currentStep().tools);
        },
        initial: { ctx, system, step },
        ports: { ...createFailClosedStageAPorts(), verifyOutbound: async () => permission },
        classify: async () => {
          throw Error();
        },
        async decode(raw, _target, _signal, attempt) {
          attempts();
          const data: Payload = JSON.parse(raw);
          mutate?.(data);
          const request = checkBody(
            mutate ? JSON.stringify(data) : raw,
            currentStep(),
            attempt,
            paid ? sentTools : undefined,
          );
          guardSources(sources, request);
          guardSources(sources, data);
          return { ctx, step: request, system: systemSlot(ctx, request) };
        },
      },
      async () => {
        const events = [];
        const invoke = () =>
          new PiAgentRuntime({
            stageA: stageAHooks,
            modelFetch: isMimo
              ? async (_url, init) =>
                  fetch("http://127.0.0.1:" + port + "/v1/chat/completions", {
                    method: "POST",
                    body: String(init?.body),
                  })
              : undefined,
          }).run(input, {
            signal: AbortSignal.timeout(12000),
          });
        if (checkpoint && approval?.reconcile) {
          const access = currentAccess(input.runId)!;
          const services = {
            attempt: async () => ({
              ...access,
              finish: async () => null,
              reconcile: approval.reconcile,
            }),
          };
          await withStageAServices(services as never, async () => {
            for await (const event of authorized(ctx, step, ref("hold"), signal, invoke))
              events.push(event);
          });
        } else for await (const event of invoke()) events.push(event);
        if (approval?.before) {
          const evidence = await usageEvidence(ctx, sentTools.length, start);
          expect(evidence?.measured).toEqual(sentTools.map((_, i) => `measured-${i}`));
          usageCounts.push(sentTools.length);
        }
        if (paused) {
          const pendingToolCallId = JSON.parse(paused).at(-1);
          const capture = checkpoints.get(paused);
          if (!capture) throw Error("missing pause");
          checkpoint = capture();
          const saved: TurnCheckpoint = JSON.parse(checkpoint);
          expect(saved.pendingToolCallId).toBe(pendingToolCallId);
          expect(saved.sentToolNames?.map((names) => [...names].sort())).toEqual(
            requests.map((raw) =>
              JSON.parse(raw)
                .tools.map((t: { function: { name: string } }) => t.function.name)
                .sort(),
            ),
          );
          return;
        }
        expect(events).toContainEqual(
          expect.objectContaining({ type: "done", text: `${preamble ?? ""}已完成` }),
        );
        if (checkpoint && approval?.reconcile && process.env.VERIFY_DATABASE === "1") {
          const { verifyResumedReply } = await import("./outbound-reply.test-support.js");
          await verifyResumedReply(approval.name, events);
        }
        if (approval?.localErrors) {
          expect(sentTools).toHaveLength(3);
          const evidence = await usageEvidence(ctx, sentTools.length, start);
          expect(evidence?.local.size).toBe(approval.localErrors);
          expect(evidence?.measured).toEqual(
            [0, 1, 2].map((i) => "measured-" + (i + approval.localErrors!)),
          );
        }
      },
    );
  }
  return {
    run,
    requests,
    usageCounts,
    attempts,
    executeTool,
    applied,
    alterCheckpoint(change: (saved: TurnCheckpoint) => void) {
      const saved: TurnCheckpoint = JSON.parse(checkpoint!);
      change(saved);
      checkpoint = JSON.stringify(saved);
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

function received(raw: string) {
  const { messages }: Payload = JSON.parse(raw);
  expect(messages[0]?.role).toBe("system");
  for (const label of positionLabels) {
    const heading = "【" + label + "】";
    expect(messages[0]?.content).toContain(heading);
    expect(raw.split(heading)).toHaveLength(2);
  }
  expect(raw).not.toMatch(
    /人格|caution|preset|审慎性|极速出稿|日常均衡|严谨复核|团队协同|企业标准长段落|组织纲领要求/,
  );
  return messages.slice(1);
}

it("passes preflight with exactly the AI organization tools on a turn without paid tools", async () => {
  const l = await loopback();
  try {
    const names = ["message_bot", "handoff_to_bot"];
    await l.run(
      [],
      false,
      undefined,
      names.map((name) => ({ ...tool, name })),
    );
    expect(l.attempts).toHaveBeenCalledOnce();
    expect(l.requests).toHaveLength(1);
    const { tools } = JSON.parse(l.requests[0]!) as { tools: { function: { name: string } }[] };
    expect(tools.map((t) => t.function.name).sort()).toEqual([...names].sort());
  } finally {
    l.close();
  }
}, 30000);

it("seq=1 sends one current message and one six-field system slot", async () => {
  const l = await loopback();
  try {
    await l.run([]);
    expect(l.requests).toHaveLength(1);
    expect(received(l.requests[0]!)).toEqual([{ role: "user", content: "请核对" }]);
  } finally {
    l.close();
  }
}, 30000);
it("seq=4 keeps the exact prior exchange and merges adjacent users once", async () => {
  const l = await loopback();
  try {
    await l.run([...prior]);
    expect(l.requests).toHaveLength(1);
    expect(received(l.requests[0]!)).toEqual([
      { role: "user", content: "第一轮问题" },
      { role: "assistant", content: "先前答复" },
      { role: "user", content: "补充背景\n\n请核对" },
    ]);
  } finally {
    l.close();
  }
}, 30000);
it("keeps earlier identical user text and Pi's leading marker for a clipped history", async () => {
  const l = await loopback();
  try {
    await l.run([prior[1], { role: "user", id: "old", content: "请核对" }, prior[1]]);
    expect(received(l.requests[0]!).map((r) => r.content)).toEqual([
      "[Conversation start]",
      "先前答复",
      "请核对",
      "先前答复",
      "请核对",
    ]);
  } finally {
    l.close();
  }
}, 30000);
it("RT-16 keeps 12 constraints in one layer and identical HTTP bytes at five levels", async () => {
  const l = await loopback();
  try {
    for (const caution of levels5) {
      const plan = planSteps(planning, { caution }, group("regression"), ample, {
        ...state,
        phase: "phase1",
      });
      expect(plan.chosen).toHaveLength(caution / 25);
      await l.run([], true);
    }
    expect(l.requests).toHaveLength(5);
    expect(new Set(l.requests).size).toBe(1);
    for (const raw of l.requests) {
      const visible = received(raw);
      for (const atom of atoms) {
        expect(raw.split(atom.requirement)).toHaveLength(2);
        expect(JSON.stringify(visible)).not.toContain(atom.requirement);
      }
    }
  } finally {
    l.close();
  }
}, 30000);
it("revalidates a real assistant call and its paired result before the second POST", async () => {
  const l = await loopback(true);
  try {
    await l.run([]);
    expect(l.requests).toHaveLength(2);
    expect(l.executeTool).toHaveBeenCalledOnce();
    received(l.requests[0]!);
    expect(received(l.requests[1]!)).toMatchObject([
      { role: "user", content: "请核对" },
      { role: "assistant", tool_calls: [{ id: "call_A", function: { name: "skill_read" } }] },
      { role: "tool", tool_call_id: "call_A", content: JSON.stringify({ content: "技能资料" }) },
    ]);
  } finally {
    l.close();
  }
}, 30000);
it("continues after skill_read when Pi omits a whitespace-only tool preamble", async () => {
  const l = await loopback(true, "thinking", " \n");
  try {
    await l.run([]);
    expect(l.executeTool).toHaveBeenCalledOnce();
    expect(received(l.requests[1]!).slice(-2)).toMatchObject([
      { role: "assistant", content: null, tool_calls: [{ function: { name: "skill_read" } }] },
      { role: "tool", tool_call_id: "call_A" },
    ]);
  } finally {
    l.close();
  }
}, 30000);
it("preserves padding on nonblank tool preambles while matching the second POST", async () => {
  const preamble = " \n核对技能 \n";
  const l = await loopback(true, "thinking", preamble);
  try {
    await l.run([]);
    expect(received(l.requests[1]!)[1]).toMatchObject({ role: "assistant", content: preamble });
  } finally {
    l.close();
  }
}, 30000);
const changes: [string, (data: Payload) => void][] = [
  [
    "text",
    (d) => {
      d.messages[1]!.content = "改写";
    },
  ],
  [
    "order",
    (d) => {
      d.messages.splice(1, 2, d.messages[2]!, d.messages[1]!);
    },
  ],
  [
    "missing",
    (d) => {
      d.messages.splice(1, 1);
    },
  ],
  [
    "extra",
    (d) => {
      d.messages.push({ ...d.messages[1]! });
    },
  ],
  [
    "persona",
    (d) => {
      d.extra = { caution: 75 };
    },
  ],
  [
    "preset",
    (d) => {
      d.extra = "极速出稿";
    },
  ],
  [
    "enterprise",
    (d) => {
      d.extra = sources[0]!.content;
    },
  ],
  [
    "charter paragraph",
    (d) => {
      d.extra = sources[1]!.content.split("\n")[0];
    },
  ],
  [
    "long excerpt",
    (d) => {
      d.extra = sources[0]!.content.slice(24, 78);
    },
  ],
  [
    "charter",
    (d) => {
      d.extra = sources[1]!.content;
    },
  ],
];
it.each(changes)(
  "rejects %s once before the first HTTP request",
  async (_label, mutate) => {
    const l = await loopback();
    try {
      await expect(l.run([...prior], false, mutate)).rejects.toThrow(/出站历史|Internal|请将规范/);
      expect(l.attempts).toHaveBeenCalledOnce();
      expect(l.requests).toHaveLength(0);
    } finally {
      l.close();
    }
  },
  30000,
);

import { skillProcedure } from "./skill-version.prompt.js";

it("omits copied display steps without rewriting the stored message or the latest input", () => {
  const content =
    "正文\r\n[tool calls this reply made]\r\n- Skill read (succeeded)\r\n结论\n- skill_read (succeeded)";
  const history = [
    { role: "assistant" as const, content },
    { role: "assistant" as const, content: "[tool calls this reply made]\n- Shell" },
  ];
  const result = conversation({ history, prompt: content });
  expect(result.history.map((h) => h.fragments[0]!.body)).toEqual(["正文\n结论"]);
  expect(history[0]!.content).toBe(content);
  expect(result.latest[0]?.body).toBe(content);
});
it("compares all 64 digits for the same skill, leaving an unread thread independent", () => {
  const skills = [{ name: "检查", ref: { id: "s", rev: "2", digest: "f".repeat(64) } }];
  const prompt = skillProcedure(skills, new Map([["s", "f".repeat(63) + "a"]]), [], null);
  expect(prompt).toContain("已升级至新版 ffffffffffff");
  expect(prompt).toContain("必须重新调用 skill_read");
  expect(skillProcedure(skills, new Map(), [], null)).not.toContain("已升级");
  expect(skillProcedure(skills, new Map([["s", "f".repeat(64)]]), [], null)).not.toContain(
    "已升级",
  );
});
it("anchors relative deadlines to the user's day across midnight", () => {
  const day = (at: string) => skillProcedure([], new Map(), [], "Asia/Shanghai", new Date(at));
  expect(day("2026-12-17T15:59:59Z")).toContain("2026-12-17");
  expect(day("2026-12-17T16:00:00Z")).toContain("2026-12-18");
});

it("retains the business list after a copied display block", () => {
  const result = conversation({
    history: [
      {
        role: "assistant",
        content: "[TOOL CALLS THIS REPLY MADE]\n- Skill read (succeeded)\n\n- 交付清单\n- 复核记录",
      },
    ],
    prompt: "下一项",
  });
  expect(result.history[0]?.fragments[0]?.body.trim()).toBe("- 交付清单\n- 复核记录");
});
it("uses a complete historical tool result only for invalidation", () => {
  const skills = [{ name: "检查", ref: { id: "s", rev: "2", digest: "f".repeat(64) } }];
  const result = JSON.stringify({
    skillId: "s",
    body: "abc",
    digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
  const history = [
    {
      role: "assistant" as const,
      content: "旧结论",
      segments: [
        { steps: [{ label: "Skill read", count: 1, tool: "skill_read", calls: [{ result }] }] },
      ],
    },
  ];
  expect(skillProcedure(skills, new Map(), history, null)).toContain("已升级");
  expect(
    skillProcedure(skills, new Map(), [{ role: "assistant", content: result }], null),
  ).not.toContain("已升级");
});

it("keeps adjacent assistant replies separate only for a model requiring reasoning fields", () => {
  const { history, latest } = conversation({
    history: [..."uauauuaa"].map((role, i) => ({
      role: role === "a" ? ("assistant" as const) : ("user" as const),
      content: String(i),
    })),
    prompt: "继续",
  });
  const step = buildStepRequest(
    StepLayersSchema.parse([
      "平台",
      "身份",
      null,
      { goal: "核对", procedure: "", constraints: [], evidence: [] },
      [],
      [],
      history,
      latest,
    ]),
    [],
  );
  const messages = ["0", "1", "2", "3", "4\n\n5", "6", "7", "继续"].map((content, i) =>
    [1, 3, 5, 6].includes(i)
      ? { role: "assistant", content, reasoning_content: "" }
      : { role: "user", content },
  );
  const attempt = { api: "openai-completions", tail: [], emptyReasoning: true };
  const body = JSON.stringify({ messages });
  expect(checkBody(body, step, attempt)).toBe(step);
  expect(() => checkBody(body, step, { ...attempt, emptyReasoning: false })).toThrow("count@8/7");
  messages[6]!.reasoning_content = "hidden";
  expect(() => checkBody(JSON.stringify({ messages }), step, attempt)).toThrow("reasoning@6");
});

it("accepts only the declared empty assistant reasoning placeholder on a subsequent turn", () => {
  const { history, latest } = conversation({ history: [prior[0], prior[1]], prompt: "继续" });
  const step = buildStepRequest(
    StepLayersSchema.parse([
      "平台",
      "身份",
      null,
      { goal: "核对", procedure: "", constraints: [], evidence: [] },
      [],
      [],
      history,
      latest,
    ]),
    [],
  );
  const body = (extra: object) =>
    JSON.stringify({
      messages: [
        { role: "user", content: prior[0].content },
        { role: "assistant", content: prior[1].content, ...extra },
        { role: "user", content: "继续" },
      ],
    });
  const attempt = { api: "openai-completions", tail: [], emptyReasoning: true };
  const empty = body({ reasoning_content: "" });
  expect(checkBody(empty, step, attempt)).toBe(step);
  expect(() => checkBody(empty, step, { ...attempt, emptyReasoning: false })).toThrow("出站历史");
  for (const extra of [
    { reasoning_content: "hidden" },
    { reasoning_content: "", metadata: {} },
    { reasoning_content: "", tool_calls: [] },
    {},
  ])
    expect(() => checkBody(body(extra), step, attempt)).toThrow("出站历史");
});

it("W3B2-BING-01: openai-compatible model emitting reasoning_content alongside a tool call passes checkBody on follow-up turn", async () => {
  const l = await loopback(true, "compat-thinking");
  try {
    await l.run([...prior]);
    expect(l.requests).toHaveLength(2);
    expect(l.executeTool).toHaveBeenCalledOnce();
    expect(JSON.parse(l.requests[1]!)).toMatchObject({ model: "qwen4-35b-a3b" });
    expect(received(l.requests[1]!).slice(-2)).toEqual([
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_A",
            type: "function",
            function: { name: "skill_read", arguments: JSON.stringify({ name: "a" }) },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_A", content: JSON.stringify({ content: "技能资料" }) },
    ]);
  } finally {
    l.close();
  }
}, 30000);

it.each(["plain", "thinking"] as const)(
  "MiMo 2.6 Flash validates both requests after a %s tool call",
  async (mode) => {
    const l = await loopback(true, mode);
    try {
      await l.run([...prior]);
      expect(l.requests).toHaveLength(2);
      expect(l.executeTool).toHaveBeenCalledOnce();
      expect(JSON.parse(l.requests[1]!)).toMatchObject({ model: "mimo-v2.6-flash" });
      expect(received(l.requests[1]!).slice(-2)).toEqual([
        {
          role: "assistant",
          content: null,
          reasoning_content: "",
          tool_calls: [
            {
              id: "call_A",
              type: "function",
              function: { name: "skill_read", arguments: JSON.stringify({ name: "a" }) },
            },
          ],
        },
        { role: "tool", tool_call_id: "call_A", content: JSON.stringify({ content: "技能资料" }) },
      ]);
    } finally {
      l.close();
    }
  },
  30000,
);

it.each([
  "reasoning",
  "metadata",
  "arguments",
  "tool-name",
  "result-id",
  "tool-content",
  "null",
  "tools",
])(
  "blocks a changed %s before the second MiMo POST",
  async (change) => {
    const l = await loopback(true, "thinking");
    try {
      await expect(
        l.run([], false, (data) => {
          const assistant = data.messages.find((m) => m.tool_calls);
          if (!assistant) return;
          const call = assistant.tool_calls![0] as {
            function: { arguments: string; name: string };
          };
          const result = data.messages.at(-1)!;
          switch (change) {
            case "reasoning":
              Object.assign(assistant, { reasoning_content: "private" });
              break;
            case "metadata":
              Object.assign(assistant, { metadata: {} });
              break;
            case "arguments":
              call.function.arguments = "{}";
              break;
            case "tool-name":
              call.function.name = "other";
              break;
            case "result-id":
              result.tool_call_id = "other";
              break;
            case "tool-content":
              result.content = "tampered";
              break;
            case "null":
              assistant.content = "";
              break;
            case "tools":
              Object.assign(data, { tools: [{ function: { name: "other" } }] });
              break;
          }
        }),
      ).rejects.toThrow(
        change === "tools"
          ? /未获准的工具/
          : change === "reasoning"
            ? /出站历史与本轮输入不一致 \[reasoning@1\]/
            : /出站历史/,
      );
      expect(l.requests).toHaveLength(1);
      expect(l.executeTool).toHaveBeenCalledOnce();
    } finally {
      l.close();
    }
  },
  30000,
);

it.each([
  { name: "remember" },
  { name: "web_fetch" },
  { name: "web_fetch", parallel: true },
  { name: "torchling_task_create" },
])(
  "resumes a verified MiMo approval once for $name (parallel $parallel)",
  async (approval) => {
    const l = await loopback(true, "thinking", undefined, approval);
    try {
      await l.run([...prior]);
      expect(l.requests).toHaveLength(1);
      expect(l.applied).not.toHaveBeenCalled();
      await l.run([{ role: "user", content: "当前授权历史", id: "new" }]);
      expect(l.applied).toHaveBeenCalledOnce();
      expect(l.applied.mock.calls[0]?.slice(0, 3)).toEqual([
        approval.name,
        expect.objectContaining(approvedArgs(approval.name)),
        expect.stringContaining("call_A"),
      ]);
      expect(l.requests).toHaveLength(2);
      const rows = received(l.requests[1]!);
      expect(l.requests[1]).not.toContain("第一轮问题");
      expect(l.requests[1]).toContain("当前授权历史");
      expect(l.requests[1]).toContain("已确认本次操作");
      const results = rows.filter((row) => row.role === "tool");
      expect(results.filter((row) => row.tool_call_id === "call_A")).toHaveLength(1);
      expect(results.find((row) => row.tool_call_id === "call_A")?.content).toContain('"ok":true');
      if (approval.parallel) {
        const other = results.filter((row) => row.tool_call_id === "call_B");
        expect(other).toHaveLength(1);
        expect(JSON.parse(other[0]!.content)).toMatchObject({ uncertain: true });
        expect(other[0]?.content).not.toContain('"ok":true');
      }
    } finally {
      l.close();
    }
  },
  30000,
);

it.each([
  { n: 1, hit: false },
  { n: 2, hit: false },
  { n: 2, hit: true },
])("resumes web_fetch after $n web_search rounds (hit $hit)", async ({ n, hit }) => {
  const l = await loopback(true, "thinking", undefined, {
    name: "web_fetch",
    before: Array(n).fill("web_search"),
    hit,
  });
  try {
    await l.run([...prior]);
    expect(l.requests).toHaveLength(n + 1);
    await l.run([...prior]);
    expect(l.applied).toHaveBeenCalledOnce();
    expect(l.requests).toHaveLength(n + 2);
    expect(l.usageCounts).toEqual([n + 1, 1]);
    expect(l.requests[0]).toContain("generate_image");
    expect(l.requests.at(-1)).not.toContain("generate_image");
    expect(received(l.requests.at(-1)!).filter((m) => m.role === "tool")).toHaveLength(n + 1);
  } finally {
    l.close();
  }
});
it.each(["web_fetch", "schedule_create"])(
  "keeps a final %s reply after an acknowledged pending charge",
  async (name) => {
    const reconcile = vi.fn(async () => true);
    const l = await loopback(true, "thinking", undefined, { name, before: [], reconcile });
    try {
      await l.run([]);
      await l.run([]);
      expect(l.applied).toHaveBeenCalledTimes(name === "web_fetch" ? 1 : 0);
      expect(l.usageCounts).toEqual([1, 1]);
      expect(reconcile).toHaveBeenCalledOnce();
      if (name === "schedule_create") expect(l.requests.at(-1)).toContain("Denied by user");
    } finally {
      l.close();
    }
  },
);
it("does not complete a resumed answer if the hold could not be marked for reconciliation", async () => {
  const reconcile = vi.fn(async () => false);
  const l = await loopback(true, "thinking", undefined, {
    name: "web_fetch",
    before: [],
    reconcile,
  });
  try {
    await l.run([]);
    await expect(l.run([])).rejects.toThrow("缺少退出和用量证据");
    expect(reconcile).toHaveBeenCalledOnce();
  } finally {
    l.close();
  }
});
it("rejects a forged withdrawal between search and web_fetch before the next POST", async () => {
  const l = await loopback(true, "thinking", undefined, {
    name: "web_fetch",
    before: ["web_search"],
  });
  try {
    await l.run([]);
    l.alterCheckpoint((saved) => {
      const delta = saved.messages.find(
        (m) => m.role === "system" && m.content === "" && m.toolsRemoved?.length,
      );
      if (delta?.role !== "system") throw Error("missing tool delta");
      delta.toolsRemoved = [];
    });
    await expect(l.run([])).rejects.toThrow("tool-denied");
    expect(l.requests).toHaveLength(2);
  } finally {
    l.close();
  }
});

it.each([true, false])(
  "finishes remember and web_fetch after two pauses (single batch %s)",
  async (batch) => {
    const l = await loopback(true, "thinking", undefined, {
      name: "web_fetch",
      before: ["remember"],
      batch,
    });
    try {
      await l.run([]);
      await l.run([]);
      await l.run([]);
      expect(l.applied.mock.calls.map((c) => c[0])).toEqual(["remember", "web_fetch"]);
      expect(l.requests).toHaveLength(batch ? 2 : 3);
      expect(l.usageCounts).toEqual(batch ? [1, 0, 1] : [1, 1, 1]);
    } finally {
      l.close();
    }
  },
);
it.each([1, 2])(
  "pairs a resumed MiMo stop with three real dispatches after %i local SDK errors",
  async (localErrors) => {
    const l = await loopback(true, "thinking", undefined, { name: "web_fetch", localErrors });
    try {
      await l.run([]);
      await l.run([]);
      expect(l.requests).toHaveLength(4);
      expect(new Set(l.applied.mock.calls.map((call) => call[2])).size).toBe(3);
      expect(received(l.requests[3]!).filter((m) => m.role === "tool")).toHaveLength(3);
    } finally {
      l.close();
    }
  },
);
it.each(["unadvertised", "duplicate", "completed"])(
  "rejects a %s pending checkpoint before executing the tool",
  async (problem) => {
    const l = await loopback(true, "thinking", undefined, { name: "web_fetch" });
    try {
      await l.run([]);
      l.alterCheckpoint((saved) => {
        if (problem === "unadvertised") saved.sentToolNames = [[]];
        else if (problem === "duplicate") {
          const assistant = saved.messages.at(-1)!;
          if (assistant.role !== "assistant") throw Error();
          assistant.content.push(assistant.content.find((p) => p.type === "toolCall")!);
        } else
          saved.messages.push({
            role: "toolResult",
            toolName: "web_fetch",
            toolCallId: saved.pendingToolCallId,
            isError: false,
            timestamp: 0,
            content: [{ type: "text", text: "done" }],
          });
      });
      await expect(l.run([])).rejects.toThrow("检查点");
      expect(l.applied).not.toHaveBeenCalled();
      expect(l.requests).toHaveLength(1);
    } finally {
      l.close();
    }
  },
);
it("logs only fixed mismatch codes, numeric positions and a hashed run prefix", async () => {
  const sink = createTestSink();
  const previous = getLogger();
  installLogger(createLogger({ service: "test", sinks: [sink] }));
  const l = await loopback(true, "thinking", undefined, { name: "web_fetch" });
  try {
    await l.run([]);
    const failure = await l
      .run([], false, (data) => {
        data.messages.at(-1)!.tool_call_id = "private-token";
      })
      .catch((e: Error) => e);
    if (!(failure instanceof Error)) throw Error();
    logToolReplyMismatch("private-run", failure.message);
    logToolReplyMismatch("private-run", "出站历史与本轮输入不一致 [private-token@1] [2/1]");
    const logs = sink.events.filter((e) => e.message.endsWith(".mismatch"));
    expect(logs.map((e) => e.message)).toEqual([
      "stage-a.outbound.mismatch",
      "run.tool-reply.mismatch",
    ]);
    for (const e of logs)
      expect(e).toMatchObject({
        code: "fields",
        index: 2,
        tailLength: 2,
        round: 1,
        runPrefix: expect.stringMatching(/^[0-9a-f]{9}$/),
      });
    expect(JSON.stringify(logs)).not.toMatch(/private-token|private-run|第一轮问题|已确认本次操作/);
  } finally {
    l.close();
    installLogger(previous);
  }
});
