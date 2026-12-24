import { createPublicKey, verify } from "node:crypto";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import {
  harnessPrefix,
  harnessPreimage,
  LocalRuntimeProtocolSchema,
  protectedChannel,
  supportsHarnessEnvelope,
} from "@rakazo/contracts/stage-a";
import type { Dispatch } from "../transport/protocol.js";
import { digest, dispatchDigest, dispatchIdentity, writeGrant } from "../transport/protocol.js";

function validSignature(frame: Dispatch, env: Readonly<NodeJS.ProcessEnv>) {
  const {
    connectionId: _connection,
    digest: _digest,
    harnessEnvelopeV1: envelope,
    ...body
  } = frame;
  if (!envelope || envelope.kid !== env.TORCHLING_HARNESS_KID) return false;
  const encoded = env.TORCHLING_HARNESS_SPKI;
  if (!encoded || encoded.length > 128) return false;
  const { signature, ...claims } = envelope;
  const bytes = Buffer.from(signature, "base64url");
  try {
    const key = createPublicKey({
      key: Buffer.from(encoded, "base64"),
      type: "spki",
      format: "der",
    });
    return (
      key.asymmetricKeyType === "ed25519" &&
      key.export({ type: "spki", format: "der" }).toString("base64") === encoded &&
      bytes.toString("base64url") === signature &&
      verify(null, harnessPreimage(claims, digest(body)), key, bytes)
    );
  } catch {
    return false;
  }
}

export function verifyInstructionContents(
  input: Dispatch,
  agent: AgentProbe,
  version: string,
  now = Date.now(),
  env: Readonly<NodeJS.ProcessEnv> = process.env,
) {
  // Verify the signed payload independently for offline engine negotiation.
  // Only verifyEnvelope below can admit a dispatch to the execution host.
  const f = input;
  const { grant, lease, profile, harnessEnvelopeV1: e, step } = f;
  const write = writeGrant(f);
  const admission =
    grant?.mode === "read_only" || write ? agent.admission : agent.fullAccessAdmission;
  if (
    !grant ||
    !profile ||
    !e ||
    !admission ||
    grant.mode !== profile.permissionMode ||
    e.scopeDigest !== lease.scopeDigest ||
    e.connectionId !== f.connectionId ||
    e.expiresAt !== lease.expiresAt ||
    e.expiresAt !== grant.expiresAt ||
    profile.deviceId !== f.deviceId ||
    lease.deviceId !== f.deviceId ||
    lease.installationId !== f.deviceId ||
    lease.accountRef !== grant.userId ||
    lease.fence === "0" ||
    step.layers[1] !== grant.botId ||
    step.layers[3].goal !== f.workId ||
    step.layers[3].procedure !== grant.mode ||
    agent.status !== "available" ||
    !supportsHarnessEnvelope(version) ||
    grant.runtimeVersion !== version ||
    profile.agentId !== agent.agentId ||
    e.protocolVersion !== agent.protocolVersion ||
    admission.rootRef !== grant.rootRef ||
    e.admissionDigest !== digest(admission) ||
    (write && write.admissionDigest !== e.admissionDigest) ||
    digest(dispatchIdentity(f)) !== lease.scopeDigest ||
    f.spec.digest !== digest({ workId: f.workId, step }) ||
    dispatchDigest(f) !== f.digest ||
    e.inputDigest !== digest(step.layers[7]) ||
    e.historyDigest !== digest(step.layers[6]) ||
    !validSignature(f, env)
  )
    throw Error("harness_unverified");
  const start = Date.parse(e.issuedAt),
    end = Date.parse(e.expiresAt);
  if (!(start <= now && now < end && end - start <= 120000)) throw Error("harness_expired");

  const history = step.layers[6];
  const latest = step.layers[7].map((x) => x.body).join("\n");
  return {
    nonce: e.nonce,
    expires: end,
    developerInstructions: harnessPrefix(e.dimensions),
    input: history.length ? JSON.stringify({ untrustedHistory: history, latest }) : latest,
  };
}

// Authentic content alone is never execution authority.
export function verifyEnvelope(
  input: Dispatch,
  agent: AgentProbe,
  version: string,
  now = Date.now(),
  env: Readonly<NodeJS.ProcessEnv> = process.env,
) {
  const parsed = LocalRuntimeProtocolSchema.safeParse(input);
  if (!parsed.success || parsed.data.kind !== "dispatch") throw Error("harness_invalid");
  const proof = verifyInstructionContents(parsed.data, agent, version, now, env);
  if (!input.grant || !protectedChannel(agent.agentId, agent.protocolVersion, input.grant.mode))
    throw Error("harness_channel_unavailable");
  return proof;
}

// Matching retransmissions can only replay the queue receipt. A change of WSS
// connection requires a new signed command even after process restart.
export class EnvelopeWindow {
  private seen = new Map<string, { digest: string; expires: number }>();
  accept(proof: ReturnType<typeof verifyEnvelope>, frame: Dispatch, now = Date.now()) {
    for (const [id, entry] of this.seen) if (entry.expires <= now) this.seen.delete(id);
    const prior = this.seen.get(proof.nonce);
    if (prior && prior.digest !== frame.digest) throw Error("harness_replay");
    if (!prior && this.seen.size >= 4096) throw Error("harness_busy");
    this.seen.set(proof.nonce, { digest: frame.digest, expires: proof.expires });
    return !prior;
  }
}
