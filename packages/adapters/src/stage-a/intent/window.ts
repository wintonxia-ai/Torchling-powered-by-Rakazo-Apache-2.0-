import { AsyncLocalStorage } from "node:async_hooks";
import type { A2Ports, HistoryItem, Ref, Resources, StepLayers } from "@rakazo/contracts/stage-a";
import {
  ResourcesSchema,
  StepRequestSchema,
  UntrustedFragmentSchema,
} from "@rakazo/contracts/stage-a";
import { digest } from "./digest.js";

export function estimateTokens(value: string) {
  let wide = 0,
    narrow = 0;
  for (const c of value)
    if (c.charCodeAt(0) > 127) wide++;
    else narrow++;
  return wide + Math.ceil(narrow / 4);
}
export function windowParts(layers: StepLayers, tools: unknown = []) {
  const [system, identity, role, task, skills, memory, history, latest] = layers;
  const count = (v: unknown) => estimateTokens(JSON.stringify(v));
  const parts = {
    system: count([system, identity, task, skills, memory, tools]),
    role: count(role),
    history: count(history),
    input: count(latest),
  };
  return { ...parts, total: parts.system + parts.role + parts.history + parts.input };
}
function overflow(
  reason: string,
  layers: StepLayers,
  total: number,
  reserve: number,
  used: number,
) {
  const p = windowParts(layers);
  const item = (name: string, n: number) =>
    name + n + "（" + ((100 * n) / total).toFixed(1) + "%）";
  return Error(
    "本地上下文超限，" +
      reason +
      "。模型上限 " +
      total +
      " token，估算" +
      [
        item("系统及工具 ", Math.max(0, used - p.total + p.system)),
        item("岗位 ", p.role),
        item("历史 ", p.history),
        item("输入 ", p.input),
        item("输出预留 ", reserve),
      ].join("、") +
      "。请缩短输入、移除旧主题或切换更大窗口的模型。",
  );
}
// Pin the policy for this authorized request, including nested estimates, fitting and runtime rebuilds.
const thresholds = new AsyncLocalStorage<number>();
function thresholdFor(explicit?: number) {
  const configured = thresholds.getStore();
  const value = explicit ?? configured ?? 0.7;
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 1 ||
    (configured !== undefined && configured !== value)
  )
    throw Error("压缩阈值无效或与当前配置不符");
  return value;
}
export function withWindowPolicy<T>(policy: { readonly threshold: number }, body: () => T): T {
  return thresholds.run(thresholdFor(policy.threshold), body);
}

export function windowUsage(
  total: number | undefined,
  reserve: number,
  used: number,
  configuredThreshold?: number,
) {
  const threshold = thresholdFor(configuredThreshold);
  if (
    !total ||
    ![total, reserve, used].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    total <= reserve
  )
    throw Error("请配置有效模型窗口与输出预留");
  const available = total - reserve;
  return {
    threshold,
    available,
    used,
    occupancy: used / available,
    remaining: Math.max(0, available - used) / available,
    compress: used / available >= threshold,
    over: used > available,
  };
}
type Version = { revision: string; authEpoch: string; cursor: string; model: Ref };
export type WindowPlan = {
  total: number;
  threshold?: number;
  recent: number;
  manual?: boolean;
  version: Version;
  allowed: (item: HistoryItem, index: number) => boolean;
  measure: (layers: StepLayers) => Resources;
  summarize: (prefix: readonly HistoryItem[], signal: AbortSignal) => Promise<string>;
  current: () => Promise<Version>;
  commit: (version: Version, through: number, summary: HistoryItem) => Promise<boolean>;
};
function frames(history: StepLayers[6]) {
  const groups: { item: HistoryItem; index: number }[][] = [];
  history.forEach((item, index) => {
    if (!groups.length || item.role === "user") groups.push([]);
    groups.at(-1)?.push({ item, index });
  });
  return groups;
}
function replace(layers: StepLayers, history: readonly HistoryItem[]) {
  const [system, identity, position, task, skills, memory, , latest] = layers;
  return StepRequestSchema.parse({
    layers: [system, identity, position, task, skills, memory, history, latest],
    tools: [],
  }).layers;
}
export async function fitWindow(
  layers: StepLayers,
  reserve: number,
  plan: WindowPlan,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const total = plan.total,
    threshold = thresholdFor(plan.threshold);
  const version = structuredClone(plan.version);
  windowUsage(total, reserve, 0, threshold);
  if (!Number.isSafeInteger(plan.recent) || plan.recent < 1) throw Error("必须保留最近完整轮次");
  const history = frames(layers[6]).filter((frame) =>
    frame.every(({ item, index }) => plan.allowed(item, index)),
  );
  const safe = replace(
    layers,
    history.flat().map((x) => x.item),
  );
  const usage = ResourcesSchema.parse(plan.measure(safe));
  const before = windowUsage(total, reserve, usage.tokens, threshold);
  async function fresh() {
    signal.throwIfAborted();
    if (digest(await plan.current()) !== digest(version))
      throw Error("权限、游标或排除账已变化，请重新计算");
    signal.throwIfAborted();
  }
  await fresh();
  const n = Math.max(0, history.length - plan.recent);
  if ((!plan.manual && !before.compress) || n === 0) {
    if (before.over) throw overflow("无可压缩的早期历史", safe, total, reserve, usage.tokens);
    return { layers: safe, usage, before, after: before, compressed: false };
  }
  const prefix = history.slice(0, n).flat();
  const summary = await plan.summarize(
    prefix.map((x) => x.item),
    signal,
  );
  if (!summary.trim()) throw Error("摘要重建失败，请重试或切换模型");
  const item: HistoryItem = {
    role: "user",
    fragments: [
      UntrustedFragmentSchema.parse({ source: "conversation", trust: "untrusted", body: summary }),
    ],
  };
  const next = replace(safe, [
    item,
    ...history
      .slice(n)
      .flat()
      .map((x) => x.item),
  ]);
  const measured = ResourcesSchema.parse(plan.measure(next));
  const after = windowUsage(total, reserve, measured.tokens, threshold);
  if (after.over) throw overflow("压缩后仍超窗", next, total, reserve, measured.tokens);
  await fresh();
  if (after.used >= before.used)
    return { layers: safe, usage, before, after: before, compressed: false };
  if (!(await plan.commit(version, prefix.at(-1)!.index, item)))
    throw Error("摘要已过期，请重新计算");
  signal.throwIfAborted();
  return { layers: next, usage: measured, before, after, compressed: true };
}
export function windowPort(
  load: (model: Ref, signal: AbortSignal) => Promise<WindowPlan>,
): A2Ports["fitWindow"] {
  return async (model, layers, reserve, signal) => {
    const plan = await load(model, signal);
    if (plan.threshold !== undefined && plan.threshold !== thresholdFor())
      throw Error("窗口配置与当前压缩阈值不符");
    if (digest(model) !== digest(plan.version.model)) throw Error("模型已变化，请重新计量");
    const result = await fitWindow(layers, reserve, plan, signal);
    return { layers: result.layers, usage: result.usage };
  };
}
