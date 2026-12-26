// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { ComponentProps, ReactNode } from "react";
import { act, createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Composer } from "../../pages/shell/composer/composer";
import { MailContext } from "../MailKeepAlive";
import { MAIL_MENTION_ID, MailReference, mailMentionTarget } from "./MailReference";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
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
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function type(textarea: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea,
      value,
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("opens the mail picker from @邮件, clears the trigger and mounts the refId chip", async () => {
  const pick = vi.fn(async (_thread: string) => {});
  function Harness() {
    const [reference, setReference] = useState<{ thread: string; refId: string }>();
    return (
      <MailContext.Provider
        value={{
          space: "home",
          canUseInSpace: (spaceId) => spaceId === "home",
          pick: async (thread) => {
            await pick(thread);
            setReference({ thread, refId: "11111111-1111-4111-8111-111111111111" });
          },
          draft: () => {},
          reference,
          clear: () => setReference(undefined),
        }}
      >
        <MailReference thread="thread-1" space="home" />
        <Composer
          {...({
            artifactTarget: { botId: "bot-1" },
            activeName: "Ada",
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
            draftKey: "bot:mail-mention",
            enterToSend: true,
            mentionTargets: [mailMentionTarget()],
            onMailMention: () => {
              void pick("thread-1").then(() =>
                setReference({
                  thread: "thread-1",
                  refId: "11111111-1111-4111-8111-111111111111",
                }),
              );
            },
          } satisfies ComponentProps<typeof Composer>)}
        />
      </MailContext.Provider>
    );
  }
  await act(async () => root.render(<Harness />));
  const textarea = host.querySelector("textarea")!;
  expect(host.textContent).not.toContain("@邮件");
  expect(host.textContent).not.toContain("写邮件草稿");
  expect([...host.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("@邮件");
  type(textarea, "@");
  expect(host.textContent).toContain("邮件");
  type(textarea, "@邮件");
  await act(async () => {});
  expect(pick).toHaveBeenCalledWith("thread-1");
  expect(textarea.value).not.toContain("@邮件");
  expect(host.querySelector("[data-mail-ref]")?.getAttribute("data-mail-ref")).toBe(
    "11111111-1111-4111-8111-111111111111",
  );
  expect(host.textContent).toContain("外部邮件");
  expect(host.textContent).toContain("仅供阅读");
  expect(host.textContent).toContain("移除邮件引用");
  expect(MAIL_MENTION_ID).toBe("torchling-mail-reference");
  await act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === "移除邮件引用")!.click();
  });
  expect(host.querySelector("[data-mail-ref]")).toBeNull();
  expect(host.textContent).not.toContain("移除邮件引用");
});

it("hides the mail chip and blocks personal references in a shared enterprise space", async () => {
  await act(async () =>
    root.render(
      <MailContext.Provider
        value={{
          space: "home",
          canUseInSpace: (spaceId) => spaceId === "home",
          pick: async () => {},
          draft: () => {},
          reference: { thread: "thread-1", refId: "11111111-1111-4111-8111-111111111111" },
          clear: () => {},
        }}
      >
        <MailReference thread="thread-1" space="shared-bot" />
        <Composer
          {...({
            artifactTarget: { botId: "bot-1" },
            activeName: "公共服务",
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
            draftKey: "bot:shared-mail",
            enterToSend: true,
            mentionTargets: [],
          } satisfies ComponentProps<typeof Composer>)}
        />
      </MailContext.Provider>,
    ),
  );
  expect(host.querySelector("[data-mail-ref]")).toBeNull();
  expect(host.textContent).not.toContain("外部邮件");
  expect(host.textContent).not.toContain("移除邮件引用");
  const textarea = host.querySelector("textarea")!;
  type(textarea, "@");
  expect(host.textContent).not.toContain("引用只读邮件");
});
