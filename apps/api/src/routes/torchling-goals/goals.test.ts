import { goalCommand } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { wave5GoalCommand } from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { canTransition, goalReviewData } from "./index.js";

it("allows resuming only a paused goal and keeps archived goals immutable", () => {
  expect(canTransition("paused", "active")).toBe(true);
  expect(canTransition("paused", "achieved")).toBe(false);
  expect(canTransition("achieved", "active")).toBe(false);
  expect(canTransition("active", "paused")).toBe(true);
  expect(canTransition("active", "achieved")).toBe(false);
  expect(canTransition("achieved", "paused")).toBe(false);
  const command = { action: "transition", id, revision: 1 };
  for (const status of ["active", "paused", "achieved"])
    expect(wave5GoalCommand.safeParse({ ...command, status }).success).toBe(status !== "achieved");
});
const id = "013d40b8-50e6-4f17-877a-0a4163a9ee02";
it("does not accept identity, space or state on a client note", () => {
  const command = { action: "note", id, revision: 1, body: "记录" };
  expect(goalCommand.safeParse(command).success).toBe(true);
  expect(goalCommand.safeParse({ ...command, noteId: id }).success).toBe(true);
  expect(goalCommand.safeParse({ ...command, noteId: "invalid" }).success).toBe(false);
  expect(
    goalCommand.safeParse({ ...command, spaceId: "another", status: "active", owner: "another" })
      .success,
  ).toBe(false);
});
it("requires a quantitative measure", () => {
  const draft = {
    title: "每周交付",
    vision: "关闭风险",
    metric: "全部完成",
    cadence: "weekly",
    botId: "main",
  };
  expect(goalCommand.safeParse({ action: "create", id, draft }).success).toBe(false);
  expect(
    goalCommand.safeParse({ action: "create", id, draft: { ...draft, metric: "每周完成 5 项" } })
      .success,
  ).toBe(true);
});

it("设定与修改目标时以校验后的目标标题审查并保留完整草稿", () => {
  const draft = {
    title: "每周交付",
    vision: "关闭风险",
    metric: "每周完成 5 项",
    cadence: "weekly" as const,
    botId: "main",
  };
  const create = goalReviewData({ action: "create", id, draft });
  expect(create.title).toBe(draft.title);
  expect(create.draft).toEqual(draft);
  const edit = goalReviewData({
    action: "edit",
    revision: 2,
    id,
    draft: { ...draft, title: "每月交付" },
  });
  expect(edit.title).toBe("每月交付");
  expect(edit.draft.metric).toBe(draft.metric);
});
