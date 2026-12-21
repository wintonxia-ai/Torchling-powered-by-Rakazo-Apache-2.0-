import { z } from "zod";
import { sameRef } from "../common.js";
import { DebugRecordSchema } from "../debug.js";
import { StatusFrameSchema } from "../events.js";
import { IntentReviewDecisionSchema } from "../intent.js";
import { StepRequestSchema } from "../prompt.js";
import { ExecutionContextSchema, RuntimeSnapshotSchema } from "../schedule.js";

export const DebugRevocationSchema = z
  .object({
    frame: StatusFrameSchema.refine((f) => f.kind === "revoked" && f.domain === "debug"),
    cleared: z.tuple([z.literal("management"), z.literal("bubble")]).readonly(),
    nextReadStatus: z.literal(403),
    allowedInference: z.literal("I2"),
    lockedRevision: z.literal("7"),
  })
  .strict()
  .readonly();
export const debugRevocation = DebugRevocationSchema.parse({
  frame: { kind: "revoked", subscriptionId: "debug", seq: "2", accessEpoch: "9", domain: "debug" },
  cleared: ["management", "bubble"],
  nextReadStatus: 403,
  allowedInference: "I2",
  lockedRevision: "7",
});
export const MultiPositionAfterToolSchema = z
  .object({
    before: ExecutionContextSchema,
    after: ExecutionContextSchema,
    review: IntentReviewDecisionSchema,
    initial: StepRequestSchema,
    step: StepRequestSchema,
    snapshot: RuntimeSnapshotSchema,
    debug: DebugRecordSchema,
    debugRevocation: DebugRevocationSchema,
  })
  .strict()
  .refine(
    ({ before, after, step, initial, snapshot, debugRevocation: r }) =>
      before.trace.inferenceId === "I1" &&
      after.trace.parentInferenceId === before.trace.inferenceId &&
      after.trace.inferenceId === r.allowedInference &&
      snapshot.trace.inferenceId === after.trace.inferenceId &&
      before.position?.locked &&
      after.position?.locked &&
      after.position.primary.rev === r.lockedRevision &&
      sameRef(before.position.primary, after.position.primary) &&
      after.position.additions.length > 0 &&
      after.permission.allowed &&
      JSON.stringify(step.layers[2]) === JSON.stringify(after.position.six) &&
      step.layers[7].length === 0 &&
      JSON.stringify(initial.layers[7]) === JSON.stringify(step.layers[6][0]?.fragments),
  )
  .readonly();
const digest = "a".repeat(64);
const ref = (id: string) => ({ id, rev: "7", digest });
const six = [
  "复核员",
  ["核对交付", "复核引用"],
  ["只读"],
  ["附证据"],
  [{ name: "核验", purpose: "核对引用" }],
  "按锁定版",
];
const trace = {
  messageId: "msg",
  turnId: "turn",
  inferenceId: "I1",
  workId: "work",
  dispatchId: "dispatch",
  runId: "run",
  stepId: "step",
  requestId: "req1",
};
const context = {
  v: 1,
  scope: {
    orgId: "org",
    spaceId: "space",
    userId: "actor",
    botId: "bot",
    threadId: "thread",
    channel: "workflow",
  },
  trace,
  identity: ref("identity"),
  position: {
    primary: ref("primary"),
    appointment: ref("appointment"),
    reason: "composite",
    six,
    additions: [
      { appointment: ref("secondaryAppointment"), position: ref("secondary"), dutyIds: ["verify"] },
    ],
    locked: true,
    contentDigest: digest,
    length: JSON.stringify(six).length,
    limit: 2048,
  },
  purpose: "work",
  goal: ref("goal"),
  criteria: ref("criteria"),
  review: ref("review"),
  basis: [ref("basis")],
  requiredEvidence: [ref("evidence")],
  skills: [ref("skill")],
  permission: {
    layers: ["governance", "visibility", "resources", "confirmation"].map((reason) => ({
      result: "pass",
      reason,
    })),
    allowed: true,
    reason: "verified",
    nextAction: null,
    decision: "allow",
    actorMode: "position",
    action: {
      operationId: "op1",
      action: "read",
      target: ref("target"),
      contentDigest: digest,
      count: 1,
      bytes: 10,
      reversible: true,
    },
    policyRev: "1",
    resourceRevs: [ref("target")],
    validUntil: "2026-12-17T01:00:00Z",
  },
  eligibleModels: [ref("model")],
  selectedModel: ref("model"),
  selectedPath: "conversation",
  rootId: "root",
  ancestors: [],
  authEpoch: "8",
  dispatchReceipt: ref("dispatchReceipt"),
};
const second = { ...trace, inferenceId: "I2", parentInferenceId: "I1", requestId: "req2" };
const resources = {
  tokens: 500,
  costMicros: "40",
  currency: "CNY",
  steps: 1,
  calls: 1,
  elapsedMs: 300,
  slots: 1,
};
const constraints = [
  { id: "check", requirement: "核对引用", passWhen: "一致", evidenceKind: "receipt" },
];
const common = [
  "platform",
  "identity",
  six,
  { goal: "verify", constraints, procedure: "compare", evidence: [] },
  [{ source: "skill", trust: "approvedSkill", body: "verify" }],
  [],
];
const user = [{ source: "conversation", trust: "untrusted", body: "核对样本" }];
const history = [
  { role: "user", currentTurn: true, fragments: user },
  {
    role: "assistant",
    toolCallId: "call",
    fragments: [{ source: "conversation", trust: "untrusted", body: "读取引用" }],
  },
  {
    role: "tool",
    toolCallId: "call",
    fragments: [{ source: "tool", trust: "untrusted", body: "receipt" }],
  },
];
const tools = [
  {
    name: "read",
    description: "读取样本",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];
export const multiPositionAfterTool = MultiPositionAfterToolSchema.parse({
  before: context,
  after: { ...context, trace: second, position: { ...context.position, reason: "inFlight" } },
  initial: { layers: [...common, [], user], tools },
  step: { layers: [...common, history, []], tools },
  debugRevocation,
  review: {
    subject: ref("goal"),
    basis: context.basis,
    reasons: ["01"],
    deltaDigest: digest,
    constraints,
    status: "pass",
    findings: ["motive", "objective", "value", "boundary", "path", "consistency"],
    decisionRef: ref("review"),
  },
  snapshot: {
    trace: second,
    identity: context.identity,
    primary: context.position.primary,
    additions: [ref("secondary")],
    review: context.review,
    personalityRevision: "3",
    personality: {
      exploration: 0,
      focus: 25,
      action: 50,
      verification: 75,
      caution: 100,
      collaboration: 50,
    },
    candidates: [{ id: "verify", requires: [], mandatory: true }],
    chosen: ["verify"],
    skipped: [],
    ceilings: resources,
    reserved: resources,
    actual: resources,
    deadline: "2026-12-17T00:00:00Z",
    limits: [],
    evidence: [ref("evidence")],
  },
  debug: {
    v: 1,
    entry: "bubble",
    replyId: "reply",
    turnId: "turn",
    inferenceId: "I1",
    ordinal: 1,
    observation: "sent",
    missingPosition: false,
    reason: null,
    metrics: {
      active: { primary: ref("primary"), additions: [ref("secondary")] },
      activationReason: "composite",
      injectedText: six.join("\n"),
      positionTokens: { value: 30, basis: "estimate" },
      duplicateCount: 0,
      cacheHitTokens: 0,
      compression: "notRun",
      usedLockedVersion: true,
    },
  },
});
