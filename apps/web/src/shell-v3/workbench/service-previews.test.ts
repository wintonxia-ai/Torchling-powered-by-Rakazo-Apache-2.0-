import { expect, it } from "vitest";
import { previewText, visiblePreviews } from "./service-previews";

const bots = new Map([
  ["project", { id: "project", name: "项目经理助手", projectId: "研发" }],
  ["public", { id: "public", name: "协作小助手" }],
]);
const latest = { summary: "请在周五前确认反馈", createdAt: "2026-12-15T12:55:04.825Z" };
const snapshot = {
  uid: "甲",
  spaceId: "研发",
  items: [
    { bot: "project", projectId: "研发", ...latest },
    { bot: "public", projectId: null, ...latest },
  ],
};
it("keeps time and summary together across all, bot-only and refreshed lists", () => {
  for (const list of [bots, new Map([...bots].reverse()), new Map(bots)]) {
    const rows = visiblePreviews(snapshot, "甲", "研发", list);
    expect(rows.get("project")).toMatchObject(latest);
    expect(rows.get("public")).toMatchObject(latest);
  }
  const fresh = {
    ...snapshot,
    items: [{ ...snapshot.items[0]!, summary: "复核完成", createdAt: "2026-12-15T12:56:00Z" }],
  };
  const rows = visiblePreviews(fresh, "甲", "研发", bots);
  expect(rows.get("project")).toEqual(fresh.items[0]);
  expect(rows.has("public")).toBe(false);
});
it("drops late replies across account changes, workspace changes and access loss", () => {
  expect(visiblePreviews(snapshot, "乙", "研发", bots).size).toBe(0);
  expect(visiblePreviews(snapshot, "甲", "私人", bots).size).toBe(0);
  expect(visiblePreviews(undefined, "甲", "研发", bots).size).toBe(0);
  const revoked = new Map(bots);
  revoked.delete("public");
  expect(visiblePreviews(snapshot, "甲", "研发", revoked).has("public")).toBe(false);
  const other = { ...snapshot, spaceId: "其他项目" };
  expect(visiblePreviews(other, "甲", "其他项目", bots).has("project")).toBe(false);
});
it("never borrows a project reply for a public row or renders a broken timestamp", () => {
  const invalid = {
    ...snapshot,
    items: [
      { ...latest, bot: "public", projectId: "研发" },
      { ...latest, bot: "project", projectId: "研发", createdAt: "" },
    ],
  };
  expect(visiblePreviews(invalid, "甲", "研发", bots).size).toBe(0);
});

it("cleans B014 order headings like conversations, preserving operators and code", () => {
  expect(previewText("**阶段目标**\n* **核对交付**\n* 复核")).toBe("阶段目标 核对交付 复核");
  expect(previewText("- **文档与…")).toBe("文档与…");
  expect(previewText("2 ** 3 ** 4 与 `a**b`")).toBe("2 ** 3 ** 4 与 a**b");
});
