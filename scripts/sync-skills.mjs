import { hash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { register } from "tsx/esm/api";

const manifest = new URL("../skills-sync.manifest.json", import.meta.url);
const office = "packages/db/src/stage-a/composition/office-skills.prompt.ts";
const org = "packages/db/src/stage-a/composition/org-skills.prompt.ts";
const gov = "packages/contracts/src/stage-a/governance-skills.ts";
const meta = "packages/adapters/src/tools/meta-creation.prompt.ts";
const platform = "packages/db/src/stage-a/composition/platform-default-skills.ts";
const sha = (s) => hash("sha256", s);
export function safeProjection(skill, source, violation) {
  const {
    name,
    body,
    revision,
    runtime_capability = "prompt-only",
    slot_family = "governance",
    priority = 1,
  } = skill;
  if (
    !name?.trim() ||
    !body?.trim() ||
    !skill.skill ||
    !revision ||
    !slot_family ||
    !Number.isInteger(priority) ||
    !["prompt-only", "local-harness"].includes(runtime_capability) ||
    violation(name + "\n" + body) ||
    /(?:[a-z]+:\/\/[^/\s]+@|[\w.+-]+@[\w-]+\.[\w.-]+|-----BEGIN [A-Z ]*PRIVATE KEY|(?:sk-|ghp_)[a-zA-Z0-9]{16,}|[A-Za-z]:\\\\|localhost:\d+|file:\/\/)/i.test(
      body,
    )
  )
    throw new Error("L0 validation failed for a public skill");
  const output = sha(body);
  if (skill.version && skill.version !== output) throw new Error("Catalog version mismatch");
  const canonicalId = skill.skill;
  const license = canonicalId === "builtin:office:sculta-3d-parametric-cad" ? "MIT" : "Apache-2.0";
  return {
    canonicalId,
    scope: "L0",
    source,
    license,
    revision,
    sourceSha256: sha(
      JSON.stringify([
        canonicalId,
        name,
        body,
        skill.description ?? skill.shortPurpose,
        skill.requires_mcp ?? [],
      ]),
    ),
    runtime_capability,
    slot_family,
    priority,
    cloudSha256: runtime_capability === "prompt-only" ? output : null,
    harnessSha256: output,
  };
}
export async function catalog() {
  const unregister = register();
  try {
    const load = (s) => import(new URL("../" + s, import.meta.url).href);
    const { officeSkillCatalog, harnessSkills } = await load(office);
    const { orgSkillCatalog } = await load(org);
    const { PLATFORM_DEFAULT_GOVERNANCE_SKILLS, governanceRouter } = await load(platform);
    const { metaCreationSkills, organizationCreator } = await load(meta);
    const { l0Violation } = await load("packages/adapters/src/tools/meta-creation-guard.ts");
    const entries = [
      ...orgSkillCatalog.map((s) =>
        safeProjection(s, s.id.startsWith("builtin:org:") ? org : office, l0Violation),
      ),
      ...[
        ...officeSkillCatalog.filter((s) => !orgSkillCatalog.some((pack) => pack.id === s.id)),
        ...harnessSkills,
      ].map((s) =>
        safeProjection(
          s,
          s.requires_mcp.length
            ? "packages/db/src/stage-a/composition/sculta-3d-parametric-cad.prompt.ts"
            : office,
          l0Violation,
        ),
      ),
      ...PLATFORM_DEFAULT_GOVERNANCE_SKILLS.map((s) => safeProjection(s, gov, l0Violation)),
      safeProjection(governanceRouter, platform, l0Violation),
      ...Object.entries({
        ...metaCreationSkills,
        [organizationCreator.name]: organizationCreator,
      }).map(([key, item]) =>
        safeProjection(
          { ...item, name: key, skill: key, revision: "1", slot_family: "meta" },
          meta,
          l0Violation,
        ),
      ),
    ];
    if (new Set(entries.map((e) => e.canonicalId)).size !== entries.length)
      throw new Error("Duplicate canonical skill");
    return {
      schema: "skills-sync.v1",
      transform: 1,
      skills: entries.sort((a, b) => (a.canonicalId < b.canonicalId ? -1 : 1)),
    };
  } finally {
    unregister();
  }
}
export const status = (actual, expected) => (actual.replaceAll("\r\n", "\n") === expected ? 0 : 2);
if (import.meta.main) {
  try {
    const mode = process.argv[2];
    if (!["--check", "--write"].includes(mode) || process.argv.length !== 3)
      throw new Error("Expected --check or --write");
    const next = await catalog();
    const data = JSON.stringify(next, null, 2) + "\n";
    if (mode === "--write") writeFileSync(manifest, data);
    else process.exitCode = status(readFileSync(manifest, "utf8"), data);
    console.log("L0 skills", next.skills.length, process.exitCode === 2 ? "drift" : "verified");
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
