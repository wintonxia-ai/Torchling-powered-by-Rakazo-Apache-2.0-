import { describe, expect, it } from "vitest";
import {
  classifySkillDisplay,
  ORG_SKILL_PACKS,
  RETIRED_ORG_SKILL_PACKS,
  resolveSkillGovernanceMeta,
  SKILL_DISPLAY_SEED,
  stripBuiltinSkillName,
} from "./skill-display-category.js";

const officialIds = [
  "builtin:torchling:guide",
  "builtin:Rakazo",
  "builtin:office:sales-visit-review",
  "builtin:office:resume-screen-interview",
  "builtin:office:ppt-publication-deck",
  "builtin:office:meeting-minutes",
  "builtin:office:email-draft",
  "builtin:office:status-report",
  "builtin:office:task-breakdown",
  "builtin:office:research-verify",
  "builtin:office:table-reconcile",
  "builtin:torchling:humanizer-zh",
  "builtin:office:copywriting-dual",
  "builtin:office:help-guide-writer",
  "builtin:office:live-meeting",
  "builtin:torchling:quote-contract-quick-audit",
  "builtin:office:plan-review",
  "builtin:Interrogate",
  "builtin:torchling:owner-plain-briefing",
  "builtin:torchling:expert-panel-debate",
  "builtin:evolution:diagnose-propose",
  "builtin:evolution:independent-eval",
  "platform:gov:create-ai-org",
  "platform:gov:recruit-org-bot",
  "platform:gov:design-position-six",
  "platform:gov:internal-workflow",
  "platform:gov:skill-authoring",
  "platform:gov:structured-decision",
  "platform:gov:org-creator",
  "torchling-bot-creator",
  "torchling-skill-creator",
  "torchling-routine-orchestrator",
  "SK-001",
  "SK-002",
  "SK-003",
  "SK-004",
  "SK-005",
  "SK-201",
  "SK-202",
] as const;

const enterpriseIds = [
  "builtin:torchling:dual-bot-red-blue-review",
  "builtin:torchling:engineering-standard",
  "builtin:torchling:ui-craft-standard",
  "builtin:torchling:qa-five-gate-testing",
  "builtin:torchling:security-compliance-audit",
  "builtin:office:compliance-review",
  "builtin:office:qa-checklist",
  "builtin:office:sculta-3d-parametric-cad",
  "builtin:enterprise-norm-designer",
  "platform:gov:charter-and-standards",
  "builtin:harness:engineering-gate",
  "builtin:harness:qa-evidence",
  "builtin:harness:ui-craft",
  "SK-101",
  "SK-102",
  "SK-103",
  "SK-104",
  "SK-105",
  "SK-301",
  "SK-302",
  "SK-303",
  "SK-304",
  "SK-305",
  "SK-601",
  "SK-602",
  "SK-603",
  "SK-604",
  "SK-701",
  "SK-702",
  "torchling/skill-engineering",
] as const;

describe("skill display category", () => {
  it("places every known official skill in 官方技能", () => {
    for (const id of officialIds) {
      const result = classifySkillDisplay({ id, source: "builtin" });
      expect(result.lane, id).toBe("official");
      expect(result.badge, id).toBe("官方");
    }
    expect(officialIds.length).toBeGreaterThan(0);
  });

  it("places every known enterprise skill in 企业技能", () => {
    for (const id of enterpriseIds) {
      const result = classifySkillDisplay({ id, source: "builtin" });
      expect(result.lane, id).toBe("enterprise");
      expect(result.badge, id).toBe("企业");
    }
  });

  it("keeps personal, trained and hosted enterprise skills on the same badges", () => {
    expect(classifySkillDisplay({ id: "user-1", source: "user" })).toMatchObject({
      lane: "custom",
      badge: "自建",
    });
    expect(classifySkillDisplay({ id: "org-1", source: "user", organization: true })).toMatchObject(
      { lane: "enterprise", badge: "企业" },
    );
    expect(classifySkillDisplay({ id: "trained-1", sourceKind: "trained" })).toMatchObject({
      lane: "trained",
      badge: "自训练",
    });
    expect(
      classifySkillDisplay({
        id: "hosted-upload",
        sourceKind: "official",
        name: "企业上传规范",
      }),
    ).toMatchObject({ lane: "enterprise", badge: "企业" });
  });

  it("never drops unknown builtin skills into a builtin lane", () => {
    const unknown = classifySkillDisplay({
      id: "builtin:torchling:new-general-helper",
      source: "builtin",
    });
    expect(["official", "enterprise"]).toContain(unknown.lane);
    expect(unknown.badge).not.toBe("自建");
    expect(classifySkillDisplay({ id: "builtin:office:new-enterprise-standard" }).lane).toBe(
      "enterprise",
    );
    expect(
      SKILL_DISPLAY_SEED.every((item) => item.lane === "official" || item.lane === "enterprise"),
    ).toBe(true);
    expect(stripBuiltinSkillName("【平台内置】建立 AI 组织")).toBe("建立 AI 组织");
  });
});

describe("mount policies shared by cards and management", () => {
  it.each([
    ["torchling-org-creator", "main_assistant", "主助手自带", false],
    ["platform:gov:router", "main_assistant", "主助手自带", false],
    ["platform:gov:charter-and-standards", "admin_only", "管理员专属", false],
    ["torchling/skill-engineering", "admin_only", "管理员专属", false],
    ["SK-701", "role_restricted", "限定岗位", true],
    ["SK-702", "role_restricted", "限定岗位", true],
    ["builtin:office:sculta-3d-parametric-cad", "role_restricted", "限定岗位", true],
    ["builtin:harness:qa-evidence", "role_restricted", "限定岗位", false],
    ["builtin:office:compliance-review", "free_select", "自由选配", true],
    ["builtin:torchling:quote-contract-quick-audit", "free_select", "自由选配", true],
    ["builtin:office:live-meeting", "free_select", "自由选配", true],
    ["builtin:torchling:expert-panel-debate", "free_select", "自由选配", true],
  ] as const)("classifies %s", (id, mountPolicy, mountPolicyBadge, consumesSlot) => {
    const item = classifySkillDisplay({ id });
    expect(item).toMatchObject({
      mountPolicy,
      mountPolicyBadge,
      consumesSlot,
      sourceLane: item.lane,
      sourceBadge: item.badge,
    });
  });
  it("keeps personal creations and training private", () => {
    for (const sourceKind of ["custom", "trained"])
      expect(resolveSkillGovernanceMeta({ sourceKind })).toMatchObject({
        sourceLane: sourceKind,
        mountPolicy: "private_space",
        mountPolicyBadge: "私人空间共享",
        consumesSlot: true,
      });
  });
  it("publishes exactly five packs, with no standalone evolution seats", () => {
    expect(ORG_SKILL_PACKS.map((p) => p.id)).toEqual([
      "builtin:org:evolution-regression-loop",
      "builtin:torchling:dual-bot-red-blue-review",
      "builtin:org:bid-dissection-audit",
      "builtin:org:contract-diff-redline",
      "builtin:org:finance-expense-audit",
    ]);
    expect(RETIRED_ORG_SKILL_PACKS.map((p) => p.id)).toEqual([
      "builtin:org:multi-seat-handoff-acceptance",
      "builtin:org:ppt-outline-deck",
      "builtin:org:sales-visit-review",
      "builtin:org:resume-screen-interview",
    ]);
    for (const { id } of RETIRED_ORG_SKILL_PACKS)
      expect(classifySkillDisplay({ id, sourceKind: "official" })).toMatchObject({
        lane: "enterprise",
        hiddenInCatalog: true,
        mountPolicy: "org_skill",
        consumesSlot: false,
      });
    const packs = SKILL_DISPLAY_SEED.filter(
      (item) => classifySkillDisplay(item).mountPolicy === "org_skill",
    );
    expect(packs).toEqual(ORG_SKILL_PACKS);
    for (const pack of packs)
      expect(classifySkillDisplay(pack)).toMatchObject({
        mountPolicyBadge: "组织技能",
        consumesSlot: false,
        orgPackHint: pack.description,
      });
    for (const id of ["builtin:evolution:diagnose-propose", "builtin:evolution:independent-eval"])
      expect(resolveSkillGovernanceMeta(id)).toMatchObject({
        mountPolicy: "org_skill",
        consumesSlot: false,
        hiddenInCatalog: true,
        canonicalTarget: "builtin:org:evolution-regression-loop",
      });
  });
  it.each([
    ["builtin:Rakazo", "builtin:torchling:guide"],
    ["builtin:office:plan-review", "builtin:torchling:dual-bot-red-blue-review"],
    ["builtin:Interrogate", "builtin:torchling:dual-bot-red-blue-review"],
    ["builtin:office:qa-checklist", "builtin:torchling:qa-five-gate-testing"],
    ["software-testing", "builtin:torchling:qa-five-gate-testing"],
    ["platform:gov:org-creator", "platform:gov:create-ai-org"],
    ["torchling-org-creator", "platform:gov:create-ai-org"],
    ["torchling-bot-creator", "platform:gov:recruit-org-bot"],
    ["torchling-skill-creator", "platform:gov:skill-authoring"],
  ])("redirects %s without changing the old ID", (id, canonicalTarget) => {
    expect(resolveSkillGovernanceMeta(id)).toMatchObject({
      hiddenInCatalog: true,
      canonicalTarget,
    });
  });
  it.each([
    "platform:gov:org-creator",
    "torchling-org-creator",
    "torchling-bot-creator",
    "torchling-skill-creator",
  ] as const)("keeps %s on the main assistant after catalog merge", (id) => {
    expect(resolveSkillGovernanceMeta(id)).toMatchObject({
      mountPolicy: "main_assistant",
      mountPolicyBadge: "主助手自带",
      hiddenInCatalog: true,
    });
  });
  it("keeps one catalog card for each merged official pair", () => {
    const visible = SKILL_DISPLAY_SEED.filter(
      (item) => !classifySkillDisplay(item).hiddenInCatalog,
    );
    const names = visible.map((item) => item.name);
    expect(names.filter((name) => name === "建立 AI 组织" || name === "AI 组织起草")).toEqual([
      "建立 AI 组织",
    ]);
    expect(names.filter((name) => name === "建立与编入 Bot" || name === "创建新 Bot")).toEqual([
      "建立与编入 Bot",
    ]);
    expect(
      names.filter((name) => name === "技能编写与换版迭代" || name === "技能编写与封装"),
    ).toEqual(["技能编写与换版迭代"]);
  });
});
