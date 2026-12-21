import { createHash } from "node:crypto";
import type {
  DebugRecord,
  InferenceObservation,
  PositionDebugMetrics,
  PositionPin,
  Trace,
  UsageReceipt,
} from "@rakazo/contracts/stage-a";
import {
  DebugRecordSchema,
  InferenceObservationSchema,
  PositionPinSchema,
  PositionSixFieldsSchema,
  sameRef,
  TraceSchema,
  UsageReceiptSchema,
} from "@rakazo/contracts/stage-a";
import { measurePosition } from "@rakazo/db";

export interface WireProof {
  replyId: string;
  ordinal: number;
  inferenceId: string;
  attempt: string;
  rootId: string;
  operationId: string;
  expected: PositionPin | null;
  beforeCompression?: PositionPin;
  changeReason?: string;
  wireDigest: string | null;
  // Captured at the final system slot. Never accept an HTTP supplied proof.
  systemFragment: string | null;
  copies: number;
  tokens: PositionDebugMetrics["positionTokens"];
  provider?: { attempt: string; inferenceId: string; cacheRead: number | null };
}

function textSlot(pin: PositionPin) {
  return measurePosition(pin.six, pin.limit).text;
}
function equalSlot(pin: PositionPin, value: string | null) {
  return value !== null && (JSON.stringify(pin.six) === value || textSlot(pin) === value);
}
export function inspectPosition(body: string, pin: PositionPin) {
  const expected = JSON.stringify(PositionPinSchema.parse(pin).six);
  const rendered = textSlot(pin);
  const parsed: unknown = JSON.parse(body);
  let copies = 0,
    systemFragment: string | null = null;
  function collect(value: unknown, system: boolean, depth: number) {
    if (depth > 48) throw Error("Unverifiable model request");
    if (typeof value === "string") {
      const count = value.split(expected).length - 1 + value.split(rendered).length - 1;
      copies += count;
      for (const line of value.split("\n")) {
        if (!line.trim().startsWith("[") || line.includes(expected)) continue;
        try {
          if (PositionSixFieldsSchema.safeParse(JSON.parse(line)).success) copies++;
        } catch {
          /* ordinary text */
        }
      }
      if (system && count > 0) {
        const slot = value.includes(expected) ? expected : rendered;
        const offset = value.indexOf(slot);
        systemFragment = value.slice(offset, offset + slot.length);
      }
    } else if (Array.isArray(value)) {
      if (PositionSixFieldsSchema.safeParse(value).success) copies++;
      for (const part of value) collect(part, system, depth + 1);
    } else if (value && typeof value === "object") {
      const message =
        "role" in value && (value.role === "system" || value.role === "developer") && depth <= 2;
      for (const [key, item] of Object.entries(value)) {
        collect(
          item,
          (depth === 0 &&
            (key === "system" || key === "instructions" || key === "systemInstruction")) ||
            (system && key === "parts") ||
            (message && key === "content") ||
            (system && key === "text"),
          depth + 1,
        );
      }
    }
  }
  collect(parsed, false, 0);
  return {
    wireDigest: createHash("sha256").update(body).digest("hex"),
    systemFragment: systemFragment as string | null,
    copies,
  };
}
export function guardPosition(body: string, pin: PositionPin) {
  const proof = inspectPosition(body, pin);
  if (!proof.systemFragment || proof.copies !== 1)
    throw Error("Missing or duplicate system position");
  return proof;
}

function compression(
  proof: WireProof,
  actual: string,
  pin: PositionPin,
): PositionDebugMetrics["compression"] {
  const old = proof.beforeCompression;
  if (!old) return "notRun";
  if (
    !sameRef(pin.primary, old.primary) ||
    old.additions.length !== pin.additions.length ||
    old.additions.some(
      (a, i) => !pin.additions[i] || !sameRef(a.position, pin.additions[i].position),
    )
  )
    return proof.changeReason?.trim() ? "versionChanged" : "different";
  return equalSlot(old, actual) ? "same" : "different";
}
export function recordInference(
  trace: Trace,
  observed: InferenceObservation,
  usage: UsageReceipt | null,
  proof: WireProof,
): DebugRecord {
  const { inferenceId, turnId } = TraceSchema.parse(trace);
  const event = InferenceObservationSchema.parse(observed);
  if (
    proof.inferenceId !== inferenceId ||
    proof.wireDigest !== event.wireDigest ||
    !Number.isSafeInteger(proof.copies) ||
    proof.copies < 0
  )
    throw Error("Unrelated observation");
  if (usage) {
    const receipt = UsageReceiptSchema.parse(usage);
    if (receipt.rootId !== proof.rootId || receipt.operationId !== proof.operationId)
      throw Error("Unrelated receipt");
  }
  const pin = proof.expected ? PositionPinSchema.parse(proof.expected) : null;
  const observedWire = event.phase !== "unverified" && event.wireDigest !== null;
  const blocked = event.phase === "blocked",
    sent = observedWire && !blocked;
  const injectedText =
    sent && pin && equalSlot(pin, proof.systemFragment) && proof.copies > 0
      ? proof.systemFragment
      : null;
  const missingPosition = Boolean(observedWire && pin && !proof.systemFragment);
  const duplicateCount = observedWire
    ? Math.max(0, proof.copies - (proof.systemFragment ? 1 : 0))
    : null;
  const provider = proof.provider;
  const cacheHitTokens =
    sent &&
    event.phase === "usage" &&
    provider?.attempt === proof.attempt &&
    provider.inferenceId === inferenceId
      ? provider.cacheRead
      : null;
  const verified = Boolean(sent && (!pin || injectedText));
  const comparison = injectedText && pin ? compression(proof, injectedText, pin) : "unknown";
  return DebugRecordSchema.parse({
    v: 1,
    entry: "management",
    replyId: proof.replyId,
    ordinal: proof.ordinal,
    turnId,
    inferenceId,
    observation: blocked ? "blocked" : verified ? "sent" : "unverified",
    missingPosition,
    reason: blocked
      ? "发送前拦截，未发出"
      : !verified
        ? "内部请求未验证"
        : comparison === "versionChanged"
          ? proof.changeReason
          : null,
    metrics: {
      active:
        pin && injectedText
          ? { primary: pin.primary, additions: pin.additions.map((a) => a.position) }
          : null,
      activationReason: injectedText ? pin?.reason : verified ? "none" : "unknown",
      injectedText,
      positionTokens: injectedText ? proof.tokens : null,
      duplicateCount,
      cacheHitTokens,
      compression: comparison,
      usedLockedVersion: injectedText ? pin?.locked : null,
    },
  });
}
