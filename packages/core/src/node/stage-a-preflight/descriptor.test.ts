import { generateKeyPairSync, sign } from "node:crypto";
import { expect, it } from "vitest";
import { verifyDescriptor } from "./descriptor.js";

it("requires a detached launcher signature for production and rejects a changed plan", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = JSON.stringify({ profile: "production" });
  const signed = {
    STAGE_A_PLAN_PUBLIC_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    STAGE_A_PLAN_SIGNATURE: sign(null, Buffer.from(raw), privateKey).toString("base64"),
  };
  expect(() => verifyDescriptor(raw, "production", signed)).not.toThrow();
  expect(() => verifyDescriptor(`${raw} `, "production", signed)).toThrow();
  expect(() => verifyDescriptor(raw, "production", {})).toThrow();
  expect(() => verifyDescriptor(raw, "development", { NODE_ENV: "production" })).toThrow();
  expect(() =>
    verifyDescriptor(raw, "development", { ...signed, STAGE_A_TRUST_SHA256: "wrong" }),
  ).toThrow();
  expect(() => verifyDescriptor(raw, "development", {})).not.toThrow();
});
