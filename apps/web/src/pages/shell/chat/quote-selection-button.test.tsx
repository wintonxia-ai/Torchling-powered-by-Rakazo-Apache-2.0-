// @vitest-environment jsdom
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuoteSelectionOverlay } from "./quote-selection-button";

function selectInElement(element: Element, needle: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent?.includes(needle)) node = walker.nextNode();
  if (!node) throw new Error(`Text not found: ${needle}`);
  const range = document.createRange();
  const start = node.textContent!.indexOf(needle);
  range.setStart(node, start);
  range.setEnd(node, start + needle.length);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
}

describe("QuoteSelectionOverlay", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Range.prototype.getBoundingClientRect = () =>
      ({ top: 120, bottom: 140, left: 200, width: 80 }) as DOMRect;
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mount(onQuote: (q: { messageId: string; text: string }) => void, enabled = true) {
    function Harness() {
      const containerRef = useRef<HTMLDivElement>(null);
      return (
        <div>
          <div ref={containerRef} data-testid="messages">
            <div data-quote-message-id="turn-1:answer">
              <p>这是一段很长的回复内容，包含关键结论和风险提示。</p>
            </div>
            <div data-quote-message-id="turn-2:answer">
              <p>{"<img src=x onerror=alert(1)> 安全纯文本\u200B\u202E"}</p>
            </div>
            <div data-testid="non-quotable">
              <p>非消息区域文本</p>
            </div>
          </div>
          <textarea data-testid="composer" defaultValue="输入框草稿" />
          <QuoteSelectionOverlay containerRef={containerRef} enabled={enabled} onQuote={onQuote} />
        </div>
      );
    }
    act(() => root.render(<Harness />));
  }

  it("shows 添加到聊天 pill on valid selection and passes plain text on click", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const onQuote = vi.fn();
    mount(onQuote);

    expect(document.querySelector('[data-testid="quote-selection"]')).toBeNull();
    selectInElement(
      host.querySelector('[data-quote-message-id="turn-1:answer"]')!,
      "关键结论和风险提示",
    );

    const pill = document.querySelector<HTMLButtonElement>('[data-testid="quote-selection"]')!;
    expect(pill).toBeTruthy();
    expect(pill.textContent).toContain("添加到聊天");
    expect(pill.textContent).toContain("Ctrl+L");

    act(() => pill.click());
    expect(onQuote).toHaveBeenCalledExactlyOnceWith({
      messageId: "turn-1:answer",
      text: "关键结论和风险提示",
    });
    expect(document.querySelector('[data-testid="quote-selection"]')).toBeNull();
  });

  it("triggers quote and calls preventDefault on Ctrl+L ONLY when a valid message selection exists", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const onQuote = vi.fn();
    mount(onQuote);

    const dispatchCtrlL = () => {
      const event = new KeyboardEvent("keydown", {
        key: "l",
        ctrlKey: true,
        cancelable: true,
      });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    };

    // No selection: MUST NOT intercept browser Ctrl+L address bar shortcut.
    expect(dispatchCtrlL().defaultPrevented).toBe(false);
    expect(onQuote).not.toHaveBeenCalled();

    // Selection outside [data-quote-message-id]: MUST NOT show pill or intercept Ctrl+L.
    selectInElement(host.querySelector('[data-testid="non-quotable"]')!, "非消息区域文本");
    expect(document.querySelector('[data-testid="quote-selection"]')).toBeNull();
    expect(dispatchCtrlL().defaultPrevented).toBe(false);
    expect(onQuote).not.toHaveBeenCalled();

    // Valid message selection: Ctrl+L intercepts and quotes plain text (control chars stripped, 0 XSS).
    selectInElement(
      host.querySelector('[data-quote-message-id="turn-2:answer"]')!,
      "<img src=x onerror=alert(1)> 安全纯文本\u200B\u202E",
    );
    expect(dispatchCtrlL().defaultPrevented).toBe(true);
    expect(onQuote).toHaveBeenCalledExactlyOnceWith({
      messageId: "turn-2:answer",
      text: "<img src=x onerror=alert(1)> 安全纯文本",
    });
    // Ensure no injected img element exists in the document.
    expect(document.querySelector("img")).toBeNull();

    // After quoting cleared selection, Ctrl+L passes through again.
    expect(dispatchCtrlL().defaultPrevented).toBe(false);
  });

  it("shows ⌘L on macOS and never intercepts Ctrl+L while focus is inside an editable textarea", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const onQuote = vi.fn();
    mount(onQuote);

    selectInElement(host.querySelector('[data-quote-message-id="turn-1:answer"]')!, "关键结论");
    const pill = document.querySelector<HTMLButtonElement>('[data-testid="quote-selection"]')!;
    expect(pill.textContent).toContain("⌘L");

    const textarea = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
    textarea.focus();
    const whileEditing = new KeyboardEvent("keydown", {
      key: "l",
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(whileEditing);
    });
    expect(whileEditing.defaultPrevented).toBe(false);
    expect(onQuote).not.toHaveBeenCalled();

    // Blur textarea, select message text again, and press Cmd+L -> triggers quote.
    textarea.blur();
    selectInElement(host.querySelector('[data-quote-message-id="turn-1:answer"]')!, "关键结论");
    const cmdL = new KeyboardEvent("keydown", {
      key: "l",
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(cmdL);
    });
    expect(cmdL.defaultPrevented).toBe(true);
    expect(onQuote).toHaveBeenCalledExactlyOnceWith({
      messageId: "turn-1:answer",
      text: "关键结论",
    });
  });
});
