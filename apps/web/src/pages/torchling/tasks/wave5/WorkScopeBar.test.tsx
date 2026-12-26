// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../../lib/query/query";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../../lib/query/space-rpc";
import { WorkScopeBar } from "./WorkScopeBar";

const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

const spaces = [
  { id: "home", name: "个人空间", kind: "private" },
  { id: "team", name: "项目空间", kind: "ai-organization" },
];

function item(spaceId: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    workId: `w-${spaceId}`,
    spaceId,
    spaceName: spaceId === "home" ? "个人空间" : "项目空间",
    title,
    taskNo: "T-001",
    businessState: "open",
    executionState: "not_dispatched",
    leadBot: null,
    allowedActions: ["view"],
    needsMe: true,
    nextAction: "待我完成",
    ...extra,
  };
}

function overview(spaceId: string, title: string, visible = spaces) {
  const row = item(spaceId, title);
  return Response.json({
    ok: true,
    scope: "allVisible",
    lockedSpaceId: null,
    spaceRevoked: false,
    visibleSpaces: visible,
    needsMe: [row],
    groups: [{ spaceId, spaceName: row.spaceName, count: 1 }],
    counts: {
      total: 1,
      open: 1,
      pending_review: 0,
      returned: 0,
      approved: 0,
      mineDeduplicated: 1,
      incompleteIntents: 0,
      openDecisions: 0,
      myOpenDecisions: 0,
    },
    items: [row],
    nextCursor: null,
  });
}

function decisions() {
  return Response.json({ ok: true, items: [], nextCursor: null });
}

function RouteSwitch() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate("/w/messages")}>
        离开
      </button>
      <button type="button" onClick={() => navigate("/w/tasks")}>
        返回
      </button>
      <WorkScopeBar />
    </>
  );
}

async function mount(uid = "me") {
  await act(async () =>
    root.render(
      <QueryUserProvider value={uid}>
        <SpaceRpcProvider spaceId="home">
          <MemoryRouter initialEntries={["/w/tasks"]}>
            <RouteSwitch />
          </MemoryRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
}

function spaceButtons() {
  return [...host.querySelectorAll('[aria-label="空间筛选"] button')].map((node) =>
    node.textContent?.trim(),
  );
}

function createButton() {
  return [...host.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("创建任务"),
  );
}

function skeletons() {
  return host.querySelectorAll('[data-slot="skeleton"]');
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("CSS", { ...window.CSS, escape: (id: string) => id });
  request.mockReset();
  vi.stubGlobal("fetch", request);
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it("shows a skeleton only on the first cold load", async () => {
  const pending = deferred<Response>();
  request.mockImplementation(async (url) =>
    String(url).includes("work-overview") ? pending.promise : decisions(),
  );
  await mount();
  expect(skeletons().length).toBeGreaterThan(0);
  expect(host.textContent).toContain("读取中");
  await act(async () => pending.resolve(overview("home", "整理周报")));
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  expect(skeletons()).toHaveLength(0);
  expect(spaceButtons()).toEqual(["全部可见空间", "个人空间", "项目空间"]);
});

it("keeps space filters and the previous list while the same user switches space", async () => {
  const pending = deferred<Response>();
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    calls += 1;
    if (calls === 1) return overview("home", "整理周报");
    return pending.promise;
  });
  await mount();
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  expect(host.textContent).toContain("需要我");
  const home = [...host.querySelectorAll("button")].find((node) => node.textContent === "项目空间");
  expect(home).toBeDefined();
  await act(async () => home!.click());
  expect(spaceButtons()).toEqual(["全部可见空间", "个人空间", "项目空间"]);
  expect(host.textContent).toContain("整理周报");
  expect(host.textContent).toContain("需要我");
  expect(skeletons()).toHaveLength(0);
  expect(createButton()?.disabled).toBe(false);
  expect(host.textContent).not.toContain("读取中");
  expect(host.querySelector(".opacity-60")).not.toBeNull();
  expect(
    [...host.querySelectorAll('[aria-label="任务状态概览"] strong')].some(
      (node) => node.textContent === "—",
    ),
  ).toBe(false);
  await act(async () => pending.resolve(overview("team", "项目排期")));
  await vi.waitFor(() => expect(host.textContent).toContain("项目排期"));
  expect(host.textContent).not.toContain("整理周报");
  expect(host.querySelector(".opacity-60")).toBeNull();
});

it("keeps space filters and the previous list during a window focus refresh", async () => {
  const pending = deferred<Response>();
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    calls += 1;
    if (calls === 1) return overview("home", "整理周报");
    return pending.promise;
  });
  await mount();
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(spaceButtons()).toEqual(["全部可见空间", "个人空间", "项目空间"]);
  expect(host.textContent).toContain("整理周报");
  expect(host.textContent).toContain("需要我");
  expect(skeletons()).toHaveLength(0);
  expect(createButton()?.disabled).toBe(false);
  expect(host.querySelector(".opacity-60")).not.toBeNull();
  await act(async () => pending.resolve(overview("home", "整理周报已更新")));
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报已更新"));
});

it("clears the previous snapshot immediately when the signed-in user changes", async () => {
  const pending = deferred<Response>();
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    return overview("home", "整理周报");
  });
  await mount("me");
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    return pending.promise;
  });
  await mount("other");
  expect(host.textContent).not.toContain("整理周报");
  expect(spaceButtons()).toEqual(["全部可见空间"]);
  expect(skeletons().length).toBeGreaterThan(0);
  expect(host.textContent).not.toContain("需要我");
  await act(async () => pending.resolve(overview("home", "另一账号任务")));
  await vi.waitFor(() => expect(host.textContent).toContain("另一账号任务"));
  expect(host.textContent).not.toContain("整理周报");
});

it("clears the previous snapshot as soon as a refresh returns 401", async () => {
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    calls += 1;
    if (calls === 1) return overview("home", "整理周报");
    return new Response(null, { status: 401 });
  });
  await mount();
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(() => expect(host.textContent).not.toContain("整理周报"));
  expect(spaceButtons()).toEqual(["全部可见空间"]);
  expect(host.textContent).toContain("无法访问");
  expect(host.textContent).toContain("请重新选择有权限的空间");
});

it("clears the previous snapshot as soon as a space switch returns 403", async () => {
  const pending = deferred<Response>();
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    calls += 1;
    if (calls === 1) return overview("home", "整理周报");
    return pending.promise;
  });
  await mount();
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  const team = [...host.querySelectorAll("button")].find((node) => node.textContent === "项目空间");
  await act(async () => team!.click());
  expect(host.textContent).toContain("整理周报");
  await act(async () => pending.resolve(new Response(null, { status: 403 })));
  await vi.waitFor(() => expect(host.textContent).not.toContain("整理周报"));
  expect(spaceButtons()).toEqual(["全部可见空间"]);
  expect(host.textContent).not.toContain("需要我");
  expect(host.textContent).toContain("无法访问");
});

it("clears the previous snapshot when the overview reports a revoked space", async () => {
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    calls += 1;
    if (calls === 1) return overview("home", "整理周报");
    return Response.json({
      ok: true,
      spaceRevoked: true,
      visibleSpaces: [],
      groups: [],
      items: [],
      counts: { total: 0 },
    });
  });
  await mount();
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(() => expect(host.textContent).not.toContain("整理周报"));
  expect(spaceButtons()).toEqual(["全部可见空间"]);
  expect(host.textContent).toContain("无法访问");
});

it("clears unauthorized rows when a stale space selection is rejected", async () => {
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    return overview("home", "整理周报");
  });
  await mount();
  await vi.waitFor(() => expect(host.textContent).toContain("整理周报"));
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return decisions();
    return overview("home", "整理周报", [{ id: "home", name: "个人空间", kind: "private" }]);
  });
  const team = [...host.querySelectorAll("button")].find((node) => node.textContent === "项目空间");
  await act(async () => team!.click());
  await vi.waitFor(() => expect(host.textContent).not.toContain("整理周报"));
  expect(host.textContent).toContain("请重新选择空间");
});

it.each(["route", "focus", "visible", "pageshow"])(
  "refreshes a stale empty page on %s without flashing zero tasks",
  async (trigger) => {
    let reads = 0;
    const pending = deferred<Response>();
    request.mockImplementation(async (url, init) => {
      if (!String(url).includes("work-overview")) return decisions();
      expect(String(url)).toBe("/api/torchling/work-overview?limit=50");
      expect(init?.cache).toBe("no-store");
      if (++reads > 1) return pending.promise;
      return Response.json({
        ok: true,
        visibleSpaces: spaces,
        items: [],
        needsMe: [],
        groups: [],
        counts: { total: 0 },
      });
    });
    await mount();
    await vi.waitFor(() => expect(host.textContent).toContain("暂无任务"));
    expect(host.textContent).not.toContain("正在加载任务");
    if (trigger === "route") {
      for (const label of ["离开", "返回"]) {
        const button = [...host.querySelectorAll("button")].find(
          (node) => node.textContent === label,
        );
        await act(async () => button!.click());
      }
    } else if (trigger === "visible") {
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(reads).toBe(1);
      visibility.mockReturnValue("visible");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    } else {
      await act(async () => {
        window.dispatchEvent(
          trigger === "focus"
            ? new Event("focus")
            : new PageTransitionEvent("pageshow", { persisted: true }),
        );
      });
    }
    expect(reads).toBe(2);
    expect(host.textContent).toContain("正在加载任务");
    expect(host.textContent).not.toContain("暂无任务");
    expect(host.textContent).not.toContain("0 项任务");
    expect(host.querySelector('[aria-label="任务状态概览"] strong')?.textContent).toBe("—");
    await act(async () => pending.resolve(overview("team", "新建项目任务")));
    await vi.waitFor(() => expect(host.textContent).toContain("新建项目任务"));
    expect(host.textContent).not.toContain("正在加载任务");
    expect(host.querySelector('[aria-label="任务状态概览"] strong')?.textContent).toBe("1");
  },
);
