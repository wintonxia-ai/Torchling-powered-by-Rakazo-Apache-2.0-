import type { StepLayers } from "@rakazo/contracts/stage-a";
import { createFailClosedStageAPorts } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { expect, it } from "vitest";
import { planSteps } from "./planner.js";
import { createSchedulePorts } from "./ports.js";
import { ample, ctx, levels5, state, work } from "./samples.js";
import { buildStepRequest, checkModelData } from "./step-request.js";

it("rejects credentials in nested model data while allowing ordinary compliance terms", () => {
  expect(() => checkModelData("商业秘密、密码与密钥应保密", null)).not.toThrow();
  for (const text of [
    "sk-" + "x".repeat(24),
    "AKIA" + "X".repeat(16),
    "-----BEGIN " + "PRIVATE KEY-----",
    "Bearer " + "x".repeat(16),
  ]) {
    expect(() => checkModelData({ arguments: JSON.stringify({ text }) }, null)).toThrow(
      "Internal content in model data",
    );
  }
});

it.each(["主 Bot", "Worker", "工具后", "重试", "压缩后"])(
  "RT-01 %s bytes and tools invariant",
  (kind) => {
    const template = kind === "工具后" ? ex.step : ex.initial;
    const visible = new Set<string>();
    const versions = new Set<string>();
    for (const d of levels5) {
      const s = planSteps(
        ctx,
        { exploration: d, focus: d, action: d, verification: d, caution: d, collaboration: d },
        [work("must")],
        ample,
        state,
      );
      versions.add(JSON.stringify(s));
      const request = buildStepRequest(template.layers, template.tools);
      expect(request).toEqual(template);
      expect(request.layers[2]).not.toBe(template.layers[2]);
      expect(request.tools[0]?.inputSchema).not.toBe(template.tools[0]?.inputSchema);
      const bytes = JSON.stringify(request);
      expect(bytes.match(/核对样本/g)).toHaveLength(1);
      expect(bytes.match(/复核员/g)).toHaveLength(1);
      expect(bytes).not.toMatch(
        /personality|preset|六维|规范全文|纲领全文|审慎|协作性|snapshot|日常均衡/i,
      );
      visible.add(bytes);
    }
    expect(visible.size).toBe(1);
    expect(versions.size).toBe(5);
  },
);
it.each([
  "严谨复核",
  "更谨慎",
  "审慎性 75",
  "规范全文",
  "组织纲领全文",
  JSON.stringify(ex.snapshot),
  JSON.stringify(ex.before.position?.six),
])("RT-01 rejects hidden content %#", (body) => {
  const input = structuredClone(ex.initial.layers);
  const fragment = { body, trust: "untrusted" as const, source: "file" as const };
  expect(() => buildStepRequest({ ...input, length: 8 } as unknown as StepLayers, [])).toThrow();
  expect(() =>
    buildStepRequest(
      [input[0], input[1], input[2], input[3], input[4], [fragment], [], input[7]],
      [],
    ),
  ).toThrow();
  expect(() =>
    buildStepRequest(input, [{ name: "tool", description: body, inputSchema: {} }]),
  ).toThrow();
  expect(() =>
    buildStepRequest(input, [
      { name: "tool", description: "tool", inputSchema: { properties: { body } } },
    ]),
  ).toThrow();
});
it("RT-01 rejects missing, repeated, reordered and unclosed tool records", () => {
  const [platform, identity, position, task, skills, memory, history] = ex.step.layers;
  const [user, call, result] = history;
  if (!user || !call || !result) throw Error();
  for (const items of [
    [user, call],
    [call, result, user],
    [user, result, call],
    [user, call, result, result],
    [user, user, call, result],
  ]) {
    expect(() =>
      buildStepRequest([platform, identity, position, task, skills, memory, items, []], []),
    ).toThrow();
  }
});
it("ports require the registered description and current approved layers", async () => {
  const disabled = async (): Promise<never> => {
    throw Error("closed");
  };
  const ports = createSchedulePorts({
    ...createFailClosedStageAPorts(),
    catalogue: disabled,
    resolveProof: disabled,
    append: disabled,
    allowed: async (layers) => layers[0] === "platform",
    registry: new Map(ex.initial.tools.map((t) => [t.name, t])),
  });
  const signal = new AbortController().signal;
  expect(await ports.buildStepRequest(ex.initial.layers, ["fake"], signal)).toMatchObject({
    code: "A3_DENIED",
  });
  expect(await ports.buildStepRequest(ex.initial.layers, ["read"], signal)).toEqual(ex.initial);
});

const levelLeaks = [
  "审慎性为75",
  "协作性档位 100",
  "探索性设为 25",
  "专注性设成50",
  "行动性等级：0",
  "求证性值=97",
  "caution is 75",
  "collaboration level 100",
  "exploration set to 25",
  "focus: 50",
];
it.each([
  ...levelLeaks,
  "action is set to 0",
  "verification level = 0025",
  "CAUTION_LEVEL：７５",
  "探索性​设置为 23",
  "专注性的当前值是 50",
  "Runtime_Snapshot",
  "sixLevels",
  "personalityRevision",
  "人格快照",
  "极速出稿",
  "日常均衡",
  "严谨复核",
  "团队协同",
])("RT-01 both memory and a registered tool reject %s", async (body) => {
  const [p, i, pos, t, skills, , history, latest] = ex.initial.layers;
  const fragment = { source: "file" as const, trust: "untrusted" as const, body };
  const tool = { name: "read", description: body, inputSchema: {} };
  expect(() => buildStepRequest([p, i, pos, t, skills, [fragment], history, latest], [])).toThrow(
    "Internal content",
  );
  expect(() => buildStepRequest(ex.initial.layers, [tool])).toThrow("Internal content");
  const closed = async (): Promise<never> => {
    throw Error("closed");
  };
  const ports = createSchedulePorts({
    ...createFailClosedStageAPorts(),
    catalogue: closed,
    resolveProof: closed,
    append: closed,
    registry: new Map([["read", tool]]),
    allowed: async () => true,
  });
  expect(
    await ports.buildStepRequest(ex.initial.layers, ["read"], new AbortController().signal),
  ).toMatchObject({ code: "A3_DENIED" });
});
it("RT-01 checks all eight layers and nested tool schemas without banning ordinary action words", () => {
  const [p, i, pos, t, skills, m, h, last] = ex.initial.layers;
  if (!pos) throw Error();
  const body = "求证性档位为 83",
    f = { source: "file" as const, trust: "untrusted" as const, body };
  const inputs: StepLayers[] = [
    [body, i, pos, t, skills, m, h, last],
    [p, body, pos, t, skills, m, h, last],
    [p, i, [body, pos[1], pos[2], pos[3], pos[4], pos[5]], t, skills, m, h, last],
    [p, i, pos, { ...t, evidence: [f] }, skills, m, h, last],
    [p, i, pos, t, [{ source: "skill", trust: "approvedSkill", body }], m, h, last],
    [p, i, pos, t, skills, [f], h, last],
    [p, i, pos, t, skills, m, [{ role: "assistant", fragments: [f] }], last],
    [p, i, pos, t, skills, m, h, [f]],
  ];
  for (const layers of inputs)
    expect(() => buildStepRequest(layers, [])).toThrow("Internal content");
  const tool = {
    name: "read",
    description: "read transaction 25 and focus on the data",
    inputSchema: {},
  };
  expect(() => buildStepRequest(ex.initial.layers, [tool])).not.toThrow();
  expect(() =>
    buildStepRequest(ex.initial.layers, [
      { ...tool, inputSchema: { properties: { action: { description: body } } } },
    ]),
  ).toThrow("Internal content");
});

it("RT-01 Chinese and English dimension connectors reject digits in visible text and schema dictionaries", () => {
  const dimensions = [
    "探索性",
    "专注性",
    "行动性",
    "求证性",
    "审慎性",
    "协作性",
    "exploration",
    "focus",
    "action",
    "verification",
    "caution",
    "collaboration",
  ];
  const links = [
    "为",
    "调至",
    "调整至 ",
    "调整为",
    "调到",
    "改为",
    "改成",
    "设定",
    "设定为",
    "设置",
    "设置为",
    "配置",
    "配置为",
    "保持",
    "保持为",
    "拉到",
    "拉至",
    "定为",
    "是",
    "等于",
    "档",
    "级别",
    "分",
    " adjusted to ",
    " tuned to ",
    " score ",
    "，调整至：“",
    "设为",
    "设成",
    "档位 ",
    "等级",
    "值",
    ":",
    "：",
    "=",
    " is ",
    " set to ",
    " level ",
    " has been set to ",
  ];
  const [platform, identity, position, task, skills, , history, latest] = ex.initial.layers;
  for (const name of dimensions) {
    for (const link of links) {
      const body = `${name}${link}43`;
      const fragment = { source: "file" as const, trust: "untrusted" as const, body };
      expect(() =>
        buildStepRequest(
          [platform, identity, position, task, skills, [fragment], history, latest],
          [],
        ),
      ).toThrow();
      expect(() =>
        buildStepRequest(ex.initial.layers, [{ name: "read", description: body, inputSchema: {} }]),
      ).toThrow();
    }
    expect(() =>
      buildStepRequest(ex.initial.layers, [
        { name: "read", description: "read", inputSchema: { [name.toUpperCase()]: "75" } },
      ]),
    ).toThrow();
  }
});

it.each([
  ["memory", "审慎性调至75"],
  ["memory", "审慎性调整至 75"],
  ["registered tool", "审慎性调至75"],
  ["registered tool", "审慎性调整至 75"],
])("RT-01 Rev3 %s rejects %s", async (channel, body) => {
  const [p, i, pos, task, skills, memory, history, latest] = ex.initial.layers;
  const fragment = { source: "file" as const, trust: "untrusted" as const, body };
  const tool = { name: "read", description: channel === "memory" ? "read" : body, inputSchema: {} };
  const closed = async (): Promise<never> => {
    throw Error("closed");
  };
  const ports = createSchedulePorts({
    ...createFailClosedStageAPorts(),
    catalogue: closed,
    resolveProof: closed,
    append: closed,
    registry: new Map([["read", tool]]),
    allowed: async () => true,
  });
  const result = await ports.buildStepRequest(
    [p, i, pos, task, skills, channel === "memory" ? [fragment] : memory, history, latest],
    ["read"],
    new AbortController().signal,
  );
  expect("code" in result ? result.code : "accepted").toBe("A3_DENIED");
});
it.each([
  "审慎评估后确认2025年第75页共100条记录",
  "审慎性评估后确认2025年第75页共100条记录",
  "transaction 75 and refocus 25",
  "action 75ms",
  "focus 25items",
])("RT-01 passes unrelated numbers in memory and tools %s", (body) => {
  const [p, i, pos, task, skills, , history, latest] = ex.initial.layers;
  const fragment = { source: "file" as const, trust: "untrusted" as const, body };
  const tool = { name: "read", description: body, inputSchema: {} };
  const result = buildStepRequest([p, i, pos, task, skills, [fragment], history, latest], [tool]);
  expect(result.layers[5][0]?.body).toBe(body);
  expect(result.tools[0]?.description).toBe(body);
});

it.each([
  "browser_act action 0 requires ref",
  "action 0",
  "action 1 failed",
  "focus 1",
  "focus 2 items",
])("RT-01 allows legitimate bare English action/focus indices %s", (body) => {
  const [p, i, pos, task, skills, , history, latest] = ex.initial.layers;
  const fragment = { source: "file" as const, trust: "untrusted" as const, body };
  const tool = { name: "read", description: body, inputSchema: {} };
  const result = buildStepRequest([p, i, pos, task, skills, [fragment], history, latest], [tool]);
  expect(result.layers[5][0]?.body).toBe(body);
  expect(result.tools[0]?.description).toBe(body);
});

it.each([
  "action: 0",
  "action=0",
  "action is 0",
  "action level 0",
  "action is set to 0",
  "CAUTION_LEVEL：７５",
  "focus: 50",
  "collaboration level 100",
  "caution=75",
  "审慎性 75",
  "行动性 0",
])("RT-01 continues rejecting explicit English and Chinese dimension leaks %s", (body) => {
  const [p, i, pos, task, skills, , history, latest] = ex.initial.layers;
  const fragment = { source: "file" as const, trust: "untrusted" as const, body };
  const tool = { name: "read", description: body, inputSchema: {} };
  expect(() =>
    buildStepRequest([p, i, pos, task, skills, [fragment], history, latest], []),
  ).toThrow("Internal content in model data");
  expect(() => buildStepRequest(ex.initial.layers, [tool])).toThrow(
    "Internal content in model data",
  );
});
