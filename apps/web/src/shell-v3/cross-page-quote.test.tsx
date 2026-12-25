// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearComposerDrafts,
  composerDraftKey,
  readComposerDraft,
  writeComposerDraft,
} from "../lib/composer/composer-draft";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { TorchlingAppShell } from "./TorchlingAppShell";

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
  bots: [
    { id: "bot-side", name: "副助手", isMain: false },
    { id: "bot-main", name: "主助手", isMain: true },
  ],
  publicBots: [],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let router: ReturnType<typeof createMemoryRouter>;

function selectText(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/v1/torchling/workspaces") return Response.json(directory);
    if (url === "/api/torchling/schedule/events/reminders") return Response.json({ count: 0 });
    return Response.json({});
  });
  clearComposerDrafts();
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  window.getSelection()?.removeAllRanges();
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  clearComposerDrafts();
  vi.unstubAllGlobals();
});

async function mountAt(initialPath: string) {
  router = createMemoryRouter(
    [
      {
        path: "/w/*",
        element: <TorchlingAppShell uid="member" />,
        children: [
          {
            path: "mail",
            element: (
              <section data-testid="mail-page">
                <p data-testid="mail-body">
                  重要邮件段落：请于周五前确认上线清单{"\u200B"}
                  {"<img src=x onerror=alert(1)>"}
                </p>
                <div hidden>
                  <p data-testid="hidden-mail-body">隐藏内容不可被引用</p>
                </div>
                <input data-testid="mail-input" defaultValue="输入框内容" />
              </section>
            ),
          },
          {
            path: "workbench",
            element: <div data-testid="workbench-page">工作台</div>,
          },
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

it("YI-EXP-CTROLL-CROSS appends sanitized quote to main bot existing draft and navigates to /w/workbench", async () => {
  const mainKey = composerDraftKey({ botId: "bot-main" });
  writeComposerDraft(mainKey, "我原来的草稿内容");
  await mountAt("/w/mail");

  const body = host.querySelector('[data-testid="mail-body"]')!;
  selectText(body);

  const event = new KeyboardEvent("keydown", {
    key: "l",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    window.dispatchEvent(event);
    await flush();
    await flush();
  });

  expect(event.defaultPrevented).toBe(true);
  expect(readComposerDraft(mainKey)).toBe(
    "我原来的草稿内容\n\n> 重要邮件段落：请于周五前确认上线清单<img src=x onerror=alert(1)>",
  );
  expect(router.state.location.pathname).toBe("/w/workbench");
  expect(router.state.location.search).toContain("privateBot=bot-main");
  expect(router.state.location.search).toContain("spaceId=home");
  expect(window.getSelection()?.toString() ?? "").toBe("");
});

it("never prevents browser address bar Ctrl+L when there is no text selection on /w/mail", async () => {
  const mainKey = composerDraftKey({ botId: "bot-main" });
  writeComposerDraft(mainKey, "保持不变的草稿");
  await mountAt("/w/mail");
  window.getSelection()?.removeAllRanges();

  const event = new KeyboardEvent("keydown", {
    key: "l",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    window.dispatchEvent(event);
    await flush();
  });

  expect(event.defaultPrevented).toBe(false);
  expect(readComposerDraft(mainKey)).toBe("保持不变的草稿");
  expect(router.state.location.pathname).toBe("/w/mail");
});

it("ignores selections inside hidden elements or editable inputs on Ctrl+L", async () => {
  const mainKey = composerDraftKey({ botId: "bot-main" });
  await mountAt("/w/mail");

  selectText(host.querySelector('[data-testid="hidden-mail-body"]')!);
  const hiddenEvent = new KeyboardEvent("keydown", {
    key: "l",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    window.dispatchEvent(hiddenEvent);
    await flush();
  });
  expect(hiddenEvent.defaultPrevented).toBe(false);
  expect(readComposerDraft(mainKey)).toBe("");
  expect(router.state.location.pathname).toBe("/w/mail");

  const input = host.querySelector<HTMLInputElement>('[data-testid="mail-input"]')!;
  input.focus();
  const inputEvent = new KeyboardEvent("keydown", {
    key: "l",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    input.dispatchEvent(inputEvent);
    await flush();
  });
  expect(inputEvent.defaultPrevented).toBe(false);
  expect(router.state.location.pathname).toBe("/w/mail");
});
