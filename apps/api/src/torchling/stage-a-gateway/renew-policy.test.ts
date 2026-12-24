import { generateKeyPairSync } from "node:crypto";
import type { ReadonlyRegistration, Scope } from "@rakazo/contracts/stage-a";
import { assertPolicyHead, readPolicyEpoch, runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import { readRuntimePolicy } from "./approval-bridge.js";
import { registration } from "./chat.js";
import { Delivery, renewal } from "./delivery.js";
import { signingKey } from "./harness-envelope.js";

const scope: Scope = {
  orgId: "o",
  spaceId: "s",
  botId: "b",
  userId: "u",
  threadId: "t",
  channel: "native",
};
const policy = { policyEpoch: "7", policyDigest: runtimeDigest("policy") };
const now = Date.now();
const expiresAt = new Date(now + 90000).toISOString();
const key = generateKeyPairSync("ed25519")
  .privateKey.export({ type: "pkcs8", format: "der" })
  .toString("base64");
const rootRef = runtimeDigest("tree");
const admissionDigest = runtimeDigest("admission");
const plan = {
  scope,
  rootRef,
  workId: "w",
  version: "3.0.9",
  bindingId: "binding",
  bindingRevision: "4",
  connectionId: "cx",
  policy,
  profile: {
    deviceId: "d",
    agentId: "codex" as const,
    permissionMode: "approve_writes" as const,
    modelId: "model",
    reasoningEffort: "default" as const,
  },
  signing: {
    sign: signingKey({ STAGE_A_RUNTIME_HARNESS_KID: "test", STAGE_A_RUNTIME_HARNESS_PKCS8: key }),
    dimensions: { d1: "1", d2: "2", d3: "3", d4: "", basisDigest: runtimeDigest("basis") },
    history: [],
    protocolVersion: "app-server/stdio",
    admissionDigest,
  },
  write: {
    mode: "approve_writes",
    bindingProof: runtimeDigest("binding"),
    budget: { maxCount: 2, maxBytes: 32 },
    admissionDigest,
    isolation: {
      mode: "approve_writes",
      deviceId: "d",
      agentId: "codex",
      runtimeVersion: "3.0.9",
      binaryVersion: "1",
      protocolVersion: "app-server/stdio",
      sourceRootRef: rootRef,
      worktreeRef: runtimeDigest("tmp"),
      baseCommit: "a".repeat(40),
      proofDigest: runtimeDigest("test"),
      sandboxVerified: true,
      jobVerified: true,
      sourceReadOnly: true,
      expiresAt,
    },
  } as const,
};
it("binds a signed restricted dispatch and bounds every permit from the start of its verification", () => {
  const f = registration(plan, "run", "test", expiresAt).dispatch;
  expect(f.grant?.mode).toBe("approve_writes");
  expect(f.lease.scopeDigest).toBe(
    runtimeDigest({
      orgId: "o",
      spaceId: "s",
      userId: "u",
      botId: "b",
      workspace: rootRef,
      version: "3.0.9",
      deviceId: "d",
      installationId: "d",
      accountRef: "u",
      bindingId: "binding",
      bindingRevision: "4",
      engine: "codex",
      domain: "torchling/write/v1",
      runId: "run",
      profileDigest: runtimeDigest(plan.profile),
      mode: "approve_writes",
      workId: "w",
      baseCommit: plan.write.isolation.baseCommit,
      policyDigest: policy.policyDigest,
      admissionDigest,
    }),
  );
  expect(f.grant).not.toHaveProperty("fullAccessRef");
  expect(() => registration({ ...plan, write: undefined }, "run", "test", expiresAt)).toThrow();
  expect(renewal(f, now).policy).toEqual({
    ...policy,
    permitUntil: new Date(now + 4000).toISOString(),
  });
  expect(renewal(f, now + 89999).permitUntil).toBe(expiresAt);
  expect(() => renewal(f, now + 90000)).toThrow();
});
it("does not reuse a prior epoch or silently adopt a relaxed policy", async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ epoch: "7" }] })
    .mockResolvedValueOnce({ rows: [{ epoch: "8" }] })
    .mockResolvedValueOnce({ rows: [] });
  const db = { query } as never;
  expect(await readPolicyEpoch(db, scope)).toBe("7");
  expect(await readPolicyEpoch(db, scope)).toBe("8");
  await expect(readPolicyEpoch(db, scope)).rejects.toThrow();
  for (const next of [
    { ...policy, policyEpoch: "8" },
    { ...policy, policyDigest: runtimeDigest("drift") },
  ]) {
    expect(() => assertPolicyHead(policy, next)).toThrow();
  }
  await expect(
    readRuntimePolicy({ query: vi.fn().mockRejectedValue(Error("offline")) } as never, scope, true),
  ).rejects.toThrow("offline");
});
it.each(["rejected", "stalled"])(
  "revokes a %s 800 ms pulse and never restarts it",
  async (failure) => {
    vi.useFakeTimers();
    try {
      const input: ReadonlyRegistration = registration(plan, "run", "test", expiresAt);
      const f = input.dispatch;
      const db = {
        query: async (sql: string) => ({
          rows: sql.includes("a_local_run")
            ? [
                {
                  checkpoint_ref: JSON.stringify({ ...f, threadId: scope.threadId }),
                  run_id: f.runId,
                  work_id: f.workId,
                  engine_ref: "codex",
                  session_ref: f.operationId,
                  command_id: f.commandId,
                  workspace_ref: f.grant?.rootRef,
                  account_ref: f.lease.accountRef,
                  installation_id: f.deviceId,
                  binding_id: f.lease.bindingId,
                  binding_revision: f.lease.bindingRevision,
                  dispatch_id: f.dispatchId,
                  state: "queued",
                  turn_ref: "reserved",
                },
              ]
            : [],
        }),
        release: vi.fn(),
      };
      const deliver = vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockImplementationOnce(() =>
          failure === "stalled" ? new Promise(() => {}) : Promise.reject(Error("revoked")),
        );
      const revoke = vi.fn();
      const slot = {
        peer: { connectionId: f.connectionId },
        gateway: { readyForDispatch: () => true, deliver, revoke },
      };
      const delivery = new Delivery(
        { connect: async () => db } as never,
        () => slot as never,
        new AbortController().signal,
      );
      await delivery.committed(input);
      expect(delivery.isActive("run")).toBe(true);
      await vi.advanceTimersByTimeAsync(799);
      expect(deliver).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      if (failure === "stalled") {
        expect(revoke).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(3200);
        expect(deliver.mock.calls[2]?.[1]()).toBe(false);
      }
      expect(delivery.isActive("run")).toBe(false);
      expect(revoke).toHaveBeenCalledWith("run", f.lease.fence);
      await vi.advanceTimersByTimeAsync(5000);
      expect(deliver).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  },
);
