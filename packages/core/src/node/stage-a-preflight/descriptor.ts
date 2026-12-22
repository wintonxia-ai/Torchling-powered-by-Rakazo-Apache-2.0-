import { createHash, createPublicKey, verify } from "node:crypto";
import type { BootProfile } from "./profile.js";

// A signature attests to the plan, but cannot authorize development loopback.
export function hasRuntimeLoopback(input: unknown): boolean {
  return (
    input !== null &&
    typeof input === "object" &&
    Object.entries(input).some(
      ([key, value]) =>
        key.toUpperCase() === "STAGE_A_RUNTIME_LOOPBACK" || hasRuntimeLoopback(value),
    )
  );
}

// Trust comes from the launcher. A plan never supplies its own verification key.
// The signature covers the exact bytes, including all resource and web hashes.
export function verifyDescriptor(raw: string, profile: BootProfile, env: NodeJS.ProcessEnv) {
  const digest = createHash("sha256").update(raw).digest("hex");
  const pin = env.STAGE_A_TRUST_SHA256;
  const signature = env.STAGE_A_PLAN_SIGNATURE;
  const publicKey = env.STAGE_A_PLAN_PUBLIC_KEY;
  if (pin !== undefined && pin !== digest) throw Error("Deployment digest mismatch");
  if (signature !== undefined || publicKey !== undefined) {
    if (!signature || !publicKey) throw Error("Missing deployment signature metadata");
    const key = createPublicKey({
      key: Buffer.from(publicKey, "base64"),
      format: "der",
      type: "spki",
    });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !verify(null, Buffer.from(raw), key, Buffer.from(signature, "base64"))
    )
      throw Error("Invalid deployment signature");
    return;
  }
  if (
    env.STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH === "1" ||
    profile === "production" ||
    env.NODE_ENV === "production" ||
    env.TORCHLING_PRODUCTION_GOVERNANCE === "1"
  )
    throw Error("Unsigned production deployment");
  if (!pin && profile !== "development" && profile !== "demo")
    throw Error("Missing deployment digest");
}
