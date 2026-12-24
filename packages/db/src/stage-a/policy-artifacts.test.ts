import { hash } from "node:crypto";
import {
  dayZeroCharters,
  defaultStandardBody,
  defaultStandardDigest,
  policyCharacters,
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
