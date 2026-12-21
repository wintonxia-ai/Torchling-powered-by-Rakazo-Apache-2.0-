// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { GroupPauseBar, GroupRouteLabel } from "./GroupRouting";

const resumePause = vi.hoisted(() => vi.fn());
vi.mock("../../lib/query/query", () => {
  const key = () => [];
  return {
    useSpaceQueries: () => ({ groups: { get: { key }, list: { key } }, spaces: { list: { key } } }),
    useSave: ({ save }: { save: (input: undefined, rpc: unknown) => unknown }) => ({
      pending: false,
      run: () => save(undefined, { groups: { resumePause } }),
    }),
  };
});
it("only structured destinations appear beside the AI sender", () => {
  const name = (id: string) => (id === "B" ? "Coder" : "Reviewer");
  const visible = renderToStaticMarkup(
    <GroupRouteLabel blocks={[{ kind: "text", text: "@Coder" }]} memberName={name} />,
  );
  expect(visible).toContain("AI 发送");
  expect(visible).not.toContain("→");
  const explicit = renderToStaticMarkup(
    <GroupRouteLabel
      blocks={["B", "C"].map((toBotId) => ({
        kind: "handoff",
        routeKind: "call",
        fromBotId: "A",
        toBotId,
        text: "Check",
      }))}
      memberName={name}
    />,
  );
  expect(explicit).toContain("→ Coder、Reviewer");
});
it("the pause and resume button share the server state and target only this group", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        <GroupPauseBar
          group={{
            id: "one",
            pauseState: {
              pauseReason: "no_progress",
              stagnationCount: 3,
              pausedAt: new Date(0).toISOString(),
            },
          }}
        />,
      ),
    );
    expect(el.querySelector('[role="status"]')?.textContent).toContain("3 轮");
    expect(el.querySelector("button")?.textContent).toBe("恢复继续");
    await act(async () => el.querySelector("button")?.click());
    expect(resumePause).toHaveBeenCalledWith({ groupId: "one" });
    await act(async () => root.render(<GroupPauseBar group={{ id: "one", pauseState: null }} />));
    expect(el.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
