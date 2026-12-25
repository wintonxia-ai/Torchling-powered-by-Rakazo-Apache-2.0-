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

it("constrains the mobile workbench drawer width so the backdrop stays clickable to close at 390px", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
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

    const aside = el.querySelector<HTMLElement>('[data-testid="workbench-directory"]');
    const backdrop = el.querySelector<HTMLButtonElement>('button[aria-label="收起会话目录"]');
    expect(aside).toBeTruthy();
    expect(backdrop).toBeTruthy();

    const asideClasses = aside!.className.split(/\s+/);
    expect(asideClasses).not.toContain("w-full");
    expect(asideClasses).toContain("w-[min(calc(100%-48px),20rem)]");
    expect(asideClasses).toContain("md:w-(--desk-left)");
    expect(asideClasses).toContain("z-50");
    expect(backdrop!.className.split(/\s+/)).toContain("z-40");

    await act(async () => backdrop!.click());
    expect(el.querySelector('button[aria-label="收起会话目录"]')).toBeNull();
    expect(aside!.className.split(/\s+/)).toContain("hidden");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    el.remove();
    vi.unstubAllGlobals();
  }
});
