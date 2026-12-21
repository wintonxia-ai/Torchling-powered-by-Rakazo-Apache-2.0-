// @vitest-environment jsdom

import { debugRevocation } from "@rakazo/contracts/stage-a/fixtures";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { TorchlingHome } from "../../pages/torchling/Home";
import { TorchlingAppShell } from "../../shell-v3/TorchlingAppShell";
import { readReplyAction } from "./DebugAction";
import { debugBase, getDebug, receiveDebugFrame, refreshDebugSession } from "./debug-session";
import { scenario } from "./replay.test-support";

const { prime } = vi.hoisted(() => ({
  prime: vi.fn(async (spaceId: string) => ({ me: { spaceId, userId: "member" } })),
}));
vi.mock("../../lib/bootstrap", () => ({
  primeSpaceBootstrap: prime,
  applyAccountCapabilities: vi.fn(),
  discardPrimedBootstrap: vi.fn(),
}));
vi.mock("../../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../../lib/auth/auth", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "member", name: "林清" } } }) },
}));
vi.mock("../../lib/auth/sign-out", () => ({ useSignOut: () => ({ logOut: vi.fn() }) }));
vi.mock("../../shell-v3/Messages", () => ({ Messages: () => <p>消息列表</p> }));
vi.mock("../../pages/auth/AdminDefaultsPage", () => ({ AdminDefaultsPage: () => null }));
vi.mock("../../pages/auth/CompanyWorkspacesPage", () => ({ CompanyWorkspacesPage: () => null }));
vi.mock("../../pages/settings/UsageSettingsPanel", () => ({ UsageSettingsPanel: () => null }));
vi.mock("../../pages/torchling/ProjectAdmin", () => ({ ProjectAdmin: () => null }));
vi.mock("../../pages/torchling/permissions/GrokOrgPermissionsPanel", () => ({
  GrokOrgPermissionsPanel: () => null,
}));

const directory = {
  uid: "member",
  admin: false,
  people: [{ id: "member", name: "林清" }],
  spaces: [{ kind: "private", id: "home", name: "个人" }],
  bots: [],
  publicBots: [],
};
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let router: ReturnType<typeof createMemoryRouter>;
const request = vi.fn();
beforeEach(() => {
  refreshDebugSession();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const directoryUrl = "/api/v1/torchling/workspaces";
const direct = "/w/manage/debug";
const alias = "/app?settings=bot-debug&debugWindow=1";
const reply = 'input[aria-label="回复 ID"]';
const menu = 'nav[aria-label="管理分类"]';
const rail = 'nav[aria-label="主导航"] a[href="/w/manage/debug"]';
async function start(path: string, role: "member" | "approved") {
  const api = scenario();
  await api.next();
  request.mockImplementation(async (url: string, init: RequestInit) => {
    expect(init.cache).toBe("no-store");
    const response = await api.request(url, role);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    if (url === directoryUrl) return Response.json(directory, { headers: response.headers });
    if (url.startsWith(debugBase)) return response;
    throw Error("Unexpected request");
  });
  router = createMemoryRouter(
    [
      {
        element: <TorchlingAppShell uid="member" />,
        children: ["/w/:section/*", "/admin/*", "/app"].map((path) => ({
          path,
          element: <TorchlingHome />,
        })),
      },
    ],
    { initialEntries: [path] },
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <RouterProvider router={router} />
      </QueryUserProvider>,
    ),
  );
}
async function ready(selector: string, target: HTMLElement = host) {
  const deadline = Date.now() + 5000;
  while (!target.querySelector(selector) && Date.now() < deadline) await act(flush);
  expect(target.querySelector(selector), target.textContent ?? "").toBeTruthy();
}
const navigate = async (path: string) => {
  await act(async () => {
    await router.navigate(path);
  });
};
function narrow() {
  expect(host.querySelector(menu)?.textContent).toEqual("上下文调试");
  expect(host.querySelectorAll(`${menu} a`)).toHaveLength(1);
  expect(host.querySelector(reply)).toBeTruthy();
  expect(host.textContent).not.toMatch(/403|权限管理|管理中心|调试会话|开始捕获|导出|查看模型用量/);
  expect(request.mock.calls.map(([url]) => url)).toEqual([directoryUrl]);
}
it.each([direct, alias])(
  "approved direct route and alias mount actual narrow console at %s",
  async (path) => {
    await start(path, "approved");
    await ready(reply);
    narrow();
    expect(prime).not.toHaveBeenCalled();
    await act(async () => receiveDebugFrame(debugRevocation.frame));
    expect(host.textContent).toContain("403");
    expect(host.querySelector(reply)).toBeNull();
    expect(host.querySelector(rail)).toBeNull();
  },
);
it("approved navigation opens real R I1 only and loses access on denied direct I2", async () => {
  await start("/w/messages", "approved");
  await ready(rail);
  await act(async () => host.querySelector<HTMLAnchorElement>(rail)?.click());
  expect(router.state.location.pathname).toBe(direct);
  await ready(reply);
  narrow();
  expect(await readReplyAction("R", new AbortController().signal)).toBeNull();
  const input = host.querySelector<HTMLInputElement>(reply);
  if (!input) throw Error();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "R");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const view = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "查看本轮调试快照",
  );
  if (!view) throw Error();
  await act(async () => view.click());
  await ready("dl", document.body);
  expect(document.body.textContent).toContain("复核员");
  expect(document.body.textContent).not.toContain("请求 2");
  expect(document.querySelectorAll("dt")).toHaveLength(8);
  await act(async () => {
    await expect(
      getDebug(
        "/turns/turn/inferences/I2?replyId=R&entry=management",
        new AbortController().signal,
      ),
    ).rejects.toThrow();
  });
  expect(host.textContent).toContain("403");
  expect(document.body.textContent).not.toContain("复核员");
  expect(host.querySelector(rail)).toBeNull();
});
it.each(["member", "approved"] as const)(
  "shell denies other management pages for %s",
  async (role) => {
    await start("/w/manage", role);
    await ready('[role="alert"]');
    for (const path of [
      "/w/manage",
      "/w/manage/permissions",
      "/w/manage/usage",
      "/w/manage/collaboration",
      "/w/manage/debug/extra",
      "/admin/defaults",
      "/w/org/admin",
      ...(role === "member" ? [direct, alias] : []),
    ]) {
      await navigate(path);
      expect(host.textContent, path).toContain("403");
      expect(host.querySelector(menu)).toBeNull();
      expect(host.querySelector(reply)).toBeNull();
      if (role === "member") expect(host.textContent).not.toContain("上下文调试");
    }
    if (role === "member") expect(host.querySelector(rail)).toBeNull();
    expect(prime).not.toHaveBeenCalled();
    expect(request.mock.calls.map(([url]) => url)).toEqual([directoryUrl]);
  },
);
