// @vitest-environment jsdom
import { expect, it } from "vitest";
import { conversationPath } from "./index";

const goal = { id: "goal", botId: "a/b" };
it("keeps project goal conversations in messages", () => {
  const path = conversationPath("project", "p1", goal);
  expect(path).toBe("/w/messages?bot=a%2Fb&spaceId=p1&goalId=goal");
});
it("opens an organization coordinator in the original space", () => {
  expect(conversationPath("ai-organization", "team", goal)).toBe(
    "/app/a%2Fb?spaceId=team&goalId=goal",
  );
});
