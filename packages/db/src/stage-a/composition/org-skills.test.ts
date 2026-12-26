import { createHash } from "node:crypto";
import { ORG_SKILL_PACKS, resolveSkillGovernanceMeta } from "@rakazo/contracts";
import { expect, it } from "vitest";
import {
  deprecatedSkillRedirects,
  isMountableBuiltinSkill,
  officeSkillCatalog,
} from "./office-skills.prompt.js";
import {
  allowedOrgSkillIds,
  ORG_TEMPLATE_SKILL_PACKS,
  orgSkillCatalog,
  resolveOrgSkillIds,
} from "./org-skills.prompt.js";
import { hasLocalSkillCode, skillExpansionCost, skillLimits } from "./skill-projection.js";

it("keeps the five approved names, seats and read-only prompts separate from bot mounts", () => {
  expect(orgSkillCatalog.map((x) => [x.id, x.name])).toEqual(
    ORG_SKILL_PACKS.map((x) => [x.id, x.name]),
  );
  expect(new Set(orgSkillCatalog.map((x) => x.id)).size).toBe(5);
  for (const pack of orgSkillCatalog) {
    expect(resolveSkillGovernanceMeta(pack.id)).toMatchObject({
      mountPolicy: "org_skill",
      consumesSlot: false,
    });
    expect(pack.runtime_capability).toBe("prompt-only");
    expect(hasLocalSkillCode(pack.body)).toBe(false);
    expect(skillExpansionCost(pack.body)).toBeLessThanOrEqual(skillLimits.expansion);
    expect(pack.version).toBe(createHash("sha256").update(pack.body).digest("hex"));
    expect(isMountableBuiltinSkill(pack.id)).toBe(false);
    if (pack.id === "builtin:org:evolution-regression-loop")
      expect(pack.body).toContain("只读盲审否决");
    else if (pack.id === "builtin:org:finance-expense-audit")
      expect(pack.body).toContain("必须人工审批");
    else if (pack.description.includes(" × "))
      for (const seat of pack.description.split(" × ")) expect(pack.body).toContain(seat);
  }
});
it("preserves legacy reads and applies the approved redirects only to discovery", () => {
  expect(deprecatedSkillRedirects).toMatchObject({
    "builtin:office:plan-review": "builtin:torchling:dual-bot-red-blue-review",
    "builtin:Interrogate": "builtin:torchling:dual-bot-red-blue-review",
    "builtin:office:qa-checklist": "builtin:torchling:qa-five-gate-testing",
    "builtin:evolution:diagnose-propose": "builtin:org:evolution-regression-loop",
    "builtin:evolution:independent-eval": "builtin:org:evolution-regression-loop",
  });
  for (const key of Object.keys(deprecatedSkillRedirects))
    expect(isMountableBuiltinSkill(key)).toBe(false);
  for (const id of [
    "builtin:office:live-meeting",
    "builtin:torchling:expert-panel-debate",
    "builtin:torchling:quote-contract-quick-audit",
    "builtin:office:compliance-review",
  ])
    expect(isMountableBuiltinSkill(id)).toBe(true);
  expect(
    officeSkillCatalog.find((x) => x.id === "builtin:torchling:qa-five-gate-testing")?.body,
  ).toContain("正常对照");
  expect(orgSkillCatalog.find((x) => x.id.endsWith("red-blue-review"))?.body).toContain(
    "验证充分度",
  );
});
it("applies the latest override per ID without granting unknown or evolution-only recipes", () => {
  const evolution = "builtin:org:evolution-regression-loop";
  const review = "builtin:torchling:dual-bot-red-blue-review";
  const bid = "builtin:org:bid-dissection-audit";
  const contract = "builtin:org:contract-diff-redline";
  const finance = "builtin:org:finance-expense-audit";
  expect(allowedOrgSkillIds("evolution")).toEqual([evolution]);
  expect(allowedOrgSkillIds("custom")).toEqual([review, bid, contract, finance]);
  const templates = {
    O01: [review],
    O02: [review],
    O03: [review],
    O04: [review, contract, finance],
    O05: [review],
    O06: [review, finance],
    O07: [review, bid, contract],
    O08: [review],
    evolution: [evolution],
  };
  expect(ORG_TEMPLATE_SKILL_PACKS).toEqual(templates);
  for (const [key, ids] of Object.entries(templates))
    expect(resolveOrgSkillIds(key === "evolution" ? "evolution" : "custom", key, [])).toEqual(ids);
  const state = (skill: string, enabled: boolean) => ({
    skill,
    detail: JSON.stringify({ state: enabled ? "enabled" : "disabled" }),
  });
  expect(
    resolveOrgSkillIds("custom", "O01", [
      state(review, false),
      state(contract, true),
      state(bid, true),
      state("builtin:org:ppt-outline-deck", true),
      state("builtin:org:multi-seat-handoff-acceptance", true),
      state(evolution, true),
    ]),
  ).toEqual([bid, contract]);
  expect(
    resolveOrgSkillIds("custom", null, [state(bid, true), state("builtin:org:forged", true)]),
  ).toEqual([bid]);
  expect(resolveOrgSkillIds("coding", null, [{ skill: review, detail: "invalid" }])).toEqual([]);
  expect(resolveOrgSkillIds("evolution", "O01", [state(bid, true)])).toEqual([evolution]);
  expect(resolveOrgSkillIds("custom", "constructor", [])).toEqual([]);
});
