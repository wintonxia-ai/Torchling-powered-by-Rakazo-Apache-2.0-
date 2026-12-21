import type {
  Effect,
  ExecutionContext,
  Ref,
  Scope,
  StageATx,
  StepRequest,
  Trace,
} from "@rakazo/contracts/stage-a";
import type { AccessFacts, AccessSubject, PositionBody, ResourceGrant } from "@rakazo/db";
import { measurePosition, sixFields } from "@rakazo/db";
export const ref = (id: string, rev = "1"): Ref => ({ id, rev, digest: "a".repeat(64) });
export const scope: Scope = {
  orgId: "enterprise",
  spaceId: "team",
  userId: "colleague",
  threadId: "t",
  channel: "native",
  botId: "bot",
};
export const trace: Trace = {
  messageId: "m",
  turnId: "reply",
  inferenceId: "I1",
  runId: "r",
  stepId: "step",
  requestId: "q",
};
export const signal = new AbortController().signal;
export const tx = Object.freeze({}) as StageATx;
export const model = ref("m1");
export const limit = 512;
export const body = (id: string, rev = "7"): PositionBody => ({
  definition: id + rev,
  responsibilities: { review: `核对${id}`, deliver: `交付${id}` },
  exclusions: ["严禁泄密"],
  deliverables: ["回执"],
  quality: "复核完成",
  skills: [{ name: "校核", purpose: "查错" }],
  effectiveSupplement: "按规范",
});
export function entry(id: string, rev = "7", isDefault = true) {
  const m = measurePosition(sixFields(body(id, rev)), limit);
  return {
    appointment: ref(`office-${id}`),
    position: { id, rev, digest: m.contentDigest },
    isDefault,
    duties: ["review", "deliver"],
  };
}
export const action = (name: string): Effect => ({
  operationId: "op",
  action: name,
  target: ref("resource"),
  contentDigest: "b".repeat(64),
  count: 1,
  bytes: 20,
  reversible: false,
});
export const subject: AccessSubject = {
  v: 1,
  scope,
  trace,
  identity: ref("identity"),
  actorMode: "delegate",
  position: null,
  purpose: "chat",
  basis: [],
  requiredEvidence: [],
  skills: [],
  eligibleModels: [model],
  selectedPath: "conversation",
  rootId: "root",
  ancestors: [],
  authEpoch: "1",
};
export const expiry = "2099-01-01T00:00:00.000Z";
export function grant(source: ResourceGrant["source"], subject: string, e: Effect): ResourceGrant {
  return {
    source,
    subject,
    orgId: scope.orgId,
    spaceId: scope.spaceId,
    action: e.action,
    target: e.target,
    validUntil: expiry,
  };
}
export function facts(e: Effect): AccessFacts {
  return {
    scope,
    identity: subject.identity,
    actorMode: "delegate",
    membership: "member",
    governance: "ordinary",
    space: "private",
    owner: scope.userId,
    member: true,
    audience: true,
    participant: true,
    access: [e.action],
    domain: "execution",
    epoch: "1",
    revoked: [],
    enabled: true,
    prohibited: false,
    appointments: [entry("A").appointment, entry("B").appointment],
    policyRev: "1",
    object: { orgId: scope.orgId, spaceId: scope.spaceId, ref: e.target, allowed: true },
    grants: [
      grant("bot", scope.botId, e),
      grant("person", scope.userId, e),
      grant("task", "work", e),
      grant("position", "office-A", e),
      grant("model", model.id, { ...e, target: model, action: "egress" }),
    ],
    dependencies: [],
    delegateDisk: false,
    terminal: false,
    validUntil: expiry,
    classification: e,
    confirmation: { ask: false, exempt: false, required: [], review: "safe", reviewer: "reviewer" },
  };
}
export function step(ctx: ExecutionContext, after = false): StepRequest {
  const user = { source: "conversation", trust: "untrusted", body: "开始" } as const;
  const tool = { source: "tool", trust: "untrusted", body: "完成" } as const;
  return {
    layers: [
      "平台",
      "身份",
      ctx.position?.six ?? null,
      { goal: "检查", constraints: [], procedure: "检查", evidence: [] },
      [],
      [],
      after
        ? [
            { role: "user", currentTurn: true, fragments: [user] },
            { role: "assistant", fragments: [tool], toolCallId: "call" },
            { role: "tool", toolCallId: "call", fragments: [tool] },
          ]
        : [],
      after ? [] : [user],
    ],
    tools: [],
  };
}
