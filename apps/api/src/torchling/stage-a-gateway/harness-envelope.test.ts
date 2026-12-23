import { generateKeyPairSync, randomUUID } from "node:crypto";
import type { AgentProbe, HarnessTarget, Scope } from "@rakazo/contracts/stage-a";
import {
  HarnessDimensionsSchema,
  harnessPrefix,
  LocalRuntimeProtocolSchema,
  requiresInventoryChallenge,
  supportsHarnessEnvelope,
} from "@rakazo/contracts/stage-a";
import { matchesDispatch, runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import { verifyEnvelope } from "../../../../../packages/local-runtime/src/harness/envelope.js";
import { registration } from "./chat.js";
import {
  authorizedHistory,
  prepareSigning,
  runtimeDimensions,
  signingKey,
} from "./harness-envelope.js";

const scope: Scope = {
  orgId: "org",
  spaceId: "space",
  userId: "owner",
  threadId: "thread",
  botId: "bot",
  channel: "native",
};
const profile: HarnessTarget = {
  deviceId: "device",
  agentId: "codex",
  modelId: "model",
  permissionMode: "read_only",
  reasoningEffort: "default",
};
const rootRef = "b".repeat(64);
const admission = { rootRef, hostDigest: "a".repeat(64), binaryDigest: "c".repeat(64) };
const agent: AgentProbe = {
  agentId: "codex",
  protocolVersion: "app-server/stdio",
  status: "available",
  binaryVersion: "1",
  reason: null,
  models: [
    {
      modelId: "model",
      label: "test",
      supportedReasoningEfforts: ["default"],
      defaultReasoningEffort: "default",
    },
  ],
  supportedPermissionModes: ["read_only"],
  admission,
};
const plan = {
  scope,
  profile,
  version: "3.0.8",
  bindingId: "binding",
  bindingRevision: "2",
  connectionId: "cx",
  workId: randomUUID(),
  rootRef,
};
const dimensions = {
  d1: "policy",
  d2: "role",
  d3: "style",
  d4: "skills",
  basisDigest: "f".repeat(64),
};
const expiry = () => new Date(Date.now() + 90000).toISOString();
const keys = generateKeyPairSync("ed25519");
const signer = {
  STAGE_A_RUNTIME_HARNESS_KID: "test",
  STAGE_A_RUNTIME_HARNESS_PKCS8: keys.privateKey
    .export({ type: "pkcs8", format: "der" })
    .toString("base64"),
};
const verifier = {
  TORCHLING_HARNESS_KID: "test",
  TORCHLING_HARNESS_SPKI: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
};
const signing = {
  sign: signingKey(signer),
  dimensions,
  protocolVersion: "app-server/stdio",
  admissionDigest: runtimeDigest(admission),
  history: [
    {
      role: "assistant" as const,
      fragments: [
        { source: "conversation" as const, trust: "untrusted" as const, body: "earlier" },
      ],
    },
  ],
};
it("signs before computing the persisted digest and verifies on the CLI across JSON serialization", () => {
  const f = registration({ ...plan, signing }, "run", "latest", expiry()).dispatch;
  expect(f.step.layers[1]).toBe(scope.botId);
  expect(f.step.layers[6]).toEqual(signing.history);
  expect(f.spec.digest).toBe(runtimeDigest({ workId: f.workId, step: f.step }));
  expect(matchesDispatch(f, f.digest)).toBe(true);
  const proof = verifyEnvelope(
    JSON.parse(JSON.stringify(f)),
    agent,
    plan.version,
    Date.now(),
    verifier,
  );
  expect(proof.developerInstructions).toBe(harnessPrefix(dimensions));
  expect(proof.developerInstructions).not.toContain("earlier");
  expect(JSON.parse(proof.input)).toEqual({ untrustedHistory: signing.history, latest: "latest" });
  expect(() => registration(plan, "run", "unsigned", expiry())).toThrow();
});
it("preserves legacy hello and dispatch shapes and requires explicit legacy read-only authorization", async () => {
  const version = "3.0.7";
  const route = { version, agent, peer: { clientVersion: version, wss: true } };
  expect(requiresInventoryChallenge(version)).toBe(true);
  for (const v of ["3.0.7", "3.0.8-rc.1", "unknown"])
    expect(supportsHarnessEnvelope(v)).toBe(false);
  expect(supportsHarnessEnvelope("3.0.10")).toBe(true);
  const hello = {
    v: 1,
    kind: "hello",
    deviceId: "device",
    connectionId: "cx",
    installationId: "device",
    cursors: [],
  };
  expect(LocalRuntimeProtocolSchema.parse(hello)).toEqual(hello);
  expect(LocalRuntimeProtocolSchema.safeParse({ ...hello, harnessEnvelopeV1: {} }).success).toBe(
    false,
  );
  const legacy = registration({ ...plan, version }, "run", "task", expiry()).dispatch;
  expect(legacy).not.toHaveProperty("harnessEnvelopeV1");
  expect(legacy.step.layers[6]).toEqual([]);
  const service = { pool: {} as never, env: { STAGE_A_RUNTIME_LEGACY_READONLY: "1" } };
  await expect(
    prepareSigning(service, {} as never, scope, profile, route),
  ).resolves.toBeUndefined();
  await expect(
    prepareSigning({ ...service, env: {} }, {} as never, scope, profile, route),
  ).rejects.toThrow("升级");
  await expect(
    prepareSigning(
      service,
      {} as never,
      scope,
      { ...profile, permissionMode: "full_access" },
      route,
    ),
  ).rejects.toThrow("升级");
  await expect(
    prepareSigning(service, {} as never, scope, profile, { ...route, version: "3.0.8" }),
  ).rejects.toThrow("核准");
});
it.each([
  ["xiaomi", "acp-v1"],
  ["cursor", "acp-v2"],
  ["dsh", "acp-v1"],
  ["dsh", "dsh-headless-jsonl/v1"],
  ["codex", "app-server/stdio"],
] as const)(
  "refuses unproven %s %s authority before reading any history",
  async (agentId, protocolVersion) => {
    const p = {
      ...profile,
      agentId,
      permissionMode: agentId === "codex" ? ("full_access" as const) : ("read_only" as const),
    };
    await expect(
      prepareSigning(undefined, {} as never, scope, p, {
        version: "3.0.8",
        agent: { ...agent, agentId, protocolVersion },
        peer: { wss: true, clientVersion: "3.0.8" },
      }),
    ).rejects.toThrow("未派发");
  },
);
it("requires a trusted four-dimensional adapter result and bounds the static prefix by UTF-8 bytes", async () => {
  const facts = {
    db: {} as never,
    profile,
    terminal: true as const,
    permissionMode: profile.permissionMode,
  };
  const project = (d1: string, d4: string) => {
    const l0 = "floor",
      d2 = "role",
      d3 = "style";
    const result = {
      l0,
      d1,
      d2,
      d3,
      d4,
      prefix: [l0, d1, d2, d3, d4].filter(Boolean).join("\n\n"),
      basis: [{ id: "appointment", rev: "2", digest: "d".repeat(64) }],
    };
    return { ...result, digest: runtimeDigest(result) };
  };
  const defaults = project("policy", "skills");
  const resolve = vi.fn(async () => defaults);
  const signed = await runtimeDimensions(scope, facts, resolve);
  expect(signed).toEqual({ ...dimensions, d1: "floor\n\npolicy", basisDigest: defaults.digest });
  expect(harnessPrefix(signed)).toBe(defaults.prefix);
  expect(await runtimeDimensions(scope, facts, () => project("", ""))).toMatchObject({
    d1: "floor",
    d4: "",
  });
  await expect(
    runtimeDimensions(scope, facts, () => ({ ...defaults, digest: "e".repeat(64) })),
  ).rejects.toThrow("projection");
  await expect(
    runtimeDimensions(scope, facts, () => ({ ...defaults, prefix: "other" })),
  ).rejects.toThrow("projection");
  expect(resolve).toHaveBeenCalledWith(scope, facts);
  await expect(
    runtimeDimensions(scope, facts, () => ({ ...dimensions, d1: "" })),
  ).rejects.toThrow();
  const spare = 3100 - Buffer.byteLength(harnessPrefix(dimensions));
  expect(
    HarnessDimensionsSchema.safeParse({ ...dimensions, d3: dimensions.d3 + "x".repeat(spare) })
      .success,
  ).toBe(true);
  expect(
    HarnessDimensionsSchema.safeParse({
      ...dimensions,
      d3: dimensions.d3 + "x".repeat(spare) + "中",
    }).success,
  ).toBe(false);
  expect(() => signingKey({})).toThrow("签名");
  expect(() => signingKey({ ...signer, STAGE_A_RUNTIME_HARNESS_PKCS8: "invalid" })).toThrow("签名");
});
it("accepts only visible text in the authenticated private thread, bounded and ordered", async () => {
  const row = {
    threadId: "thread",
    role: "bot",
    botId: "bot",
    id: "m",
    blocks: [
      { kind: "text", text: "a".repeat(700) },
      { kind: "tool", text: "hidden" },
    ],
  };
  const findFirst = vi.fn(async () => ({
    id: "thread",
    messages: [
      row,
      { ...row, role: "user", authorUserId: "owner", blocks: [{ kind: "text", text: "first" }] },
    ],
  }));
  const read = () => authorizedHistory({ thread: { findFirst } } as never, scope);
  const history = await read();
  expect(findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        id: "thread",
        spaceId: "space",
        userId: "owner",
        botId: "bot",
        groupId: null,
        externalConversationId: null,
      },
    }),
  );
  expect(history.map((x) => x.fragments[0]?.body)).toEqual(["first", "a".repeat(600)]);
  findFirst.mockResolvedValueOnce({ id: "thread", messages: [{ ...row, threadId: "other" }] });
  await expect(read()).rejects.toThrow("foreign");
});
