import {
  HarnessTargetSchema,
  LocalRuntimeProtocolSchema,
  PairExchangeSchema,
} from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import {
  inventoryFacts,
  newPairCode,
  profileDigest,
  RuntimeFailure,
  runtimeDigest,
  supportsTarget,
} from "./profiles.js";

it("identifies the local execution binding on a forbidden request", () => {
  const failure = new RuntimeFailure("FORBIDDEN");
  expect(failure.status).toBe(403);
  expect(failure.body().message).toBe("当前账号无权管理此电脑或 Bot 的本地执行端绑定");
});

const raw = {
  v: 1,
  kind: "inventory",
  connectionId: "6f3e2d10-1111-4000-8000-000000000001",
  deviceId: "dev_win_local_01",
  probeRequestId: "7a4b5c60-2222-4000-8000-000000000002",
  nodeKind: "local",
  os: { platform: "win32", release: "10.0.26100", arch: "x64" },
  runtimeVersion: "3.0.1-stage-a",
  hostname: "WORKSTATION-WIN11",
  isolationVerified: true,
  probedAt: "2026-12-18T04:01:00.000Z",
  capabilitiesDigest: "9285965afedf0e1fb22242d2b16a5db8db10dc601173e038920c66d174834d10",
  agents: [
    {
      agentId: "codex",
      status: "available",
      binaryVersion: "0.177.4",
      protocolVersion: "app-server/stdio",
      reason: null,
      models: [
        {
          modelId: "gpt-5.3-codex",
          label: "GPT-5.3 Codex",
          supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
          defaultReasoningEffort: "medium",
        },
      ],
      supportedPermissionModes: ["read_only", "approve_writes", "workspace_write_approved"],
    },
  ],
};
const target = HarnessTargetSchema.parse({
  deviceId: "dev_win_local_01",
  agentId: "codex",
  modelId: "gpt-5.3-codex",
  reasoningEffort: "medium",
  permissionMode: "approve_writes",
});
function sample() {
  const frame = LocalRuntimeProtocolSchema.parse(raw);
  if (frame.kind !== "inventory") throw Error("unexpected frame");
  return frame;
}
it("reproduces the locked inventory digest independently of key order or device identity", () => {
  const facts = inventoryFacts(sample());
  expect(runtimeDigest(facts)).toBe(raw.capabilitiesDigest);
  expect(runtimeDigest(Object.fromEntries(Object.entries(facts).reverse()))).toBe(
    raw.capabilitiesDigest,
  );
  expect(() => inventoryFacts({ ...sample(), isolationVerified: false })).toThrow();
  expect(supportsTarget(facts, target)).toBe(false); // Discovery without per-engine proof.
});
it.each([
  { deviceId: "other" },
  { permissionMode: "read_only" },
  { modelId: "other" },
  { reasoningEffort: "high" },
])("binds the exact profile %j", (change) => {
  expect(profileDigest(HarnessTargetSchema.parse({ ...target, ...change }))).not.toBe(
    profileDigest(target),
  );
});
it.each(["cursor", "dsh", "claude", "other"])("does not dispatch %s by name", (agentId) => {
  const other = HarnessTargetSchema.safeParse({ ...target, agentId });
  if (other.success) expect(supportsTarget(inventoryFacts(sample()), other.data)).toBe(false);
  else expect(other.error.issues.length).toBeGreaterThan(0);
});
it("requires a matching effort, OS, isolation, model and permission set", () => {
  const facts = inventoryFacts(sample());
  expect(supportsTarget({ ...facts, isolationVerified: false }, target)).toBe(false);
  expect(supportsTarget({ ...facts, os: { ...facts.os, platform: "linux" } }, target)).toBe(false);
  expect(supportsTarget(facts, { ...target, modelId: "absent" })).toBe(false);
  expect(
    supportsTarget(
      { ...facts, agents: facts.agents.map((a) => ({ ...a, supportedPermissionModes: [] })) },
      target,
    ),
  ).toBe(false);
  expect(
    supportsTarget(
      {
        ...facts,
        agents: facts.agents.map((a) => ({
          ...a,
          models: a.models.map((m) => ({ ...m, supportedReasoningEfforts: [] })),
        })),
      },
      target,
    ),
  ).toBe(false);
});
it("issues grouped Crockford codes and rejects tenant injection", () => {
  const codes = new Set(Array.from({ length: 128 }, newPairCode));
  expect(codes.size).toBe(128);
  for (const code of codes) {
    const body = {
      ...{
        code: "TLP-ABCDEFG-HJKMNPQ-RSTVWX-YZ0123",
        name: "机房构建机-Win03",
        platform: "win32",
        osVersion: "Windows Server 2022 (x64)",
        runtimeVersion: "3.0.1-stage-a",
      },
      code,
    };
    expect(PairExchangeSchema.safeParse(body).success).toBe(true);
    expect(PairExchangeSchema.safeParse({ ...body, userId: "other" }).success).toBe(false);
  }
});

it.each([
  ["codex", "app-server/stdio"],
  ["cursor", "acp-v1"],
  ["xiaomi", "acp-v2"],
  ["dsh", "dsh-headless-jsonl/v1"],
  ["dsh", "acp-v1"],
] as const)("binds only proven %s on %s", (agentId, protocolVersion) => {
  const facts = inventoryFacts(sample());
  const profile = HarnessTargetSchema.parse({ ...target, agentId, permissionMode: "read_only" });
  const a = facts.agents[0];
  if (!a) throw Error("missing fixture");
  Object.assign(a, {
    agentId,
    protocolVersion,
    supportedPermissionModes: ["read_only"],
    admission: {
      rootRef: "a".repeat(64),
      binaryDigest: "b".repeat(64),
      hostDigest: "c".repeat(64),
    },
  });
  expect(supportsTarget(facts, profile)).toBe(true);
  expect(supportsTarget(facts, { ...profile, modelId: "missing" })).toBe(false);
  a.protocolVersion = "unknown";
  expect(supportsTarget(facts, profile)).toBe(false);
});
it.each(["approve_writes", "workspace_write_approved"] as const)(
  "requires matching fresh isolation for %s",
  (permissionMode) => {
    const facts = inventoryFacts(sample()),
      agent = facts.agents[0]!;
    const p = { ...target, permissionMode };
    facts.runtimeVersion = "3.0.9";
    agent.supportedPermissionModes = [permissionMode];
    agent.admission = {
      binaryDigest: "a".repeat(64),
      hostDigest: "b".repeat(64),
      rootRef: "c".repeat(64),
    };
    expect(supportsTarget(facts, p)).toBe(false);
    agent.isolation = {
      mode: permissionMode,
      deviceId: p.deviceId,
      agentId: "codex",
      protocolVersion: "app-server/stdio",
      runtimeVersion: "3.0.9",
      binaryVersion: agent.binaryVersion!,
      sourceRootRef: agent.admission.rootRef,
      worktreeRef: "d".repeat(64),
      baseCommit: "e".repeat(40),
      proofDigest: "f".repeat(64),
      sandboxVerified: true,
      jobVerified: true,
      sourceReadOnly: true,
      expiresAt: new Date(Date.now() + 30000).toISOString(),
    };
    expect(supportsTarget(facts, p)).toBe(true);
    expect(supportsTarget({ ...facts, runtimeVersion: "3.0.8" }, p)).toBe(false);
    expect(supportsTarget(facts, { ...p, deviceId: "other" })).toBe(false);
    expect(supportsTarget({ ...facts, isolationVerified: false }, p)).toBe(false);
    agent.isolation.expiresAt = new Date(0).toISOString();
    expect(supportsTarget(facts, p)).toBe(false);
  },
);
