import { expect, it } from "vitest";
import { isInternalSkillSlug, presentSlashSkill } from "./slash-skill-display";

it("maps internal Torchling governance slugs to Chinese titles and one-sentence summaries", () => {
  const creator = presentSlashSkill({
    id: "platform:gov:org-creator",
    name: "torchling-org-creator",
    key: "torchling-org-creator",
  });
  expect(creator.title).toBe("AI 组织起草");
  expect(creator.title).not.toContain("torchling-org-creator");
  expect(creator.summary).toContain("起草 AI 组织");
  expect(creator.searchText).toContain("torchling-org-creator");

  const norm = presentSlashSkill({
    id: "builtin:enterprise-norm-designer",
    name: "torchling-enterprise-norm-designer",
    key: "torchling-enterprise-norm-designer",
  });
  expect(norm.title).toBe("企业规范设计技能");
  expect(norm.title).not.toContain("torchling-enterprise-norm-designer");
  expect(norm.summary).toContain("企业规范");
  expect(norm.searchText).toContain("torchling-enterprise-norm-designer");
});

it("hides unknown internal English slugs while deriving a readable Chinese title", () => {
  expect(isInternalSkillSlug("torchling-org-creator")).toBe(true);
  expect(isInternalSkillSlug("torchling-role-finance-audit")).toBe(true);
  expect(isInternalSkillSlug("周报月报与向上汇报")).toBe(false);

  const custom = presentSlashSkill({
    id: "torchrole-finance-1",
    name: "torchling-role-finance-audit",
    description: "核对费用报销单据并输出合规风险提示。",
  });
  expect(custom.title).not.toContain("torchling-role");
  expect(custom.title).toBe("核对费用报销单据并输出合规风险提示");
  expect(custom.summary).toBe("核对费用报销单据并输出合规风险提示。");
});
