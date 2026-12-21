import { isDeepStrictEqual } from "node:util";
import type {
  ExecutionContext,
  PersonalitySixDims,
  Ref,
  Resources,
  Revision,
  RuntimeSnapshot,
  StepCandidate,
} from "@rakazo/contracts/stage-a";
import {
  ExecutionContextSchema,
  PersonalitySixDimsSchema,
  ResourcesSchema,
  RuntimeSnapshotSchema,
  StepCandidateSchema,
  sameRef,
} from "@rakazo/contracts/stage-a";

// Trusted work catalogue. None of these scheduling hints are provider fields.
export interface Work extends StepCandidate {
  kind: "branch" | "planning" | "challenge" | "regression" | "delegate" | "required";
  action: string;
  target: string;
  proof: string;
  source: string;
  demand: Resources;
  priority: number;
  order: number;
  eligible: boolean;
  novel?: boolean;
  impact?: number;
  gap?: number;
  cases?: readonly string[];
  assignee?: string;
  conflicts?: readonly string[];
}
export interface PlanState {
  revision: Revision;
  deadline: string;
  evidence: readonly Ref[];
  completed: readonly string[];
  // Cumulative for this task, including held, dispatched and failed optional work.
  // Completion satisfies prerequisites. Occupancy alone never does.
  occupiedOptionalIds?: readonly string[];
  covered: readonly string[];
  prepared: boolean;
  parallel: boolean;
  observable: boolean;
  phase: "phase1" | "M2";
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const priority = (a: Work, b: Work) =>
  b.priority - a.priority || a.order - b.order || compare(a.id, b.id);
const axes = ["calls", "tokens", "costMicros", "steps", "elapsedMs", "slots"] as const;
export const neutral = PersonalitySixDimsSchema.parse({
  exploration: 50,
  focus: 50,
  action: 50,
  verification: 50,
  caution: 50,
  collaboration: 50,
});
export function levels(input: Partial<PersonalitySixDims>) {
  return PersonalitySixDimsSchema.parse({ ...neutral, ...input });
}
function normalize(catalogue: readonly Work[]) {
  const byKey = new Map<string, Work>(),
    alias = new Map<string, string>(),
    sources = new Map<string, Set<string>>();
  const sorted = [...catalogue].sort(
    (a, b) => Number(b.mandatory) - Number(a.mandatory) || priority(a, b),
  );
  for (const item of sorted) {
    const { id, requires, mandatory } = item;
    StepCandidateSchema.parse({ id, requires, mandatory });
    if (
      alias.has(id) ||
      ![item.action, item.target, item.proof, item.source].every((s) => s?.trim()) ||
      ![item.priority, item.order, item.impact ?? 0, item.gap ?? 0].every(Number.isSafeInteger)
    )
      throw Error("Invalid work catalogue");
    const demand = ResourcesSchema.parse(item.demand);
    const key = JSON.stringify([item.action, item.target, item.proof]);
    const first = byKey.get(key);
    const root = first?.id ?? id;
    alias.set(id, root);
    const origin = sources.get(root) ?? new Set<string>();
    origin.add(item.source);
    sources.set(root, origin);
    if (!first) {
      byKey.set(key, { ...item, demand });
      continue;
    }
    // A repeated obligation cannot weaken a prerequisite or a resource bound.
    const max = { ...first.demand };
    for (const k of axes)
      if (BigInt(max[k]) < BigInt(demand[k])) {
        if (k === "costMicros") max.costMicros = demand.costMicros;
        else max[k] = demand[k];
      }
    byKey.set(key, {
      ...first,
      demand: max,
      eligible:
        first.eligible &&
        (!item.mandatory || item.eligible) &&
        first.demand.currency === demand.currency,
      requires: [...new Set([...first.requires, ...requires])],
      conflicts: [...(first.conflicts ?? []), ...(item.conflicts ?? [])],
      cases: [...new Set([...(first.cases ?? []), ...(item.cases ?? [])])],
    });
  }
  const resolve = (id: string) => alias.get(id) ?? id;
  const rows = [...byKey.values()].map((w) => ({
    ...w,
    requires: [...new Set(w.requires.map(resolve))],
    conflicts: (w.conflicts ?? []).map(resolve),
  }));
  const index = new Map(rows.map((w) => [w.id, w]));
  const needed = new Set(rows.filter((w) => w.mandatory).map((w) => w.id));
  for (const id of needed)
    for (const dep of index.get(id)?.requires ?? []) if (index.has(dep)) needed.add(dep);
  for (const w of rows) w.mandatory = needed.has(w.id);
  return { rows: rows.sort(priority), sources, index, resolve };
}
// Snapshot wire fields remain exactly G0. Only the planner owns dispatch bounds.
// Restored snapshots must be re-planned against the trusted catalogue before dispatch.
interface DispatchBound {
  original: Work;
  merged: Work;
  sources: readonly string[];
}
const dispatchBounds = new WeakMap<
  RuntimeSnapshot,
  {
    rootId: string;
    scope: ExecutionContext["scope"];
    steps: ReadonlyMap<string, DispatchBound>;
  }
>();
export function plannedStep(ctx: ExecutionContext, plan: RuntimeSnapshot, input: Work) {
  const bounds = dispatchBounds.get(plan);
  const row = bounds?.steps.get(input.id);
  if (
    !bounds ||
    bounds.rootId !== ctx.rootId ||
    !isDeepStrictEqual(bounds.scope, ctx.scope) ||
    !row ||
    !(isDeepStrictEqual(row.original, input) || isDeepStrictEqual(row.merged, input))
  )
    throw Error("Dispatch refused");
  return { step: structuredClone(row.merged), sources: [...row.sources] };
}
function goals(
  ready: Work[],
  occupied: Work[],
  d: PersonalitySixDims,
  state: PlanState,
  covered: Set<string>,
  limits: string[],
  freeSlots: number,
) {
  const pool = (kind: Work["kind"]) => ready.filter((w) => w.kind === kind);
  const used = (kind: Work["kind"]) => occupied.filter((w) => w.kind === kind).length;
  const remaining = (kind: Work["kind"], total: number) => Math.max(0, total - used(kind));
  const selected = new Set<string>();
  function take(items: Work[], amount: number) {
    for (const w of items.slice(0, amount)) selected.add(w.id);
  }
  const branches = pool("branch"),
    cap = 5 - d.focus / 25,
    available = Math.min(remaining("branch", cap), branches.length),
    count = Math.min(available, freeSlots);
  if (count < available) limits.push("slots 限制并行路径");
  const total = used("branch") + count;
  const desired =
    total === 1 && d.exploration === 50 ? 0 : Math.round((total * d.exploration) / 100);
  const priorNovel = occupied.filter((w) => w.kind === "branch" && w.novel).length;
  const novel = Math.min(count, Math.max(0, desired - priorNovel));
  take(
    branches.filter((w) => w.novel),
    novel,
  );
  take(
    branches.filter((w) => !w.novel),
    count - novel,
  );
  if (selected.size < count) limits.push("路径候选不足，按优先级补足");
  take(
    branches.filter((w) => !selected.has(w.id)),
    count - selected.size,
  );
  const planning = 5 - d.action / 25;
  take(pool("planning"), state.prepared ? 0 : remaining("planning", planning));
  const tests = pool("challenge").sort(
    (a, b) =>
      (b.impact ?? 0) - (a.impact ?? 0) || (b.gap ?? 0) - (a.gap ?? 0) || compare(a.id, b.id),
  );
  const verify = remaining(
    "challenge",
    Math.ceil(((tests.length + used("challenge")) * d.verification) / 100),
  );
  take(tests, verify);
  const groups: Work[] = [];
  for (const w of pool("regression")) {
    if (!w.cases?.length || w.cases.some((id) => covered.has(id))) continue;
    groups.push(w);
    for (const id of w.cases) covered.add(id);
  }
  const extra = Math.min(groups.length, remaining("regression", d.caution / 25));
  take(groups, extra);
  const delegates = pool("delegate"),
    quota = remaining(
      "delegate",
      Math.floor(((delegates.length + used("delegate")) * d.collaboration) / 100),
    );
  take(
    delegates.filter((w) => w.assignee),
    quota,
  );
  limits.push(JSON.stringify({ cap, novel, planning, verify, extra, quota }));
  return selected;
}
export function planSteps(
  context: ExecutionContext,
  dims: Partial<PersonalitySixDims>,
  catalogue: readonly Work[],
  ...args: [{ ceilings: Resources; state: PlanState }] | [Resources, PlanState]
): RuntimeSnapshot {
  const [capacity, state] = args.length === 1 ? ([args[0].ceilings, args[0].state] as const) : args;
  const ctx = ExecutionContextSchema.parse(context),
    personality = levels(dims),
    ceilings = ResourcesSchema.parse(capacity);
  const effective = state.phase === "M2" ? personality : levels({ caution: personality.caution });
  const { rows, index, sources, resolve } = normalize(catalogue);
  const limits: string[] = [],
    chosen: string[] = [],
    reasons = new Map<string, string>();
  const completed = new Set(state.completed.map(resolve)),
    covered = new Set(state.covered);
  const held = new Set((state.occupiedOptionalIds ?? []).map(resolve));
  for (const id of held)
    if (index.get(id)?.mandatory !== false) throw Error("Unknown optional occupancy");
  const occupied = rows.filter((w) => !w.mandatory && (completed.has(w.id) || held.has(w.id)));
  const reserved = {
    tokens: 0,
    costMicros: "0",
    currency: ceilings.currency,
    steps: 0,
    calls: 0,
    elapsedMs: 0,
    slots: 0,
  };
  const block = (w: Work, why: string) =>
    reasons.set(w.id, (w.mandatory ? "暂停 " : "跳过 ") + why);
  const conflicts = new Set<string>();
  for (const w of rows) {
    if (w.mandatory)
      limits.push(JSON.stringify({ id: w.id, sources: [...(sources.get(w.id) ?? [])].sort() }));
    if (w.mandatory || completed.has(w.id) || held.has(w.id))
      for (const c of w.cases ?? []) covered.add(c);
    for (const id of w.conflicts)
      if (index.has(id)) {
        if (index.get(id)?.mandatory || !w.mandatory) conflicts.add(w.id);
        if (w.mandatory || !index.get(id)?.mandatory) conflicts.add(id);
      }
  }
  // Kahn ordering keeps cycle descendants paused without stalling unrelated work.
  for (const id of completed) if (!index.has(id)) throw Error("Unknown completion");
  const seen = new Set(completed),
    ordered: Work[] = [];
  for (const w of rows) if (completed.has(w.id)) reasons.set(w.id, "已完成");
  while (true) {
    const next = rows.find((w) => !seen.has(w.id) && w.requires.every((id) => seen.has(id)));
    if (!next) break;
    seen.add(next.id);
    ordered.push(next);
  }
  const ready: Work[] = [];
  for (const w of rows) {
    if (completed.has(w.id)) continue;
    if (held.has(w.id)) block(w, "本任务已占用名额");
    else if (!seen.has(w.id)) block(w, "依赖缺失或成环");
    else if (conflicts.has(w.id)) block(w, "条件冲突");
    else if (!ctx.permission.allowed || !w.eligible) block(w, "授权或资格不足");
    else if (
      w.kind === "delegate" &&
      (!w.assignee ||
        ctx.ancestors.length >= 3 ||
        [ctx.scope.botId, ...ctx.ancestors].includes(w.assignee))
    )
      block(w, "委派链受限");
    else if (!w.mandatory && w.requires.some((id) => !completed.has(id))) block(w, "等待依赖");
    else if (!w.mandatory) ready.push(w);
  }
  if (!state.observable) limits.push("内部请求未验证");
  if (!state.parallel) limits.push("仅支持串行");
  function reserve(w: Work) {
    const gaps: string[] = [];
    if (
      w.demand.currency !== ceilings.currency ||
      w.demand.steps === 0 ||
      w.demand.slots === 0 ||
      w.demand.elapsedMs === 0
    )
      gaps.push("无法保证上限");
    const next = { ...reserved };
    for (const k of axes) {
      const total = BigInt(reserved[k]) + BigInt(w.demand[k]);
      const max = BigInt(
        k === "slots" && !state.parallel ? Math.min(1, ceilings.slots) : ceilings[k],
      );
      if (total > max) gaps.push(`${k} 缺口 ${String(total - max)}`);
      else if (k === "costMicros") next.costMicros = String(total);
      else next[k] = Number(total);
    }
    if (gaps.length) {
      block(w, gaps.join("，"));
      return;
    }
    Object.assign(reserved, next);
    chosen.push(w.id);
  }
  for (const w of ordered)
    if (w.mandatory && !reasons.has(w.id)) {
      if (w.requires.some((id) => !completed.has(id))) block(w, "等待必要准备");
      else reserve(w);
    }
  const selected = goals(
    ready,
    occupied,
    effective,
    state,
    covered,
    limits,
    Math.max(0, (state.parallel ? ceilings.slots : Math.min(1, ceilings.slots)) - reserved.slots),
  );
  const paused = rows.some((w) => w.mandatory && !completed.has(w.id) && reasons.has(w.id));
  for (const w of ready) {
    if (paused) block(w, "必做未满足");
    else if (!selected.has(w.id)) block(w, "未入选或用例已覆盖");
    else reserve(w);
  }
  for (const req of ctx.requiredEvidence)
    if (!state.evidence.some((e) => sameRef(e, req)))
      limits.push(`阻断交付，缺少已核验证据 ${req.id}`);
  const snapshot = RuntimeSnapshotSchema.parse({
    trace: ctx.trace,
    identity: ctx.identity,
    primary: ctx.position?.primary,
    additions: ctx.position?.additions.map((a) => a.position) ?? [],
    review: ctx.review,
    personalityRevision: state.revision,
    personality,
    candidates: rows.map(({ id, mandatory, requires }) => ({
      id,
      mandatory,
      requires: requires.filter((dep) => dep !== id && index.has(dep)),
    })),
    chosen,
    skipped: [...reasons].map(([id, reason]) => ({ id, reason })),
    ceilings,
    reserved,
    actual: {
      tokens: null,
      costMicros: null,
      currency: null,
      steps: null,
      calls: null,
      elapsedMs: null,
      slots: null,
    },
    deadline: state.deadline,
    limits,
    evidence: state.evidence,
  });
  const originals = new Map(catalogue.map((w) => [w.id, w]));
  const steps = new Map<string, DispatchBound>();
  for (const id of snapshot.chosen) {
    const merged = index.get(id);
    const original = originals.get(id);
    const origins = sources.get(id);
    if (!merged || !original || !origins) throw Error("Missing dispatch bound");
    steps.set(id, {
      original: structuredClone(original),
      merged: structuredClone(merged),
      sources: [...origins].sort(),
    });
  }
  dispatchBounds.set(snapshot, { rootId: ctx.rootId, scope: ctx.scope, steps });
  return snapshot;
}
