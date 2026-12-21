import { startPrivateWorkflow } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { digest } from "../intent/digest.js";
import { dimensions, reviewPort } from "../intent/review.js";
import { reviewServices } from "./review.js";
import type { Runtime } from "./tenant.js";

const sources = [
  { id: "enterprise", revision: "1", content: "企业规则要求完整核实业务依据。" },
  { id: "charter", revision: "2", content: "组织要求核对任务的验收范围。" },
];

vi.mock("./tenant.js", () => ({
  membership: async () => ({ space_role: "member", policy: true }),
}));
vi.mock("./source-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./source-guard.js")>()),
  activeSources: async () => sources,
}));

const kinds = ["审核记录", "测试证据", "变更说明", "交付核对清单", "验收记录", "运行日志"];
function attempt(evidence: string, confirmed = true, manifest = digest(evidence)) {
  const org = "test",
    actor = "member",
    space = "team";
  const runtime = {
    org,
    signal: new AbortController().signal,
    caller: async () => ({ actor: { userId: actor, spaceId: space }, sessionId: "fixture" }),
    policies: {
      org,
      standards: sources.map(({ content }, i) => ({
        digest: digest(content),
        rules: dimensions.map((dimension, n) => ({
          dimension,
          constraint: {
            id: "rule-" + i + "-" + n,
            requirement: "核实" + dimension,
            passWhen: "来源明确且与工作单一致",
            evidenceKind: kinds[n],
          },
          requiredFacts: ["title"],
          forbiddenFacts: ["unauthorized"],
          reason: "检查交付范围和日期",
        })),
      })),
    },
  } as Runtime;
  const review = reviewServices(runtime, async () => {
    throw Error("交付不能重新预留");
  });
  const entry = {
    kind: "task",
    trigger: "09",
    phase: "deliver",
    org,
    actor,
    space,
    version: "3",
    data: { id: "current-order" },
    orderTx: {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("set_config")) return { rowCount: 1 };
        if (!sql.includes("review-confirmed") || !sql.includes("constraints_ref"))
          throw Error("缺少确认校验");
        return { rowCount: confirmed ? 1 : 0 };
      }),
    },
    delivery: {
      original: async () => ({ title: "交付复核" }),
      manifest,
      evidence,
      revision: "1",
      confirmId: "confirmed",
    },
  } as unknown as Parameters<typeof review.resolveEntry>[0];
  return startPrivateWorkflow.intent.checkEntry(entry, {
    resolve: review.resolveEntry,
    ports: { reviewDraft: reviewPort(review.review[0], async () => {}) },
  });
}

it("以确认过的十二条多类型约束核验交付提交，保留每一条类型和标识", async () => {
  const result = await attempt("交付记录与整改说明。".padEnd(1180, "验"));
  expect(result?.status).toBe("pass");
  expect(result?.constraints).toHaveLength(12);
  expect(result?.constraints.map((c) => c.evidenceKind).sort()).toEqual(
    [...kinds, ...kinds].sort(),
  );
  expect(new Set(result?.constraints.map((c) => c.id)).size).toBe(12);
});
it("不为缺失证据、损坏清单或未经确认的约束生成有效证明", async () => {
  await expect(attempt("   ")).rejects.toThrow(/证据/);
  await expect(attempt("交付记录", true, "broken")).rejects.toThrow(/证据/);
  await expect(attempt("交付记录", false)).rejects.toThrow(/确认/);
});
