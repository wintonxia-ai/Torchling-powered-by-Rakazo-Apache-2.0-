import { createPublicKey, randomUUID, verify } from "node:crypto";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import type { AcpRpc, Json } from "../discovery/acp-probe.js";
import { record } from "../discovery/acp-probe.js";
import type { Dispatch } from "../transport/protocol.js";
import { digest } from "../transport/protocol.js";
import { verifyInstructionContents } from "./envelope.js";

// A negotiated extension, not an assertion about stock ACP or a version range.
// Pins come only from local deployment policy. The peer cannot supply its own key.
export const geminiCapability = "torchling/gemini-instructions/v1";
export type GeminiPin = { version: string; binaryDigest: string; receiptSpki: string };
export function channelUnavailable(): never {
  throw Error("harness_channel_unavailable");
}
export function receiptPreimage(receipt: unknown) {
  return Buffer.from(geminiCapability + "\n" + digest(receipt));
}
export function geminiChannel(
  frame: Dispatch,
  agent: AgentProbe,
  pin: GeminiPin,
  guard: () => void,
) {
  const { version, binaryDigest, receiptSpki } = pin;
  if (
    agent.agentId !== "gemini_cli" ||
    agent.protocolVersion !== "acp-v1" ||
    agent.binaryVersion !== version ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    agent.admission?.binaryDigest !== binaryDigest ||
    frame.grant?.mode !== "read_only" ||
    frame.grant.runtimeVersion !== "3.0.9"
  )
    channelUnavailable();
  const key = createPublicKey({
    key: Buffer.from(receiptSpki, "base64"),
    format: "der",
    type: "spki",
  });
  if (
    key.asymmetricKeyType !== "ed25519" ||
    key.export({ type: "spki", format: "der" }).toString("base64") !== receiptSpki
  )
    channelUnavailable();
  const initial = frame.digest;
  function verifyDispatch() {
    guard();
    const verified = verifyInstructionContents(frame, agent, "3.0.9");
    if (frame.digest !== initial || Date.parse(frame.lease.expiresAt) <= Date.now())
      channelUnavailable();
    return verified;
  }
  let negotiated = false,
    opened = false,
    consumed = false;
  let binding:
    | {
        sessionId: string;
        model: string;
        nonce: string;
        systemDigest: string;
        developerDigest: string;
      }
    | undefined;
  return {
    handshake(init: Json) {
      const capabilities = record(init.agentCapabilities ?? {}),
        meta = record(capabilities._meta ?? {});
      if (
        negotiated ||
        init.protocolVersion !== 1 ||
        record(init.agentInfo ?? {}).version !== version ||
        meta[geminiCapability] !== "signed-readback"
      )
        channelUnavailable();
      negotiated = true;
    },
    async install(rpc: AcpRpc, sessionId: string, model: string, prefix: string) {
      if (!negotiated || opened || model !== frame.profile?.modelId) channelUnavailable();
      opened = true;
      const proof = verifyDispatch();
      if (proof.developerInstructions !== prefix) channelUnavailable();
      const { d1, d2, d3, d4 } = frame.harnessEnvelopeV1!.dimensions;
      const developer = [d2, d3, d4].filter(Boolean).join("\n\n");
      const result = await rpc.request("_torchling/instructions/set", {
        sessionId,
        model,
        system: d1,
        developer,
        nonce: proof.nonce,
      });
      if (result.applied !== true) channelUnavailable();
      binding = {
        sessionId,
        model,
        nonce: proof.nonce,
        systemDigest: digest(d1),
        developerDigest: digest(developer),
      };
    },
    async beforePrompt(rpc: AcpRpc, sessionId: string, text: string) {
      if (
        !binding ||
        binding.sessionId !== sessionId ||
        consumed ||
        verifyDispatch().input !== text
      )
        channelUnavailable();
      consumed = true;
      const challenge = randomUUID();
      const { signature, ...receipt } = await rpc.request("_torchling/instructions/read", {
        sessionId,
        challenge,
      });
      const expected = {
        ...binding,
        version,
        binaryDigest,
        challenge,
        capability: geminiCapability,
      };
      if (
        digest(receipt) !== digest(expected) ||
        typeof signature !== "string" ||
        !/^[\w-]{86}$/.test(signature) ||
        !verify(null, receiptPreimage(receipt), key, Buffer.from(signature, "base64url"))
      )
        channelUnavailable();
      verifyDispatch();
    },
  };
}
export type GeminiChannel = ReturnType<typeof geminiChannel>;
