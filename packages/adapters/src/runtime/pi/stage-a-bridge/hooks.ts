import { createHash } from "node:crypto";
export type StageAWireEvidence = Readonly<{ systemCount: number; wireDigest: string }>;
export function serializedEvidence(body: string): StageAWireEvidence {
  const value = JSON.parse(body);
  let systemCount = ["system", "instructions", "systemInstruction"].filter(
    (k) => value[k] !== undefined,
  ).length;
  for (const list of [value.messages, value.input])
    if (Array.isArray(list))
      systemCount += list.filter((m) => m?.role === "developer" || m?.role === "system").length;
  return Object.freeze({
    systemCount,
    wireDigest: createHash("sha256").update(body).digest("hex"),
  });
}
/** Per-runtime opt-in. Only the prepared system slot and routing ids cross this boundary. */
export interface StageAPiHooks {
  /** Computed only on final serialized provider bytes, never from the prepared transcript. */
  onWire?(evidence: StageAWireEvidence, signal: AbortSignal): void;
  refreshSession?(
    input: Readonly<{ runId: string; instructions: string }>,
    signal: AbortSignal,
  ): string;
  /** Synchronous guard of the prepared context on each actual attempt. A promise cannot authorize. */
  beforeOutbound?(
    input: Readonly<{ runId: string; modelId: string; provider: string; systemPrompt: string }>,
    signal: AbortSignal,
  ): true;
}

export function resumedSystemPrompt(
  hooks: StageAPiHooks | undefined,
  runId: string,
  instructions: string,
  stored: string | undefined,
  signal: AbortSignal,
): string | undefined {
  if (!hooks?.refreshSession) return stored;
  signal.throwIfAborted();
  const refreshed = hooks.refreshSession({ runId, instructions }, signal);
  if (typeof refreshed !== "string" || !refreshed.trim())
    throw new Error("Missing refreshed system prompt");
  return refreshed;
}

export function checkOutboundSystem(
  hooks: StageAPiHooks | undefined,
  runId: string,
  modelId: string,
  provider: string,
  systemPrompt: string | undefined,
  signal: AbortSignal,
) {
  if (!hooks?.beforeOutbound) return;
  signal.throwIfAborted();
  if (
    hooks.beforeOutbound({ runId, modelId, provider, systemPrompt: systemPrompt ?? "" }, signal) !==
    true
  )
    throw new Error("System prompt not authorized");
  signal.throwIfAborted();
}

// Dispatch may withdraw a paid capability after an untrusted tool result.
export const withdrawTool = Symbol("stage-a:withdraw-tool");
