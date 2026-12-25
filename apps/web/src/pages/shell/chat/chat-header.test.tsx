// @vitest-environment jsdom

import type { BillingStatus, Bot } from "@rakazo/contracts";
import { BOT_COLORS } from "@rakazo/contracts";
import type * as UiWeb from "@rakazo/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EnterpriseAccess } from "../../../shell-v3/enterprise-access";

const billing = vi.hoisted(() => ({ status: null as Partial<BillingStatus> | null }));
const writeText = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace("#", String(value)),
}));
vi.mock("@rakazo/ui-web", async (importOriginal) => {
  const { useCopyText } = await importOriginal<typeof UiWeb>();
  const Plain = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    useCopyText,
    BotAvatar: () => null,
    Input: (props: Record<string, unknown>) => <input {...props} />,
    GroupAvatar: () => null,
    Button: ({
      variant: _v,
      size: _s,
      ...props
    }: ComponentProps<"button"> & Record<string, unknown>) => <button type="button" {...props} />,
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Plain,
    DialogHeader: Plain,
    DialogTitle: Plain,
  };
});
vi.mock("../../../components/IconTooltip", () => ({
  IconTooltip: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: billing.status, showPlans: () => undefined }),
}));

import { ChatHeader } from "./chat-header";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

it("keeps the workbench identity static even with a stale panel flag", async () => {
  const panel = document.createElement("aside");
  panel.dataset.testid = "side-panel";
  panel.tabIndex = -1;
  const mount = document.createElement("main");
  const shell = document.createElement("div");
  shell.dataset.testid = "shell-root";
  shell.append(mount, panel);
  container.append(shell);
  const local = createRoot(mount);
  const toggle = vi.fn();
  function render(open: boolean) {
    act(() =>
      local.render(
        <ChatHeader
          embeddedActions={<span>工具</span>}
          inGroup={false}
          active={{ id: "bot", name: "助手", color: BOT_COLORS[0] } as Bot}
          activeGroup={undefined}
          activeSnapshot={null}
          phoneCallsEnabled={false}
          voiceReady={false}
          inCall={false}
          panelOpen={open}
          onOpenNavigation={() => undefined}
          onTogglePanel={toggle}
          onCall={() => undefined}
        />,
      ),
    );
  }
  render(false);
  const identity = mount.querySelector<HTMLElement>('[data-testid="workbench-bot-identity"]')!;
  expect(identity.textContent).toBe("助手");
  expect(identity.closest("button")).toBeNull();
  act(() => identity.click());
  expect(toggle).not.toHaveBeenCalled();
  render(true);
  expect(mount.querySelector('[data-testid="bot-settings-trigger"]')).toBeNull();
  expect(panel.className).toBe("");
  act(() => local.unmount());
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  billing.status = null;
  writeText.mockClear();
  delete window.rakazoDesktop;
  vi.unstubAllGlobals();
});

it.each([
  ["member", true, true],
  ["admin", false, false],
  ["owner", true, true],
  ["admin", true, true],
  ["denied", true, false],
] as const)(
  "ADM-10/TLP1-07 %s evolution=%s gates the audit link and removes the gift",
  (role, enabled, shown) => {
    billing.status = { referral: { url: "https://example.test/", rewards: 1 } };
    act(() =>
      root.render(
        <MemoryRouter>
          <EnterpriseAccess.Provider
            value={{
              uid: role,
              admin: role !== "member",
              evolutionEnabled: enabled,
              blockedSpaces: role === "denied" ? new Set(["private"]) : undefined,
            }}
          >
            <ChatHeader
              embeddedActions={
                <Link to="/w/org/ai-workflow?scope=personal_home" aria-label="治理提案与审计记录">
                  旧图标
                </Link>
              }
              inGroup={false}
              active={{ id: "b", spaceId: "private", name: "助手", color: BOT_COLORS[0] } as Bot}
              activeGroup={undefined}
              activeSnapshot={null}
              phoneCallsEnabled={false}
              voiceReady={false}
              inCall={false}
              panelOpen={false}
              onOpenNavigation={vi.fn()}
              onTogglePanel={vi.fn()}
              onCall={vi.fn()}
            />
          </EnterpriseAccess.Provider>
        </MemoryRouter>,
      ),
    );
    expect(gift()).toBeNull();
    expect(Boolean(container.querySelector('a[aria-label="治理提案与审计记录"] svg'))).toBe(shown);
    expect(container.textContent).not.toContain("旧图标");
  },
);
function renderHeader({ inGroup = false } = {}) {
  act(() =>
    root.render(
      <ChatHeader
        inGroup={inGroup}
        active={
          inGroup ? undefined : ({ id: "bot-1", name: "Helper", color: BOT_COLORS[0] } as Bot)
        }
        activeGroup={undefined}
        activeSnapshot={null}
        phoneCallsEnabled={false}
        voiceReady={false}
        inCall={false}
        panelOpen={false}
        onOpenNavigation={() => undefined}
        onTogglePanel={() => undefined}
        onCall={() => undefined}
      />,
    ),
  );
}

const gift = () => container.querySelector<HTMLButtonElement>('[aria-label="Invite a friend"]');

it("clears the macOS traffic lights beside Open navigation on a narrow desktop window", () => {
  window.rakazoDesktop = { platform: "darwin" } as never;
  renderHeader();
  expect(container.querySelector('[aria-label="Open navigation"]')!.className).toContain(
    "md:hidden",
  );
  const spacer = container.querySelector<HTMLElement>('[aria-hidden="true"].app-drag');
  expect(spacer?.className).toContain("md:hidden");
  expect(spacer?.style.width).toBe("72px");

  delete window.rakazoDesktop;
  renderHeader();
  expect(container.querySelector(".app-drag")).toBeNull();
});

it("shows no gift when the account cannot invite", () => {
  billing.status = { referral: null };
  renderHeader();
  expect(gift()).toBeNull();
});

it("hides referrals in groups", () => {
  billing.status = { referral: { url: "https://example.test/sign-up?ref=abc", rewards: 0 } };
  renderHeader({ inGroup: true });
  expect(gift()).toBeNull();
});

it("hides referrals even when the account has rewards", () => {
  billing.status = { referral: { url: "https://example.test/sign-up?ref=abc", rewards: 2 } };
  renderHeader();
  expect(gift()).toBeNull();
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});

it("exposes group settings directly in the embedded workbench", () => {
  const toggle = vi.fn();
  act(() =>
    root.render(
      <ChatHeader
        embeddedActions
        inGroup
        active={undefined}
        activeGroup={undefined}
        activeSnapshot={null}
        phoneCallsEnabled={false}
        voiceReady={false}
        inCall={false}
        panelOpen={false}
        onOpenNavigation={() => undefined}
        onTogglePanel={toggle}
        onCall={() => undefined}
      />,
    ),
  );
  const open = container.querySelector<HTMLButtonElement>('[data-testid="bot-settings-trigger"]')!;
  expect(open.textContent).toContain("群聊设置");
  act(() => open.click());
  expect(toggle).toHaveBeenCalledOnce();
});

it("UX-2026-B2-09 preserves readable main bot title width and >=32px controls on 390px narrow screens", () => {
  act(() =>
    root.render(
      <MemoryRouter>
        <EnterpriseAccess.Provider value={{ uid: "u1", admin: true, evolutionEnabled: true }}>
          <ChatHeader
            embeddedActions={
              <Link
                to="/w/org/ai-workflow?scope=personal_home"
                aria-label="治理提案与审计记录"
                className="grid size-8 shrink-0 place-items-center"
              >
                历史
              </Link>
            }
            inGroup={false}
            active={
              {
                id: "main-bot",
                spaceId: "home",
                name: "Torchling 主助手",
                color: BOT_COLORS[0],
              } as Bot
            }
            activeGroup={undefined}
            activeSnapshot={null}
            phoneCallsEnabled
            meetingsEnabled={false}
            voiceReady
            inCall={false}
            panelOpen={false}
            onOpenNavigation={vi.fn()}
            onTogglePanel={vi.fn()}
            onCall={vi.fn()}
          />
        </EnterpriseAccess.Provider>
      </MemoryRouter>,
    ),
  );
  const identity = container.querySelector<HTMLElement>('[data-testid="workbench-bot-identity"]')!;
  expect(identity.getAttribute("title")).toBe("Torchling 主助手");
  expect(identity.className).toContain("flex-1");
  expect(identity.className).toContain("min-w-0");
  expect(identity.textContent).toContain("Torchling 主助手");

  const routines = container.querySelector<HTMLButtonElement>('[data-testid="routines-trigger"]')!;
  expect(routines.className).toContain("h-8");
  expect(routines.className).toContain("min-w-8");
  expect(routines.querySelector("span")?.className).toContain("sr-only");
  expect(routines.querySelector("span")?.className).toContain("sm:not-sr-only");

  const navBtn = container.querySelector<HTMLButtonElement>("[data-navigation-trigger]")!;
  expect(navBtn.className).toContain("size-8");
  const callBtn = container.querySelector<HTMLButtonElement>('[data-testid="call-button"]')!;
  expect(callBtn.className).toContain("size-8");
  expect(container.querySelector('[data-testid="new-topic-trigger"]')).toBeNull();
});

it("shows compact 新开干净会话 trigger on private primary Bot header and hides it otherwise", () => {
  const onNewTopic = vi.fn();
  act(() =>
    root.render(
      <MemoryRouter>
        <EnterpriseAccess.Provider value={{ uid: "u1", admin: false, evolutionEnabled: false }}>
          <ChatHeader
            embeddedActions
            inGroup={false}
            active={
              {
                id: "main-bot",
                spaceId: "home",
                name: "私人主助手",
                color: BOT_COLORS[0],
              } as Bot
            }
            activeGroup={undefined}
            activeSnapshot={null}
            phoneCallsEnabled={false}
            voiceReady={false}
            inCall={false}
            panelOpen={false}
            onOpenNavigation={vi.fn()}
            onTogglePanel={vi.fn()}
            onCall={vi.fn()}
            onNewTopic={onNewTopic}
          />
        </EnterpriseAccess.Provider>
      </MemoryRouter>,
    ),
  );
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="new-topic-trigger"]')!;
  expect(btn).toBeTruthy();
  expect(btn.getAttribute("title")).toBe("新开干净会话");
  expect(btn.getAttribute("aria-label")).toBe("新开干净会话");
  expect(btn.className).toContain("h-8");
  expect(btn.className).toContain("min-w-8");
  expect(btn.querySelector("span")?.className).toContain("sr-only");
  expect(btn.querySelector("span")?.className).toContain("sm:not-sr-only");
  act(() => btn.click());
  expect(onNewTopic).toHaveBeenCalledOnce();
});

it("shows a restrained disabled call button with Chinese tooltip when enterprise real-time voice is unavailable", () => {
  const onCall = vi.fn();
  const reason = "企业暂未启用实时语音服务，请联系管理员在语音设置中开启";
  act(() =>
    root.render(
      <MemoryRouter>
        <ChatHeader
          embeddedActions
          inGroup={false}
          active={{ id: "main-bot", spaceId: "home", name: "助手", color: BOT_COLORS[0] } as Bot}
          activeGroup={undefined}
          activeSnapshot={null}
          phoneCallsEnabled={false}
          voiceReady={false}
          callUnavailableReason={reason}
          inCall={false}
          panelOpen={false}
          onOpenNavigation={vi.fn()}
          onTogglePanel={vi.fn()}
          onCall={onCall}
        />
      </MemoryRouter>,
    ),
  );
  const callBtn = container.querySelector<HTMLButtonElement>('[data-testid="call-button"]')!;
  expect(callBtn).toBeTruthy();
  expect(callBtn.disabled).toBe(true);
  expect(callBtn.getAttribute("title")).toBe(reason);
  act(() => callBtn.click());
  expect(onCall).not.toHaveBeenCalled();
});
