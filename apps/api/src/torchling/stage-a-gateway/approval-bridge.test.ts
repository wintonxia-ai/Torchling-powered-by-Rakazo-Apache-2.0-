import { generateKeyPairSync, randomUUID } from "node:crypto";
import type { Scope, WriteGrant } from "@rakazo/contracts/stage-a";
import { DeviceFrameSchema } from "@rakazo/contracts/stage-a";
import { runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import type { ApprovalFrame } from "./approval-bridge.js";
import { ApprovalBridge, approvalSigner, writeCard } from "./approval-bridge.js";
import type { Authority } from "./gateway.js";
import { Gateway } from "./gateway.js";

const scope: Scope = {
  orgId: "o",
  spaceId: "s",
  userId: "u",
  botId: "b",
  channel: "native",
  threadId: "t",
};
const expiry = new Date(Date.now() + 60000).toISOString();
const policy = { policyEpoch: "1", policyDigest: runtimeDigest("policy") };
const root = runtimeDigest("root");
const grant = {
  policy,
  mode: "workspace_write_approved",
  rootRef: runtimeDigest("src"),
  isolation: { worktreeRef: root },
  expiresAt: expiry,
  budget: { maxCount: 2, maxBytes: 10 },
} as WriteGrant;
const approvalId = randomUUID();
const frame: ApprovalFrame = {
  v: 1,
  kind: "approval",
  connectionId: "cx",
  deviceId: "d",
  commandId: "c",
  rpcId: "rpc",
  runId: "r",
  approvalId,
  decision: "pending",
  lease: {
    deviceId: "d",
    accountRef: "u",
    installationId: "d",
    bindingRevision: "1",
    bindingId: "bid",
    scopeDigest: runtimeDigest("s"),
    fence: "1",
    expiresAt: expiry,
  },
  effect: {
    approvalId,
    operationId: randomUUID(),
    action: "file",
    target: { id: randomUUID(), rev: "1", digest: runtimeDigest("t") },
    contentDigest: runtimeDigest("f"),
    bytes: 5,
    count: 1,
    reversible: true,
  },
  write: {
    ...policy,
    isolationDigest: runtimeDigest("job"),
    worktreeRef: root,
    expiresAt: expiry,
    change: { added: 1, removed: 2 },
  },
};
const signer = approvalSigner({
  STAGE_A_RUNTIME_HARNESS_KID: "test",
  STAGE_A_RUNTIME_HARNESS_PKCS8: generateKeyPairSync("ed25519")
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64"),
});
it("accepts only pending device messages and binds every signed decision", () => {
  expect(DeviceFrameSchema.safeParse(frame).success).toBe(true);
  const allowed = signer.sign(frame, "allow", Date.now());
  signer.verify(allowed);
  expect(DeviceFrameSchema.safeParse(allowed).success).toBe(false);
  expect(DeviceFrameSchema.safeParse({ ...allowed, decision: "pending" }).success).toBe(false);
  for (const change of [
    { decision: "deny" as const },
    { rpcId: "other" },
    { effect: { ...frame.effect, bytes: 3 } },
    { lease: { ...frame.lease, fence: "2" } },
  ]) {
    expect(() => signer.verify({ ...allowed, ...change })).toThrow();
  }
});
it("rejects command, budget, tree, target, policy and expiry mismatches", () => {
  for (const effect of [
    { ...frame.effect, action: "command" },
    { ...frame.effect, count: 3 },
    { ...frame.effect, bytes: 11 },
    { ...frame.effect, target: { ...frame.effect.target, id: "path/file" } },
  ]) {
    expect(() => writeCard({ ...frame, effect }, grant, "ask")).toThrow();
  }
  for (const change of [
    { worktreeRef: runtimeDigest("other") },
    { policyEpoch: "2" },
    { expiresAt: new Date(0).toISOString() },
  ]) {
    expect(() =>
      writeCard({ ...frame, write: { ...frame.write!, ...change } }, grant, "ask"),
    ).toThrow();
  }
});
it("reviews only metadata, requires a real decision, orders commit before delivery and rejects replays", async () => {
  const query = vi.fn(async () => ({ rowCount: 1, rows: [] }));
  const pool = { connect: async () => ({ query, release: vi.fn() }) };
  const review = vi.fn(async () => ({ decision: "pass" as const, model: "offline" }));
  const bridge = new ApprovalBridge(pool as never, signer, review, vi.fn());
  const card = await bridge.review(frame, grant, new AbortController().signal);
  expect(card.decision).toBe("pending");
  expect(JSON.stringify(review.mock.calls)).not.toContain(frame.effect.target.id);
  bridge.add({ frame, scope, card });
  expect(bridge.list({ ...scope, userId: "other" })).toEqual([]);
  const deliver = vi.fn(async (a: ApprovalFrame) => {
    signer.verify(a);
    expect(query).toHaveBeenLastCalledWith("COMMIT");
  });
  const revoke = vi.fn(),
    validate = vi.fn();
  const decide = (s = scope) =>
    bridge.decide(s, approvalId, runtimeDigest(card), "allow", validate, deliver, revoke);
  await expect(decide({ ...scope, orgId: "other" })).rejects.toThrow();
  await decide();
  await expect(decide()).rejects.toThrow();
  expect(deliver).toHaveBeenCalledOnce();
  expect(revoke).not.toHaveBeenCalled();
});
it("fails closed when the reviewer cannot make a decision", async () => {
  const bridge = new ApprovalBridge(
    {} as never,
    signer,
    async () => ({ decision: "error", model: "offline" }),
    vi.fn(),
  );
  await expect(bridge.review(frame, grant, new AbortController().signal)).rejects.toThrow();
  expect(bridge.list(scope)).toEqual([]);
});

it("does not send an approval when a delayed commit crosses revocation", async () => {
  let active = true;
  const send = vi.fn();
  const authority = {
    async transmit(_frame, emit) {
      await Promise.resolve();
      active = false;
      emit();
    },
  } as Authority;
  const gateway = new Gateway(
    {
      v: 1,
      connectionId: "cx",
      userId: "u",
      installationId: "d",
      deviceId: "d",
      capabilities: ["runtime.v1"],
    },
    authority,
    send,
  );
  vi.spyOn(gateway, "online").mockReturnValue(true);
  vi.spyOn(gateway, "readyForDispatch").mockReturnValue(true);
  await expect(
    gateway.deliver(signer.sign(frame, "allow", Date.now()), () => active),
  ).rejects.toThrow("offline");
  expect(send).not.toHaveBeenCalled();
});
