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

it("offers the company drive and a way to start collaborating without any public or private bot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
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
    expect(el.querySelector('aside a[href="/w/space/company"]')?.textContent).toBe("企业公共空间");
    await act(async () =>
      vi.waitFor(() =>
        expect(el.querySelector('a[href="/w/messages"]')?.textContent).toBe("加入团队协作"),
      ),
    );
    expect(el.querySelector('a[href="/w/tasks"]')?.textContent).toContain("选择空间");
    expect(el.querySelector('a[href*="mode=create"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    el.remove();
    vi.unstubAllGlobals();
  }
});
