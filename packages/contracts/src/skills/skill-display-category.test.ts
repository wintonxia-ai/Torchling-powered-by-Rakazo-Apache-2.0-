import { describe, expect, it } from "vitest";
import {
  classifySkillDisplay,
  SKILL_DISPLAY_SEED,
  stripBuiltinSkillName,
} from "./skill-display-category.js";

const officialIds = [
  "builtin:torchling:guide",
  "builtin:Rakazo",
  "builtin:office:meeting-minutes",
  "builtin:office:email-draft",
  "builtin:office:status-report",
  "builtin:office:task-breakdown",
  "builtin:office:research-verify",
  "builtin:office:table-reconcile",
  "builtin:torchling:humanizer-zh",
  "builtin:office:copywriting-dual",
  "builtin:office:help-guide-writer",
  "builtin:office:compliance-review",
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
  "builtin:torchling:quote-contract-quick-audit",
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
