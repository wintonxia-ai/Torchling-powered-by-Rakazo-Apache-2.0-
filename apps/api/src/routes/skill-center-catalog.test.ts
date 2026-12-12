import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TorchSkillPackage } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
const catalog = JSON.parse(
  readFileSync(new URL("../../../../yansheng/skills/catalog.v1.json", import.meta.url), "utf8"),
) as { guide: string; guideDigest: string; packages: TorchSkillPackage[] };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const revisions = JSON.parse(
  readFileSync(new URL("../../../../yansheng/skills/catalog.v1.0.1.json", import.meta.url), "utf8"),
) as { packages: TorchSkillPackage[] };

describe("Torchling skill revisions", () => {
  it.each(revisions.packages)("keeps $id traceable to its original cases and draft status", (p) => {
    const original = catalog.packages.find(item => item.id === p.id)!;
    expect(p.version).toBe("1.0.1");
    expect(p.manifest.metadata.status).toBe("draft");
    expect(p.cases.slice(0, -1)).toEqual(original.cases);
    expect(new Set(p.cases.map(c => c.id)).size).toBe(original.cases.length + 1);
    expect(sha(JSON.stringify(Object.entries(p.files).map(([name, text]) => [name, sha(text)])))).toBe(p.digest);
    expect(p.manifest).toMatchObject({
      constraints: { may_change_role: false, may_grant_permission: false, may_approve_operation: false },
    });
  });

  it("retains the mandatory policy gate for progress tracking", () => {
    const progress = revisions.packages.find(p => p.id === "SK-102")!;
    expect(progress.manifest.activation.mode).toBe("mandatory");
    expect(progress.findings).toContainEqual(expect.objectContaining({ code: "policy", level: "block" }));
  });
});

describe("first Torchling official skill batch", () => {
  it("keeps the original skills and the OpenHands handoff package in the catalog", () => {
    expect(sha(catalog.guide)).toBe(catalog.guideDigest);
    expect(catalog.packages).toHaveLength(21);
    expect(new Set(catalog.packages.map((p) => p.id)).size).toBe(21);
    expect(catalog.packages.every((p) => p.manifest.metadata.status === "draft")).toBe(true);
    expect(catalog.packages.reduce((n, p) => n + p.cases.length, 0)).toBe(79);
    const engineer = catalog.packages.find(p => p.id === "SK-305");
    expect(engineer?.cases.map(c => c.type)).toEqual(["normal", "boundary", "failure"]);
    expect(engineer?.manifest).toMatchObject({ constraints: { may_grant_permission: false } });
  });
  it.each(catalog.packages)("verifies every original file and test ID in $id", (p) => {
    expect(
      sha(JSON.stringify(Object.entries(p.files).map(([path, text]) => [path, sha(text)]))),
    ).toBe(p.digest);
    expect(p.files["SKILL.md"]).toBeTruthy();
    expect(p.files["manifest.yaml"]).toBeTruthy();
    expect(p.files["tests/test-cases.yaml"]).toBeTruthy();
    expect(new Set(p.cases.map((c) => c.id)).size).toBe(p.cases.length);
  });
  it("keeps the six unresolved policy/appointment declarations visible", () => {
    expect(
      catalog.packages.filter((p) => p.findings.some((f) => f.level === "block")).map((p) => p.id),
    ).toEqual(["SK-101", "SK-102", "SK-103", "SK-104", "SK-201", "SK-202"]);
  });
});
