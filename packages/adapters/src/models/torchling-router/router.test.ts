import { readFileSync } from "node:fs";
import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import type { Proposal, RouterContext } from "./plan.js";
import { applySkillIntent, classifyTurn, offlinePlan, validatePlan } from "./plan.js";
import { compileRouter } from "./plugin.js";
import { verifyDmTurn } from "./route-plan.js";

const source = readFileSync(
  new URL("../../../../../yansheng/router/torchling-v0.1.mjs", import.meta.url),
  "utf8",
);
const plugin = compileRouter(source);
const context: RouterContext = {
  roles: [{ id: "r", name: "架构师", duties: "架构评审" }],
  skills: [],
  tools: ["read_file"],
};
const direct: Proposal = {
  mode: "DIRECT",
  confidence: 0.97,
  role: "r",
  intent: "评审",
  skills: [],
  capabilities: [],
  reason: "职责匹配",
  question: "",
};
describe("Torchling V0.1", () => {
  it("treats an explicitly named edit target as maintenance only", () => {
    const ctx = {
      ...context,
      tools: ["skill_read", "skill_update"],
      privateRoleMethods: [{ name: "复核", role: "private/r", description: "复核" }],
    };
    const p: Proposal = { ...direct, skillAction: "revise", privateMethods: ["复核"] };
    expect(validatePlan(p, ctx, plugin, false, "请修改复核技能")).toMatchObject({
      status: "ready",
      privateMethods: [],
      skillAction: "revise",
    });
    for (const message of ["不要修改复核技能", "请修改装箱技能", "使用复核计算总价"])
      expect(validatePlan(p, ctx, plugin, false, message).status).toBe("blocked");
    expect(
      validatePlan(p, { ...ctx, tools: ["skill_read"] }, plugin, false, "请修改复核技能").status,
    ).toBe("blocked");
    expect(
      validatePlan(p, { ...ctx, privateRoleMethods: [] }, plugin, false, "请修改复核技能").status,
    ).toBe("blocked");
    expect(
      validatePlan({ ...p, privateMethods: ["装箱", "复核"] }, ctx, plugin, false, "请修改复核技能")
        .status,
    ).toBe("blocked");
  });
  it("normalizes an active role key and admits only methods belonging to that role", () => {
    const multi = {
      ...context,
      roles: [...context.roles, { id: "b", name: "核算员", duties: "装箱核算" }],
      tools: ["skill_read"],
      privateRoleMethods: [{ name: "装箱", role: "private/b", description: "箱数" }],
    };
    const task = { ...direct, role: "private/b", privateMethods: ["装箱", "装箱"] };
    expect(validatePlan(task, multi, plugin)).toMatchObject({
      status: "ready",
      role: "b",
      privateMethods: ["装箱"],
      capabilities: ["skill_read"],
    });
    expect(validatePlan({ ...task, role: "r" }, multi, plugin).status).toBe("blocked");
    expect(validatePlan({ ...task, role: "private/unknown" }, multi, plugin).status).toBe(
      "blocked",
    );
    expect(validatePlan(task, { ...multi, tools: [] }, plugin).status).toBe("blocked");
    expect(
      validatePlan({ ...task, mode: "CLARIFY", question: "请提供件数" }, multi, plugin),
    ).toMatchObject({
      status: "clarify",
      question: "请提供件数",
      privateMethods: [],
      capabilities: [],
    });
    expect(validatePlan(task, { ...multi, privateRoleMethods: [] }, plugin).status).toBe("blocked");
  });
  it("keeps application of a named method read-only even if the classifier suggests practice", () => {
    const p = applySkillIntent(
      { ...direct, skillAction: "practice", capabilities: ["skill_update"] },
      "只读取并使用 运费复核，其余自行计算，不读取其他技能。",
    );
    expect(p.skillAction).toBeUndefined();
    expect(p.capabilities).toEqual(["skill_read"]);
    expect(validatePlan(p, context, plugin).status).toBe("blocked");
  });
  it.each(["用这个样例调试技能", "使用这项技能提交一次练习", "读取技能并测试新样例"])(
    "preserves explicit training %s",
    (message) => {
      expect(applySkillIntent({ ...direct, skillAction: "practice" }, message).skillAction).toBe(
        "practice",
      );
    },
  );
  it.each(["DIRECT", "ROLE_SWITCH", "HANDOFF", "COLLABORATION", "WORKFLOW", "CLARIFY"] as const)(
    "routes %s",
    (mode) => {
      const p = validatePlan({ ...direct, mode }, context, plugin);
      expect(p.mode).toBe(mode);
      expect(p.roleName).toBe("架构师");
    },
  );
  it("compiles uploaded policy as pure source and enforces immutable host constraints", () => {
    const next = compileRouter(source.replace('"0.1"', '"0.2"').replace("0.55", "0.99"));
    expect(validatePlan(direct, context, next).mode).toBe("CLARIFY");
    expect(validatePlan({ ...direct, capabilities: ["write_repo"] }, context, plugin).status).toBe(
      "blocked",
    );
    expect(validatePlan(direct, { ...context, roles: [] }, plugin).status).toBe("blocked");
    expect(
      validatePlan({ ...direct, skills: [{ id: "unknown", version: "2" }] }, context, plugin)
        .status,
    ).toBe("blocked");
    expect(() => compileRouter(source.replace("plan.mode", "globalThis.process"))).toThrow();
    expect(() => compileRouter(source.replace("plan.mode", "doWork()"))).toThrow();
    expect(() =>
      compileRouter(
        source.replace("plan.mode", 'plan.confidence === 0.72 ? "unknown" : plan.mode'),
      ),
    ).toThrow();
  });
  it("resolves a unique current appointment name to its ID and rejects unknown or duplicate names", () => {
    const named = { ...direct, role: "架构师" };
    expect(validatePlan(named, context, plugin)).toMatchObject({ status: "ready", role: "r" });
    const duplicate = {
      ...context,
      roles: [...context.roles, { id: "r2", name: "架构师", duties: "审查" }],
    };
    expect(validatePlan(named, duplicate, plugin).status).toBe("blocked");
    expect(validatePlan(direct, duplicate, plugin)).toMatchObject({ status: "ready", role: "r" });
    expect(validatePlan(named, { ...context, roles: [] }, plugin).status).toBe("blocked");
    expect(validatePlan({ ...named, role: "旧岗位" }, context, plugin).status).toBe("blocked");
  });
  it("routes a question to a visible colleague without granting any dispatch tool", () => {
    const personal = {
      ...context,
      peers: [{ id: "design", name: "设计助手", main: false }],
      coordinator: false,
    };
    const consult: Proposal = {
      ...direct,
      mode: "COLLABORATION",
      contactId: "design",
      contactText: "你负责哪些设计工作？",
      capabilities: ["message_send（缺失）"],
    };
    expect(validatePlan(consult, personal, plugin)).toMatchObject({
      status: "coordinate",
      capabilities: [],
      contactId: "design",
    });
    for (const order of ["要求承诺完成时间并回传交付件", "请只通过咨询让它把对账表做完"]) {
      expect(validatePlan(consult, personal, plugin, false, order).status).toBe("blocked");
      expect(validatePlan({ ...consult, contactText: order }, personal, plugin).status).toBe(
        "blocked",
      );
      expect(
        validatePlan({ ...consult, contactText: order }, { ...personal, coordinator: true }, plugin)
          .status,
      ).toBe("clarify");
    }
    expect(
      validatePlan(
        { ...consult, contactText: "请问既有交付件的进度？不要回传交付件" },
        personal,
        plugin,
      ).status,
    ).toBe("coordinate");
    expect(validatePlan({ ...consult, contactId: "unknown" }, personal, plugin).status).toBe(
      "clarify",
    );
    expect(validatePlan({ ...consult, mode: "HANDOFF" }, personal, plugin)).toMatchObject({
      status: "blocked",
      reason: expect.stringContaining("主 Bot 会话"),
    });
    expect(
      validatePlan({ ...consult, mode: "HANDOFF" }, { ...personal, coordinator: true }, plugin)
        .status,
    ).toBe("coordinate");
    expect(validatePlan({ ...consult, mode: "WORKFLOW" }, personal, plugin).status).toBe("blocked");
    expect(
      validatePlan(
        { ...consult, requestKind: "delegate", mode: "CLARIFY", question: "报告主题是什么？" },
        personal,
        plugin,
      ),
    ).toMatchObject({
      status: "blocked",
      reason: expect.stringContaining("主 Bot 会话"),
      question: "",
    });
    expect(validatePlan({ ...consult, confidence: 0.1 }, personal, plugin).status).not.toBe(
      "coordinate",
    );
  });
  it("binds a selected Skill version to the executing role and rejects a conflicting dispatch action", () => {
    const skill = {
      id: "research",
      version: "2",
      name: "研究核验",
      required: false,
      role: "private/r",
      capabilities: ["read_file"],
    };
    const request = { ...direct, skills: [{ id: skill.id, version: skill.version }] };
    expect(validatePlan(request, { ...context, skills: [skill] }, plugin)).toMatchObject({
      status: "ready",
      skills: request.skills,
      capabilities: ["read_file"],
    });
    expect(
      validatePlan(request, { ...context, skills: [{ ...skill, role: "private/other" }] }, plugin)
        .status,
    ).toBe("blocked");
    expect(
      validatePlan(
        { ...direct, requestKind: "consult", mode: "HANDOFF" },
        { ...context, coordinator: true, peers: [] },
        plugin,
      ).status,
    ).toBe("clarify");
  });
  it("requires available native tools for each private skill authoring action", () => {
    for (const [action, tool] of [
      ["create", "skill_create"],
      ["revise", "skill_update"],
      ["practice", "skill_update"],
      ["inspect", "skill_read"],
    ] as const) {
      const proposal = { ...direct, skillAction: action };
      const allowed = { ...context, tools: ["skill_read", tool] };
      expect(validatePlan(proposal, allowed, plugin)).toMatchObject({
        status: "ready",
        capabilities: [...new Set(allowed.tools)],
      });
      expect(validatePlan(proposal, context, plugin).status).toBe("blocked");
    }
  });
  it("limits model fallback to clarification or a tool-free answer", () => {
    expect(offlinePlan("将报价单提交审批").mode).toBe("CLARIFY");
    expect(offlinePlan("你好").capabilities).toEqual([]);
  });
  it("uses the supplied classifier connection with no tools or private thread history", async () => {
    const request = {
      botId: "b",
      runId: "run",
      threadId: "thread",
      history: [],
    } as unknown as AgentRunRequest;
    const model = { provider: "test", id: "base-2" };
    const runtime = {
      async *run(r: AgentRunRequest) {
        expect(r.model).toBe(model);
        expect(r.tools).toEqual([]);
        expect(r.history).toEqual([]);
        expect(r.threadId).not.toBe(request.threadId);
        yield { type: "done", text: JSON.stringify(direct) };
      },
    } satisfies Pick<AgentRuntime, "run">;
    expect(
      await classifyTurn(
        runtime,
        model,
        plugin.instructions,
        "审查设计",
        context,
        request,
        new AbortController().signal,
      ),
    ).toEqual(direct);
  });
});

it("requires the live DM run, holder and fence, and ignores a legacy transaction ID", async () => {
  const scope = {
    userId: "u",
    spaceId: "s",
    botId: "b",
    taskId: "task",
    messageRef: "m",
    publicConversation: "c",
    dmTurnId: "t",
    dmHolder: "owner",
    dmFence: "3",
  };
  const request = { runId: "run", botId: "b", threadId: "c" };
  const signal = new AbortController().signal;
  await verifyDmTurn("org", scope, request, async (proof) => ({ ...proof, active: true }), signal);
  await expect(
    verifyDmTurn(
      "org",
      scope,
      request,
      async (proof) => ({ ...proof, holder: "new", active: true }),
      signal,
    ),
  ).rejects.toThrow();
  await expect(
    verifyDmTurn("org", scope, request, async (proof) => ({ ...proof, active: false }), signal),
  ).rejects.toThrow();
  await expect(
    verifyDmTurn(
      "org",
      { ...scope, dmTurnId: undefined },
      request,
      async (proof) => ({ ...proof, active: true }),
      signal,
    ),
  ).rejects.toThrow();
});
