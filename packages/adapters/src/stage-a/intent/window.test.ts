import { StepLayersSchema } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { reference } from "./digest.js";
import { external } from "./effects.js";
import type { WindowPlan } from "./window.js";
import { estimateTokens, fitWindow, windowParts, windowUsage } from "./window.js";

const version = {
  revision: "1",
  authEpoch: "1",
  cursor: "7",
  model: reference("model", "1", "v1"),
};
const signal = new AbortController().signal;
const item = (role: string, text: string, toolCallId?: string) => ({
  role,
  fragments: [external("tool", text)],
  ...(toolCallId ? { toolCallId } : {}),
});
const history = [
  item("user", "old"),
  item("assistant", "call", "q"),
  item("tool", "output", "q"),
  item("assistant", "done"),
  item("user", "recent"),
  item("assistant", "retained"),
];
const layers = StepLayersSchema.parse([
  "system",
  "identity",
  null,
  { goal: "goal", constraints: [], procedure: "", evidence: [] },
  [],
  [],
  history,
  [external("file", "latest")],
]);
function plan(tokens = 7000): WindowPlan {
  return {
    version,
    total: 12000,
    threshold: 0.7,
    recent: 1,
    allowed: () => true,
    measure: (l) => ({
      tokens: l[6].length === 6 ? tokens : 3400,
      currency: "CNY",
      costMicros: "0",
      slots: 0,
      steps: 0,
      calls: 0,
      elapsedMs: 0,
    }),
    summarize: vi.fn(async () => "summary"),
    current: async () => version,
    commit: vi.fn(async () => true),
  };
}
it.each([6900, 7000])("uses the real input window at %i", async (tokens) => {
  const p = plan(tokens);
  const result = await fitWindow(layers, 2000, p, signal);
  expect(result.compressed).toBe(tokens >= 7000);
  expect(result.before.available).toBe(10000);
  if (tokens === 7000) {
    expect(p.summarize).toHaveBeenCalledWith(history.slice(0, 4), signal);
    expect(result.layers[6].slice(-2)).toEqual(history.slice(-2));
    expect(result.after.used).toBe(3400);
    expect(result.layers[6][0]?.fragments[0]?.trust).toBe("untrusted");
  } else expect(p.commit).not.toHaveBeenCalled();
});
it("rejects invalid capabilities and recalculates for model switches and attachments", () => {
  expect(() => windowUsage(undefined, 0, 1)).toThrow();
  expect(() => windowUsage(3000, 3000, 100)).toThrow();
  expect(windowUsage(20000, 2000, 7000).compress).toBe(false);
  expect(windowUsage(12000, 2000, 7000).compress).toBe(true);
  expect(windowUsage(12000, 2000, 11000).remaining).toBe(0);
});
it("drops a denied tool frame before measuring and does not split pairs", async () => {
  const p = plan();
  const result = await fitWindow(layers, 2000, { ...p, allowed: (_, i) => i !== 2 }, signal);
  expect(result.layers[6]).toEqual(history.slice(-2));
  expect(p.commit).not.toHaveBeenCalled();
});
it.each(["authEpoch", "revision", "cursor"])("discards a summary on %s drift", async (field) => {
  const p = plan();
  let changed = false;
  p.current = async () => (changed ? { ...version, [field]: "8" } : version);
  p.summarize = async () => {
    changed = true;
    return "late";
  };
  await expect(fitWindow(layers, 2000, p, signal)).rejects.toThrow();
  expect(p.commit).not.toHaveBeenCalled();
});
it("does not compress many small frames at low occupancy", async () => {
  const many = StepLayersSchema.parse([
    ...layers.slice(0, 6),
    Array.from({ length: 60 }, () => history.slice(-2)).flat(),
    layers[7],
  ]);
  expect((await fitWindow(many, 2000, plan(), signal)).compressed).toBe(false);
});

it.each([31, 1011])(
  "uses the same token scale for %i CJK characters after eight rolled turns",
  async (size) => {
    const data = StepLayersSchema.parse([
      ...layers.slice(0, 6),
      [
        item("user", "摘要".repeat(400)),
        ...Array.from({ length: 4 }, () => [
          item("user", "测试".repeat(750)),
          item("assistant", "交付".repeat(800)),
        ]).flat(),
      ],
      [external("file", "合".repeat(size))],
    ]);
    const p = plan();
    p.total = 65536;
    const measure = p.measure;
    p.measure = (l) => ({ ...measure(l), tokens: windowParts(l).total });
    const result = await fitWindow(data, 8192, p, signal);
    expect(result.before.over).toBe(false);
    expect(result.compressed).toBe(false);
    expect(estimateTokens("混合abcd")).toBe(3);
  },
);
it("shows a local breakdown when recent frames alone exceed the model", async () => {
  const p = plan(16000);
  p.recent = 4;
  await expect(fitWindow(layers, 2000, p, signal)).rejects.toThrow(
    /本地上下文超限.*系统及工具.*岗位.*历史.*输入.*输出预留.*切换/,
  );
  expect(p.commit).not.toHaveBeenCalled();
});
