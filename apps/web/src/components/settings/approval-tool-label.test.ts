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
  expect(approvalToolLabel("zh", { matchKind: "site", matchValue: "shell" }, "site")).toBe("site");
  expect(
    approvalToolLabel("zh-CN", { matchKind: "tool", matchValue: "scratchpad_list" }, "x"),
  ).toBe("查看任务列表");
  expect(
    approvalToolLabel("zh-CN", { matchKind: "tool", matchValue: "torchling_goal_create" }, "x"),
  ).toBe("创建目标");
  expect(
    approvalToolLabel("zh-CN", { matchKind: "tool", matchValue: "torchling_task_complete" }, "x"),
  ).toBe("完成任务");
});
