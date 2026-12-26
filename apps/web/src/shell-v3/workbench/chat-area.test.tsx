// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextType } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { composerDraftKey, subscribeComposerOffer } from "../../lib/composer/composer-draft";
import { WorkbenchChatArea } from "./chat-area";
import { DeskContext } from "./target";
import type { WorkbenchController } from "./use-workbench-controller";

const insight = vi.hoisted(() => ({
  data: { data: { spaceId: "home", available: true } },
  isError: false,
  revoked: false,
}));
vi.mock("./use-insight", () => ({ useInsight: () => insight }));
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({ lastMessages: "/w/messages?thread=previous" }),
}));
vi.mock("../../pages/shell/chat/transcript", () => ({ Transcript: () => <div>消息列表</div> }));
vi.mock("../../pages/shell/chat/CompanyPrivateChat", () => ({ CompanyPrivateChat: () => null }));
vi.mock("../../pages/shell/composer/chat-composer-area", () => ({ ChatComposerArea: () => null }));
vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));
vi.mock("../../components/call/CallCard", () => ({ CallReturnBar: () => null }));

it("offers a single welcome card and each suggestion to the active draft without sending", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const el = document.body.appendChild(document.createElement("div"));
  const client = new QueryClient();
  const root = createRoot(el);
  const offer = vi.fn(),
    focusComposer = vi.fn(),
    send = vi.fn();
  const stop = subscribeComposerOffer(composerDraftKey({ botId: "main" }), offer);
  const active = { id: "main", name: "示例助手", threadId: "thread", color: BOT_COLORS[0] };
  const props = {
    active,
    activeSnapshot: { botId: active.id, threadId: active.threadId, messages: [] },
    rpc: { threads: { list: async () => ({ items: [] }) } },
    composer: { transcriptProps: {}, sendMessage: send },
    chatPreferences: {},
    view: {},
    focusComposer,
    thread: {},
    read: {},
    computerControls: {},
  } as unknown as WorkbenchController;
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...props} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    );
    expect(el.textContent?.match(/和示例助手开始对话/g)).toHaveLength(1);
    expect(el.querySelector('[data-testid="chat-header"] a[href^="/w/messages"]')).toBeNull();
    const title = el.querySelector('[data-testid="workbench-bot-identity"]');
    expect(title?.textContent).toContain("示例助手");
    expect(title?.closest('button,a,[role="button"],[tabindex]')).toBeNull();
    expect(title?.querySelector("button,a,[tabindex]")).toBeNull();
    expect(el.querySelector('[data-testid="bot-settings-trigger"]')).toBeNull();
    expect(el.textContent).toContain("交办一项工作");
    expect(el.querySelector('a[href*="mode=create"]')).toBeNull();
    expect(el.querySelector('a[href="/w/messages"]')?.textContent).toContain("加入团队协作");
    const prompts = ["整理本周风险清单", "查看待验收任务", "总结今天的空间产物"];
    for (const prompt of prompts) {
      await act(async () =>
        [...el.querySelectorAll("button")].find((b) => b.textContent === prompt)!.click(),
      );
    }
    expect(offer.mock.calls.map(([text]) => text)).toEqual(prompts);
    expect(focusComposer).toHaveBeenCalledTimes(3);
    expect(send).not.toHaveBeenCalled();
    const desk = {
      uid: "u",
      spaceId: "home",
      card: { leader: true, botId: "main", spaceId: "home" },
    } as ContextType<typeof DeskContext>;
    const welcome = () =>
      act(async () =>
        root.render(
          <QueryClientProvider client={client}>
            <MemoryRouter>
              <DeskContext.Provider value={desk}>
                <WorkbenchChatArea
                  {...props}
                  {...({
                    userId: "u",
                    spaces: [{ id: "home" }],
                    active: { ...active, spaceId: "home" },
                  } as unknown as Partial<WorkbenchController>)}
                  embedded
                />
              </DeskContext.Provider>
            </MemoryRouter>
          </QueryClientProvider>,
        ),
      );
    await welcome();
    expect(
      [...el.querySelectorAll("button")].some((button) => button.textContent === "交办一项工作"),
    ).toBe(true);
    expect(el.querySelector('a[href*="mode=create"]')).toBeNull();
    expect(el.querySelector('a[aria-label="治理提案与审计记录"]')).toBeNull();
    insight.data.data.spaceId = "another";
    await welcome();
    expect(el.querySelector('a[href*="mode=create"]')).toBeNull();
    insight.data.data.spaceId = "home";
    insight.isError = true;
    await welcome();
    expect(el.querySelector('a[href="/w/tasks"]')?.textContent).toContain("选择空间");
    insight.isError = false;
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...props} embedded composerRunning />
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    );
    expect(el.textContent).toContain("消息列表");
    expect(el.textContent).not.toContain("开始对话");
    expect(el.querySelector('[aria-label="开始协作"]')).toBeNull();
  } finally {
    stop();
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
