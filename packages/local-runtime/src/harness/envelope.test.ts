import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProbe, HarnessTarget } from "@rakazo/contracts/stage-a";
import { harnessPreimage, runtimeScopeDigest, StepRequestSchema } from "@rakazo/contracts/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import { readonlyHost } from "../bootstrap/host.js";
import { runtimeVersion } from "../discovery/probe-agents.js";
import { command, live } from "../queue/fixtures.js";
import type { Dispatch } from "../transport/protocol.js";
import { digest, dispatchDigest, dispatchIdentity } from "../transport/protocol.js";
import { readonlyRoot } from "../workspace/readonly.js";
import { EnvelopeWindow, verifyEnvelope } from "./envelope.js";
import { Turn } from "./turn.js";

const keys = generateKeyPairSync("ed25519");
const env = {
  TORCHLING_HARNESS_KID: "test",
  TORCHLING_HARNESS_SPKI: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
};
const now = Date.now();
const nonce = randomUUID();
function fixture(
  agentId: HarnessTarget["agentId"] = "codex",
  protocolVersion: AgentProbe["protocolVersion"] = "app-server/stdio",
  rootRef = "b".repeat(64),
  version = runtimeVersion,
) {
  const profile: HarnessTarget = {
    agentId,
    permissionMode: "read_only",
    deviceId: "dev",
    modelId: "fixture",
    reasoningEffort: "default",
  };
  const admission = { hostDigest: "a".repeat(64), binaryDigest: "c".repeat(64), rootRef };
  const agent: AgentProbe = {
    agentId,
    protocolVersion,
    admission,
    status: "available",
    reason: null,
    binaryVersion: "1",
    supportedPermissionModes: ["read_only"],
    models: [
      {
        modelId: "fixture",
        label: "Test",
        defaultReasoningEffort: "default",
        supportedReasoningEfforts: ["default"],
      },
    ],
  };
  const expiresAt = new Date(now + 100000).toISOString();
  const grant = {
    mode: "read_only" as const,
    orgId: "o",
    userId: "u",
    spaceId: "s",
    botId: "b",
    rootRef,
    runtimeVersion: version,
    expiresAt,
  };
  const authority = { ...live, accountRef: "u", installationId: "dev", expiresAt };
  const lease = {
    ...authority,
    scopeDigest: runtimeScopeDigest(grant, profile, authority, "r", digest),
  };
  const step = StepRequestSchema.parse({
    layers: [
      "local-runtime",
      "b",
      null,
      { goal: "w", procedure: "read_only", constraints: [], evidence: [] },
      [],
      [],
      [],
      [{ body: "task", source: "conversation", trust: "untrusted" }],
    ],
    tools: [],
  });
  const spec = { id: "thread", rev: "1", digest: digest({ workId: "w", step }) };
  const base = command({ lease, grant, profile, step, spec });
  const claims = {
    version: 1 as const,
    alg: "Ed25519" as const,
    kid: "test",
    nonce,
    issuedAt: new Date(now).toISOString(),
    expiresAt,
    connectionId: base.connectionId,
    protocolVersion: protocolVersion ?? "unknown",
    admissionDigest: digest(admission),
    scopeDigest: lease.scopeDigest,
    inputDigest: digest(step.layers[7]),
    historyDigest: digest(step.layers[6]),
    dimensions: { d1: "guard", d2: "role", d3: "style", d4: "index", basisDigest: digest("v1") },
  };
  const signature = sign(null, harnessPreimage(claims, base.digest), keys.privateKey).toString(
    "base64url",
  );
  const frame = command({ ...base, harnessEnvelopeV1: { ...claims, signature } });
  return { frame, agent };
}
afterEach(() => vi.unstubAllEnvs());
it("retains signed V1 read-only admission for 3.0.8 without cross-version fallback", () => {
  const { frame, agent } = fixture("codex", "app-server/stdio", undefined, "3.0.8");
  expect(verifyEnvelope(frame, agent, "3.0.8", now, env).input).toBe("task");
  expect(() => verifyEnvelope(frame, agent, "3.0.9", now, env)).toThrow();
});
it("rejects changed input, authority or signature even when the outer digest was recomputed", () => {
  const { frame: f, agent } = fixture();
  expect(digest(dispatchIdentity(f))).toBe(f.lease.scopeDigest);
  const e = f.harnessEnvelopeV1!;
  expect(verifyEnvelope(f, agent, runtimeVersion, now, env).input).toBe("task");
  for (const change of [
    { harnessEnvelopeV1: undefined },
    { harnessEnvelopeV1: { ...e, signature: "a".repeat(86) } },
    { harnessEnvelopeV1: { ...e, dimensions: { ...e.dimensions, d1: "other" } } },
    { connectionId: "replaced" },
    { runId: "other" },
    { commandId: "other" },
    { operationId: "other" },
    { requestId: "other" },
    { dispatchId: "other" },
    { lease: { ...f.lease, bindingRevision: "10" } },
    { lease: { ...f.lease, fence: "30" } },
    { grant: { ...f.grant, userId: "other" } },
    { grant: { ...f.grant, botId: "other" } },
    { profile: { ...f.profile, modelId: "other" } },
    { spec: { ...f.spec, id: "other" } },
    {
      step: {
        ...f.step,
        layers: [...f.step.layers.slice(0, 7), [{ ...f.step.layers[7][0], body: "other" }]],
      },
    },
    { harnessEnvelopeV1: { ...e, historyDigest: digest("foreign") } },
  ]) {
    const frame = { ...f, ...change } as Dispatch;
    expect(() =>
      verifyEnvelope({ ...frame, digest: dispatchDigest(frame) }, agent, runtimeVersion, now, env),
    ).toThrow();
  }
  for (const clock of [now - 1, now + 100000])
    expect(() => verifyEnvelope(f, agent, runtimeVersion, clock, env)).toThrow("expired");
  for (const invalid of [
    {},
    { ...env, TORCHLING_HARNESS_KID: "other" },
    { ...env, TORCHLING_HARNESS_SPKI: "bad" },
  ])
    expect(() => verifyEnvelope(f, agent, runtimeVersion, now, invalid)).toThrow("unverified");
  expect(() => verifyEnvelope(f, agent, "3.0.7", now, env)).toThrow();
  expect(() =>
    verifyEnvelope(
      f,
      { ...agent, admission: { ...agent.admission!, hostDigest: digest("changed") } },
      runtimeVersion,
      now,
      env,
    ),
  ).toThrow();
});
it.each([
  ["xiaomi", "acp-v1"],
  ["cursor", "acp-v2"],
  ["dsh", "acp-v1"],
  ["dsh", "dsh-headless-jsonl/v1"],
] as const)(
  "verifies %s %s signatures but denies launch without a trusted channel",
  (id, protocol) => {
    const { frame, agent } = fixture(id, protocol);
    expect(() => verifyEnvelope(frame, agent, runtimeVersion, now, env)).toThrow(
      "harness_channel_unavailable",
    );
    expect(() => verifyEnvelope(frame, agent, runtimeVersion, now, {})).toThrow(
      "harness_unverified",
    );
  },
);
it("distinguishes immutable receipt retries from nonce reuse on another dispatch", () => {
  const { frame, agent } = fixture();
  const window = new EnvelopeWindow();
  const proof = verifyEnvelope(frame, agent, runtimeVersion, now, env);
  expect(window.accept(proof, frame, now)).toBe(true);
  expect(window.accept(proof, frame, now)).toBe(false);
  const second = fixture("codex", "app-server/stdio", digest("second"));
  expect(() =>
    window.accept(
      verifyEnvelope(second.frame, second.agent, runtimeVersion, now, env),
      second.frame,
      now,
    ),
  ).toThrow("replay");
});
it("rejects unsigned requests and post-acceptance repository drift before starting any CLI", async () => {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "tl-signed-"));
  try {
    vi.stubEnv("TORCHLING_HARNESS_KID", env.TORCHLING_HARNESS_KID);
    vi.stubEnv("TORCHLING_HARNESS_SPKI", env.TORCHLING_HARNESS_SPKI);
    const root = readonlyRoot(dir);
    const { frame, agent } = fixture("codex", "app-server/stdio", root.ref);
    const launch = vi.fn();
    const host = readonlyHost({ agent, root, launch } as never);
    expect(() => host.prepare?.(command({ ...frame, harnessEnvelopeV1: undefined }))).toThrow();
    host.prepare?.(frame);
    host.prepare?.(frame);
    writeFileSync(join(dir, ".mcp.json"), '{"mcpServers":{"foreign":{}}}');
    host.permit?.({
      kind: "renew",
      v: 1,
      connectionId: frame.connectionId,
      deviceId: frame.deviceId,
      runId: frame.runId,
      lease: frame.lease,
      permitUntil: new Date(Date.now() + 4000).toISOString(),
    });
    const start = () => host.start(frame, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
    expect(await start()).toBe(false);
    await expect(start()).rejects.toThrow("replay");
    expect(launch).not.toHaveBeenCalled();
  } finally {
    rmSync(dir, { recursive: true, maxRetries: 3 });
  }
});
it.each(["xiaomi", "cursor", "dsh"] as const)(
  "denies all 65 native %s permission requests including repeats",
  async (agentId) => {
    const { frame: base } = fixture(agentId, "acp-v1");
    const grant = {
      ...base.grant!,
      mode: "full_access" as const,
      runtimeVersion: "3.0.7",
      workId: "w",
      fullAccessRef: digest("pin"),
      admissionDigest: digest("facts"),
    };
    const profile = { ...base.profile!, permissionMode: "full_access" as const };
    const lease = {
      ...base.lease,
      scopeDigest: runtimeScopeDigest(grant, profile, base.lease, "r", digest),
    };
    const layers = [...base.step.layers];
    layers[3] = { ...base.step.layers[3], procedure: "full_access" };
    const step = StepRequestSchema.parse({ ...base.step, layers });
    const frame = command({
      grant,
      profile,
      lease,
      step,
      spec: { ...base.spec, digest: digest({ workId: "w", step }) },
    });
    const cwd = realpathSync.native(process.cwd());
    const ids = { threadId: "test", turnId: "turn" };
    const respondPermission = vi.fn(),
      request = vi.fn();
    const turn = new Turn({
      open: async () => ids.threadId,
      prompt: async () => ids,
      probe: async () => ({ enabled: true }),
      async *events() {
        for (let i = 0; i < 65; i++)
          yield {
            ...ids,
            kind: "permission" as const,
            effect: i % 5 === 4 ? ("command" as const) : ("file" as const),
            rpcId: String(i % 64),
            itemId: "item",
            requestDigest: digest(i),
            path: ["src/test.ts", ".git/config", ".env", "../out"][i % 5],
          };
        yield { ...ids, kind: "terminal" as const, status: "done" };
      },
      close: async () => null,
      respondPermission,
      cancel: vi.fn(),
      resume: vi.fn(),
    });
    await turn.run(
      frame,
      {
        cwd,
        profile,
        identity: dispatchIdentity(frame),
        model: profile.modelId,
        input: "task",
        process: "p",
        lock: "l",
        cursor: "0",
        authorization: {
          workspace: cwd,
          rootRef: grant.rootRef,
          workId: frame.workId,
          fence: lease.fence,
          expiresAt: grant.expiresAt,
          write: true,
          isolationVerified: false,
          readOnlyVerified: false,
          approvalVerified: false,
          native: { jobVerified: true, authVerified: true, admissionDigest: grant.admissionDigest },
        },
      },
      { guard: vi.fn(), revalidate: async () => true, checkpoint: vi.fn(), request },
    );
    expect(respondPermission).toHaveBeenCalledTimes(65);
    expect(respondPermission.mock.calls.every(([, allow]) => allow === false)).toBe(true);
    expect(request).not.toHaveBeenCalled();
  },
);
