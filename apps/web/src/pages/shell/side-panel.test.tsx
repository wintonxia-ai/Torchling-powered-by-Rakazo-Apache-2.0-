// @vitest-environment jsdom
import type { Bot, ComputerMode } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { ShellSidePanel } from "./side-panel";

type BotSettingsSavePatch = {
  computerMode?: ComputerMode;
  notifyOnFinish?: boolean;
  name?: string;
};

let capturedOnSave: ((patch: BotSettingsSavePatch) => Promise<void>) | null = null;

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

vi.mock("./bots/bot-panel", () => ({
  BotSettings: ({ onSave }: { onSave: (patch: BotSettingsSavePatch) => Promise<void> }) => {
    capturedOnSave = onSave;
    return <div data-testid="mock-bot-settings" />;
  },
}));

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: "bot-1",
    spaceId: "home",
    name: "私人主助手",
    title: "",
    description: "",
    instructions: "",
    color: "#3b82f6",
    notifyOnFinish: true,
    pinned: false,
    sectionId: null,
    archivedAt: null,
    unread: false,
    parentBotId: null,
    memoryScope: null,
    threadId: "thread-1",
    preview: "",
    status: "idle",
    runErrorId: null,
    computerMode: "team",
    updatedAt: "2026-12-25T10:00:00.000Z",
    createdAt: "2026-12-25T09:00:00.000Z",
    voiceId: null,
    autoSpeak: false,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    teamChatAmbientEnabled: false,
    teamChatRules: "",
    fleetManagement: true,
    replyMode: "chat",
    disabledBuiltinTools: [],
    webhookConfigured: false,
    spawnKey: null,
    ...overrides,
  };
}

describe("ShellSidePanel setComputer managedDesktop preservation", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    capturedOnSave = null;
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderPanel(
    active: Bot,
    rpcOverrides: {
      computerStatus?: ReturnType<typeof vi.fn>;
      setComputer?: ReturnType<typeof vi.fn>;
      update?: ReturnType<typeof vi.fn>;
    } = {},
  ) {
    const computerStatus =
      rpcOverrides.computerStatus ??
      vi.fn(async () => ({
        botId: active.id,
        managedDesktop: { enabled: true },
      }));
    const setComputer = rpcOverrides.setComputer ?? vi.fn(async () => active);
    const update = rpcOverrides.update ?? vi.fn(async () => active);
    const rpc = {
      computer: { status: computerStatus },
      bots: { setComputer, update },
      groups: { create: vi.fn(), update: vi.fn(), remove: vi.fn() },
      export: { bot: vi.fn() },
    } as unknown as Parameters<typeof ShellSidePanel>[0]["rpc"];

    await act(async () => {
      root.render(
        <ShellSidePanel
          rpc={rpc}
          panel="settings"
          setPanel={vi.fn()}
          active={active}
          activeGroup={undefined}
          bots={[active]}
          groups={[]}
          setBots={vi.fn()}
          setGroups={vi.fn()}
          navigate={vi.fn()}
          refreshBots={vi.fn(async () => undefined)}
          refreshGroupThread={vi.fn()}
          computerOpen={false}
          computerPanel={null}
          routineList={{
            routines: [],
            loaded: true,
            onCreate: vi.fn(),
            onEdit: vi.fn(),
            onToggle: vi.fn(),
            onStop: vi.fn(),
          }}
          routineEditorProps={null}
          openBot={vi.fn()}
          modelFocusRequest={0}
          onClearBot={vi.fn()}
          discardChatAttachments={vi.fn()}
          onCoversChat={vi.fn()}
          onOverlays={vi.fn()}
        />,
      );
      await flush();
    });
    return { computerStatus, setComputer, update };
  }

  it("explicitly preserves managedDesktop: true when saving dedicated computerMode on a managed-desktop bot", async () => {
    const bot = makeBot({ computerMode: "team" });
    const { setComputer, update } = await renderPanel(bot, {
      computerStatus: vi.fn(async () => ({
        botId: bot.id,
        managedDesktop: { enabled: true },
      })),
    });

    expect(capturedOnSave).toBeTruthy();
    await act(async () => {
      await capturedOnSave?.({ computerMode: "dedicated", notifyOnFinish: false });
      await flush();
    });

    expect(setComputer).toHaveBeenCalledExactlyOnceWith({
      botId: "bot-1",
      mode: "dedicated",
      managedDesktop: true,
    });
    expect(update).toHaveBeenCalledWith({ botId: "bot-1", notifyOnFinish: false });
  });

  it("does not silently clear an enabled managedDesktop when an unrelated save carries stale team mode", async () => {
    const bot = makeBot({ computerMode: "dedicated" });
    const { setComputer, update } = await renderPanel(bot, {
      computerStatus: vi.fn(async () => ({
        botId: bot.id,
        managedDesktop: { enabled: true },
      })),
    });

    expect(capturedOnSave).toBeTruthy();
    await act(async () => {
      await capturedOnSave?.({ computerMode: "team", notifyOnFinish: false });
      await flush();
    });

    expect(setComputer).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({ botId: "bot-1", notifyOnFinish: false });
  });

  it("calls setComputer without managedDesktop when managedDesktop is not enabled", async () => {
    const bot = makeBot({ computerMode: "team" });
    const { setComputer, update } = await renderPanel(bot, {
      computerStatus: vi.fn(async () => ({
        botId: bot.id,
        managedDesktop: { enabled: false },
      })),
    });

    expect(capturedOnSave).toBeTruthy();
    await act(async () => {
      await capturedOnSave?.({ computerMode: "dedicated", name: "新名称" });
      await flush();
    });

    expect(setComputer).toHaveBeenCalledExactlyOnceWith({
      botId: "bot-1",
      mode: "dedicated",
    });
    expect(update).toHaveBeenCalledWith({ botId: "bot-1", name: "新名称" });
  });
});
