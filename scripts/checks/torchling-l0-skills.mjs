// Run with node scripts/checks/torchling-l0-skills.mjs after installing the workspace.
import assert from "node:assert/strict";
import "tsx/esm";

const {
  baseSkills,
  orgSkillCatalog,
  officeSkillCatalog,
  harnessSkills,
  governanceRouter,
  skillIndex,
  hasLocalSkillCode,
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
} = await import("../../packages/db/src/stage-a/composition/index.ts");
const { metaCreationSkills } = await import(
  "../../packages/adapters/src/tools/meta-creation.prompt.ts"
);
const { l0Violation } = await import("../../packages/adapters/src/tools/meta-creation-guard.ts");
assert.deepEqual(
  baseSkills.map((x) => x.skill.split(":").at(-1)),
  [
    "guide",
    "meeting-minutes",
    "email-draft",
    "status-report",
    "task-breakdown",
    "research-verify",
    "table-reconcile",
    "humanizer-zh",
  ],
);
assert.equal(PLATFORM_DEFAULT_GOVERNANCE_SKILLS.length, 7);
assert(
  skillIndex([{ ...governanceRouter, description: governanceRouter.shortPurpose }]).length <= 110,
);
assert.equal(orgSkillCatalog.length, 9);
assert.equal(new Set(orgSkillCatalog.map((x) => x.id)).size, 9);
for (const skill of orgSkillCatalog) {
  assert.equal(skill.runtime_capability, "prompt-only");
  assert.equal(skill.consumesSlot, false);
  assert.equal(
    l0Violation([skill.skill, skill.name, skill.description, skill.body].join("\n")),
    undefined,
    skill.id,
  );
  assert(!hasLocalSkillCode(JSON.stringify(skill)), skill.id);
  assert(
    !/Rakazo|Interrogate|\b(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./i.test(skill.body),
    skill.id,
  );
}
const prompts = [
  ...officeSkillCatalog,
  ...Object.entries(metaCreationSkills).map(([skill, x]) => ({ skill, ...x })),
];
assert.equal(new Set(prompts.map((x) => x.skill)).size, prompts.length);
assert.equal(harnessSkills.length, 3);
for (const skill of harnessSkills) assert.equal(skill.runtime_capability, "local-harness");
for (const skill of prompts) {
  assert.equal(skill.runtime_capability, "prompt-only");
  const text = JSON.stringify(skill);
  assert.equal(
    l0Violation([skill.skill, skill.name, skill.description, skill.body].join("\n")),
    undefined,
    skill.skill,
  );
  assert(!hasLocalSkillCode(text), skill.skill);
  assert(!/Rakazo|Interrogate/i.test(skill.body), skill.skill);
}
for (const doc of [...PLATFORM_DEFAULT_GOVERNANCE_SKILLS, governanceRouter]) {
  assert(!hasLocalSkillCode(doc.body), doc.skill);
  for (const line of doc.body.split("\n")) assert.equal(l0Violation(line), undefined, doc.skill);
}
console.log(
  JSON.stringify({
    base: baseSkills.length,
    cloud: officeSkillCatalog.length,
    org: orgSkillCatalog.length,
    meta: Object.keys(metaCreationSkills).length,
    harness: harnessSkills.length,
    governance: PLATFORM_DEFAULT_GOVERNANCE_SKILLS.length,
    privateHits: 0,
    localLeaks: 0,
  }),
);
