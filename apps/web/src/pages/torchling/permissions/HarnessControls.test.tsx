// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { HarnessControls } from "./GrokOrgPermissionsPanel";

const policy = vi.hoisted(() => vi.fn());
vi.mock("./client", () => ({ modeName: {}, usePolicy: policy }));
vi.mock("../../../shell-v3/workspace-context", () => ({ useWorkspace: vi.fn() }));

function pending(spaceId: string | undefined, workId: string) {
  policy.mockReturnValue({
    query: {
      data: {
        spaceId,
        terminal: {
          mode: "ask_first",
          ask: [],
          never: [],
          pending: [{ attempt: "one", workId, title: "待批准" }],
        },
      },
    },
  });
  const node = document.createElement("div");
  node.innerHTML = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/w/workbench?spaceId=elsewhere"]}>
      <HarnessControls botId="sample" />
    </MemoryRouter>,
  );
  return node;
}

it("describes the bound execution device in product terms", () => {
  const text = pending("team", "order-1").textContent;
  expect(text).toContain("本地执行端已绑定，只读");
  expect(text).not.toContain("Harness");
});

it.each([
  ["home", "order-1"],
  ["team", "order-2"],
  ["a&b", "order/+?#"],
])("includes the original %s scope in the pending link before any click", (spaceId, workId) => {
  const href = pending(spaceId, workId).querySelector("a")!.getAttribute("href")!;
  const url = new URL(href, "https://example.invalid");
  expect(url.pathname).toBe("/w/tasks/list");
  expect([...url.searchParams]).toEqual([
    ["spaceId", spaceId],
    ["workId", workId],
  ]);
});

it("does not generate an unscoped link when the policy has no business space", () => {
  const node = pending(undefined, "order-2");
  expect(node.querySelector("a")).toBeNull();
  expect(node.textContent).toContain("工作单 order-2");
});
