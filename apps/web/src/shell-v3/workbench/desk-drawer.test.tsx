// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { Workbench } from "./desk";

vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    data: { uid: "employee", spaces: [], publicBots: [] },
    activeSpaceId: "home",
  }),
}));
vi.mock("../service-status", () => ({
  useServiceStatus: () => ({ states: new Map(), overview: {} }),
}));
vi.mock("./avatar-grid", () => ({ AvatarGrid: () => null }));

it("closes the workbench directory drawer on popstate after going back", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ uid: "employee", personal: [], supervision: [], organizations: [] }),
    ),
  );
  const el = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(el);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <Workbench renderChat={() => null} />
        </MemoryRouter>,
      ),
    );
    await act(async () =>
      vi.waitFor(() =>
        expect(el.querySelector('a[href="/w/messages"]')?.textContent).toBe("加入团队协作"),
      ),
    );
    const open = [...el.querySelectorAll("button")].find((node) =>
      node.textContent?.includes("选择会话"),
    );
    expect(open).toBeTruthy();
    await act(async () => open!.click());
    expect(el.querySelector('[data-testid="workbench-directory"]')?.className).toContain("flex");
    expect(el.querySelector('button[aria-label="收起会话目录"]')).toBeTruthy();
    await act(async () => window.dispatchEvent(new PopStateEvent("popstate")));
    expect(el.querySelector('button[aria-label="收起会话目录"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    el.remove();
    vi.unstubAllGlobals();
  }
});
