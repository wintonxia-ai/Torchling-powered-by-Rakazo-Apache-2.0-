import { expect, it } from "vitest";
import { modelProfile, replyCatalog } from "./reply-model";

const models = [
  { id: "next", provider: "test", modelId: "writer", label: "Writer", position: 1 },
  { id: "first", provider: "test", modelId: "tenant-chat", label: "Chat", position: 0 },
];
it("shows the tenant reply model, manual selection and orphaned choices without guessing", () => {
  expect(modelProfile({ models, selected: null })).toEqual({
    label: "默认继承（tenant-chat）",
    routing: "自动",
  });
  expect(modelProfile({ models, selected: "next" }).label).toBe("writer");
  expect(modelProfile({ models, selected: "removed" }).label).toBe("已选模型不可用");
  expect(modelProfile({ models, selected: null }, "custom").label).toBe("custom");
  expect(modelProfile({ models: models.slice(0, 1), selected: null }).label).toBe(
    "平台未配置默认模型",
  );
  expect(modelProfile(undefined).label).toBe("默认模型暂不可用");
  expect(replyCatalog("u", "b", null).queryKey).not.toEqual(
    replyCatalog("u", "b", "other").queryKey,
  );
});
