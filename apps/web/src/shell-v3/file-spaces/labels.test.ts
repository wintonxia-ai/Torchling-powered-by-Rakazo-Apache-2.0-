import { expect, it } from "vitest";
import { visiblePreviews } from "../workbench/service-previews";
import { botLabels } from "./labels";

it("同名 Bot 按真实空间区分，同一空间内的重名也保持稳定顺序", () => {
  const bots = [
    { id: "a", name: "进化官", spaceName: "产品项目" },
    { id: "b", name: "进化官", spaceName: "研发组织" },
    { id: "c", name: "进化官", spaceName: "产品项目" },
  ];
  const options = botLabels(bots);
  expect(options.get("b")).toBe("研发组织");
  expect(new Set(options.values()).size).toBe(3);
  expect(botLabels([...bots].reverse())).toEqual(options);
  expect(botLabels([{ id: "d", name: "进化官" }]).get("d")).toBe("归属待核实");
});
it("最新消息移除截断的 Markdown 标记，仍按成员和空间隔离", () => {
  const bot = { id: "a", name: "进化官" };
  const bots = new Map([[bot.id, bot]]);
  const snapshot = {
    uid: "甲",
    spaceId: "A",
    items: [{ bot: bot.id, projectId: null, createdAt: "2026-12-17", summary: "- **文档与…" }],
  };
  expect(visiblePreviews(snapshot, "甲", "A", bots).get(bot.id)?.summary).toBe("文档与…");
  expect(visiblePreviews(snapshot, "乙", "A", bots).size).toBe(0);
  expect(visiblePreviews(snapshot, "甲", "B", bots).size).toBe(0);
});
