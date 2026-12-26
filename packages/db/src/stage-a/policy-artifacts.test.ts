import { hash } from "node:crypto";
import {
  dayZeroCharters,
  defaultStandardBody,
  defaultStandardDigest,
  legacyDraftPolicy,
  policyCharacters,
  policyDefaults,
} from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import { compilePublishedPolicy, readPublishedPolicy } from "./evolution/policy-artifacts.js";
import type { EvolutionDB } from "./evolution/rollout.js";

it("preserves LF bytes and counts visible code points in the default Slot 1", () => {
  expect(Array.from(defaultStandardBody)).toHaveLength(560);
  expect(hash("sha256", defaultStandardBody)).toBe(
    "15a0b3b388223b286304006158727b3e32a6037edda0ae24ac3cbbd7c3dc459d",
  );
  expect(policyCharacters(defaultStandardDigest)).toBe(240);
  expect(hash("sha256", defaultStandardDigest)).toBe(
    "20f20926cd04c7b57a42095a38038abd8f93d2746e9d932eda7bedd18689e10a",
  );
  expect(Object.values(dayZeroCharters).map(policyCharacters)).toEqual([53, 55, 55]);
  expect(policyCharacters("🧭\r\n🧭")).toBe(2);
});
it("authenticates both historical and republished digests against the same source and rules", async () => {
  const clause = "7. **新规范**：所有周报须附数据来源。";
  const p = compilePublishedPolicy(defaultStandardBody + "\n" + clause);
  const legacy = legacyDraftPolicy(p.content, policyDefaults);
  expect(legacy.digest).not.toContain(clause);
  expect(p.digest).toContain(clause);
  const row = {
    org: "a",
    revision: 7,
    version: "v1.7",
    enabled: true,
    origin: p.origin,
    content: p.content,
    compiled_digest: legacy.digest,
    compiled_digest_sha256: hash("sha256", legacy.digest),
    compiled_rules: { ...legacy.rules, sourceSha256: hash("sha256", legacy.content) },
    rules_schema_version: legacy.rules.schemaVersion,
  };
  const db = { query: async () => ({ rows: [row], rowCount: 1 }) } as unknown as EvolutionDB;
  const read = () => readPublishedPolicy(db, "a");
  const invalid = { status: 409, code: "HCL-001" };
  expect(await read()).toMatchObject({
    digest: legacy.digest,
    digestSha256: row.compiled_digest_sha256,
  });
  row.compiled_rules.sourceSha256 = "0".repeat(64);
  await expect(read()).rejects.toMatchObject(invalid);
  row.compiled_rules = p.rules;
  row.compiled_digest += "!";
  row.compiled_digest_sha256 = hash("sha256", row.compiled_digest);
  await expect(read()).rejects.toMatchObject(invalid);
  row.compiled_digest = p.digest;
  await expect(read()).rejects.toMatchObject(invalid);
  row.compiled_digest_sha256 = p.digestSha256;
  expect(await read()).toMatchObject({ digest: p.digest, digestSha256: p.digestSha256 });
});

it("verifies source, digest and rules together on read, never falls through a disabled head", async () => {
  const p = compilePublishedPolicy("custom\r\npolicy", {
    batchThreshold: 5,
    largeMiB: 8,
    overlays: ["privacy"],
  });
  expect(p.content).toBe("custom\npolicy");
  const row = {
    org: "a",
    revision: 2,
    enabled: true,
    version: "next",
    origin: p.origin,
    content: p.content,
    compiled_digest: p.digest,
    compiled_digest_sha256: p.digestSha256,
    compiled_rules: p.rules,
    rules_schema_version: p.rulesSchemaVersion,
  };
  const db = { query: async () => ({ rows: [row], rowCount: 1 }) } as unknown as EvolutionDB;
  expect((await readPublishedPolicy(db, "a"))?.rules.largeBytesThreshold).toBe(8388608);
  row.compiled_rules = { ...p.rules, sourceSha256: "0".repeat(64) };
  await expect(readPublishedPolicy(db, "a")).rejects.toMatchObject({ code: "HCL-001" });
  row.enabled = false;
  expect(await readPublishedPolicy(db, "a")).toMatchObject({
    enabled: false,
    state: "disabled",
    revision: 2,
    origin: "system_baseline",
  });
});
