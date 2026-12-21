// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { GrokOrgPermissionsPanel } from "./GrokOrgPermissionsPanel";

const { workspaces, request } = vi.hoisted(() => ({
  workspaces: vi.fn(),
  request: vi.fn(),
}));
vi.mock("../../../shell-v3/workspace-context", () => ({ useWorkspace: workspaces }));
vi.mock("./client", () => ({
  modeName: { auto_review: "自动审核", run_all: "全部运行" },
  usePolicy: request,
}));

function panel(admin: boolean, shared = true, stale = false) {
  const spaces = [{ id: "home", name: "私人工作台", kind: "private" }];
  if (shared) spaces.push({ id: "company", name: "公共空间", kind: "shared" });
  workspaces.mockReturnValue({ activeSpaceId: "home", data: { spaces } });
  request.mockReturnValue({
    query: {
      data: {
        kind: "shared",
        spaceId: stale ? "old" : "company",
        companyName: "示例公司",
        canManage: admin,
        policy: { mode: "auto_review", ask: ["发布"], never: [], connectors: [] },
        devices: ["测试电脑"],
        connectors: [],
      },
    },
  });
  const node = document.createElement("div");
  node.innerHTML = renderToStaticMarkup(
    <MemoryRouter>
      <GrokOrgPermissionsPanel />
    </MemoryRouter>,
  );
  return node;
}

it("opens only the company policy even from a private Bot", () => {
  const node = panel(true);
  expect(request).toHaveBeenLastCalledWith("spaces/company/permissions", true);
  expect(node.textContent).toContain("示例公司");
  expect(node.textContent).toContain("全企业统一授权策略");
  expect(node.textContent).not.toMatch(/公共空间|私人工作台|应用权限/);
  expect(node.querySelector("select, [role=combobox]")).toBeNull();
  expect(node.textContent).toContain("添加连接器");
  expect(node.textContent).toContain("先询问");
  expect(node.textContent).toContain("从不询问");
});

it("renders rules without member editing controls", () => {
  const node = panel(false);
  expect(node.textContent).toContain("由企业管理员统一配置");
  expect(node.textContent).toContain("发布");
  expect(node.querySelector("button:enabled")).toBeNull();
  expect(node.textContent).not.toContain("添加");
});

it("never falls back to the active space or a stale company", () => {
  expect(panel(true, false).textContent).toContain("无法读取企业授权策略");
  expect(request).toHaveBeenLastCalledWith("spaces//permissions", false);
  expect(panel(true, true, true).querySelector("button")).toBeNull();
});

it.each([true, false])("removes the terminal shortcut for manager %s", (admin) => {
  request.mockClear();
  const node = panel(admin);
  expect(node.querySelector('a[href*="/w/capability/harness"]')).toBeNull();
  expect(node.textContent).not.toMatch(
    /这台电脑（终端 Harness）|Harness 中心|测试电脑|尚未绑定终端/,
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(node.textContent).toContain("免询问连接器");
});

it("saves company mode with the existing rules and no device data", async () => {
  panel(true);
  const save = vi.fn();
  request.mockReturnValue({ ...request.mock.results.at(-1)?.value, save });
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <GrokOrgPermissionsPanel />
        </MemoryRouter>,
      ),
    );
    const all = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "全部运行",
    );
    await act(async () => all?.click());
    expect(save).toHaveBeenCalledWith({
      mode: "run_all",
      ask: ["发布"],
      never: [],
      connectors: [],
    });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("uses the same connector names in choices and saved rows while persisting IDs", async () => {
  panel(true);
  const save = vi.fn();
  const { query } = request.mock.results.at(-1)!.value;
  query.data.connectors = ["local-calendar", "local-mail"];
  query.data.policy.connectors = ["local-calendar"];
  request.mockReturnValue({ query, save });
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <GrokOrgPermissionsPanel />
        </MemoryRouter>,
      ),
    );
    await act(async () => button("添加连接器").click());
    expect(host.textContent).toContain("本机日历");
    expect(host.textContent).toContain("本机邮箱");
    expect(host.innerHTML).not.toMatch(/local-mail|local-calendar/);
    await act(async () => button("本机邮箱").click());
    expect(save).toHaveBeenLastCalledWith({
      ...query.data.policy,
      connectors: ["local-calendar", "local-mail"],
    });
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="删除本机日历"]')!.click(),
    );
    expect(save).toHaveBeenLastCalledWith({ ...query.data.policy, connectors: [] });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
