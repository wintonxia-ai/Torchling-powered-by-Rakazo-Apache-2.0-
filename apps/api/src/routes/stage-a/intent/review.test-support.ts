// Offline fixtures for existing API specifications. Never imported from an application entry.
import { createHash } from "node:crypto";
import { runTorchlingTurn } from "@rakazo/adapters";
import type { StageATx, Trigger } from "@rakazo/contracts/stage-a";
import { startPrivateWorkflow } from "@rakazo/db";

const ref = (id: string) => ({
  id,
  rev: "1",
  digest: createHash("sha256").update(id).digest("hex"),
});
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
  async () => {},
);
startPrivateWorkflow.intent.mountIntent({
  ports: { reviewDraft },
  resolve: async (e) => ({
    tx: { trigger: e.trigger } as TestContext,
    subject: ref(e.kind),
    basis,
    changes: [],
    signal: new AbortController().signal,
    authorize: async () => true,
    reserve: async () => ref("reservation"),
    confirm: async () => true,
    project: async () => {},
    proofs: async () =>
      dimensions.map((_, i) => ({
        id: "e" + i,
        kind: "file",
        version: e.version ?? "1",
        verified: true,
        source: ref("proof" + i),
      })),
  }),
});
