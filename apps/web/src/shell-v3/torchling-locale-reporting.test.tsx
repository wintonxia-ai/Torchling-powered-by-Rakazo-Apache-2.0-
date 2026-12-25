// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { installConsoleLogger } from "@rakazo/logging/console-logger";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activateUiLocale, setCatalogLoadersForTests } from "../lib/locale/i18n";
import { UI_LOCALES } from "../lib/locale/ui-locale";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { TorchlingAppShell } from "./TorchlingAppShell";

const { updatePreferences, createSpaceRpcMock } = vi.hoisted(() => {
  const updatePreferences = vi.fn(async () => ({}));
  const createSpaceRpcMock = vi.fn(() => ({
    preferences: { update: updatePreferences },
    notifications: { subscribe: vi.fn() },
  }));
  return { updatePreferences, createSpaceRpcMock };
});

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../lib/bootstrap", () => ({
  primeSpaceBootstrap: vi.fn(async (spaceId: string) => ({ me: { spaceId, userId: "member" } })),
  applyAccountCapabilities: vi.fn(),
  discardPrimedBootstrap: vi.fn(),
}));
vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../lib/query/rpc", async (original) => ({
  ...(await original()),
  createSpaceRpc: createSpaceRpcMock,
}));
vi.mock("../lib/auth/auth", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "member", name: "林清" } } }) },
}));
vi.mock("../lib/auth/sign-out", () => ({ useSignOut: () => ({ logOut: vi.fn() }) }));
vi.mock("./MailKeepAlive", () => ({
  MailKeepAlive: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const directory = {
  uid: "member",
  people: [{ id: "member", name: "林清" }],
  spaces: [{ kind: "private", id: "home", name: "个人" }],
  bots: [{ id: "bot-main", name: "主助手", isMain: true }],
  publicBots: [],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  installConsoleLogger("web");
  setCatalogLoadersForTests(
    Object.fromEntries(
      UI_LOCALES.map((locale) => [locale, async () => ({ messages: {} })]),
    ) as never,
  );
  await activateUiLocale("zh-CN");
  updatePreferences.mockReset().mockResolvedValue({});
  createSpaceRpcMock.mockClear();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/v1/torchling/workspaces") return Response.json(directory);
    if (url === "/api/torchling/schedule/events/reminders") return Response.json({ count: 0 });
    return Response.json({});
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  root.queryClient.clear();
  host.remove();
  setCatalogLoadersForTests(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mountAt(initialPath: string) {
  router = createMemoryRouter(
    [
      {
        path: "/w/*",
        element: <TorchlingAppShell uid="member" />,
        children: [
          { path: "messages", element: <div data-testid="messages-page">消息</div> },
          { path: "workbench", element: <div data-testid="workbench-page">工作台</div> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  await act(async () => {
    root.render(
      <QueryUserProvider value="member">
        <RouterProvider router={router} />
      </QueryUserProvider>,
    );
  });
  await act(async () => {
    await flush();
    await flush();
    await flush();
  });
}

it("persists language switches from /w/* routes via rpc.preferences.update", async () => {
  await mountAt("/w/messages");
  // Mounting on the already-active locale emits no redundant request.
  expect(updatePreferences).not.toHaveBeenCalled();

  await act(() => activateUiLocale("en"));
  expect(updatePreferences).toHaveBeenCalledExactlyOnceWith({ locale: "en" });

  await act(() => activateUiLocale("zh-CN"));
  expect(updatePreferences).toHaveBeenCalledTimes(2);
  expect(updatePreferences).toHaveBeenLastCalledWith({ locale: "zh-CN" });
});

it("defers locale reporting to workbench when on /w/workbench to avoid duplicate requests", async () => {
  await mountAt("/w/workbench");
  await act(() => activateUiLocale("en"));
  expect(updatePreferences).not.toHaveBeenCalled();
});
