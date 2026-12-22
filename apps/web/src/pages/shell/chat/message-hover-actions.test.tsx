// @vitest-environment jsdom

import type { MessageReaction, ThreadMessage } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { LiveSlots } from "../../../stage-a/live/slots";
import { DebugAction } from "../../../stage-a/schedule/DebugAction";
import { MessageHoverActions } from "./message-hover-actions";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce(
        (text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`,
        "",
      ),
  }),
}));

const message: ThreadMessage = {
  id: "m1",
  threadId: "thread",
  seq: 2,
  role: "bot",
  createdAt: new Date().toISOString(),
  blocks: [{ kind: "text", text: "Answer text" }],
};

let root: Root;
let container: HTMLDivElement;

async function click(element: HTMLElement | null | undefined) {
  if (!element) throw new Error("Missing element");
  await act(async () => element.click());
}

function menuItem(label: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (entry) => entry.textContent === label,
  );
}

/** The jsdom of this file has no Clipboard API, like a plain-HTTP LAN origin. */
function stubExecCommand(capture: (active: Element | null) => boolean) {
  document.execCommand = vi.fn(() => capture(document.querySelector("textarea")));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <MessageHoverActions
        message={message}
        side="start"
        onReply={vi.fn()}
        onMarkUnread={vi.fn()}
        onReact={vi.fn<(message: ThreadMessage, reaction: MessageReaction) => Promise<void>>()}
      />,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(document, "execCommand");
});

it.each([
  ["/w/messages?group=g&spaceId=shared", true],
  ["/w/messages?group=g&spaceId=wrong", false],
  ["/w/messages?person=a", false],
  ["/w/workbench", false],
  ["/app/g/g", true],
] as const)(
  "ADM-10 limits conversion to an identified collaboration conversation %s",
  async (url, shown) => {
    vi.stubEnv("VITE_TORCHLING_V3", "1");
    history.replaceState({}, "", url);
    try {
      act(() =>
        root.render(
          <SpaceRpcProvider spaceId="shared">
            <MessageHoverActions
              message={message}
              side="start"
              onReply={vi.fn()}
              onMarkUnread={vi.fn()}
              onReact={vi.fn()}
            />
          </SpaceRpcProvider>,
        ),
      );
      await click(document.querySelector('button[aria-label="More"]'));
      expect(Boolean(menuItem("转为任务"))).toBe(shown);
    } finally {
      history.replaceState({}, "", "/");
    }
  },
);
it("reports a copied message separately and keeps the same More button usable", async () => {
  let copiedText = "";
  stubExecCommand((active) => {
    copiedText = active instanceof HTMLTextAreaElement ? active.value : "";
    return true;
  });
  expect(navigator.clipboard).toBeUndefined();

  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  const status = container.querySelector('[role="status"]');
  await click(trigger);
  await click(menuItem("Copy"));

  expect(copiedText).toBe("Answer text");
  expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  expect(trigger?.getAttribute("aria-label")).toBe("More");
  expect(trigger?.querySelector(".lucide-check")).not.toBeNull();
  expect(container.querySelector('[role="status"]')).toBe(status);
  expect(status?.textContent).toBe("Copied");
  expect(trigger?.contains(status)).toBe(false);

  await click(trigger);
  expect(trigger?.getAttribute("aria-expanded")).toBe("true");
  expect(menuItem("Copy")).toBeDefined();
});

it("offers the message for manual copying when copying fails", async () => {
  stubExecCommand(() => false);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  await click(menuItem("Copy"));
  const field = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
  expect(field?.value).toBe("Answer text");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("");
  await vi.waitFor(() => expect(document.activeElement).toBe(field));
});

it("offers the text from the click when the message changes before the failure", async () => {
  let fail: () => void = () => undefined;
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: () =>
        new Promise<void>((_, reject) => {
          fail = () => reject();
        }),
    },
    configurable: true,
  });
  stubExecCommand(() => false);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  await click(menuItem("Copy"));

  const changed: ThreadMessage = { ...message, blocks: [{ kind: "text", text: "Changed text" }] };
  act(() =>
    root.render(
      <MessageHoverActions
        message={changed}
        side="start"
        onReply={vi.fn()}
        onMarkUnread={vi.fn()}
        onReact={vi.fn<(message: ThreadMessage, reaction: MessageReaction) => Promise<void>>()}
      />,
    ),
  );
  await act(async () => fail());

  const field = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
  expect(field?.value).toBe("Answer text");
  Reflect.deleteProperty(navigator, "clipboard");
});

it("drops the copied confirmation when the message changes before it ends", async () => {
  stubExecCommand(() => true);
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  const status = container.querySelector('[role="status"]');
  await click(trigger);
  await click(menuItem("Copy"));
  expect(status?.textContent).toBe("Copied");

  const changed: ThreadMessage = { ...message, blocks: [{ kind: "text", text: "Changed text" }] };
  act(() =>
    root.render(
      <MessageHoverActions
        message={changed}
        side="start"
        onReply={vi.fn()}
        onMarkUnread={vi.fn()}
        onReact={vi.fn<(message: ThreadMessage, reaction: MessageReaction) => Promise<void>>()}
      />,
    ),
  );

  expect(trigger?.getAttribute("aria-label")).toBe("More");
  expect(trigger?.querySelector(".lucide-check")).toBeNull();
  expect(container.querySelector('[role="status"]')).toBe(status);
  expect(status?.textContent).toBe("");
});

it("names the action group after the message so each message's buttons are told apart", () => {
  const group = container.querySelector('[role="group"]');
  expect(group?.getAttribute("aria-label")).toMatch(/^Message actions, \S/);
  expect(group?.querySelector('button[aria-label="Reply"]')).not.toBeNull();

  const other = document.createElement("div");
  document.body.appendChild(other);
  const otherRoot = createRoot(other);
  act(() =>
    otherRoot.render(
      <MessageHoverActions
        message={{ ...message, id: "m2", createdAt: "2020-01-02T15:04:00.000Z" }}
        side="start"
        speakerName="Ada"
        onReply={vi.fn()}
        onMarkUnread={vi.fn()}
        onReact={vi.fn<(message: ThreadMessage, reaction: MessageReaction) => Promise<void>>()}
      />,
    ),
  );
  const otherLabel = other.querySelector('[role="group"]')?.getAttribute("aria-label");
  expect(otherLabel).toContain("Ada");
  expect(otherLabel).not.toBe(group?.getAttribute("aria-label"));
  act(() => otherRoot.unmount());
  other.remove();
});

it.each([undefined, "Ada"])("omits a missing time from the action label for %s", (speakerName) => {
  act(() =>
    root.render(
      <MessageHoverActions
        message={{ ...message, createdAt: "invalid" }}
        side="start"
        speakerName={speakerName}
        onReply={vi.fn()}
        onMarkUnread={vi.fn()}
        onReact={vi.fn<(message: ThreadMessage, reaction: MessageReaction) => Promise<void>>()}
      />,
    ),
  );
  expect(container.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe(
    speakerName ? "Message actions, Ada" : "Message actions",
  );
});

it("closes More before showing a reply snapshot and returns focus on Escape", async () => {
  const request = vi.fn(async () => Response.json([]));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  await act(async () =>
    root.render(
      <LiveSlots.Provider
        value={{
          DebugAction,
          debug: (replyId) => ({ action: "positionDebug", replyId, turnId: "turn" }),
        }}
      >
        <MessageHoverActions
          message={message}
          side="end"
          onReply={vi.fn()}
          onMarkUnread={vi.fn()}
          onReact={vi.fn()}
        />
      </LiveSlots.Provider>,
    ),
  );
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
  await click(trigger);
  await click(menuItem("查看本轮调试快照"));
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(request).toHaveBeenCalledWith(
    expect.stringContaining("/turns/turn/inferences?entry=bubble&replyId=m1"),
    expect.anything(),
  );
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await vi.waitFor(() => {
    expect(document.querySelector('[role="dialog"],[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
