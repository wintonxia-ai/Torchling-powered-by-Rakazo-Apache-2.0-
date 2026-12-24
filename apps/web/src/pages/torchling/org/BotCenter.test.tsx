// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { Organization } from "../../../shell-v3/Organization";
import { botPath } from "./studio";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const base = "/w/org/ai-orgs";
const bot = {
  id: "service",
  name: "协作助手",
  kind: "public",
  roles: [],
  space: "catalog",
  edit: false,
};
let admin = false;
const personal = {
  ...bot,
  id: "personal",
  kind: "private",
  name: "会议助手",
  space: "home",
  spaceId: "home",
  edit: true,
  description: "会议记录",
  color: "",
  avatarSet: "organic",
};
const detail = vi.fn();
vi.mock("../torchlink/slots", async (original) => ({
  ...(await original()),
  PassportSlot: ({ canEdit }: { canEdit: boolean }) => <span data-mail-write={String(canEdit)} />,
}));

vi.mock("../../../shell-v3/workspace-context", async (original) => ({
  ...(await original()),
  useWorkspace: () => ({
    data: { uid: "user", admin, spaces: [{ id: "home", kind: "private" }], bots: [personal] },
    activeSpaceId: "home",
  }),
}));

let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  admin = false;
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
  detail.mockReset().mockReturnValue(bot);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (typeof url !== "string" && (url as unknown as Request).url.endsWith("/bots/list"))
      return Response.json({ json: [personal] });
    if (url.endsWith("/private-chat/specs"))
      return Response.json({ specs: [], consumers: [], grants: [] });
    if (url.includes("/ai-organizations") && !init?.body)
      return Response.json({ items: [], templates: [] });
    if (url.includes("/linked-public-bots")) return Response.json({ items: [] });
    const request = JSON.parse(String(init.body));
    switch (request.action) {
      case "roster":
        return Response.json({ bots: [bot], teams: [] });
      case "catalogV2":
      case "catalog":
        return Response.json({ items: [], platform: [] });
      case "detail": {
        const result = detail(request.bot);
        return result instanceof Response ? result : Response.json(result);
      }
      default:
        throw Error("Unexpected request");
    }
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function mount(url: string) {
  history.replaceState(null, "", url);
  await act(async () =>
    root.render(
      <QueryUserProvider value="user">
        <BrowserRouter useTransitions={false}>
          <Routes>
            <Route path="/w/:section/*" element={<Organization tab="ai-orgs" />} />
          </Routes>
        </BrowserRouter>
      </QueryUserProvider>,
    ),
  );
}

async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(flush);
    assertion();
  });
}
function dialog() {
  return document.querySelector('[role="dialog"][aria-modal="true"]');
}

it.each(["member", "admin", "owner"])(
  "TLP1-10 %s can browse and only enterprise admins see organization management",
  async (role) => {
    admin = role !== "member";
    await mount(`${base}?group=public`);
    await until(() => expect(host.querySelector(`a[href="${botPath(bot.id)}"]`)).toBeTruthy());
    const buttons = Array.from(host.querySelectorAll("button"), (b) => b.textContent?.trim());
    for (const label of ["权限", "新建 AI 组织", "添加 Bot"])
      expect(buttons.includes(label)).toBe(admin);
  },
);

it.each([false, true])(
  "TLP2-0002 opens private creation without templates (admin=%s)",
  async (manager) => {
    admin = manager;
    await mount(`${base}?group=private`);
    const add = () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "添加 Bot");
    await until(() => expect(add()?.disabled).toBe(false));
    await act(async () => add()?.click());
    await until(() => expect(dialog()?.textContent).toContain("新建私人 Bot"));
    expect(dialog()?.textContent).toContain("补充指令与沟通偏好（选填）");
    expect(dialog()?.textContent).not.toContain("选择 Bot 模板");
  },
);

it("opens a card in a portal and returns to the same collapsed directory after closing", async () => {
  const url = `${base}?group=public`;
  await mount(url);
  const selector = `a[href="${botPath(bot.id)}"]`;
  await until(() => expect(host.querySelector(selector)).toBeTruthy());
  const tree = host.querySelector('nav[aria-label="独立 Bot 目录"]');
  await act(async () =>
    tree?.querySelector<HTMLButtonElement>('button[aria-label="收起我的私人 Bot"]')?.click(),
  );
  await act(async () => host.querySelector<HTMLAnchorElement>(selector)?.click());
  await until(() => expect(dialog()?.textContent).toContain("只读"));
  expect(location.pathname).toBe(botPath(bot.id));
  expect(host.contains(dialog())).toBe(false);
  expect(tree?.isConnected).toBe(true);
  await act(async () =>
    dialog()?.querySelector<HTMLButtonElement>('[aria-label="关闭 Bot 配置"]')?.click(),
  );
  await until(() => expect(dialog()).toBeNull());
  expect(location.pathname + location.search).toBe(url);
  expect(tree?.isConnected).toBe(true);
  expect(tree?.querySelector('[aria-label="展开我的私人 Bot"]')).toBeTruthy();
});

it("keeps the original group behind a different branch opened from the tree", async () => {
  await mount(base);
  const selector = 'button[title^="协作助手"]';
  await until(() => expect(host.querySelector(selector)).toBeTruthy());
  await act(async () => host.querySelector<HTMLButtonElement>(selector)?.click());
  await until(() => expect(dialog()?.textContent).toContain(bot.name));
  expect(host.querySelector('[aria-current="true"]')?.textContent).toContain("我的私人 Bot");
  expect(detail).toHaveBeenCalledWith(bot.id);
});

it("resolves a bookmarked instance against its own group while retaining the deep-link URL", async () => {
  const path = `${botPath(bot.id)}?panel=specs`;
  await mount(path);
  await until(() => expect(dialog()?.querySelector('section[aria-label="规范接口"]')).toBeTruthy());
  expect(location.pathname + location.search).toBe(path);
  expect(host.querySelector('[aria-current="true"]')?.textContent).toContain("企业公共服务 Bot");
});

it("rejects mismatched detail even when the directory contains another valid bot", async () => {
  await mount(botPath("removed"));
  await until(() => expect(dialog()?.textContent).toContain("指定 Bot 不存在"));
  expect(dialog()?.textContent).not.toContain("403");
  expect(detail).toHaveBeenCalledWith("removed");
  expect(dialog()?.textContent).not.toContain(bot.name);
  expect(location.pathname).toBe(botPath("removed"));
});

it("真实拒绝才显示 403，断线保留重试入口", async () => {
  detail.mockReturnValueOnce(Response.json({ error: "无权" }, { status: 403 }));
  await mount(botPath(bot.id));
  await until(() => expect(dialog()?.textContent).toContain("403"));
  detail.mockImplementation(() => {
    throw new TypeError("Failed to fetch");
  });
  const retry = Array.from(dialog()?.querySelectorAll("button") ?? []).find(
    (b) => b.textContent === "重试",
  );
  expect(retry).toBeTruthy();
  await act(async () => retry?.click());
  await until(() => expect(dialog()?.textContent).toContain("网络或请求异常"));
  expect(dialog()?.textContent).not.toMatch(/403|Failed to fetch/);
});

it.each([false, true])(
  "opens an editable employee Bot and keeps email writes restricted to admins (%s)",
  async (manager) => {
    admin = manager;
    detail.mockReturnValue(personal);
    await mount(`${botPath(personal.id)}?panel=card`);
    await until(() =>
      expect(dialog()?.querySelector("textarea")?.value).toBe(personal.description),
    );
    expect(dialog()?.querySelector('button[aria-label="修改 Bot 名称"]')).toBeTruthy();
    expect(dialog()?.querySelector('input[aria-label="Bot 名称"]')).toBeNull();
    expect(dialog()?.querySelector("[data-mail-write]")?.getAttribute("data-mail-write")).toBe(
      String(manager),
    );
  },
);
it("denies all identity and email edits on a masked public card even for admins", async () => {
  admin = true;
  await mount(`${botPath(bot.id)}?panel=card`);
  await until(() =>
    expect(dialog()?.querySelector("[data-mail-write]")?.getAttribute("data-mail-write")).toBe(
      "false",
    ),
  );
  expect(dialog()?.querySelector('button[aria-label="修改 Bot 名称"],textarea,input')).toBeNull();
  expect(dialog()?.querySelectorAll("nav button")).toHaveLength(8);
});
