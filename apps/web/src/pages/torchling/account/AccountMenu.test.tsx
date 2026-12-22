// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider, spaceQueries } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { organizationMembersQuery, organizationsQuery } from "../../../lib/spaces/organizations";
import { AccountMenu } from "./AccountMenu";

const { home } = vi.hoisted(() => ({ home: vi.fn<() => string | undefined>() }));
vi.mock("../../../shell-v3/workspace-context", () => ({ useWorkspaceHome: home }));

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
          <AccountMenu uid="member" name="示例成员" />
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
    "电脑",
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

it("does not mount account model controls for a governed member without permission", async () => {
  await open("设置");
  const nav = document.querySelector("[role=dialog] nav")!;
  expect(nav.textContent).toContain("保管库");
  expect(nav.textContent).not.toMatch(/模型|记忆|语音/);
  expect(fetch).not.toHaveBeenCalled();
});

it("switches appearance directly from the account menu", async () => {
  const toggle = document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!;
  const prior = toggle.getAttribute("aria-checked") === "true";
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  await act(async () => toggle.click());
  expect(document.documentElement.dataset.theme).toBe(prior ? "light" : "dark");
});
