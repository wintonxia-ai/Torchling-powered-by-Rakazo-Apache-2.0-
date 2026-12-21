import type { AdapterContext, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { authorPrivateSkill, selectPrivateSkill } from "./author-skill.js";

async function createWith(outputs: Array<string | Error>, attempts: string[] = []) {
  const guideRead = vi.fn();
  const save = vi.fn(async (name: string) =>
    name === "skill_read" ? { content: "写明输入与检查方法" } : { ok: true, name: "quote-review" },
  );
  const runtime = {
    async *run(request: AgentRunRequest) {
      attempts.push(request.runId);
      const output = outputs[attempts.length - 1];
      if (output instanceof Error) throw output;
      if (output === undefined) return;
      yield { type: "done", text: output };
    },
  } as unknown as AgentRuntime;
  const request = {
    runId: "turn",
    tools: [{ name: "skill_read" }, { name: "skill_create" }],
    executeTool: save,
  } as unknown as AgentRunRequest;
  const message = await authorPrivateSkill(
    {} as PrismaClient,
    runtime,
    "org",
    { userId: "u", spaceId: "s", botId: "b" },
    request,
    {} as Partial<AdapterContext>,
    "create",
    "创建报价复核技能",
    "研究分析师",
    { remember: vi.fn(), guideRead },
  );
  expect(guideRead).toHaveBeenCalledWith(expect.stringMatching(/^[a-f0-9]{64}$/));
  return {
    message,
    attempts,
    writes: save.mock.calls.filter(([name]) => name === "skill_create").length,
  };
}

describe("private training follow-ups", () => {
  const owned = [
    { id: "1", name: "报价" },
    { id: "2", name: "报价复核" },
    { id: "3", name: "运费" },
  ];
  it("resolves a verified previous target only while still owned", () => {
    expect(selectPrivateSkill(owned, "把刚才这个技能再完善一下", "2")?.id).toBe("2");
    expect(selectPrivateSkill(owned, "刚才练习怎么样", "revoked")).toBeUndefined();
    expect(selectPrivateSkill([owned[0]!], "更新技能「不存在」")).toBeUndefined();
  });
  it("prefers an explicit exact name, refuses conflicts and unknown targets", () => {
    expect(selectPrivateSkill(owned, "修改技能「报价复核」", "3")?.id).toBe("2");
    expect(selectPrivateSkill(owned, "修改技能「报价复核加急」", "3")).toBeUndefined();
    expect(selectPrivateSkill(owned, "修改报价和运费", "3")).toBeUndefined();
  });
  async function follow(
    action: "practice" | "inspect",
    outputs: string[],
    role = "private/ROLE-003",
  ) {
    const db = {
      $queryRaw: async () => owned.map((t) => ({ ...t, roles: ["private/ROLE-003"] })),
      $executeRaw: vi.fn(),
    } as unknown as PrismaClient;
    const calls: Record<string, unknown>[] = [];
    const request = {
      runId: "r",
      threadId: "t",
      tools: [{ name: "skill_read" }, { name: "skill_update" }],
      executeTool: async (name: string, args: Record<string, unknown>) => {
        if (name === "skill_read")
          return {
            content: "新正文",
            latestPractice: [
              { version: "old", state: "ready", output: "实际数据", expected: "只报【异常】" },
            ],
          };
        calls.push(args);
        return { ok: true, id: "3", name: "运费", practiceId: "trial" };
      },
    } as unknown as AgentRunRequest;
    const runtime = {
      async *run() {
        yield { type: "done", text: outputs.shift() };
      },
    } as unknown as AgentRuntime;
    const reply = await authorPrivateSkill(
      db,
      runtime,
      "o",
      { userId: "u", spaceId: "s", botId: "b" },
      request,
      {},
      action,
      "用刚才的技能试练，样例负3公斤，预期只报异常。",
      "",
      { remember: vi.fn(), guideRead: vi.fn() },
      "3",
      role,
    );
    return { reply, calls };
  }
  it("submits only verbatim practice fields without rewriting the body", async () => {
    const sample = JSON.stringify({ practice: { input: "负3公斤", expected: "只报异常" } });
    const { calls } = await follow("practice", [
      sample.replace("只报异常", "自行增加条件"),
      sample,
    ]);
    expect(calls).toEqual([{ skillId: "3", practiceInput: "负3公斤", expectedOutput: "只报异常" }]);
    expect((await follow("practice", ['{"practice":null}'])).calls).toHaveLength(0);
  });
  it("does not enqueue practice for a different assignment", async () => {
    const { reply, calls } = await follow("practice", [], "private/ROLE-002");
    expect(reply).toContain("未绑定本次执行岗位");
    expect(calls).toHaveLength(0);
  });
  it("identifies old outputs and never writes on inspection", async () => {
    const { reply, calls } = await follow("inspect", []);
    expect(reply).toContain("旧版本");
    expect(reply).toContain("与指定输出不一致");
    expect(reply).toContain("实际数据");
    expect(calls).toHaveLength(0);
  });
});

describe("private skill draft repair", () => {
  it("does not retry provider failures even during repair", async () => {
    const failure = new Error("provider unavailable");
    const attempts: string[] = [];
    await expect(createWith([failure], attempts)).rejects.toBe(failure);
    expect(attempts).toEqual(["turn"]);
    const repair: string[] = [];
    await expect(createWith(["{}", failure], repair)).rejects.toBe(failure);
    expect(repair).toEqual(["turn", "turn/skill-draft-retry"]);
  });
  it("does not retry or write after an incomplete stream", async () => {
    const result = await createWith([]);
    expect(result.attempts).toEqual(["turn"]);
    expect(result.writes).toBe(0);
    expect(result.message).toContain("中断");
  });
  it("repairs malformed model output and saves the validated draft once", async () => {
    const draft = JSON.stringify({
      name: "quote-review",
      description: "检查报价",
      body: "先核对单位",
      practice: null,
    });
    const result = await createWith(["invalid json", draft]);
    expect(result.attempts).toEqual(["turn", "turn/skill-draft-retry"]);
    expect(result.writes).toBe(1);
    expect(result.message).toContain("已创建");
  });
  it("does not create a skill if both attempts fail validation", async () => {
    const result = await createWith(["{}", "{}"]);
    expect(result.attempts).toHaveLength(2);
    expect(result.writes).toBe(0);
    expect(result.message).toContain("没有保存");
  });
});
