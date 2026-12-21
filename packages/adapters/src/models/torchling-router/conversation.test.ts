import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { StageATx, Trigger } from "@rakazo/contracts/stage-a";
import {
  buildRegisteredStep,
  ExecutionContextSchema,
  StepLayersSchema,
} from "@rakazo/contracts/stage-a";
import { startPrivateWorkflow } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { messageToAgentHistoryText } from "../../runs/assembly/reply-context.js";
import { assembleTopics } from "../../runtime/context/torchling-topics.js";
import { reference } from "../../stage-a/intent/digest.js";
import type { Observation } from "../../stage-a/intent/route.js";
import { askedForPeer, recentDialogue, routingDialogue } from "./conversation.js";
import type { Proposal } from "./plan.js";
import { runTorchlingTurn } from "./route.js";
import type { Deps } from "./turn-routing.js";

const ref = (id: string) => reference(id, "1", id);
const gate = { result: "pass", reason: "allowed" };
const ctx = ExecutionContextSchema.parse({
  v: 1,
  scope: {
    orgId: "org",
    spaceId: "home",
    userId: "u",
    botId: "me",
    threadId: "thread",
    channel: "native",
  },
  trace: {
    messageId: "current",
    turnId: "t",
    runId: "run",
    inferenceId: "i",
    requestId: "q",
    stepId: "s",
  },
  identity: ref("identity"),
  position: null,
  purpose: "chat",
  basis: [],
  requiredEvidence: [],
  skills: [ref("a"), ref("b")],
  permission: {
    layers: [gate, gate, gate, gate],
    allowed: true,
    decision: "allow",
    reason: "ok",
    nextAction: null,
    actorMode: "delegate",
    action: {
      operationId: "op",
      action: "read",
      target: ref("doc"),
      contentDigest: ref("doc").digest,
      count: 1,
      bytes: 100,
      reversible: true,
    },
    policyRev: "1",
    resourceRevs: [],
    validUntil: "2031-01-01T00:00:00Z",
  },
  eligibleModels: [ref("small"), ref("chat")],
  selectedPath: "conversation",
  rootId: "root",
  ancestors: [],
  authEpoch: "1",
});

const steps: string[] = [];
let permitted = true;
let observed: Observation | undefined;
let currentDb: Deps["prisma"];
const basis = [ref("company"), ref("charter")];
const dimensions = ["动机", "目标", "价值", "边界", "路径", "一致性"] as const;
const ports = runTorchlingTurn.intent;
type TestContext = StageATx & { trigger: Trigger };
const reviewDraft = ports.reviewPort(
  async (subject, _changes, authorized, tx) => ({
    subject,
    basis: authorized,
    goal: "交付文档",
    scenario: "任务生成",
    triggers: [(tx as TestContext).trigger],
    changes: [],
    findings: ["本人发起", "交付文档", "留档", "内部", "检查", "一致"],
    facts: {
      动机: ["authorized"],
      目标: ["authorized"],
      价值: ["authorized"],
      边界: ["authorized"],
      路径: ["authorized"],
      一致性: ["authorized"],
    },
    standards: dimensions.map((dimension, i) => ({
      source: basis[i % 2]!,
      dimension,
      appliesTo: ["任务生成"],
      affects: ["goal"],
      constraint: {
        id: "e" + i,
        requirement: dimension,
        passWhen: "有交付证明",
        evidenceKind: "file",
      },
      requiredFacts: ["authorized"],
      forbiddenFacts: ["forbidden"],
      reason: "缺少依据",
    })),
  }),
  async (_input, d) => {
    steps.push("review:" + d.status);
  },
);
startPrivateWorkflow.intent.mountIntent({
  ports: { reviewDraft },
  resolve: async (e) => ({
    ancestors: [e.fromBot!],
    tx: { trigger: e.trigger } as TestContext,
    subject: reference(e.kind, "1", e.data),
    basis,
    changes: [],
    signal: new AbortController().signal,
    authorize: async () => {
      steps.push("authorize");
      return permitted && e.targetBot === "peer" && e.actor === "u";
    },
    reserve: async () => {
      steps.push("reserve");
      return ref("reservation");
    },
    confirm: async (decision) => {
      steps.push("confirm");
      return decision.status === "pass" && decision.constraints.length === 6;
    },
    project: async () => {},

    proofs: async () => [],
  }),
});
ports.mountRouter({
  verifyDm: async (proof) => ({ ...proof, active: false }),
  ports: {
    selectModel: ports.routePort(
      async () => ({
        vision: false,
        current: async () => true,
        candidates: ["chat", "small"].map((tier) => ({
          model: ref(tier),
          tier,
          main: tier === "chat",
          access: true,
          outbound: true,
          capabilities: ["text"],
          purposes: ["chat"],
          paths: ["conversation"],
        })),
        grader: {
          kind: "localFree",
          model: ref("grader"),
          reserve: async () => ref("grade"),
          grade: async (data) => {
            expect(Object.keys(data).sort()).toEqual(["capability", "tiers"]);
            return "chat";
          },
        },
      }),
      async (_ctx, o) => {
        observed = o;
      },
    ),
    readSkill: ports.skillPort(async () => undefined),
    fitWindow: ports.windowPort(async (model) => {
      const version = { model, revision: "1", authEpoch: "1", cursor: "6" };
      return {
        version,
        total: 32000,
        recent: 1,
        current: async () => version,
        allowed: () => true,
        measure: (layers) => ({
          tokens: JSON.stringify(layers).length,
          currency: "CNY",
          costMicros: "0",
          slots: 0,
          steps: 1,
          calls: 1,
          elapsedMs: 1,
        }),
        summarize: async () => {
          throw Error("unexpected compression");
        },
        commit: async () => false,
      };
    }),
    buildStepRequest: async (layers, names) => buildRegisteredStep(layers, names, new Map()),
    verifyOutbound: async () => ctx.permission,
  },
  resolve: async (scope) => ({
    ctx: scope.directModel ? { ...ctx, selectedModel: ref("chat") } : ctx,
    tx: {} as StageATx,
    required: [],
    model: async (m) => ({ id: m.id, provider: "test" }),
    toolSkill: async () => {
      throw Error("no skill");
    },
    assemble: async (request) => {
      const visible = await routingDialogue(currentDb, "org", scope, request);
      const fragment = (body: string) => ({ source: "conversation", trust: "untrusted", body });
      return {
        layers: StepLayersSchema.parse([
          "platform",
          "identity",
          null,
          { goal: "chat", constraints: [], procedure: "", evidence: [] },
          [],
          [],
          recentDialogue(visible.history, scope.messageRef).map((h) => ({
            role: h.role,
            fragments: [fragment(h.content)],
          })),
          [fragment(request.prompt)],
        ]),
        toolNames: [],
        reserveOut: 1000,
      };
    },
    encode: ({ layers }, step) => ({
      ...step,
      history: layers[6].map((h) => ({
        role: h.role === "assistant" ? "assistant" : "user",
        content: h.fragments.map((f) => f.body).join(""),
      })),
      prompt: layers[7][0]!.body,
      tools: [],
    }),
    reserve: async () => ref("hold"),
  }),
});

vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "org",
  taskRoleStandards: async () => ({}),
  taskSkillContext: async () => ({
    roles: [{ id: "ROLE-001", name: "私人助理", duties: "协助用户" }],
    tools: ["message_bot"],
    skills: [],
  }),
  pinnedTaskRole: async () => null,
  executionTaskRoles: async () => [
    { id: "ROLE-001", name: "私人助理", key: "personal-main", duties: "协助用户" },
  ],
  bindTaskRole: async () => {},
  loadTorchRoleSkills: async () => ({ required: [], available: [], privateRoles: "私人助理" }),
}));
vi.mock("./turn-routing.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./turn-routing.js")>()),
  authorizedModel: async () => true,
}));

const consult = {
  mode: "COLLABORATION",
  requestKind: "consult",
  contactId: "peer",
  contactText: "能帮忙吗？",
  confidence: 0.78,
} as const;
const clarify = { mode: "CLARIFY", question: "要试什么？", confidence: 0.45 } as const;
const first = "就这段话生成 Word 发给我";
const answer = "我目前无法发送 Word 附件，可以整理可复制的正文。";
async function turn(
  message: string,
  proposal: Partial<Proposal>,
  history: AgentRunRequest["history"] = [],
  directModel = false,
  scripted = false,
) {
  const calls: AgentRunRequest[] = [];
  const dispatch = vi.fn(async () => ({ ok: true }));
  steps.length = 0;
  observed = undefined as Observation | undefined;
  const send = vi.fn(async () => {
    steps.push("consult");
    return { ok: true };
  });
  const directory = [
    { id: "me", name: "主助手", main: true, self: true },
    { id: "peer", name: "项目经理助手", main: false, self: false },
  ];
  const deps = {
    prisma: {
      $queryRaw: async (parts: TemplateStringsArray) =>
        parts.join("").includes("debug_capture_id")
          ? []
          : parts.join("").includes("own_workbench_topic_archive")
            ? [
                { id: "5", seq: 5 },
                { id: "6", seq: 6, adjacent: true },
                { id: "visible", seq: 1 },
                { id: "other", seq: 2 },
              ]
            : directory,
    },
    runtime: {
      describe: () => ({ capabilities: { scripted } }),
      run: async function* (r: AgentRunRequest) {
        calls.push(r);
        yield {
          type: "done",
          text: r.runId.includes("/tier")
            ? JSON.stringify({ intent: "个人请求", reason: "判断", ...proposal })
            : answer,
        };
      },
    },
  } as unknown as Deps;
  const request: AgentRunRequest = {
    threadId: "thread",
    botId: "me",
    runId: "run",
    instructions: "人设",
    model: { provider: "test", id: "chat" },
    history,
    prompt: message,
    tools: [{ name: "message_bot", description: "send", inputSchema: {} }],
    executeTool: dispatch,
  };
  const scope = {
    trigger: "user",
    userId: "u",
    spaceId: "home",
    botId: "me",
    taskId: "task",
    messageRef: "current",
    allowHandoff: true,
    consult: send,
    directModel,
  };
  currentDb = deps.prisma;
  const result = [];
  for await (const event of runTorchlingTurn(deps, scope, request, message, {})) result.push(event);
  return { calls, send, dispatch, result, route: observed, steps: [...steps] };
}
it("13:36 keeps the Word request local and takes the next question into the answer model with only retained dialogue", async () => {
  const one = await turn(first, consult);
  expect(one.send).not.toHaveBeenCalled();
  expect(one.route).toMatchObject({ level: 2, calls: 1, rule: "tier" });
  expect(one.calls.map((r) => r.runId)).toEqual(["run"]);
  expect(one.calls[0]?.prompt).toBe(first);
  expect(one.calls[0]?.tools).toEqual([]);
  expect(one.result.at(-1)).toMatchObject({ text: answer });
  const row = (id: string, role: string, text: string) => ({
    id,
    role,
    blocks: [{ kind: "text", text }],
    seq: Number(id),
    createdAt: new Date(),
    replyToMessageId: null,
    toolHistory: null,
  });
  const history: AgentRunRequest["history"] = assembleTopics(
    [
      row("6", "bot", answer),
      row("5", "user", first),
      row("4", "bot", "归档答案"),
      row("3", "user", "归档问题"),
      row("2", "bot", "软排除答案"),
      row("1", "user", "软排除问题"),
    ],
    new Set(["1", "2", "3", "4"]),
  )
    .reverse()
    .map((m) => ({
      id: m.id,
      role: m.role === "bot" ? "assistant" : "user",
      content: m.blocks[0]!.text,
    }));
  history.unshift(
    { role: "user", content: "压缩摘要" },
    { role: "user", content: "归档视图屏蔽", id: "archived" },
  );
  history.push({ role: "user", content: "召回记忆" });
  const two = await turn("那你试试？", clarify, history);
  expect(two.calls.map((r) => r.runId)).toEqual(["run"]);
  expect(two.calls[0]?.history).toEqual([
    { role: "user", content: first },
    { role: "assistant", content: answer },
  ]);
  expect(JSON.stringify(two.calls[0])).not.toMatch(/归档|软排除|压缩摘要|召回记忆/);
  expect(two.calls[0]?.prompt).toBe("那你试试？");
  expect(two.route).toMatchObject({ level: 2, calls: 1 });
  expect(two.send).not.toHaveBeenCalled();
});
it.each(["那你试试？", "试试", "继续", "好的", "可以", "按你说的来"])(
  "passes %s to the answer model",
  async (text) => {
    const { calls } = await turn(text, clarify);
    expect(calls.at(-1)?.runId).toBe("run");
  },
);
it("allows first-turn clarification and explicit consultation, never automatic delegation with a manual model", async () => {
  expect((await turn("那个", clarify)).calls).toHaveLength(1);
  expect((await turn("请问问项目经理助手进度", consult)).send).toHaveBeenCalledWith(
    "peer",
    "请问问项目经理助手进度",
  );
  const manual = await turn("生成一段文案", {}, [], true);
  expect(manual.route).toMatchObject({ rule: "manual", calls: 0 });
  expect(manual.send).not.toHaveBeenCalled();
  expect(manual.calls.map((r) => r.runId)).toEqual(["run"]);
});
it("suppresses invented handoffs and clarifies a low confidence reference with the reply model", async () => {
  for (const message of ["整理这段文案", "请介绍项目经理助手的职责", "生成 Word 发给我"]) {
    const { calls, send } = await turn(message, {
      ...consult,
      mode: "HANDOFF",
      requestKind: "delegate",
    });
    expect(calls.at(-1)?.runId).toBe("run");
    expect(send).not.toHaveBeenCalled();
  }
  const { calls } = await turn(
    "还是第二个",
    { ...clarify, mode: "DIRECT", requestKind: "answer" },
    [{ id: "6", role: "assistant", content: "方案一、方案二" }],
  );
  expect(calls.at(-1)?.runId).toBe("run");
});
it("limits text and rejects a different or disallowed peer", () => {
  const history = recentDialogue(
    Array.from({ length: 9 }, (_, i) => ({
      id: String(i),
      role: "user",
      content: String(i).repeat(4000),
    })),
    "8",
  );
  expect(history).toHaveLength(4);
  expect(history.at(-1)?.content).toHaveLength(700);
  expect(history[0]?.content.startsWith("4")).toBe(true);
  const peers = [{ id: "peer", name: "设计助手", main: false }];
  expect(askedForPeer("不要问设计助手，自己回答", peers, "peer")).toBe(false);
  expect(askedForPeer("咨询设计助手", peers, "wrong")).toBe(false);
  expect(askedForPeer("请整理设计助手的介绍", peers, "peer")).toBe(false);
  expect(askedForPeer("请问设计助手是什么？", peers, "peer")).toBe(false);
  expect(askedForPeer("请教设计助手配色问题", peers, "peer")).toBe(true);
  const translator = [{ id: "peer", name: "翻译助手", main: false }];
  expect(askedForPeer("请问问翻译助手进度", translator, "peer")).toBe(true);
  expect(askedForPeer("请翻译：问问翻译助手进度", translator, "peer")).toBe(false);
});

const excerpts: Record<string, string> = {
  visible: "VALID58",
  other: "OTHER58",
  excluded: "SOFT58",
  archived: "ARCH58",
  missing: "MISSING58",
  outside: "OUTSIDE58",
};
function quoted(ids: string[]) {
  const replyQuotes = ids.map((messageId) => ({
    messageId,
    quote: excerpts[messageId]!,
    comment: "note-" + messageId,
  }));
  return messageToAgentHistoryText({
    id: "5",
    threadId: "thread",
    role: "user",
    blocks: [{ kind: "text", text: "请总结。" }],
    replyQuotes,
    replyToMessageId: ids[0],
    replyQuote: replyQuotes[0]!.quote,
    replyTo: {
      id: ids[0]!,
      threadId: "thread",
      role: "user",
      blocks: [{ kind: "text", text: replyQuotes[0]!.quote }],
    },
  });
}
it.each([
  ["second-soft", ["visible", "excluded"]],
  ["second-archive", ["visible", "archived"]],
  ["multi", ["visible", "excluded", "archived"]],
  ["third-soft", ["visible", "other", "excluded"]],
  ["third-archive", ["visible", "other", "archived"]],
  ["first-archive", ["archived", "visible"]],
  ["invalid-first", ["missing", "outside", "visible"]],
] as const)("F01 %s filters every passage in the actual answer request", async (_label, ids) => {
  const history: AgentRunRequest["history"] = [
    { role: "user", content: "SOFT58 无 ID 摘要" },
    { role: "user", id: "5", content: quoted([...ids]) },
    { role: "assistant", id: "6", content: "我可以先整理正文。" },
  ];
  const { calls } = await turn("那你试试？", { ...clarify, role: "missing-role" }, history);
  expect(calls.map((r) => r.runId)).toEqual(["run"]);
  for (const req of calls) {
    const wire = JSON.stringify(req);
    expect(wire).not.toMatch(
      /SOFT58|ARCH58|MISSING58|OUTSIDE58|note-(?:excluded|archived|missing|outside)|"(?:excluded|archived|outside)"/u,
    );
    expect(req.tools).toEqual([]);
    expect(req.history.map((h) => h.content).join(" ")).toContain("请总结。");
    expect(wire).toContain("VALID58");
    expect(wire).toContain("我可以先整理正文。");
    if (ids.some((id) => id === "other")) expect(wire).toContain("OTHER58");
  }
});
const localRequests = [
  "把“问问项目经理助手进度”翻译成英文。",
  "帮我润色这句话：问问项目经理助手进度。",
  "我没让项目经理助手处理，请你自己总结。",
  "不要问项目经理助手，自己回答",
  "请改写下面这段：联系项目经理助手核对进度。",
  "给这段话做摘要：请项目经理助手协作。",
  "把问问项目经理助手进度翻译成英文。",
  "请把问问项目经理助手进度翻译成英文。",
  "请帮我润色这句话问问项目经理助手进度。",
  "请翻译：问问项目经理助手进度。",
  "这段话只要你自己处理。不要转给项目经理助手。",
  "不要转给项目经理助手，请你自己处理。",
  "我没有让项目经理助手处理。",
  "照原文转述：请咨询项目经理助手。",
  "请你自己总结，不用找其他助手。",
  "问问项目经理助手进度。这句话翻译成英文。",
  "问问项目经理助手进度？不要转包。",
  "问问项目经理助手进度？不，别交由其他助手处理。",
];
it.each(localRequests)("F02 local answer only for %s", async (message) => {
  const { calls, send, dispatch, route, steps } = await turn(message, {
    ...consult,
    contactText: "进度如何？",
  });
  expect(send).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  expect(calls.map((r) => r.runId)).toEqual(["run"]);
  expect(route).toMatchObject({ level: 2, calls: 1 });
  expect(steps).toEqual([]);
  expect(calls[0]?.tools.map((t) => t.name)).not.toContain("message_bot");
});
it("F02 rechecks authorization on repeated contact and cannot replay a previous consent into a local request", async () => {
  const ok = await turn("问问项目经理助手进度", consult);
  expect(ok.send).toHaveBeenCalledTimes(1);
  expect(ok.dispatch).not.toHaveBeenCalled();
  expect(ok.steps).toEqual(["authorize", "review:pass", "confirm", "reserve", "consult"]);
  permitted = false;
  try {
    await expect(turn("问问项目经理助手进度", consult)).rejects.toThrow("授权");
    expect(steps).toEqual(["authorize"]);
    for (const message of localRequests.slice(0, 3)) {
      const { calls, send, dispatch } = await turn(message, consult);
      expect(send).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      expect(calls.map((c) => c.runId)).toEqual(["run"]);
    }
  } finally {
    permitted = true;
  }
});
it("F02 manual and scripted turns cannot use message_bot for embedded requests", async () => {
  for (const message of localRequests.slice(0, 3)) {
    for (const manual of [true, false]) {
      const { calls, send, dispatch } = await turn(message, consult, [], manual, !manual);
      expect(calls.map((c) => c.runId)).toEqual(["run"]);
      expect(calls[0]?.tools.map((t) => t.name)).not.toContain("message_bot");
      await calls[0]?.executeTool?.("message_bot", {}, "probe");
      expect(send).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
    }
  }
});

it.each([
  "能不能问问项目经理助手进度？",
  "请问问“项目经理助手”翻译进度。",
  "让项目经理助手把这段话翻译成英文。",
  "请和项目经理助手协作，总结本周进度。",
  "先润色文案，再问问项目经理助手进度。",
])("F02 retains explicit cooperation: %s", async (message) => {
  const { calls, send, dispatch } = await turn(message, consult);
  expect(calls).toHaveLength(0);
  expect(steps).toEqual(["authorize", "review:pass", "confirm", "reserve", "consult"]);
  expect(send).toHaveBeenCalledExactlyOnceWith("peer", message);
  expect(dispatch).not.toHaveBeenCalled();
});
it("F01 drops malformed envelopes before truncation and omits quoted-only rows without an approved origin", async () => {
  const history: AgentRunRequest["history"] = [
    {
      role: "user",
      id: "5",
      content: quoted(["visible", "excluded"]).replace(
        '"messageId":"excluded"',
        '"unknown":"excluded"',
      ),
    },
    { role: "user", id: "5", content: quoted(["archived"]).replace("请总结。", "") },
    {
      role: "user",
      id: "5",
      content: quoted(["visible", "archived"]).replace("VALID58", "x".repeat(1400)),
    },
    { role: "assistant", id: "6", content: "可见答复" },
  ];
  const { calls } = await turn("继续", clarify, history);
  expect(calls[0]?.history).toHaveLength(2);
  expect(calls[0]?.history[0]?.content).toHaveLength(700);
  expect(JSON.stringify(calls[0])).not.toMatch(/SOFT58|ARCH58|excluded|archived/u);
});
