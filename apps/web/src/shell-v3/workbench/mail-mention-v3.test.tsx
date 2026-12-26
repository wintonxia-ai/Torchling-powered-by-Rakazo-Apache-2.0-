// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { ComponentProps, ReactNode } from "react";
import { act, createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { Composer } from "../../pages/shell/composer/composer";
import { mailMentionTarget } from "./MailReference";
import { DeskContext } from "./target";

vi.hoisted(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
});
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("../../lib/query/query", async (load) => ({
  ...(await load<typeof import("../../lib/query/query")>()),
  useQueryUserId: () => "self",
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  i18n.load("zh", {});
  i18n.activate("zh");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= () =>
    ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/composer"))
        return Response.json({
          kind: "private",
          spaceId: "home",
          threadId: "thread-1",
          canEdit: true,
          connectors: [],
          policy: { mode: "ask_first", ask: [], never: [], connectors: [], revision: 1 },
          terminal: null,
          mentions: [],
          skills: [],
        });
      if (url.includes("mention-search"))
        return Response.json({ hasAccess: true, choices: [], grant: null });
      return Response.json({});
    }),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function type(textarea: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea,
      value,
    );
    textarea.setSelectionRange(value.length, value.length);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("keeps sequential @邮件 typing in the composer and opens the mail picker", async () => {
  const pick = vi.fn();
  await act(async () =>
    root.render(
      <DeskContext.Provider
        value={{
          uid: "self",
          spaceId: "home",
          rpc: {} as never,
          open: () => {},
          card: {
            mode: "private",
            botId: "bot-1",
            name: "主 Bot",
            spaceId: "home",
            serviceSpaceId: null,
            assignmentId: null,
            teamId: null,
            label: "私人 Bot",
            leader: true,
            color: "#000",
            avatarSet: "organic",
            shape: null,
            avatarUrl: null,
            lastVisibleActivityAt: null,
            preview: "",
            unread: 0,
          },
        }}
      >
        <Composer
          {...({
            artifactTarget: { botId: "bot-1" },
            activeName: "主 Bot",
            running: false,
            pendingAttachments: [],
            attachmentNotice: null,
            sendError: null,
            onOpenModels: () => {},
            onOpenConnections: () => {},
            runError: null,
            runErrorId: null,
            onRunErrorPresented: () => {},
            onDismissError: () => {},
            sending: false,
            fileInputRef: createRef(),
            onAttachmentPick: () => true,
            onRemoveAttachment: () => {},
            onSend: async () => true,
            onStop: async () => {},
            draftKey: "bot:bot-1",
            enterToSend: true,
            mentionTargets: [mailMentionTarget()],
            onMailMention: pick,
          } satisfies ComponentProps<typeof Composer>)}
        />
      </DeskContext.Provider>,
    ),
  );
  const textarea = host.querySelector("textarea")!;
  expect(host.textContent).not.toContain("@邮件");
  expect(host.textContent).not.toContain("写邮件草稿");
  textarea.focus();
  type(textarea, "@");
  expect(document.activeElement).toBe(textarea);
  expect(host.textContent).toContain("邮件");
  expect(host.textContent).toContain("引用只读邮件");
  type(textarea, "@邮");
  expect(textarea.value).toBe("@邮");
  type(textarea, "@邮件");
  await act(async () => {});
  expect(pick).toHaveBeenCalledOnce();
  expect(textarea.value).not.toContain("@邮件");
});

it("opens the mail mention list from the composer @ toolbar button", async () => {
  const pick = vi.fn();
  await act(async () =>
    root.render(
      <DeskContext.Provider
        value={{
          uid: "self",
          spaceId: "home",
          rpc: {} as never,
          open: () => {},
          card: {
            mode: "private",
            botId: "bot-1",
            name: "主 Bot",
            spaceId: "home",
            serviceSpaceId: null,
            assignmentId: null,
            teamId: null,
            label: "私人 Bot",
            leader: true,
            color: "#000",
            avatarSet: "organic",
            shape: null,
            avatarUrl: null,
            lastVisibleActivityAt: null,
            preview: "",
            unread: 0,
          },
        }}
      >
        <Composer
          {...({
            artifactTarget: { botId: "bot-1" },
            activeName: "主 Bot",
            running: false,
            pendingAttachments: [],
            attachmentNotice: null,
            sendError: null,
            onOpenModels: () => {},
            onOpenConnections: () => {},
            runError: null,
            runErrorId: null,
            onRunErrorPresented: () => {},
            onDismissError: () => {},
            sending: false,
            fileInputRef: createRef(),
            onAttachmentPick: () => true,
            onRemoveAttachment: () => {},
            onSend: async () => true,
            onStop: async () => {},
            draftKey: "bot:bot-1",
            enterToSend: true,
            mentionTargets: [mailMentionTarget()],
            onMailMention: pick,
          } satisfies ComponentProps<typeof Composer>)}
        />
      </DeskContext.Provider>,
    ),
  );
  await vi.waitFor(() => {
    expect(host.querySelector('[aria-label="提及同事、Bot 或文件"]')).toBeTruthy();
  });
  const toolbar = host.querySelector<HTMLButtonElement>('[aria-label="提及同事、Bot 或文件"]')!;
  await act(async () => toolbar.click());
  await vi.waitFor(() => {
    expect(host.textContent).toContain("邮件");
    expect(host.textContent).toContain("引用只读邮件");
  });
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("邮件"))!
      .click(),
  );
  expect(pick).toHaveBeenCalledOnce();
});

it("keeps @ typing in a group composer and opens the mail picker from 邮件", async () => {
  const pick = vi.fn();
  await act(async () =>
    root.render(
      <Composer
        {...({
          artifactTarget: { botId: "group-1" },
          activeName: "项目群",
          running: false,
          pendingAttachments: [],
          attachmentNotice: null,
          sendError: null,
          onOpenModels: () => {},
          onOpenConnections: () => {},
          runError: null,
          runErrorId: null,
          onRunErrorPresented: () => {},
          onDismissError: () => {},
          sending: false,
          fileInputRef: createRef(),
          onAttachmentPick: () => true,
          onRemoveAttachment: () => {},
          onSend: async () => true,
          onStop: async () => {},
          draftKey: "bot:group-1",
          enterToSend: true,
          mentionTargets: [mailMentionTarget()],
          onMailMention: pick,
        } satisfies ComponentProps<typeof Composer>)}
      />,
    ),
  );
  const textarea = host.querySelector("textarea")!;
  textarea.focus();
  type(textarea, "@");
  expect(document.activeElement).toBe(textarea);
  expect(textarea.value).toBe("@");
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("邮件"))!
      .click(),
  );
  await act(async () => {});
  expect(pick).toHaveBeenCalledOnce();
  expect(textarea.value).not.toContain("@");
});
