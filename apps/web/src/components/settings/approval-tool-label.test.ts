import { approvalRuleChoices } from "@rakazo/core";
import { expect, it } from "vitest";
import { approvalToolLabel } from "./approval-tool-label";

it("translates all built-in approval choices, preserving English and custom labels", () => {
  const choices = approvalRuleChoices([]);
  expect(choices.length).toBeGreaterThan(90);
  for (const choice of choices) {
    expect(approvalToolLabel("zh-CN", choice, choice.label)).toMatch(/[一-鿿]/);
    expect(approvalToolLabel("en", choice, choice.label)).toBe(choice.label);
  }
  expect(approvalToolLabel("zh", {matchKind:"site",matchValue:"shell"}, "site")).toBe("site");
});
