import type {
  A2Ports,
  Constraint,
  IntentReviewDecision,
  Ref,
  SixFindings,
  Trigger,
} from "@rakazo/contracts/stage-a";
import {
  IntentReviewDecisionSchema,
  RefListSchema,
  RefSchema,
  SixFindingsSchema,
  sameRef,
} from "@rakazo/contracts/stage-a";
import { digest, reference } from "./digest.js";
import type { Change } from "./triggers.js";
import { triggers } from "./triggers.js";
export const dimensions = ["动机", "目标", "价值", "边界", "路径", "一致性"] as const;
type Dimension = (typeof dimensions)[number];
type Scenario = "任务生成" | "目标分解" | "工作流" | "子任务" | "自主发起";
export type Standard = {
  source: Ref;
  dimension: Dimension;
  appliesTo: readonly Scenario[];
  affects: readonly Change[];
  constraint: Constraint;
  requiredFacts: readonly string[];
  forbiddenFacts: readonly string[];
  reason: string;
};
export type ReviewInput = {
  subject: Ref;
  scenario: Scenario;
  triggers: readonly Trigger[];
  changes: readonly Change[];
  basis: readonly Ref[];
  goal: string;
  findings: SixFindings;
  facts: Readonly<Record<Dimension, readonly string[]>>;
  standards: readonly Standard[];
  initiation?: Ref;
  responsible?: string;
  prior?: { current: boolean; decision: IntentReviewDecision; ref: Ref };
  ruling?: { by: string; ref: Ref; basis: Ref; option: "调整方向" | "受限例外" | "正式修订" };
};
export function reviewDraft(input: ReviewInput): IntentReviewDecision {
  const { scenario, changes, goal, prior, responsible, ruling } = input;
  const subject = RefSchema.parse(input.subject),
    basis = RefListSchema.parse(input.basis);
  const child = scenario === "子任务";
  const valid =
    !!prior?.current &&
    prior.decision.status === "pass" &&
    sameRef(prior.ref, prior.decision.decisionRef) &&
    (child ||
      sameRef(prior.decision.subject, subject) ||
      (changes.length > 0 && prior.decision.subject.id === subject.id)) &&
    (changes.includes("rules") || digest(prior.decision.basis) === digest(basis));
  const { mode, reasons } = triggers(
    scenario === "自主发起" ? [...input.triggers, "06"] : input.triggers,
    changes,
    valid,
    child,
  );
  const base = {
    subject,
    basis,
    reasons,
    deltaDigest: digest({
      changes,
      goal,
      subject,
      scenario,
      facts: input.facts,
      ruling,
      initiation: input.initiation,
      parent: valid ? prior?.ref : undefined,
    }),
    parent: valid && child ? prior?.ref : undefined,
  };
  if (mode === "silent")
    return IntentReviewDecisionSchema.parse({
      ...base,
      status: "exempt",
      why: "仅交流，不生成或派发",
      constraints: [],
    });
  if (!goal.trim() || basis.length < 2) throw Error("缺少明确目标、企业规范或组织纲领");
  if (
    ruling &&
    (!responsible ||
      ruling.by !== responsible ||
      !basis.some((b) => sameRef(b, ruling.basis)) ||
      prior?.decision.basis.some((b) => sameRef(b, ruling.basis)))
  )
    throw Error("裁决人或生效依据无效");
  const inherited = mode !== "full" && valid ? (prior?.decision.constraints ?? []) : [];
  if (mode === "reuse")
    return IntentReviewDecisionSchema.parse({
      ...base,
      status: "exempt",
      why: "沿用有效审查，重新核验授权及预算",
      reusedFrom: prior?.ref,
      constraints: inherited,
    });
  const findings = SixFindingsSchema.parse(input.findings);
  if (findings.some((v) => !v.trim())) throw Error("缺少六维依据");
  const rules = input.standards.filter(
    (s) => s.appliesTo.includes(scenario) && basis.some((b) => sameRef(b, s.source)),
  );
  if (
    !basis.every((b) => rules.some((s) => sameRef(b, s.source))) ||
    !dimensions.every((d) => rules.some((s) => s.dimension === d))
  )
    throw Error("适用规范或维度不完整");
  const selected = rules.filter(
    (s) => mode === "full" || s.affects.some((x) => changes.includes(x)),
  );
  if (!selected.length || changes.some((x) => !selected.some((s) => s.affects.includes(x))))
    throw Error("变更缺少审查依据");
  const constraints = new Map(inherited.map((c) => [c.id, c]));
  const deviations: string[] = [],
    conflicts: string[] = [];
  if (reasons.includes("06") && !input.initiation) deviations.push("缺少自主发起条件");
  const seen = new Set<string>();
  for (const rule of selected) {
    if (seen.has(rule.constraint.id)) throw Error("重复的规范约束编号");
    seen.add(rule.constraint.id);
    const facts = input.facts[rule.dimension];
    if (rule.forbiddenFacts.some((f) => facts.includes(f))) conflicts.push(rule.reason);
    if (!rule.requiredFacts.every((f) => facts.includes(f))) deviations.push(rule.reason);
    constraints.set(rule.constraint.id, rule.constraint);
  }
  const body = { ...base, findings, constraints: [...constraints.values()] };
  const noted = (issues: string[]) => [
    ...findings.slice(0, 5),
    [findings[5], ...issues].join("。"),
  ];
  if (conflicts.length)
    return IntentReviewDecisionSchema.parse({
      ...body,
      status: "conflict",
      findings: noted(conflicts),
      responsible,
      ruling: ruling?.ref,
      options: ["调整方向", "受限例外", "正式修订"],
    });
  if (deviations.length) {
    const decision = IntentReviewDecisionSchema.parse({
      ...body,
      status: "revise",
      findings: noted(deviations),
      diff: reference("diff", subject.rev, { subject, goal, deviations }),
      nextDraft: reference(subject.id, String(BigInt(subject.rev) + 1n), { goal, deviations }),
    });
    snapshots.set(decision, structuredClone(input));
    return decision;
  }
  return IntentReviewDecisionSchema.parse({
    ...body,
    status: "pass",
    decisionRef: reference("review-" + digest(body), subject.rev, body),
  });
}
export function criteria(decision: IntentReviewDecision, version: string) {
  if (
    !(decision.status === "pass" || (decision.status === "exempt" && decision.reusedFrom)) ||
    !version ||
    !decision.constraints.length
  )
    throw Error("须通过有效审查");
  return decision.constraints.map((c) => ({ ...c, version }));
}
export function assertEvidence(
  items: ReturnType<typeof criteria>,
  proofs: readonly {
    constraintId: string;
    version: string;
    kind: string;
    verified: boolean;
    ref: Ref;
  }[],
) {
  if (
    !items.length ||
    items.some(
      (c) =>
        !proofs.some(
          (p) =>
            p.verified &&
            p.constraintId === c.id &&
            p.version === c.version &&
            p.kind === c.evidenceKind &&
            RefSchema.safeParse(p.ref).success,
        ),
    )
  )
    throw Error("缺少当前版本必证，暂停交付");
}
// A correction can supply evidence for the pinned draft. Changing a rule requires a formal review.
type Adjustment = (goal: string, diff: Ref, next: Ref) => Promise<ReviewInput>;
type Reload = (
  subject: Ref,
  candidate: Ref,
) => Promise<{ original: ReviewInput; candidate: ReviewInput }>;
const snapshots = new WeakMap<IntentReviewDecision, ReviewInput>();
function fixed(input: ReviewInput) {
  const { subject, facts: _facts, initiation: _initiation, ...policy } = input;
  return digest({ ...policy, subjectId: subject.id });
}
function sameCriteria(expected: readonly Constraint[], actual: readonly Constraint[]) {
  if (
    expected.length !== actual.length ||
    expected.some(
      (c) =>
        !actual.some(
          (x) =>
            x.id === c.id &&
            x.requirement === c.requirement &&
            x.passWhen === c.passWhen &&
            x.evidenceKind === c.evidenceKind,
        ),
    )
  )
    throw Error("必验条件发生变化，请按正式变更重审");
}
function checkAddedFacts(original: ReviewInput, proposal: ReviewInput) {
  if (Object.keys(proposal.facts).length !== dimensions.length) throw Error("草案事实维度不符");
  for (const dimension of dimensions) {
    const allowed = new Set(
      original.standards
        .filter(
          (s) =>
            s.dimension === dimension &&
            s.appliesTo.includes(original.scenario) &&
            original.basis.some((b) => sameRef(b, s.source)),
        )
        .flatMap((s) => s.requiredFacts),
    );
    const before = original.facts[dimension],
      after = proposal.facts[dimension];
    if (
      !Array.isArray(after) ||
      before.some((f) => !after.includes(f)) ||
      after.some((f) => !before.includes(f) && !allowed.has(f))
    )
      throw Error("自调只能补充获准事实");
  }
}
export async function reviseOnce(
  original: ReviewInput,
  decision: IntentReviewDecision,
  adjust: Adjustment,
  reload?: Reload,
) {
  const pinned = IntentReviewDecisionSchema.parse(decision);
  const saved = structuredClone(snapshots.get(decision) ?? original);
  if (
    pinned.status !== "revise" ||
    !sameRef(saved.subject, pinned.subject) ||
    digest(original) !== digest(saved) ||
    digest(reviewDraft(saved)) !== digest(pinned)
  )
    throw Error("仅可调整已核实的原稿");
  const proposed = structuredClone(await adjust(saved.goal, pinned.diff, pinned.nextDraft));
  const subject = RefSchema.parse(proposed.subject);
  if (
    subject.id !== saved.subject.id ||
    subject.rev !== pinned.nextDraft.rev ||
    subject.digest === saved.subject.digest ||
    fixed(proposed) !== fixed(saved)
  )
    throw Error("自调不得修改原对象、场景、目标或审查标准");
  checkAddedFacts(saved, proposed);
  // The service loads both records by reference. No policy, scope or evidence comes from the adjuster.
  // Local review uses the private issuance snapshot and permits only rule-listed fact additions.
  let current: ReviewInput, authorized: ReviewInput;
  if (reload) {
    const pair = structuredClone(await reload(pinned.subject, subject));
    current = pair.original;
    authorized = pair.candidate;
  } else {
    const trusted = snapshots.get(decision);
    if (!trusted) throw Error("需要重新读取可信原稿");
    current = structuredClone(trusted);
    authorized = { ...current, subject, facts: proposed.facts };
  }
  if (
    digest(current) !== digest(saved) ||
    digest(proposed) !== digest(authorized) ||
    fixed(current) !== fixed(authorized) ||
    (current.initiation &&
      (!authorized.initiation || !sameRef(current.initiation, authorized.initiation))) ||
    digest(reviewDraft(current)) !== digest(pinned)
  )
    throw Error("原审查依据、授权事实或草案版本已变更");
  const next: ReviewInput = {
    ...current,
    subject: RefSchema.parse(authorized.subject),
    facts: authorized.facts,
    initiation: authorized.initiation && RefSchema.parse(authorized.initiation),
  };
  const review = reviewDraft(next);
  sameCriteria(pinned.constraints, review.constraints);
  return { original: current, reason: pinned.findings[5], diff: pinned.diff, next, review };
}
// Published service entry always re-resolves the original rules and the authorized candidate.
export function reviseCurrent(
  original: ReviewInput,
  decision: IntentReviewDecision,
  adjust: Adjustment,
  reload: Reload,
) {
  if (typeof reload !== "function") throw Error("缺少可信审查读取服务");
  return reviseOnce(original, decision, adjust, reload);
}
type Load = (...args: Parameters<A2Ports["reviewDraft"]>) => Promise<ReviewInput>;
export function reviewPort(
  load: Load,
  record: (i: ReviewInput, d: IntentReviewDecision, tx: Parameters<Load>[3]) => Promise<void>,
): A2Ports["reviewDraft"] {
  return async (...args) => {
    const [draft, changes, basis, tx, signal, parent] = args;
    signal.throwIfAborted();
    const data = await load(...args);
    if (
      !sameRef(data.subject, draft) ||
      digest(basis) !== digest(data.basis) ||
      (parent && (!data.prior || !sameRef(parent, data.prior.ref))) ||
      (changes.length && !data.changes.length)
    )
      throw Error("审查版本已变更");
    const result = reviewDraft(data);
    signal.throwIfAborted();
    if (result.status !== "exempt" || result.reusedFrom) await record(data, result, tx);
    return result;
  };
}
