// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { TorchlingHome } from "../../pages/torchling/Home";
import { WorkspaceContextProvider } from "../workspace-context";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../service-status", () => ({
  useServiceStatus: () => ({ states: new Map(), overview: {} }),
}));
vi.mock("./space-tasks", () => ({ SpaceTasks: () => null }));
vi.mock("../../pages/Shell", async () => {
  const { Workbench } = await import("./desk");
  const { DeskContext } = await import("./target");
  return {
    ShellPage: () => (
      <Workbench
        renderChat={() => (
          <DeskContext.Consumer>
            {(desk) => <div data-conversation={desk?.card?.botId}>{desk?.spaceId}</div>}
          </DeskContext.Consumer>
        )}
      />
    ),
  };
});

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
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
  await import("../../pages/Shell");
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  history.replaceState(null, "", "/w/workbench");
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  root.queryClient.clear();
  history.replaceState(null, "", "/");
  sessionStorage.removeItem("torchling:workspace-selection:member");
  vi.unstubAllGlobals();
});

async function until(check: () => void) {
  await vi.waitFor(
    async () => {
      await act(flush);
      check();
    },
    { timeout: 5000, interval: 5 },
  );
}
function input(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

it.each([false, true])(
  "TLP2-0001/0004 opens the created private conversation after both reads (admin=%s)",
  async (admin) => {
    const uid = "member";
    const first = { id: "main-bot", name: "私人助手", isMain: true };
    const added = { id: "new-bot", name: "会议助手", isMain: false };
    const waitForDirectory = deferred<void>();
    const create = vi.fn();
    let committed = false;
    const messages: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) messages.push(node.textContent ?? "");
    });
    observer.observe(host, { childList: true, subtree: true });
    vi.stubGlobal("fetch", async (url: string | Request, init?: RequestInit) => {
      if (url instanceof Request && url.url.endsWith("/bots/create")) {
        create(new Headers(init?.headers).get("x-rakazo-space-id"), (await url.json()).json);
        committed = true;
        return Response.json({ json: { ...added, spaceId: "home", threadId: "thread-new" } });
      }
      const bots = committed ? [first, added] : [first];
      if (url === "/api/v1/torchling/workspaces") {
        if (committed) await waitForDirectory.promise;
        return Response.json({
          uid,
          admin,
          people: [],
          spaces: [{ id: "home", kind: "private", name: "私人空间" }],
          bots,
          publicBots: [],
        });
      }
      if (url === "/api/v1/torchling/workbench")
        return Response.json({
          uid,
          supervision: [],
          organizations: [],
          personal: bots.map((bot) => ({
            botId: bot.id,
            name: bot.name,
            mode: "private",
            spaceId: "home",
            leader: bot.isMain,
            avatarSet: "organic",
            color: "#00C972",
            label: "私人 Bot",
            unread: 0,
          })),
        });
      throw Error(`Unexpected request ${String(url)}`);
    });
    try {
      await act(async () =>
        root.render(
          <QueryUserProvider value={uid}>
            <BrowserRouter useTransitions={false}>
              <WorkspaceContextProvider uid={uid}>
                <Suspense fallback={null}>
                  <Routes>
                    <Route path="/w/workbench" element={<TorchlingHome />} />
                    <Route path="/app/:botId" element={<TorchlingHome />} />
                  </Routes>
                </Suspense>
              </WorkspaceContextProvider>
            </BrowserRouter>
          </QueryUserProvider>,
        ),
      );
      const add = () =>
        host.querySelector<HTMLButtonElement>(
          'aside section[aria-label="私人空间"] button[title="新建私人 Bot"]',
        );
      await until(() => expect(add()?.textContent).toContain("新建 Bot"));
      expect(add()?.tabIndex).toBe(0);
      await act(async () => add()?.click());
      const modal = document.querySelector('[data-testid="create-bot-dialog"]')!;
      expect(modal.textContent).toContain("补充指令与沟通偏好（选填）");
      expect(modal.querySelector("textarea")?.placeholder).toContain("会议纪要");
      await act(async () => {
        input(modal.querySelector("input")!, "  会议助手 ");
        if (!admin) input(modal.querySelector("textarea")!, "  整理纪要 ");
      });
      await act(async () =>
        modal.querySelector<HTMLButtonElement>("footer button:last-child")!.click(),
      );
      await until(() => expect(host.querySelector('[data-bot="new-bot"]')).toBeTruthy());
      expect(create).toHaveBeenCalledExactlyOnceWith(
        "home",
        expect.objectContaining({ name: added.name, notifyOnFinish: true }),
      );
      if (admin) expect(create.mock.calls[0]![1]).not.toHaveProperty("instructions");
      else expect(create.mock.calls[0]![1].instructions).toBe("整理纪要");
      expect(location.pathname).toBe("/w/workbench");
      await act(async () => waitForDirectory.resolve());
      await until(() =>
        expect(host.querySelector('[data-conversation="new-bot"]')?.textContent).toBe("home"),
      );
      expect(location.pathname + location.search).toBe("/app/new-bot?spaceId=home");
      expect(messages.join("")).not.toMatch(/当前工作台无法打开该会话|当前会话不可用/);
    } finally {
      observer.disconnect();
    }
  },
);
