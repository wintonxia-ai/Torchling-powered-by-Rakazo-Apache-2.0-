// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { act, useEffect, useRef } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { ChatFindBar } from "../pages/shell/chat/chat-find-bar";
import { Composer } from "../pages/shell/composer/composer";
import { useShellShortcuts } from "../pages/shell/shell-shortcuts";
import { useShellNavigation } from "../pages/shell/use-shell-navigation";
import { TorchlingHome } from "../pages/torchling/Home";
import type { Directory } from "./directory";
import { KeepAliveHost } from "./KeepAliveHost";
import {
  bindNavigationSession,
  invalidateNavigation,
  reportNavigationStatus,
} from "./navigation-cache";
import { workspaceRoute } from "./registry";

const workspace = {
  denied: false,
  crashWorkbench: false,
  showFind: false,
  showComposer: false,
  route: "messages",
  activeSpaceId: "home" as string | null,
  debugView: false,
  messageSpaces: undefined as Directory["spaces"] | undefined,
  rev: 0,
  data: {
    uid: "member",
    admin: false,
    canReviewBots: false,
    people: [
      { id: "member", name: "林清" },
      { id: "peer", name: "同事" },
    ],
    bots: [{ id: "main", name: "主助手", isMain: true }],
    publicBots: [],
    spaces: [{ id: "home", kind: "private", name: "个人" }],
  } as Directory,
};

vi.mock("./workspace-context", () => ({
  useWorkspace: () => workspace,
}));
vi.mock("@lingui/react/macro", async () => {
  const actual = await vi.importActual<typeof import("@lingui/react/macro")>("@lingui/react/macro");
  return {
    ...actual,
    Trans: ({ children }: { children?: unknown }) => children,
  };
});
vi.mock("../pages/shell/chat/CompanyPrivateChat", () => ({
  CompanyPrivateChat: () => <p>私聊</p>,
}));
vi.mock("../pages/space/Board", () => ({ BoardPage: () => <p data-board="">看板</p> }));

let typed = 0;
let findClosed = 0;
function WorkbenchNavProbe() {
  const { searchParams, setSearchParams, navigate } = useShellNavigation();
  useEffect(() => {
    if (
      !searchParams.has("m") &&
      !searchParams.has("routine") &&
      searchParams.get("meetingCalendarReturn") !== "1"
    )
      return;
    const next = new URLSearchParams(searchParams);
    next.delete("m");
    next.delete("routine");
    next.delete("routineBot");
    next.delete("meetingCalendarReturn");
    setSearchParams(next, { replace: true });
    navigate({ pathname: "/w/workbench", search: next.toString() }, { replace: true });
  }, [navigate, searchParams, setSearchParams]);
  return null;
}

function WorkbenchStub() {
  const findScope = useRef<HTMLElement | null>(null);
  const findInput = useRef<HTMLInputElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  useShellShortcuts({
    run: () => false,
    onTyping: () => {
      typed += 1;
    },
  });
  if (workspace.crashWorkbench) throw new Error("workbench slot failed");
  return (
    <section ref={findScope}>
      <WorkbenchNavProbe />
      <label>
        工作台草稿
        <input data-workbench-draft="" defaultValue="" />
      </label>
      {workspace.showFind ? (
        <ChatFindBar
          scope={findScope}
          inputRef={findInput}
          onClose={() => {
            findClosed += 1;
          }}
        />
      ) : null}
      {workspace.showComposer ? (
        <Composer
          artifactTarget={{ botId: "main" }}
          running={false}
          pendingAttachments={[]}
          attachmentNotice={null}
          sendError={null}
          onOpenModels={() => {}}
          onOpenConnections={() => {}}
          runError={null}
          runErrorId={null}
          onRunErrorPresented={() => {}}
          onDismissError={() => {}}
          sending={false}
          fileInputRef={fileInput}
          onAttachmentPick={() => true}
          onRemoveAttachment={() => {}}
          onSend={async () => true}
          onStop={async () => {}}
          draftKey="bot:main"
          enterToSend={true}
          phoneCallsEnabled={true}
        />
      ) : null}
    </section>
  );
}

vi.mock("./section-loaders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./section-loaders")>();
  const { Messages } = await import("./Messages");
  const { SpaceMatrix } = await import("./SpaceMatrix");
  const workbench = Object.assign(async () => WorkbenchStub, { ready: () => WorkbenchStub });
  const messages = Object.assign(async () => Messages, { ready: () => Messages });
  const space = Object.assign(async () => SpaceMatrix, { ready: () => SpaceMatrix });
  return {
    ...actual,
    sectionLoaders: { ...actual.sectionLoaders, messages, workbench, space },
  };
});

function App() {
  const location = useLocation();
  workspace.route = workspaceRoute(location.pathname, new URLSearchParams(location.search));
  void workspace.denied;
  void workspace.data.uid;
  void workspace.rev;
  return (
    <div data-shell-alive="">
      <KeepAliveHost>
        <TorchlingHome />
      </KeepAliveHost>
    </div>
  );
}

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let router: ReturnType<typeof createMemoryRouter>;
let session = 1;
const request = vi.fn();

beforeEach(() => {
  typed = 0;
  findClosed = 0;
  session += 1;
  workspace.denied = false;
  workspace.crashWorkbench = false;
  workspace.showFind = false;
  workspace.showComposer = false;
  workspace.rev = 0;
  workspace.route = "messages";
  workspace.activeSpaceId = "home";
  workspace.data = {
    ...workspace.data,
    uid: "member",
  };
  bindNavigationSession("member", "org", session);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  request.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/file-spaces/catalog"))
      return Response.json({
        uid: workspace.data.uid,
        org: "org",
        createCompany: false,
        spaces: [
          {
            kind: "private",
            name: "私人空间",
            id: "private",
            permission: "access",
            quota: 1024,
            used: 2,
          },
        ],
      });
    if (String(url).includes("/file-spaces/list")) return Response.json({ rows: [], folders: [] });
    if (String(url).includes("/dialogues") && !String(url).includes("settings"))
      return Response.json({
        uid: workspace.data.uid,
        items: [{ id: "peer", name: "同事", createdAt: "2026-12-01T00:00:00Z", summary: "在吗" }],
        prefs: [],
      });
    if (String(url).includes("/groups"))
      return Response.json({
        me: { id: workspace.data.uid },
        space: { id: "home" },
        items: [],
        invitations: [],
      });
    void init;
    return Response.json({ uid: workspace.data.uid, items: [] });
  });
  vi.stubGlobal("fetch", request);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function start(path: string) {
  workspace.route = workspaceRoute(
    path.split("?")[0] || "/",
    new URLSearchParams(path.split("?")[1] ?? ""),
  );
  router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <RouterProvider router={router} />
      </QueryUserProvider>,
    ),
  );
  await act(flush);
}

async function go(path: string) {
  await act(async () => {
    await router.navigate(path);
  });
  await act(flush);
}

function slot(id: string) {
  return document.querySelector(`[data-keep-alive-slot="${id}"]`);
}

it("pins visited workbench, messages and space slots without remounting", async () => {
  await start("/w/messages?person=peer");
  await vi.waitFor(() => expect(slot("messages")).toBeTruthy());
  const messagesNode = slot("messages");
  const search = document.querySelector<HTMLInputElement>('input[aria-label="搜索会话"]');
  expect(search).toBeTruthy();
  await act(async () => {
    search!.value = "同事";
    search!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await go("/w/workbench");
  await vi.waitFor(() => expect(slot("workbench")).toBeTruthy());
  const workbenchNode = slot("workbench");
  const draft = document.querySelector<HTMLInputElement>("[data-workbench-draft]");
  await act(async () => {
    draft!.value = "未发送草稿";
    draft!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await go("/w/space/all");
  await vi.waitFor(() => expect(slot("space")).toBeTruthy());
  const spaceNode = slot("space");
  await go("/w/messages?person=peer");
  expect(slot("messages")).toBe(messagesNode);
  expect(slot("workbench")).toBe(workbenchNode);
  expect(slot("space")).toBe(spaceNode);
  expect(slot("messages")?.hasAttribute("hidden")).toBe(false);
  expect(slot("workbench")?.hasAttribute("hidden")).toBe(true);
  expect(slot("workbench")?.hasAttribute("inert")).toBe(true);
  expect(slot("workbench")?.getAttribute("aria-hidden")).toBe("true");
  expect(slot("space")?.getAttribute("data-keep-alive-active")).toBe("false");
  expect(document.querySelector<HTMLInputElement>("[data-workbench-draft]")?.value).toBe(
    "未发送草稿",
  );
});

it("blurs focus that remains inside a slot after leaving it", async () => {
  await start("/w/workbench");
  await vi.waitFor(() => expect(document.querySelector("[data-workbench-draft]")).toBeTruthy());
  const draft = document.querySelector<HTMLInputElement>("[data-workbench-draft]")!;
  draft.focus();
  expect(document.activeElement).toBe(draft);
  const blurred = vi.spyOn(draft, "blur");
  await go("/w/messages?person=peer");
  await vi.waitFor(() => expect(slot("workbench")?.hasAttribute("hidden")).toBe(true));
  expect(blurred).toHaveBeenCalled();
});

it("does not let hidden Messages rewrite the current route", async () => {
  await start("/w/messages");
  await vi.waitFor(() => expect(router.state.location.search).toContain("person="));
  await go("/w/workbench");
  await act(flush);
  expect(router.state.location.pathname).toBe("/w/workbench");
  expect(router.state.location.search).toBe("");
});

it("does not let hidden SpaceMatrix navigate away from the current route", async () => {
  await start("/w/space/recent?disk=private");
  await vi.waitFor(() => expect(slot("space")).toBeTruthy());
  await go("/w/messages?person=peer&disk=gone");
  await act(flush);
  expect(router.state.location.pathname).toBe("/w/messages");
  expect(router.state.location.pathname).not.toBe("/w/space/board");
});

it("does not steal typing focus from a hidden workbench slot", async () => {
  await start("/w/workbench");
  await vi.waitFor(() => expect(slot("workbench")).toBeTruthy());
  await go("/w/messages?person=peer");
  typed = 0;
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  });
  expect(typed).toBe(0);
});

it("does not mount unvisited keep-alive slots on first paint", async () => {
  await start("/w/messages?person=peer");
  await vi.waitFor(() => expect(slot("messages")).toBeTruthy());
  expect(slot("workbench")).toBeNull();
  expect(slot("space")).toBeNull();
});

it.each([
  [
    "denied",
    async () => {
      workspace.denied = true;
    },
    true,
  ],
  [
    "blocked",
    async () => {
      reportNavigationStatus(403);
    },
    true,
  ],
  [
    "uid",
    async () => {
      workspace.data = { ...workspace.data, uid: "other" };
      bindNavigationSession("other", "org", 2);
    },
    false,
  ],
  [
    "permissionEpoch",
    async () => {
      invalidateNavigation();
    },
    false,
  ],
  [
    "reset",
    async () => {
      invalidateNavigation();
    },
    false,
  ],
] as const)("destroys every keep-alive slot on %s", async (_label, revoke, gone) => {
  await start("/w/messages?person=peer");
  await vi.waitFor(() => expect(slot("messages")).toBeTruthy());
  await go("/w/workbench");
  await vi.waitFor(() => expect(slot("workbench")).toBeTruthy());
  const previous = slot("messages");
  await act(async () => {
    await revoke();
    workspace.rev += 1;
  });
  await go(`/w/workbench?rev=${workspace.rev}`);
  expect(previous?.isConnected).toBe(false);
  if (gone) expect(document.querySelectorAll("[data-keep-alive-slot]")).toHaveLength(0);
  else expect(slot("messages")).toBeNull();
});

it("keeps a slot render error inside that slot", async () => {
  await start("/w/messages?person=peer");
  await vi.waitFor(() => expect(slot("messages")).toBeTruthy());
  await go("/w/workbench");
  await vi.waitFor(() => expect(slot("workbench")).toBeTruthy());
  await go("/w/space/all");
  await vi.waitFor(() => expect(slot("space")).toBeTruthy());
  workspace.crashWorkbench = true;
  await go("/w/workbench");
  await vi.waitFor(() => expect(slot("workbench")?.textContent).toContain("Could not load"));
  expect(document.querySelector("[data-shell-alive]")).toBeTruthy();
  expect(slot("messages")).toBeTruthy();
  expect(slot("space")).toBeTruthy();
  expect(slot("messages")?.textContent).not.toContain("Could not load");
  expect(slot("space")?.textContent).not.toContain("Could not load");
  await go("/w/messages?person=peer");
  expect(slot("messages")?.hasAttribute("hidden")).toBe(false);
  expect(document.querySelector('input[aria-label="搜索会话"]')).toBeTruthy();
});

it("does not let a hidden workbench rewrite jump or overlay query params", async () => {
  await start("/w/workbench?m=msg-1&routine=new&meetingCalendarReturn=1");
  await vi.waitFor(() => expect(slot("workbench")).toBeTruthy());
  await go("/w/messages?person=peer&m=keep-m&routine=keep-r&meetingCalendarReturn=1");
  await act(flush);
  expect(router.state.location.pathname).toBe("/w/messages");
  expect(router.state.location.search).toContain("person=peer");
  expect(router.state.location.search).toContain("m=keep-m");
  expect(router.state.location.search).toContain("routine=keep-r");
  expect(router.state.location.search).toContain("meetingCalendarReturn=1");
});

it("keeps the workbench slot mounted across topic thread routes", async () => {
  await start("/app/main");
  await vi.waitFor(() => expect(slot("workbench")).toBeTruthy());
  const workbenchNode = slot("workbench");
  await go("/app/main/chats/topic-1");
  expect(router.state.location.pathname).toBe("/app/main/chats/topic-1");
  expect(slot("workbench")).toBe(workbenchNode);
  expect(slot("workbench")?.hasAttribute("hidden")).toBe(false);
  await go("/w/workbench/main/chats/topic-1");
  expect(slot("workbench")).toBe(workbenchNode);
  await go("/w/messages?person=peer");
  expect(slot("workbench")).toBe(workbenchNode);
  expect(slot("workbench")?.hasAttribute("hidden")).toBe(true);
  await go("/app/main/chats/topic-1");
  expect(slot("workbench")).toBe(workbenchNode);
  expect(slot("workbench")?.hasAttribute("hidden")).toBe(false);
});

it("does not let a hidden workbench consume Escape or dictation keys", async () => {
  workspace.showFind = true;
  workspace.showComposer = true;
  await start("/w/workbench");
  await vi.waitFor(() => expect(document.querySelector("[data-testid=chat-find]")).toBeTruthy());
  const textarea = document.querySelector("textarea");
  textarea?.focus();
  await go("/w/messages?person=peer");
  findClosed = 0;
  const escapeKey = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  const dictate = new KeyboardEvent("keydown", {
    key: "d",
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    window.dispatchEvent(escapeKey);
    window.dispatchEvent(dictate);
  });
  expect(escapeKey.defaultPrevented).toBe(false);
  expect(dictate.defaultPrevented).toBe(false);
  expect(findClosed).toBe(0);
});
