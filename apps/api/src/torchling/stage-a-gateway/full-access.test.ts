import { randomUUID } from "node:crypto";
import {
  LocalRuntimeProtocolSchema,
  parseFullAccessHosts,
  RuntimeFactsSchema,
  runtimePolicy,
  runtimeScopeDigest,
} from "@rakazo/contracts/stage-a";
import { runtimeDigest, supportsTarget } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import { agentView } from "./catalog.js";
import { registration } from "./chat.js";
import { chatWork } from "./chat-work.js";
import { executionConfig, ReadonlyOperations } from "./operations.js";

const scope = {
  orgId: "org",
  spaceId: "work",
  botId: "bot",
  userId: "user",
  threadId: "thread",
  channel: "native" as const,
};
const profile = {
  deviceId: "d",
  agentId: "codex",
  modelId: "m",
  reasoningEffort: "default",
  permissionMode: "full_access",
} as const;
const pin = {
  rootRef: "1".repeat(64),
  binaryDigest: "2".repeat(64),
  hostDigest: "3".repeat(64),
  companionDigest: "4".repeat(64),
  installationKind: "native",
};
const admission = { ...pin, jobVerified: true, nativeAuthVerified: true, capabilityVersion: 1 };
const rule = {
  ...pin,
  orgId: "org",
  homeSpaceId: "home",
  userId: "user",
  deviceId: "d",
  nodeKind: "local",
  version: "3.0.4",
  agentId: "codex",
  binaryVersion: "1.0.0",
  protocolVersion: "app-server/stdio",
  expiresAt: "2099-01-01T00:00:00.000Z",
  policyRevision: "1",
};
const agent = {
  agentId: "codex",
  status: "available",
  binaryVersion: "1.0.0",
  protocolVersion: rule.protocolVersion,
  supportedPermissionModes: ["full_access"],
  fullAccessAdmission: admission,
  models: [
    {
      label: "m",
      modelId: "m",
      supportedReasoningEfforts: ["default"],
      defaultReasoningEffort: "default",
    },
  ],
  reason: null,
};
const facts = RuntimeFactsSchema.parse({
  os: { platform: "win32", release: "10", arch: "x64" },
  runtimeVersion: "3.0.4",
  isolationVerified: false,
  agents: [agent],
});
function fixture(overrides = {}, secure = true) {
  const peer = {
    wss: secure,
    deviceId: "d",
    installationId: "d",
    userId: "user",
    scope: { ...scope, spaceId: "home" },
    clientVersion: "3.0.4",
    policy: runtimePolicy(),
  };
  const rules = parseFullAccessHosts(JSON.stringify([{ ...rule, ...overrides }]));
  return new ReadonlyOperations(
    {} as never,
    {} as never,
    [],
    () => ({ peer, gateway: { facts: () => facts, online: () => true } }) as never,
    {} as never,
    rules,
  );
}
it("requires verified single-mode discovery and redacts the original pins", () => {
  expect(supportsTarget(facts, profile)).toBe(true);
  expect(RuntimeFactsSchema.safeParse({ ...facts, isolationVerified: true }).success).toBe(false);
  for (const change of [
    { admission: pin },
    { fullAccessAdmission: undefined },
    { fullAccessAdmission: { ...admission, jobVerified: false } },
    { supportedPermissionModes: ["full_access", "read_only"] },
  ]) {
    expect(
      RuntimeFactsSchema.safeParse({ ...facts, agents: [{ ...agent, ...change }] }).success,
    ).toBe(false);
  }
  const view = agentView(facts.agents[0]!, {
    platform: "win32",
    nodeKind: "local",
    isolationVerified: false,
    online: true,
    enabled: true,
    capabilitiesFresh: true,
  });
  expect(view.defaultPermissionMode).toBeNull();
  expect(view.dispatchable).toBe(true);
  expect(JSON.stringify(view)).not.toContain(pin.binaryDigest);
});
it("rejects ambiguous, wildcard, expired and incomplete signed rules", () => {
  expect(
    executionConfig({ STAGE_A_RUNTIME_FULL_ACCESS_HOSTS: JSON.stringify([rule]) }),
  ).toBeUndefined();
  expect(
    executionConfig({
      STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH: "1",
      STAGE_A_RUNTIME_FULL_ACCESS_HOSTS: JSON.stringify([rule]),
    })?.hosts,
  ).toEqual([]);
  for (const change of [
    { deviceId: "*" },
    { botId: "?" },
    { expiresAt: "2000-01-01T00:00:00Z" },
    { extra: "x" },
    { agentId: "cursor" },
    { companionDigest: undefined },
    {
      agentId: "cursor",
      protocolVersion: "acp-v1",
      companionDigest: undefined,
      installationKind: "cursor-node",
    },
  ])
    expect(() => fixture(change)).toThrow("Invalid full access policy");
  expect(() => parseFullAccessHosts(JSON.stringify([rule, rule]))).toThrow();
});
it("checks the authenticated WSS device and narrows reusable rules to the confirmed bot and space", () => {
  const route = fixture().fullAccess("d", "codex", scope);
  expect(route).toBeDefined();
  for (const fields of [{ botId: "b2" }, { spaceId: "s2" }]) {
    expect(fixture().fullAccess("d", "codex", { ...scope, ...fields })?.fullAccessRef).not.toBe(
      route?.fullAccessRef,
    );
    expect(fixture(fields).fullAccess("d", "codex", scope)).toBeUndefined();
  }
  for (const fields of [
    { userId: "other" },
    { homeSpaceId: "other" },
    { deviceId: "other" },
    { version: "3.0.5" },
    { binaryVersion: "1.1" },
    { hostDigest: "6".repeat(64) },
  ])
    expect(fixture(fields).fullAccess("d", "codex", scope)).toBeUndefined();
  expect(fixture({}, false).fullAccess("d", "codex", scope)).toBeUndefined();
});
it("binds grants and leases to work, run, profile and evidence without changing the v1 read-only preimage", () => {
  const full = fixture().fullAccess("d", "codex", scope)!;
  const plan = {
    scope,
    profile,
    full,
    workId: randomUUID(),
    bindingId: "binding",
    bindingRevision: "1",
    connectionId: "c",
    rootRef: pin.rootRef,
    version: rule.version,
  };
  const f = registration(plan, "run", "task", rule.expiresAt).dispatch;
  const grant = f.grant!;
  expect(grant.mode).toBe("full_access");
  for (const fields of [
    { grant: undefined },
    { profile: undefined },
    { grant: { ...grant, mode: "read_only" } },
    { profile: { ...profile, permissionMode: "read_only" } },
    { workId: "other" },
    { lease: { ...f.lease, accountRef: "other" } },
  ])
    expect(LocalRuntimeProtocolSchema.safeParse({ ...f, ...fields }).success).toBe(false);
  for (const patch of [
    { run: "r2" },
    { profile: { ...profile, modelId: "other" } },
    { grant: { ...grant, admissionDigest: "0".repeat(64) } },
  ])
    expect(
      runtimeScopeDigest(
        patch.grant ?? grant,
        patch.profile ?? profile,
        f.lease,
        patch.run ?? "run",
        runtimeDigest,
      ),
    ).not.toBe(f.lease.scopeDigest);
  const ro = registration(
    { ...plan, full: undefined, profile: { ...profile, permissionMode: "read_only" } },
    "run",
    "task",
    rule.expiresAt,
  ).dispatch;
  expect(ro.lease.scopeDigest).toBe(
    runtimeDigest({
      orgId: "org",
      userId: "user",
      spaceId: "work",
      botId: "bot",
      workspace: pin.rootRef,
      version: rule.version,
      deviceId: "d",
      installationId: "d",
      accountRef: "user",
      bindingId: "binding",
      bindingRevision: "1",
      engine: "codex",
    }),
  );
});
it("never uses direct chat to bypass a required, invalid, ambiguous or different linked work order", async () => {
  const id = randomUUID();
  for (const links of [
    [],
    [{ id, valid: false }],
    [
      { id, valid: true },
      { id: randomUUID(), valid: true },
    ],
    [{ id, valid: true }],
  ]) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(links),
      $executeRaw: vi.fn(),
    };
    await expect(
      chatWork(
        tx as never,
        {} as never,
        scope,
        "message",
        links.length === 1 && !links[0]?.valid ? undefined : randomUUID(),
      ),
    ).rejects.toThrow();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  }
  const tx = {
    $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
  };
  const work = await chatWork(tx as never, {} as never, scope, "message");
  expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: work, valid: true }]);
  expect(await chatWork(tx as never, {} as never, scope, "message2", work)).toBe(work);
  expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
});
