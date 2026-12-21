import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { skillEngineeringGuide } from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { skillReadFromTool } from "./skill-tools.js";
import packagedGuide from "./torchling-skill-guide.json" with { type: "json" };

const owner = { spaceId: "space", userId: "member" };
const trace = { runId: "run", botId: "bot" };
const input = { name: "torchling/skill-engineering" };

describe("Torchling skill engineering reads", () => {
  beforeEach(() => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the entire verified method when the authorized home has no guide", async () => {
    const file = new URL("../../../../yansheng/skills/catalog.v1.json", import.meta.url);
    const { guide, guideDigest } = JSON.parse(await readFile(file, "utf8"));
    const registry = new URL(
      "../../../../yansheng/governance/wave1/seeds/guide-releases.json",
      import.meta.url,
    );
    const releases = JSON.parse(await readFile(registry, "utf8"));
    expect(releases.digests.at(-1)).toBe(guideDigest);
    expect(packagedGuide).toEqual({ ...releases, guide });
    expect(createHash("sha256").update(guide).digest("hex")).toBe(guideDigest);
    const db = { $queryRaw: async () => [{ content: null }] };
    expect(await skillReadFromTool(db as never, owner, input, trace, true)).toEqual({
      ...input,
      content: skillEngineeringGuide(guide),
    });
  });

  it("preserves a local method verbatim", async () => {
    const content = "  Custom guide\n";
    const db = { $queryRaw: async () => [{ content }] };
    expect(await skillReadFromTool(db as never, owner, input, trace)).toEqual({
      ...input,
      content: skillEngineeringGuide(content),
    });
  });

  it("does not return a default for an unauthorized workspace", async () => {
    const db = { $queryRaw: async () => [] };
    expect(await skillReadFromTool(db as never, owner, input, trace)).toEqual({
      error: expect.any(String),
    });
  });

  it("does not interpret a database error as a missing guide", async () => {
    const error = new Error("query failed");
    const db = { $queryRaw: vi.fn().mockRejectedValue(error) };
    await expect(skillReadFromTool(db as never, owner, input, trace)).rejects.toBe(error);
  });

  it("rejects an untraced read before looking up the guide", async () => {
    expect(await skillReadFromTool({} as never, owner, input)).toEqual({
      error: expect.any(String),
    });
  });

  it("does not serve the guide as a file or by another skill id", async () => {
    for (const extra of [{ file: "SKILL.md" }, { skillId: "other" }]) {
      expect(await skillReadFromTool({} as never, owner, { ...input, ...extra }, trace)).toEqual({
        error: expect.any(String),
      });
    }
  });
});
