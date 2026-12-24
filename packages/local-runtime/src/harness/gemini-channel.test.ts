import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import { harnessPrefix, harnessPreimage, StepRequestSchema } from "@rakazo/contracts/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import { command, live } from "../queue/fixtures.js";
import { digest, dispatchIdentity } from "../transport/protocol.js";
import { drivers } from "./driver.js";
import { verifyEnvelope } from "./envelope.js";
import { geminiCapability, geminiChannel, receiptPreimage } from "./gemini-channel.js";

afterEach(() => vi.unstubAllEnvs());
const platform = generateKeyPairSync("ed25519"),
  peer = generateKeyPairSync("ed25519");
function spki(pair: typeof peer) {
  return pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
}
function setup(fault = "") {
  vi.stubEnv("TORCHLING_HARNESS_KID", "test");
  vi.stubEnv("TORCHLING_HARNESS_SPKI", spki(platform));
  const agentId = "gemini_cli",
    protocolVersion = "acp-v1",
    version = "0.0.1",
    binaryDigest = digest("fixture");
  const admission = { rootRef: digest("root"), binaryDigest, hostDigest: digest("host") };
  const agent: AgentProbe = {
    agentId,
    status: "available",
    reason: null,
    binaryVersion: version,
    protocolVersion,
    admission,
    supportedPermissionModes: ["read_only"],
    models: [],
  };
  const dimensions = {
    d1: "system policy",
    d2: "developer policy",
    d3: "brief",
    d4: "",
    basisDigest: digest("test"),
  };
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const step = StepRequestSchema.parse({
    layers: [
      "local-runtime",
      "b",
      null,
      { goal: "w", procedure: "read_only", constraints: [], evidence: [] },
      [],
      [],
      [],
      [{ body: "user only", source: "conversation", trust: "untrusted" }],
    ],
    tools: [],
  });
  const profile = {
    agentId,
    deviceId: "dev",
    permissionMode: "read_only",
    modelId: "model",
    reasoningEffort: "default",
  } as const;
  const grant = {
    orgId: "o",
    userId: "u",
    spaceId: "s",
    botId: "b",
    mode: "read_only",
    rootRef: admission.rootRef,
    runtimeVersion: "3.0.9",
    expiresAt,
  } as const;
  const lease = { ...live, expiresAt, accountRef: "u", installationId: "dev" };
  lease.scopeDigest = digest(dispatchIdentity(command({ grant, profile, lease })));
  const base = command({
    step,
    profile,
    grant,
    lease,
    spec: { id: "t", rev: "1", digest: digest({ workId: "w", step }) },
  });
  const claims = {
    version: 1 as const,
    alg: "Ed25519" as const,
    kid: "test",
    nonce: randomUUID(),
    issuedAt: new Date().toISOString(),
    expiresAt,
    connectionId: base.connectionId,
    protocolVersion,
    admissionDigest: digest(admission),
    scopeDigest: lease.scopeDigest,
    inputDigest: digest(step.layers[7]),
    historyDigest: digest(step.layers[6]),
    dimensions,
  };
  const signature = sign(null, harnessPreimage(claims, base.digest), platform.privateKey).toString(
    "base64url",
  );
  const frame = command({
    ...base,
    harnessEnvelopeV1: { ...claims, signature: fault === "platform" ? "a".repeat(86) : signature },
  });
  // The legacy wire cannot admit this candidate even with a valid platform signature.
  expect(() => verifyEnvelope(frame, agent, "3.0.9")).toThrow();
  const channel = geminiChannel(
    frame,
    agent,
    { version, binaryDigest, receiptSpki: spki(peer) },
    () => {},
  );
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  stdin.on("data", (raw) => {
    const { id, method, params } = JSON.parse(String(raw));
    calls.push({ method, params });
    const results: Record<string, object> = {
      initialize: {
        protocolVersion: 1,
        agentInfo: { version: fault === "version" ? "1.0.0" : version },
        loggedIn: true,
        agentCapabilities: {
          _meta: fault === "capability" ? {} : { [geminiCapability]: "signed-readback" },
        },
      },
      "session/list_models": { models: [{ modelId: "model" }] },
      "session/new": { sessionId: "s", models: { currentModelId: "model" } },
      "_torchling/instructions/set": { applied: true },
      "session/prompt": { stopReason: "end_turn" },
    };
    if (method === "_torchling/instructions/read") {
      const receipt = {
        sessionId: "s",
        model: "model",
        nonce: claims.nonce,
        systemDigest: digest(fault === "d1" ? "" : dimensions.d1),
        developerDigest: digest("developer policy\n\nbrief"),
        version,
        binaryDigest,
        challenge: fault === "replay" ? "stale" : params.challenge,
        capability: geminiCapability,
      };
      results[method] = {
        ...receipt,
        signature:
          fault === "signature"
            ? "a".repeat(86)
            : sign(null, receiptPreimage(receipt), peer.privateKey).toString("base64url"),
      };
    }
    queueMicrotask(() =>
      stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result: results[method] }) + "\n"),
    );
  });
  const api = drivers.gemini_cli.createHarness(
    { stdin, stdout, exit: once(stdin, "finish").then(() => ({ code: 0, signal: null })) },
    { work: "work", guard() {}, gemini: channel },
  );
  async function run() {
    await api.probe("model", "work");
    await api.open("work", "model", {
      ...profile,
      developerInstructions: harnessPrefix(dimensions),
    });
    return api.prompt(fault === "input" ? "altered" : "user only");
  }
  return { api, run, calls };
}
it("installs D1 and developer layers outside user text and verifies a fresh signed readback first", async () => {
  const { api, run, calls } = setup();
  try {
    await run();
    expect(calls.slice(-3).map((c) => c.method)).toEqual([
      "_torchling/instructions/set",
      "_torchling/instructions/read",
      "session/prompt",
    ]);
    expect(calls.at(-3)?.params).toMatchObject({
      system: "system policy",
      developer: "developer policy\n\nbrief",
    });
    expect(calls.at(-1)?.params).toEqual({
      sessionId: "s",
      prompt: [{ type: "text", text: "user only" }],
    });
  } finally {
    await api.close();
  }
});
it.each(["platform", "version", "capability", "d1", "replay", "signature", "input"])(
  "blocks %s faults before sending user input",
  async (fault) => {
    const { api, run, calls } = setup(fault);
    try {
      await expect(run()).rejects.toThrow();
      expect(calls.some((c) => c.method === "session/prompt")).toBe(false);
    } finally {
      await api.close();
    }
  },
);
