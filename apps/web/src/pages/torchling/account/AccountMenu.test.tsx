// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider, spaceQueries } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { organizationMembersQuery, organizationsQuery } from "../../../lib/spaces/organizations";
import { EnterpriseAccess } from "../../../shell-v3/enterprise-access";
import { AccountMenu } from "./AccountMenu";
import { SettingsRoute } from "./SettingsDialog";

const { home } = vi.hoisted(() => ({ home: vi.fn<() => string | undefined>() }));
vi.mock("../../../shell-v3/workspace-context", () => ({
  useWorkspaceHome: home,
  useWorkspace: () => ({ lastMessages: "/w/messages" }),
}));

const { logOut, updateUser, refresh } = vi.hoisted(() => ({
  logOut: vi.fn(),
  updateUser: vi.fn(async () => ({ error: null })),
  refresh: vi.fn(),
}));

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../lib/auth/auth", () => ({
  authClient: {
    useSession: () => ({
      data: {
        user: { id: "member", name: "示例成员", email: "member@example.com", image: "/avatar.png" },
      },
      refetch: refresh,
    }),
    updateUser,
  },
}));
vi.mock("../../../lib/auth/sign-out", () => ({
  useSignOut: () => ({ logOut, signingOut: false }),
}));
vi.mock("../../../lib/auth/auth-capabilities", () => ({
  fetchAuthCapabilities: async () => ({ providers: [] }),
}));
vi.mock("../../../lib/auth/account-security", () => ({
  fetchAccountSecurity: async () => ({ hasPassword: true, passwordChangeEnabled: true }),
}));
vi.mock("../../../components/vault/VaultSettings", async () => {
  const { useBoundSpaceId } = await import("../../../lib/query/space-rpc");
  return {
    VaultSettings: ({ scope }: { scope: string }) => (
      <div data-vault-scope={scope} data-space={useBoundSpaceId()} />
    ),
  };
});

let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(async () => {
  home.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline test")));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  root = createQueryRoot(host, client);
  const queries = spaceQueries("member", null);
  client.setQueryData([...queries.me.queryKey()], { userId: "member" });
  client.setQueryData([...queries.spaces.list.queryKey()], {
    spaces: [
      { id: "org", privateBotChats: true },
      { id: "home", personalVault: true },
    ],
  });
  client.setQueryData([...organizationsQuery("member").queryKey], {
    activeOrganizationId: "org",
    organizations: [{ id: "org", role: "owner" }],
  });
  client.setQueryData([...organizationMembersQuery("member", "org").queryKey], {
    canManage: true,
    members: [],
    invitations: [],
  });
  await act(async () =>
    root.render(
      <MemoryRouter>
        <QueryUserProvider value="member">
          <EnterpriseAccess.Provider value={{ uid: "member", admin: true }}>
            <AccountMenu uid="member" name="示例成员" />
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );
  const trigger = host.querySelector("button")!;
  await act(async () => trigger.click());
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function button(text: string) {
  const element = Array.from(
    document.querySelectorAll<HTMLButtonElement>("button, [role=menuitem]"),
  ).find((item) => item.textContent === text);
  if (!element) throw new Error(`Missing ${text}`);
  return element;
}

async function open(text: string) {
  await act(async () => button(text).click());
  await act(async () => {
    await vi.dynamicImportSettled();
    await flush();
  });
}

it("opens the five account actions in order with the help center and company site in new tabs", async () => {
  expect(host.querySelector("button")?.title).toBe("示例成员");
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/avatar.png");
  const items = Array.from(document.querySelectorAll("[role=menuitem]"));
  expect(items.map((item) => item.textContent)).toEqual([
    "设置",
    "文档",
    "企业官网",
    "邀请成员",
    "退出登录",
  ]);
  expect(items[1]?.getAttribute("href")).toBe("https://www.torchling.com/explore/");
  expect(items[2]?.getAttribute("href")).toBe("https://www.torchling.com");
  for (const link of [items[1], items[2]]) {
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  }
  await act(async () => button("退出登录").click());
  expect(logOut).toHaveBeenCalledOnce();
});

it("opens settings in place and routes Edit from General to the account without an add-account action", async () => {
  await open("设置");
  const dialog = document.querySelector("[role=dialog]")!;
  expect(Array.from(dialog.querySelectorAll("nav button"), (item) => item.textContent)).toEqual([
    "通用",
    "账户",
    "保管库",
    "记忆",
    "语音",
  ]);
  await open("Edit");
  expect(dialog.querySelector("nav [aria-current=page]")?.textContent).toBe("账户");
  expect(dialog.textContent).not.toContain("添加账户");
  expect(dialog.textContent).not.toMatch(/绑定手机|手机绑定/);
  await open("Change password");
  expect(dialog.querySelector("input[autocomplete=current-password]")).toBeTruthy();
  await act(async () => button("退出登录").click());
  expect(logOut).toHaveBeenCalledOnce();
});

it("saves a trimmed name and refreshes both the session and V3 directory", async () => {
  await open("设置");
  await open("账户");
  const key = ["torchling", "directory", "member"];
  root.queryClient.setQueryData(key, {});
  const input = document.querySelector<HTMLInputElement>("input[autocomplete=name]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "  新名称  ",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await open("保存");
  expect(updateUser).toHaveBeenCalledWith({ name: "新名称" });
  expect(refresh).toHaveBeenCalledOnce();
  expect(root.queryClient.getQueryState(key)?.isInvalidated).toBe(true);
});

it("crops a selected avatar to a square and saves only the re-encoded image", async () => {
  await open("设置");
  await open("账户");
  const file = new File(["photo"], "photo.png", { type: "image/png" });
  const image = { width: 640, height: 480, close: vi.fn() };
  const drawImage = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => image),
  );
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const url = "data:image/webp;base64,AA==";
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(url);
  try {
    const picker = document.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(picker, "files", { value: [file] });
    await act(async () => {
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      await flush();
    });
    expect(drawImage).toHaveBeenCalledWith(image, 80, 0, 480, 480, 0, 0, 160, 160);
    expect(updateUser).toHaveBeenCalledWith({ image: url });
    expect(image.close).toHaveBeenCalledOnce();
  } finally {
    context.mockRestore();
    encode.mockRestore();
  }
});

it("opens organization invitations from either entry and returns to the account", async () => {
  await open("邀请成员");
  expect(document.querySelector("input[type=email]")).toBeTruthy();
  await act(async () =>
    document.querySelector<HTMLButtonElement>("[data-testid=settings-back]")!.click(),
  );
  expect(document.querySelector("[aria-label=更换头像]")).toBeTruthy();
  await open("邀请成员");
  expect(document.querySelector("input[type=email]")).toBeTruthy();
});

it("uses the organization of the verified home even without an active organization", async () => {
  home.mockReturnValue("home");
  root.queryClient.setQueryData([...organizationsQuery("member").queryKey], {
    activeOrganizationId: null,
    organizations: [{ id: "org", role: "owner", spaceIds: ["home"] }],
  });
  await open("邀请成员");
  expect(document.querySelector("input[type=email]")).toBeTruthy();
});

it("does not invite to an unrelated active organization", async () => {
  home.mockReturnValue("other-home");
  root.queryClient.setQueryData([...organizationsQuery("member").queryKey], {
    activeOrganizationId: "org",
    organizations: [{ id: "org", role: "owner", spaceIds: ["home"] }],
  });
  await open("邀请成员");
  expect(document.body.textContent).toContain("未找到私人空间所属的组织");
  expect(document.querySelector("input[type=email]")).toBeNull();
});

it("binds the V3 vault to the member's private space", async () => {
  await open("设置");
  await open("保管库");
  expect(document.querySelector('[data-vault-scope="space"]')?.getAttribute("data-space")).toBe(
    "home",
  );
});

it("allows personal vault while keeping invitation and admin settings blocked for an ordinary member", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <QueryUserProvider value="member">
          <EnterpriseAccess.Provider value={{ uid: "member", admin: false }}>
            <AccountMenu uid="member" name="示例成员" />
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );
  expect(document.body.textContent).not.toContain("邀请成员");
  await open("设置");
  const nav = document.querySelector("[role=dialog] nav")!;
  expect(nav.textContent).toContain("保管库");
  expect(nav.textContent).not.toContain("模型");
  expect(nav.textContent).toBe("通用账户保管库记忆语音");
  await open("保管库");
  expect(document.querySelector('[data-vault-scope="space"]')?.getAttribute("data-space")).toBe(
    "home",
  );
  await open("账户");
  expect(document.body.textContent).not.toContain("邀请成员");
});

it("leaves appearance to the workspace theme control", () => {
  expect(document.querySelector('[role="menuitemcheckbox"]')).toBeNull();
});
function Location() {
  return <output>{useLocation().pathname}</output>;
}
it.each(["owner", "admin", "member"])(
  "ADM-01/06/07/08/09/11 %s gets only intended settings and can exit to local tools",
  async (role) => {
    const admin = role !== "member";
    await act(async () =>
      root.render(
        <MemoryRouter>
          <QueryUserProvider value="member">
            <EnterpriseAccess.Provider value={{ uid: "member", admin }}>
              <AccountMenu uid="member" name="示例成员" />
              <Location />
            </EnterpriseAccess.Provider>
          </QueryUserProvider>
        </MemoryRouter>,
      ),
    );
    expect(document.body.textContent?.includes("邀请成员")).toBe(admin);
    await open("设置");
    const dialog = document.querySelector('[role="dialog"]')!;
    const nav = dialog.querySelector("nav")!;
    expect(nav.textContent).not.toMatch(/模型|电脑/);
    expect(nav.textContent?.includes("保管库")).toBe(true);
    expect(dialog.textContent?.includes("智能权限")).toBe(admin);
    expect(dialog.textContent).not.toMatch(
      /API keys|Trusted|Delete account|Import an agent|Export account|ZIP|Bot style|Sidebar density|Model picker in chat/,
    );
    expect(dialog.querySelector('[data-testid="account-data"]')).toBeNull();
    const advanced = dialog.querySelector("details")!;
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector("summary")?.textContent).toBe("高级设置");
    expect(advanced.querySelectorAll('[role="switch"]')).toHaveLength(3);
    await open("本机电脑与本地工具");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector("output")?.textContent).toBe("/w/capability/harness");
  },
);
it.each([
  ["members", false, "/w/settings/general"],
  ["models", false, "/w/settings/general"],
  ["models", true, "/w/manage/permissions"],
  ["computer", true, "/w/capability/harness"],
  ["computer", false, "/w/capability/harness"],
] as const)(
  "ADM-07/08/09 deep link %s admin=%s redirects to %s without stale content",
  async (page, admin, target) => {
    await act(async () =>
      root.render(
        <MemoryRouter key="route" initialEntries={["/w/settings/" + page]}>
          <QueryUserProvider value="member">
            <EnterpriseAccess.Provider value={{ uid: "member", admin }}>
              <SettingsRoute page={page} uid="member" />
              <Location />
            </EnterpriseAccess.Provider>
          </QueryUserProvider>
        </MemoryRouter>,
      ),
    );
    expect(host.querySelector("output")?.textContent).toBe(target);
    expect(host.querySelector("input[type=email],[data-vault-scope]")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("lets an ordinary member open /w/settings/vault in their own space without redirecting", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter key="vault-route" initialEntries={["/w/settings/vault"]}>
        <QueryUserProvider value="member">
          <EnterpriseAccess.Provider value={{ uid: "member", admin: false }}>
            <SettingsRoute page="vault" uid="member" />
            <Location />
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );
  expect(host.querySelector("output")?.textContent).toBe("/w/settings/vault");
  const nav = host.querySelector("nav")!;
  expect(Array.from(nav.querySelectorAll("button"), (item) => item.textContent)).toEqual([
    "通用",
    "账户",
    "保管库",
    "记忆",
    "语音",
  ]);
  expect(nav.querySelector("[aria-current=page]")?.textContent).toBe("保管库");
  expect(host.querySelector('[data-vault-scope="space"]')?.getAttribute("data-space")).toBe("home");
  expect(host.textContent).not.toContain("智能权限");
  expect(host.textContent).not.toContain("邀请成员");
});
