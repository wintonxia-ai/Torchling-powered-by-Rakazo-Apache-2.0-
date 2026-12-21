import type { Trigger } from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import { reference } from "./digest.js";
import type { ReviewInput } from "./review.js";
import { assertEvidence, criteria, dimensions, reviewDraft, reviseOnce } from "./review.js";

const ref = (id: string) => reference(id, "1", id);
const base: ReviewInput = {
  subject: ref("task"),
  scenario: "任务生成",
  triggers: ["04"],
  changes: [],
  basis: [ref("standard"), ref("charter")],
  goal: "交付评估报告",
  initiation: ref("origin"),
  findings: ["本人交办", "提交报告", "项目决策", "本组织", "核对原件", "符合规范"],
  facts: { 动机: ["ok"], 目标: ["ok"], 价值: ["ok"], 边界: ["ok"], 路径: ["ok"], 一致性: ["ok"] },
  standards: dimensions.map((dimension, i) => ({
    source: ref(i % 2 ? "standard" : "charter"),
    dimension,
    appliesTo: ["任务生成", "子任务", "自主发起", "工作流", "目标分解"],
    affects: i === 3 ? ["risk", "scope"] : ["goal", "logic", "rules"],
    constraint: {
      id: "c" + i,
      requirement: dimension,
      passWhen: "通过核对" + i,
      evidenceKind: "report",
    },
    requiredFacts: ["ok"],
    forbiddenFacts: ["denied"],
    reason: "不符合" + dimension,
  })),
};
const first = reviewDraft(base);
if (first.status !== "pass") throw Error("fixture");
const prior = { current: true, decision: first, ref: first.decisionRef };
const cases: Trigger[] = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
it.each(cases)("evaluates trigger %s", (id) => {
  const result = reviewDraft({
    ...base,
    scenario:
      id === "03" ? "目标分解" : id === "05" ? "工作流" : id === "06" ? "自主发起" : "任务生成",
    prior,
    triggers: [id],
  });
  expect(result.reasons).toContain(id);
  expect(result.status).toBe(Number(id) >= 3 && Number(id) <= 8 ? "pass" : "exempt");
  if (id === "01" || id === "02") expect(result.constraints).toEqual([]);
  else expect(result.constraints).toHaveLength(6);
  if (Number(id) >= 9) expect(result.reusedFrom).toEqual(prior.ref);
});
it.each(["rules", "scope"] as const)("reviews only %s changes for a routine", (change) => {
  const input = { ...base, prior, triggers: ["12" as const], changes: [change] };
  expect(reviewDraft(input).status).toBe("pass");
  expect(reviewDraft({ ...input, facts: { ...base.facts, 边界: ["denied"] } }).status).toBe(
    change === "rules" ? "pass" : "conflict",
  );
});
it("inherits unchanged requirements only from a current parent", () => {
  const input = {
    ...base,
    scenario: "子任务" as const,
    subject: ref("child"),
    prior,
    facts: { ...base.facts, 动机: ["denied"] },
  };
  expect(reviewDraft(input).status).toBe("exempt");
  expect(reviewDraft({ ...input, changes: ["risk"] }).status).toBe("pass");
  expect(reviewDraft({ ...input, changes: ["goal"] }).status).toBe("conflict");
  expect(reviewDraft({ ...input, prior: undefined }).status).toBe("conflict");
});
it("preserves original goal and requires a new revision after correction", () => {
  const d = reviewDraft({ ...base, scenario: "自主发起", initiation: undefined });
  expect(d).toMatchObject({ status: "revise", subject: base.subject, nextDraft: { rev: "2" } });
  expect(() => criteria(d, "1")).toThrow();
  expect(reviewDraft({ ...base, subject: { ...base.subject, rev: "2" } }).status).toBe("pass");
});
it("freezes conflicts and rejects an unverified owner", () => {
  const conflict = reviewDraft({ ...base, facts: { ...base.facts, 边界: ["denied"] } });
  expect(conflict).toMatchObject({ status: "conflict", responsible: undefined });
  expect(() =>
    reviewDraft({
      ...base,
      ruling: { by: "unverified", ref: ref("r"), option: "受限例外", basis: ref("charter") },
    }),
  ).toThrow();
});
it("requires every T32 proof at the pinned version", () => {
  const rows = criteria(first, "9");
  const proofs = rows.map((c) => ({
    constraintId: c.id,
    version: c.version,
    kind: c.evidenceKind,
    verified: true,
    ref: ref(c.id),
  }));
  expect(() => assertEvidence(rows, proofs.slice(1))).toThrow();
  expect(() => assertEvidence(criteria(first, "10"), proofs)).toThrow();
  assertEvidence(rows, proofs);
});

it("rechecks exactly one revised draft while retaining the initial goal and reason", async () => {
  const input: ReviewInput = { ...base, scenario: "自主发起", initiation: undefined };
  const d = reviewDraft(input);
  const candidate = {
    ...input,
    subject: reference("task", "2", "adjusted"),
    initiation: ref("origin"),
  };
  const result = await reviseOnce(
    input,
    d,
    async () => candidate,
    async () => ({ original: input, candidate }),
  );
  expect(result.review.status).toBe("pass");
  expect(result.original.subject.rev).toBe("1");
  expect(result.reason).toContain("自主发起");
  await expect(
    reviseOnce(input, d, async () => ({ ...input, goal: "replacement" })),
  ).rejects.toThrow();
});

function sevenRequired(): ReviewInput {
  const privateRule: ReviewInput["standards"][number] = {
    ...base.standards[3]!,
    appliesTo: ["任务生成"],
    requiredFacts: ["private"],
    constraint: {
      id: "private",
      requirement: "保留私有部署",
      passWhen: "隔离运行通过",
      evidenceKind: "隔离回执",
    },
    reason: "待补隔离回执",
  };
  return structuredClone({ ...base, standards: [...base.standards, privateRule] });
}
const corrected = (input: ReviewInput): ReviewInput => ({
  ...input,
  subject: reference(input.subject.id, "2", "corrected"),
  facts: { ...input.facts, 边界: ["ok", "private"] },
});
it.each([
  "remove",
  "weaken",
  "scene",
  "requirement",
  "evidenceKind",
  "id",
  "rule",
  "trigger",
] as const)(
  "blocks %s changes during correction before criteria can be projected",
  async (change) => {
    const original = sevenRequired();
    const decision = reviewDraft(original);
    expect(decision.status).toBe("revise");
    expect(decision.constraints).toHaveLength(7);
    const next = corrected(structuredClone(original));
    const last = next.standards[6]!;
    if (change === "remove") next.standards = next.standards.slice(0, 6);
    else if (change === "weaken")
      last.constraint = { ...last.constraint, passWhen: "文字声明即可" };
    else if (change === "scene") next.scenario = "目标分解";
    else if (change === "rule") last.requiredFacts = [];
    else if (change === "trigger") next.triggers = ["01"];
    else last.constraint = { ...last.constraint, [change]: "changed" };
    const projected: unknown[] = [];
    const outcome = reviseOnce(original, decision, async () => next).then(({ review }) => {
      if (review.status === "pass") projected.push(...criteria(review, "2"));
      return review.status;
    });
    await expect(outcome).rejects.toThrow();
    expect(projected).toHaveLength(0);
  },
);
it("accepts a new authorized fact and projects all seven unchanged criteria", async () => {
  const original = sevenRequired(),
    decision = reviewDraft(original);
  const { review } = await reviseOnce(original, decision, async () => corrected(original));
  expect(review.status).toBe("pass");
  expect(criteria(review, "2")).toEqual(decision.constraints.map((c) => ({ ...c, version: "2" })));
  expect(review.constraints).toHaveLength(7);
});

it("re-resolves the issued review and authorized facts for a persisted correction", async () => {
  const original = sevenRequired(),
    decision = reviewDraft(original),
    candidate = corrected(original);
  const persisted = structuredClone(decision);
  const resolve = async () => ({ original, candidate });
  expect(
    (await reviseOnce(original, persisted, async () => candidate, resolve)).review.status,
  ).toBe("pass");
  await expect(
    reviseOnce(
      original,
      persisted,
      async () => candidate,
      async () => ({
        original: { ...original, standards: original.standards.slice(0, 6) },
        candidate,
      }),
    ),
  ).rejects.toThrow();
  await expect(
    reviseOnce(
      original,
      persisted,
      async () => candidate,
      async () => ({ original, candidate: { ...candidate, facts: original.facts } }),
    ),
  ).rejects.toThrow();
  await expect(reviseOnce(original, persisted, async () => candidate)).rejects.toThrow();
});
it("rejects in-place edits to the original standards and fabricated facts", async () => {
  const original = sevenRequired(),
    decision = reviewDraft(original);
  await expect(
    reviseOnce(original, decision, async () => {
      original.standards[6]!.constraint = {
        ...original.standards[6]!.constraint,
        passWhen: "文字声明即可",
      };
      return corrected(original);
    }),
  ).rejects.toThrow();
  const next = sevenRequired();
  await expect(
    reviseOnce(next, reviewDraft(next), async () => ({
      ...corrected(next),
      facts: { ...next.facts, 边界: ["ok", "private", "unapproved"] },
    })),
  ).rejects.toThrow();
});
