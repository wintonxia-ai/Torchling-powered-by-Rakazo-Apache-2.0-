// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { Bot, Routine } from "@rakazo/contracts";
import { BOT_COLORS } from "@rakazo/contracts";
import { foldPeerReplies } from "@rakazo/core";
import type { ReactNode } from "react";
import { act, useRef } from "react";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { spaceQueries } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { rpc } from "../lib/query/rpc";
import { routineTemplates } from "./routines/RoutineTemplates";
import { ShellPage } from "./Shell";
import { useMessageJump } from "./shell/chat/use-message-jump";
import { useThreadState } from "./shell/chat/use-thread-state";
import { rightPanelStorageKey } from "./shell/right-panel-state";
import { useRightPanel, useRightPanelRestore } from "./shell/use-right-panel";
import { useRoutineEditor } from "./shell/use-routine-editor";
import { useRoutineList } from "./shell/use-routine-list";
import { inboxTarget } from "./torchling/tasks/decisions/UnifiedActionInbox";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original<typeof import("@lingui/react/macro")>()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../lib/query/rpc", () => {
  const rpc = {
    bots: { emailAddress: async () => null },
    routines: { list: async () => [], create: vi.fn(), update: vi.fn(), testRun: vi.fn() },
  };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});
vi.mock("../shell-v3/workbench/desk", () => ({
  Workbench: ({ renderChat }: { renderChat: () => ReactNode }) => (
    <div data-testid="shell-root">{renderChat()}</div>
  ),
}));
vi.mock("../shell-v3/workbench/read-only-details", () => ({
  WorkbenchDetails: () => <aside>Bot details</aside>,
}));
vi.mock("../shell-v3/workbench/use-workbench-controller", () => ({
  useWorkbenchController: () => useTestController(),
}));
vi.mock("../components/billing/SubscriptionGate", () => ({ useBilling: () => ({ status: null }) }));
vi.mock("../components/call/CallCard", () => ({ CallCard: () => null, CallReturnBar: () => null }));
vi.mock("../components/call/IncomingCall", () => ({ IncomingCall: () => null }));
vi.mock("../components/computers/ComputerUpdateProgress", () => ({
  ComputerUpdateProgress: () => null,
}));
vi.mock("../components/pages/PageViewHost", () => ({ PageViewHost: () => null }));
vi.mock("./shell/shell-dialogs", () => ({ ShellDialogs: () => null }));
vi.mock("./shell/shell-overlays", () => ({
  AppOverlays: () => null,
  SettingsOverlays: () => null,
}));
vi.mock("./shell/keyboard-shortcuts-dialog", () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock("./shell/composer/chat-composer-area", () => ({ ChatComposerArea: () => null }));
vi.mock("./shell/chat/transcript", () => ({ Transcript: () => null }));
vi.mock("./routines/routine-editor/model-settings", () => ({ RoutineModelSettings: () => null }));
vi.mock("./routines/RoutineRunHistory", () => ({ RoutineRunHistory: () => null }));

const active = {
  id: "bot",
  spaceId: "home",
  threadId: "thread",
  name: "助手",
  color: BOT_COLORS[0],
} as Bot;
let load: (items: Routine[]) => void;
let search: URLSearchParams;

// Keep the actual shell, panel navigation, message jump and routine drafts in one render.
function useTestController() {
  const [searchParams, setSearchParams] = useSearchParams();
  search = searchParams;
  const rightPanel = useRightPanel({ searchParams, setSearchParams });
  const { setPanel, panel } = rightPanel;
  const thread = useThreadState(false);
  load = (items) => {
    thread.setRoutines(items);
    thread.setRoutinesBotId(active.id);
  };
  const queries = spaceQueries(null, active.spaceId);
  const activeBotId = useRef(active.id);
  const shared = { rpc, active, activeBotId, refreshThread: vi.fn() };
  const editor = useRoutineEditor({
    ...shared,
    timezone: "UTC",
    messageProviders: [],
    setBots: vi.fn(),
    openGroup: vi.fn(),
    setPanel,
  });
  const { startRoutine, resetRoutineTarget, editingRoutine, restoreRoutine, leaveRoutine } = editor;
  const chat = { ...shared, queries, thread, inGroup: false };
  useMessageJump({
    ...chat,
    searchParams,
    setSearchParams,
    setPanel,
    setPanelState: rightPanel.setPanelState,
    editRoutine: startRoutine,
    resetRoutineTarget,
    commitComputer: vi.fn(),
    groupId: undefined,
    activeGroupId: useRef(undefined),
    transcript: foldPeerReplies([], { includePeerReceipts: true }),
  });
  useRightPanelRestore({
    rightPanel,
    userId: "member",
    spaceId: active.spaceId,
    inGroup: false,
    panelTarget: active.id,
    activeId: active.id,
    routines: thread.routines,
    routinesBotId: thread.routinesBotId,
    searchParams,
    editingRoutineId: editingRoutine?.id,
    restoreRoutine,
    leaveRoutine,
  });
  const routineList = useRoutineList({
    ...chat,
    startRoutine,
    stopRun: vi.fn(),
    setSendError: vi.fn(),
  });
  return {
    ...chat,
    panel,
    setPanel,
    routineList,
    routineEditorProps: editor.editorProps,
    shellSpaceId: active.spaceId,
    initialBotsLoaded: true,
    bots: [active],
    spaces: [],
    activeSnapshot: { threadId: active.threadId, messages: [] },
    composer: { transcriptProps: {} },
    computerControls: { panelProps: vi.fn() },
    session: {},
    sidebar: {},
    view: {},
    controls: {},
    chatPreferences: {},
  };
}

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  i18n.load("en", {});
  i18n.activate("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  localStorage.clear();
  vi.clearAllMocks();
});

async function render(url = "/w/workbench") {
  await act(async () =>
    root.render(
      <I18nProvider i18n={i18n}>
        <MemoryRouter initialEntries={[url]}>
          <ShellPage embedded />
        </MemoryRouter>
      </I18nProvider>,
    ),
  );
}
const trigger = () => host.querySelector<HTMLButtonElement>('[data-testid="routines-trigger"]')!;
const panel = () => host.querySelector('[data-testid="side-panel"]')?.getAttribute("data-panel");
const cards = () => host.querySelectorAll<HTMLButtonElement>('[data-testid="routine-template"]');
const name = () =>
  host.querySelector<HTMLInputElement>('input[placeholder="Name this routine"]')?.value;
const link = inboxTarget({
  kind: "routine",
  id: "risk",
  spaceId: active.spaceId,
  botId: active.id,
  groupId: null,
  title: "Daily",
})!;

it("keeps the drawer closed when the legacy shell remembers a routine editor", async () => {
  localStorage.setItem(
    rightPanelStorageKey("member", active.spaceId, "bot", active.id),
    JSON.stringify({ panel: "routine" }),
  );
  await render();
  await act(async () => load([]));
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  expect(panel()).toBeUndefined();
});

it("opens only routines on demand and prefills an unsaved draft from the six empty-state cards", async () => {
  await render();
  expect(panel()).toBeUndefined();
  expect(host.textContent).toContain("Bot details");
  expect(trigger().textContent).toContain("Routines");
  await act(async () => trigger().click());
  expect(panel()).toBe("routines");
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  expect(host.textContent).not.toContain("Bot details");
  expect(host.querySelector('[data-testid="bot-settings"]')).toBeNull();
  expect(cards()).toHaveLength(0);
  await act(async () => load([]));
  expect(cards()).toHaveLength(6);
  await act(async () => cards()[3]!.click());
  expect(panel()).toBe("routine");
  expect(name()).toBe(routineTemplates[3]!.name);
  expect(host.querySelector("textarea")?.value).toBe(routineTemplates[3]!.prompt);
  await act(async () => trigger().click());
  expect(name()).toBe(routineTemplates[3]!.name);
  expect(rpc.routines.create).not.toHaveBeenCalled();
  expect(rpc.routines.update).not.toHaveBeenCalled();
  expect(rpc.routines.testRun).not.toHaveBeenCalled();
});

it("waits for the linked bot's list and keeps the inbox target open after URL cleanup", async () => {
  await render(link);
  expect(search.get("routine")).toBe("risk");
  expect(search.get("routineBot")).toBe(active.id);
  await act(async () =>
    load([
      {
        id: "risk",
        botId: active.id,
        name: "Daily",
        prompt: "Summarize",
        crons: ["0 9 * * *"],
        timezone: "UTC",
        active: false,
      } as Routine,
    ]),
  );
  expect(panel()).toBe("routine");
  expect(name()).toBe("Daily");
  expect(search.toString()).toBe("spaceId=home");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Back"]')!.click());
  expect(panel()).toBe("routines");
  await act(async () => trigger().click());
  expect(panel()).toBeUndefined();
  expect(host.textContent).toContain("Bot details");
});

it("opens the list instead of settings or a new draft for an expired inbox item", async () => {
  await render(link);
  await act(async () => load([]));
  expect(panel()).toBe("routines");
  expect(cards()).toHaveLength(6);
});

it("does not consume a routine link intended for another bot", async () => {
  await render(link.replace("routineBot=bot", "routineBot=another"));
  await act(async () => load([]));
  expect(panel()).toBeUndefined();
  expect(search.get("routine")).toBe("risk");
});
