import { generateKeyPairSync, verify } from "node:crypto";
import { expect, it } from "vitest";
import type { Scope, Settings } from "./torchlink-assertion.js";
import { issueAssertion } from "./torchlink-assertion.js";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const settings: Settings = {
  base: new URL("https://bff.invalid"),
  signingKey: { alg: "EdDSA", key: privateKey },
  ttl: 45,
};
const scope: Scope = { userId: "me", org: "org", spaceId: "home", role: "member" };

function verifiedClaims(input: Scope) {
  const [header, payload, signature] = issueAssertion(settings, input).split(".");
  if (!header || !payload || !signature) throw Error("Missing assertion segment");
  const bytes = Buffer.from(header + "." + payload);
  expect(verify(null, bytes, publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  return JSON.parse(Buffer.from(payload, "base64url").toString());
}

it("signs the trimmed lowercase account email with Ed25519", () => {
  expect(verifiedClaims({ ...scope, email: "  User+Mail@Example.Invalid  " }).email).toBe(
    "user+mail@example.invalid",
  );
});

it("preserves the original claims for callers without an email", () => {
  expect(verifiedClaims(scope)).toEqual({
    iss: process.env.TORCHLINK_ASSERTION_ISSUER?.trim() || "torchling-local",
    aud: "torchlink-bff",
    sub: "me",
    tenantId: "org",
    legalEntityId: "le_default_org",
    projectId: "space:home",
    roles: ["operator"],
    iat: expect.any(Number),
    exp: expect.any(Number),
    jti: expect.any(String),
  });
});

it("omits empty, malformed and control-bearing email values without disrupting signing", () => {
  for (const email of [
    "",
    "   ",
    "missing-domain",
    "user@invalid..example",
    "user@example.invalid\r\n",
    "us\0er@example.invalid",
    "\u200buser@example.invalid",
  ]) {
    expect(verifiedClaims({ ...scope, email })).not.toHaveProperty("email");
  }
});
