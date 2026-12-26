// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { defaultCronPreset } from "@rakazo/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextType } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { composerDraftKey, subscribeComposerOffer } from "../../lib/composer/composer-draft";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { useRoutineEditor } from "../../pages/shell/use-routine-editor";
import { WorkbenchChatArea } from "./chat-area";
import type { Card } from "./target";
import { DeskContext, publicBotCard } from "./target";
import type { WorkbenchController } from "./use-workbench-controller";

const insight = vi.hoisted(() => ({
  data: { data: { spaceId: "home", available: true } },
  isError: false,
  revoked: false,
}));
vi.mock("./use-insight", () => ({ useInsight: () => insight }));
const workspace = vi.hoisted(() => ({
  lastMessages: "/w/messages?thread=previous",
  activeSpaceId: "home",
  data: {
    uid: "u",
    spaces: [{ id: "home", kind: "private" }],
    bots: [{ id: "bot", isMain: false }],
    publicBots: [],
    posts: [] as { id: string }[],
  },
}));
vi.mock("../workspace-context", () => ({
  useWorkspace: () => workspace,
}));
vi.mock("../../stage-a/runtime/ManagedDesktop", () => ({ ManagedDesktop: () => null }));
vi.mock("../../components/local-browser/LocalBrowserTopBarControl", () => ({
  LocalBrowserTopBarControl: () => null,
}));
vi.mock("../../pages/torchling/meetings/MeetingPreFlightCard", () => ({
  ThreadMeetingCard: () => null,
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

const patternHash = "a".repeat(64);
const target = { botId: "bot", spaceId: "home", threadId: "chat" };
const event = {
  ...target,
  type: "thread.meta",
  payload: { notice: "first-routine-offer", patternHash, runId: "run" },
};

async function renderOffer(kind: Card["mode"] | "published" = "private") {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const replies: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url !== "/api/torchling/proactive/routine-offer/respond") return Response.json({});
    const body = JSON.parse(String(init?.body));
    replies.push(body);
    return Response.json({ status: body.status });
  });
  const el = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(el);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    root.queryClient.clear();
    el.remove();
    workspace.data.posts = [];
    localStorage.clear();
  });
  if (kind === "published") workspace.data.posts = [{ id: "bot" }];
  const card: Card = {
    ...publicBotCard({ id: target.botId, name: "助手" }),
    spaceId: target.spaceId,
    mode: kind === "published" ? "private" : kind,
  };
  const create = vi.fn(async (input) => ({
    ...input,
    id: "created",
    createdAt: "2026-12-27T00:00:00Z",
  }));
  const open = vi.fn();
  const message = {
    id: "m",
    role: "user",
    runId: "run",
    threadId: "chat",
    blocks: [{ kind: "text", text: "每天汇总工作" }],
  };
  const props = {
    userId: "u",
    active: {
      id: "bot",
      name: "助手",
      threadId: "chat",
      spaceId: "home",
      parentBotId: null,
      color: BOT_COLORS[0],
    },
    activeSnapshot: {
      ...target,
      messages: [message, { ...message, id: "later", runId: "other", blocks: [] }],
    },
    spaces: [{ id: "home", personalMainBotId: "main" }],
    rpc: { threads: { list: async () => ({ items: [] }) }, routines: { create } },
    composer: { transcriptProps: {} },
    chatPreferences: {},
    view: {},
    thread: {},
    read: {},
    computerControls: {},
    toggleChatPanel: open,
    agentSkills: [],
  } as unknown as WorkbenchController;
  const desk = { uid: "u", spaceId: "home", card, rpc: props.rpc, open: vi.fn() };
  let editor: ReturnType<typeof useRoutineEditor>;
  function Host({ offer, denied }: { offer?: typeof event; denied: boolean }) {
    editor = useRoutineEditor({
      active: props.active,
      rpc: props.rpc,
      activeBotId: { current: "bot" },
      timezone: "UTC",
      messageProviders: [],
      setBots: vi.fn(),
      setPanel: vi.fn(),
      refreshThread: vi.fn().mockResolvedValue(props.activeSnapshot),
      openGroup: vi.fn(),
    });
    const threadRead = {
      ...target,
      status: denied ? "denied" : "ready",
      routineOffer: offer,
    } as WorkbenchController["threadRead"];
    return (
      <WorkbenchChatArea
        {...props}
        embedded
        threadRead={threadRead}
        addSkillRoutine={editor.addSkillRoutine}
      />
    );
  }
  const render = (offer?: typeof event, denied = false) =>
    act(async () =>
      root.render(
        <QueryUserProvider value="u">
          <MemoryRouter>
            <DeskContext.Provider value={desk}>
              <Host offer={offer} denied={denied} />
            </DeskContext.Provider>
          </MemoryRouter>
        </QueryUserProvider>,
      ),
    );
  const click = (label: string) =>
    act(async () =>
      [...el.querySelectorAll("button")].find((b) => b.textContent === label)!.click(),
    );
  await render(event);
  return { el, replies, open, create, render, click, editor: () => editor };
}

it("prefills from the offered run and accepts only after the routine is created", async () => {
  const { el, replies, click, open, create, editor } = await renderOffer();
  expect(el.textContent).toContain("设为定期例行？");
  await click("开启");
  expect(open).toHaveBeenCalledOnce();
  expect(editor().editorProps?.draft.prompt).toBe("每天汇总工作");
  expect(replies).toEqual([]);
  await act(async () => editor().leaveRoutine());
  expect(replies).toEqual([]);
  await click("开启");
  const draft = editor().editorProps!;
  await act(async () => draft.onChange({ ...draft.draft, schedules: [defaultCronPreset()] }));
  create.mockRejectedValueOnce(new Error("offline"));
  await act(async () => editor().editorProps!.onSave());
  expect(replies).toEqual([]);
  await act(async () => editor().editorProps!.onSave());
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ botId: "bot", prompt: "每天汇总工作" }),
  );
  expect(replies).toEqual([{ botId: "bot", patternHash, status: "accepted" }]);
  expect(el.textContent).not.toContain("设为定期例行？");
});

it("declines the current offer without opening or saving a draft", async () => {
  const { el, replies, click, open, create } = await renderOffer();
  await click("不再提示");
  expect(open).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(replies).toEqual([{ botId: "bot", patternHash, status: "declined" }]);
  expect(el.textContent).not.toContain("设为定期例行？");
});

it.each(["public", "project", "organization", "supervision", "published"] as const)(
  "hides offers on %s bots",
  async (kind) => {
    const { el } = await renderOffer(kind);
    expect(el.textContent).not.toContain("设为定期例行？");
  },
);

it("silently drops missing, mismatched and access-denied offers", async () => {
  const { el, render } = await renderOffer();
  await render();
  expect(el.textContent).not.toContain("设为定期例行？");
  await render({ ...event, threadId: "other" });
  expect(el.textContent).not.toContain("设为定期例行？");
  await render({ ...event, payload: { ...event.payload, runId: "missing" } });
  expect(el.textContent).not.toContain("设为定期例行？");
  await render(event, true);
  expect(el.textContent).not.toContain("设为定期例行？");
});
