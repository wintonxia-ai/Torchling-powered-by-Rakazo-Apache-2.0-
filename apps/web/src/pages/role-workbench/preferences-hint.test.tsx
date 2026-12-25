// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { Preferences } from "./BotDetailShell";

vi.mock("../../lib/query/query", async (original) => {
  const actual = await original<typeof import("../../lib/query/query")>();
  return {
    ...actual,
    useSpaceQueries: () => ({
      bots: {
        get: {
          queryOptions: () => ({
            queryKey: ["bot"],
            queryFn: async () => ({
              id: "bot",
              name: "助手",
              instructions: "原文",
              updatedAt: "2026-12-25T00:00:00.000Z",
            }),
          }),
          key: () => ["bot"],
        },
        list: { key: () => ["bots"] },
      },
    }),
  };
});

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it("explains why the save-preference button is disabled", async () => {
  await act(async () =>
    root.render(
      <Preferences
        bot={
          {
            id: "bot",
            name: "助手",
            instructions: "原文",
            updatedAt: "2026-12-25T00:00:00.000Z",
          } as never
        }
      />,
    ),
  );
  const save = [...host.querySelectorAll("button")].find((node) => node.textContent === "保存偏好");
  expect(save?.disabled).toBe(true);
  expect(save?.getAttribute("title")).toBe("请先修改偏好设置后再保存");
  expect(host.textContent).toContain("请先修改偏好设置后再保存");
});
