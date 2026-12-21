// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { SpecIndex } from "./LibraryHistory";

vi.mock("./studio", () => ({
  useStudio: () => ({ uid: "owner", home: "home" }),
  botPath: () => "/w/org",
  studio: async () => ({
    items: Array.from({ length: 13 }, (_, i) => ({
      id: String(i),
      name: "成员",
      title: "交付规范",
      bot: "bot",
      version: 1,
      kind: "public",
      active: true,
    })),
  }),
}));

it("keeps twelve entries in the page and reveals additional entries on demand", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <SpecIndex />
        </MemoryRouter>,
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5);
    });
    expect(host.querySelectorAll("a")).toHaveLength(12);
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!;
    expect(toggle.textContent).toContain("查看全部");
    await act(() => toggle.click());
    expect(host.querySelectorAll("a")).toHaveLength(13);
    await act(() => toggle.click());
    expect(host.querySelectorAll("a")).toHaveLength(12);
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
