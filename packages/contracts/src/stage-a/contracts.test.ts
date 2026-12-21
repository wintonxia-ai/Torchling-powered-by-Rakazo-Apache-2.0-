import { describe, expect, it } from "vitest";
import * as dto from "./dto.js";
import {
  unknownBillingLeaseExpired as billing,
  ConcurrentRecallRevokeSchema,
  MultiPositionAfterToolSchema,
  multiPositionAfterTool as multi,
  concurrentRecallRevoke as recall,
  UnknownBillingLeaseExpiredSchema,
} from "./fixtures/index.js";
import * as api from "./index.js";

const { after, step, snapshot, initial } = multi;
const { frame, replay, newAttempt } = billing;
const ref = after.identity;
const valid = { v: 1, operationId: "read", target: ref, input: initial.layers[7] };
const header = { v: 1, connectionId: "connection", deviceId: "device", runId: "run" };
const command = { ...header, commandId: "cmd" };
if (frame.kind !== "renew") throw new Error("Missing renewal");
const lease = frame.lease;
const dispatch = {
  ...command,
  kind: "dispatch",
  dispatchId: "d",
  workId: "w",
  requestId: "req",
  operationId: "op",
  lease,
  step,
  spec: ref,
  digest: ref.digest,
};
describe("v1 boundaries", () => {
  it("round-trips all three fixtures through their schemas", () => {
    for (const [schema, value] of [
      [MultiPositionAfterToolSchema, multi],
      [ConcurrentRecallRevokeSchema, recall],
      [UnknownBillingLeaseExpiredSchema, billing],
    ] as const)
      expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
    expect(Object.isFrozen(after.position?.six)).toBe(true);
    expect(Object.keys(multi.debug.metrics)).toHaveLength(8);
    expect(api.PromptLayerOrder).toEqual([
      "platform",
      "identity",
      "position",
      "task",
      "skills",
      "memory",
      "history",
      "latest",
    ]);
  });
  it("accepts only bounded client commands without delegated authority", () => {
    expect(dto.ClientCommandSchema.parse(valid)).toEqual(valid);
    expect("ExecutionContextSchema" in dto).toBe(false);
    for (const body of [
      after,
      snapshot,
      { ...valid, v: 2 },
      { ...valid, actor: "me" },
      { ...valid, role: "owner" },
      { ...valid, allowed: true },
      { ...valid, context: after },
      { ...valid, snapshot },
      { ...valid, input: step.layers[4] },
      { ...valid, input: [{ source: "file", trust: "untrusted", body: "\ud800" }] },
    ])
      expect(api.ClientCommandSchema.safeParse(body).success).toBe(false);
  });
  it("rejects unknown deep fields, broken dispatch lineage and invalid permission gates", () => {
    for (const invalid of [
      { v: 0 },
      { trace: { ...after.trace, dispatchId: undefined } },
      { dispatchReceipt: undefined },
      { scope: { ...after.scope, admin: true } },
      { permission: { ...after.permission, layers: after.permission.layers.slice(0, 3) } },
      { permission: { ...after.permission, allowed: false } },
      { position: { ...after.position, limit: 1 } },
      { selectedModel: { ...after.selectedModel, rev: "2" } },
    ])
      expect(api.ExecutionContextSchema.safeParse({ ...after, ...invalid }).success).toBe(false);
  });
  it("pins tenant, space, resource domain, version and digest from the server", () => {
    const expected = { orgId: "org", spaceId: "space", domain: "skill", ref };
    const boundary = api.referenceFor(expected);
    expect(boundary.parse(expected)).toEqual(expected);
    for (const delta of [
      { orgId: "other" },
      { spaceId: "elsewhere" },
      { domain: "position" },
      { ref: { ...ref, rev: "1" } },
      { ref: { ...ref, digest: "f".repeat(64) } },
    ])
      expect(boundary.safeParse({ ...expected, ...delta }).success).toBe(false);
  });
  it("only permits five levels for every dimension and refuses negative resources", () => {
    for (const key of Object.keys(snapshot.personality)) {
      for (const n of [0, 25, 50, 75, 100])
        expect(
          api.PersonalitySixDimsSchema.safeParse({ ...snapshot.personality, [key]: n }).success,
        ).toBe(true);
      expect(
        api.PersonalitySixDimsSchema.safeParse({ ...snapshot.personality, [key]: 51 }).success,
      ).toBe(false);
    }
    for (const key of Object.keys(snapshot.actual))
      expect(
        api.RuntimeSnapshotSchema.safeParse({
          ...snapshot,
          actual: { ...snapshot.actual, [key]: key === "costMicros" ? "-1" : -1 },
        }).success,
      ).toBe(false);
    expect(
      api.UsageReceiptSchema.safeParse({ ...billing.receipt, status: "confirmed" }).success,
    ).toBe(false);
  });
  it("validates all review outcomes without mixing variant fields", () => {
    const { subject, basis, reasons, deltaDigest, constraints } = multi.review;
    const base = { subject, basis, reasons, deltaDigest, constraints };
    const findings = ["1", "2", "3", "4", "5", "6"];
    for (const variant of [
      { status: "exempt", why: "unchanged" },
      { status: "revise", findings, diff: ref, nextDraft: ref },
      { status: "conflict", findings, options: ["one", "two"] },
    ])
      expect(api.IntentReviewDecisionSchema.safeParse({ ...base, ...variant }).success).toBe(true);
    expect(
      api.IntentReviewDecisionSchema.safeParse({ ...multi.review, why: "unexpected" }).success,
    ).toBe(false);
  });
  it("parses every protocol variant and rejects device-originated dispatch or mismatched leases", () => {
    const hello = {
      v: 1,
      connectionId: "c",
      deviceId: "device",
      installationId: "i",
      cursors: [{ runId: "run", ack: "0" }],
    };
    const variants = [
      { ...hello, kind: "hello" },
      { ...hello, kind: "resume" },
      { kind: "heartbeat", v: 1, connectionId: "c", deviceId: "device", active: [] },
      { ...command, kind: "accepted", digest: ref.digest },
      dispatch,
      frame,
      {
        ...command,
        kind: "approval",
        approvalId: "a",
        rpcId: "r",
        decision: "pending",
        effect: after.permission.action,
        lease,
      },
      { ...command, kind: "cancel", dispositionId: "stop", fence: "1" },
      { ...header, kind: "event", seq: "2", fence: "1", eventId: "e", code: "done", payload: ref },
      { ...header, kind: "ack", throughSeq: "2" },
      { ...header, kind: "gap", fromSeq: "1" },
    ];
    for (const v of variants) expect(api.LocalRuntimeProtocolSchema.parse(v)).toEqual(v);
    expect(api.DeviceFrameSchema.safeParse(dispatch).success).toBe(false);
    for (const change of [{ deviceId: "other" }, { v: 2 }, { actor: "spoof" }])
      expect(api.LocalRuntimeProtocolSchema.safeParse({ ...frame, ...change }).success).toBe(false);
  });
  it.each(["-1", "+1", "0.0", "01", "1e4", " 3", "", 3])(
    "rejects invalid seq and fence %j",
    (bad) => {
      expect(api.LeaseSchema.safeParse({ ...lease, fence: bad }).success).toBe(false);
      expect(api.StreamFrameSchema.safeParse({ ...recall.late, seq: bad }).success).toBe(false);
    },
  );
  it("fails closed on every unconfigured port", async () => {
    const ports = api.createFailClosedStageAPorts();
    expect(Object.keys(ports)).toHaveLength(32);
    for (const method of Object.values(ports)) {
      const result = await Reflect.apply(method, ports, []);
      expect(api.RejectionSchema.parse(result)).toMatchObject({
        code: "STAGE_A_UNAVAILABLE",
        safeToRetry: false,
      });
    }
  });
});

it("rejects a stale or cross-binding runtime lease even on an otherwise valid frame", () => {
  const current = api.currentLeaseFor(lease, "2026-12-16T00:00:00Z");
  expect(current.parse(lease)).toEqual(lease);
  for (const delta of [
    { fence: "9007199254740992" },
    { bindingRevision: "4" },
    { installationId: "other" },
    { accountRef: "other" },
    { scopeDigest: "b".repeat(64) },
  ])
    expect(current.safeParse({ ...lease, ...delta }).success).toBe(false);
  expect(api.currentLeaseFor(lease, billing.now).safeParse(lease).success).toBe(false);
});
it("round-trips the versioned source for all four mode presets", () => {
  const presets = api.PresetNameSchema.options.map((name) => ({
    name,
    dims: snapshot.personality,
    source: ref,
  }));
  const config = { v: 1, policy: ref, presets };
  expect(api.StageAConfigSchema.parse(config)).toEqual(config);
  expect(
    api.StageAConfigSchema.safeParse({
      ...config,
      presets: presets.map((p) => ({ ...p, name: presets[0]?.name })),
    }).success,
  ).toBe(false);
});
describe("P1 operation scope", () => {
  it("distinguishes a replay from a new attempt under the original billing root", () => {
    const { previous, current } = replay;
    expect(api.OperationTransitionSchema.parse(newAttempt).current.operationId).not.toBe(
      current.operationId,
    );
    const settled = new Set(
      [previous, current].map(({ orgId, actor, operationId, action }) =>
        JSON.stringify([orgId, actor, operationId, action]),
      ),
    );
    expect(settled.size).toBe(billing.settlementsAfterReplay);
    for (const delta of [
      { action: "other" },
      { actor: "other" },
      { orgId: "other" },
      { digest: "f".repeat(64) },
      { operationId: "new" },
      { rootId: "other" },
    ])
      expect(
        api.OperationTransitionSchema.safeParse({ ...replay, current: { ...current, ...delta } })
          .success,
      ).toBe(false);
    expect(api.OperationTransitionSchema.safeParse({ ...newAttempt, current }).success).toBe(false);
    expect(
      api.OperationTransitionSchema.safeParse({
        ...newAttempt,
        current: { ...newAttempt.current, rootId: "other" },
      }).success,
    ).toBe(false);
  });
});
describe("P1 revocation scope", () => {
  it("clears both debug entries and denies reads without cancelling authorized I2 at v7", () => {
    expect(recall.debugRevocation).toEqual(multi.debugRevocation);
    const r = multi.debugRevocation;
    expect(r.cleared).toEqual(["management", "bubble"]);
    expect(r.nextReadStatus).toBe(403);
    expect(after.trace.inferenceId).toBe("I2");
    expect(after.position).toMatchObject({ locked: true, primary: { rev: "7" } });
    expect(after.permission.allowed).toBe(true);
    for (const domain of ["debug", "conversation", "execution"])
      expect(api.StatusFrameSchema.safeParse({ ...r.frame, domain }).success).toBe(true);
    expect(api.StatusFrameSchema.safeParse({ ...r.frame, domain: undefined }).success).toBe(false);
    expect(api.StatusFrameSchema.safeParse({ ...r.frame, domain: "all" }).success).toBe(false);
  });
});
describe("P1 layer and tool ordering", () => {
  const [user, call, result] = step.layers[6];
  it("rejects duplicate layers, arbitrary tools and forged trust", () => {
    expect(
      api.StepRequestSchema.safeParse({ ...step, layers: [...step.layers, step.layers[2]] })
        .success,
    ).toBe(false);
    expect(
      api.StepRequestSchema.safeParse({ ...step, tools: [...step.tools, ...step.tools] }).success,
    ).toBe(false);
    expect(api.StepRequestSchema.safeParse({ ...step, snapshot }).success).toBe(false);
    expect(
      api.DataFragmentSchema.safeParse({ source: "tool", trust: "approvedSkill", body: "x" })
        .success,
    ).toBe(false);
    expect(() => api.buildRegisteredStep(step.layers, ["other"], new Map())).toThrow();
    expect(
      api.buildRegisteredStep(
        step.layers,
        ["read"],
        new Map(step.tools.map((tool) => [tool.name, tool])),
      ),
    ).toEqual(step);
  });
  it.each(["继续", "确认"])(
    "allows %s again in a later turn and rejects duplicates within this turn",
    (body) => {
      const fragment = { ...initial.layers[7][0]!, body };
      const old = { role: "user", fragments: [fragment] };
      const past = [old, { role: "assistant", fragments: [{ ...fragment, body: "已处理" }] }];
      const parse = (h: unknown[], latest: unknown[]) =>
        api.StepRequestSchema.safeParse({
          ...step,
          layers: [...step.layers.slice(0, 6), h, latest],
        }).success;
      expect(parse(past, [fragment])).toBe(true);
      expect(parse(past, [fragment, fragment])).toBe(false);
      const marked = { ...old, currentTurn: true };
      expect(parse([...past, marked, call, result], [])).toBe(true);
      expect(
        parse([...past, { ...marked, fragments: [fragment, fragment] }, call, result], []),
      ).toBe(false);
      expect(parse([...past, marked, call, result], [fragment])).toBe(false);
    },
  );
  it("rejects missing, unpaired, reused and reordered tool ids and duplicate current input", () => {
    const bad = [
      [user, result],
      [user, call],
      [user, call, { ...result, toolCallId: undefined }],
      [user, call, { ...result, toolCallId: "other" }],
      [user, call, result, result],
      [user, user, call, result],
      [call, result, user],
      [call, user, result],
      [user, call, result, call, result],
    ];
    for (const history of bad)
      expect(
        api.StepRequestSchema.safeParse({
          ...step,
          layers: [...step.layers.slice(0, 6), history, []],
        }).success,
      ).toBe(false);
    expect(
      api.StepRequestSchema.safeParse({
        ...step,
        layers: [...step.layers.slice(0, 7), initial.layers[7]],
      }).success,
    ).toBe(false);
  });
});
describe("P1 partial recall", () => {
  it("keeps delivered, stopped and pending branches separate", () => {
    expect(recall.pending).toMatchObject({
      receipts: [{ id: "already-delivered" }],
      stoppedBranches: [{ runId: "A" }],
      pendingRuns: ["B"],
    });
    expect(
      api.RecallAndStopStateSchema.safeParse({ ...recall.pending, pendingRuns: ["A"] }).success,
    ).toBe(false);
    for (const variant of [
      { state: "active" },
      { state: "queuedCancelled", dispositionId: "d", neverStarted: true },
      { state: "completed", dispositionId: "d", receipts: [ref], irreversible: true },
    ])
      expect(api.RecallAndStopStateSchema.safeParse(variant).success).toBe(true);
  });
  it("denies stopped if any exit or release evidence is missing or a run remains", () => {
    for (const delta of [
      { exitProof: [] },
      { exitProof: [ref] },
      { exitProof: undefined },
      { locksReleased: undefined },
      { locksReleased: false },
      { pendingRuns: ["B"] },
      { stoppedBranches: [{ runId: "A", exitProof: [], locksReleased: true }] },
    ])
      expect(api.RecallAndStopStateSchema.safeParse({ ...recall.final, ...delta }).success).toBe(
        false,
      );
  });
});
