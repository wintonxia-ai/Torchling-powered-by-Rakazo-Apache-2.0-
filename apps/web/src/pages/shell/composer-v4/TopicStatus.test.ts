import { expect, it } from "vitest";
import { topicLabel } from "./TopicStatus";

it("shows exactly one badge and gives exclusions priority", () => {
  expect(topicLabel("compressed", "manual")).toBe("主动已压缩");
  expect(topicLabel("compressed", "auto")).toBe("默认已压缩");
  expect(topicLabel("compressed")).toBe("默认已压缩");
  expect(topicLabel("excluded", "manual")).toBe("已从上下文排除");
  expect(topicLabel("active")).toBe("活跃上下文");
});
