import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  attachDesktopIme,
  codePointToKeysym,
  DESKTOP_IME_COMMIT_ACK_MESSAGE,
  DESKTOP_IME_COMMIT_MESSAGE,
  DESKTOP_IME_STATE_MESSAGE,
  DESKTOP_IME_TOGGLE_MESSAGE,
  encodeTextToKeysyms,
  isDesktopImeShortcut,
  isTrustedImeOrigin,
  resolveTrustedImeOrigin,
  sendUnicodeText,
  UNICODE_KEYSYM_OFFSET,
  XK_RETURN,
  XK_TAB,
} from "../../computer/desktop-ime.js";
import { COMPUTER_IMAGE_CONTEXT_FILES } from "./computer-spec.js";

function createFakeDom() {
  class FakeElement {
    id = "";
    type = "";
    textContent = "";
    value = "";
    hidden = false;
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    children: FakeElement[] = [];
    parent: FakeElement | null = null;
    listeners = new Map<string, Set<(event: Record<string, unknown>) => void>>();
    classes = new Set<string>();
    classList = {
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !this.classes.has(name);
        if (next) this.classes.add(name);
        else this.classes.delete(name);
        return next;
      },
      contains: (name: string) => this.classes.has(name),
    };
    focus = vi.fn();
    blur = vi.fn();

    constructor(public tagName: string) {}

    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }

    getAttribute(name: string) {
      return this.attributes.get(name) ?? null;
    }

    append(...nodes: FakeElement[]) {
      for (const node of nodes) {
        node.parent = this;
        this.children.push(node);
      }
    }

    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = null;
    }

    addEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    removeEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
      this.listeners.get(type)?.delete(listener);
    }

    dispatch(type: string, event: Record<string, unknown> = {}) {
      for (const listener of this.listeners.get(type) ?? []) {
        listener(event);
      }
    }

    findById(id: string): FakeElement | null {
      if (this.id === id) return this;
      for (const child of this.children) {
        const found = child.findById(id);
        if (found) return found;
      }
      return null;
    }
  }

  const body = new FakeElement("body");
  const windowListeners = new Map<string, Set<(event: Record<string, unknown>) => void>>();
  const parentPostMessage = vi.fn();
  const parentWindow = { postMessage: parentPostMessage };
  const windowTarget = {
    location: { origin: "https://torchling.example" },
    parent: parentWindow,
    addEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
      windowListeners.get(type)?.delete(listener);
    },
    dispatch(type: string, event: Record<string, unknown> = {}) {
      for (const listener of windowListeners.get(type) ?? []) {
        listener(event);
      }
    },
  };
  const documentTarget = {
    body,
    defaultView: windowTarget,
    createElement: (tag: string) => new FakeElement(tag),
  };
  return { body, documentTarget, windowTarget, parentWindow, parentPostMessage };
}

describe("desktop noVNC IME Unicode keysym encoding", () => {
  it("encodes ASCII, Chinese hanzi, punctuation, whitespace, and astral Emoji safely", () => {
    expect(codePointToKeysym("A".codePointAt(0)!)).toBe(0x41);
    expect(codePointToKeysym(" ".codePointAt(0)!)).toBe(0x20);
    expect(codePointToKeysym("中".codePointAt(0)!)).toBe(UNICODE_KEYSYM_OFFSET | 0x4e2d);
    expect(codePointToKeysym("，".codePointAt(0)!)).toBe(UNICODE_KEYSYM_OFFSET | 0xff0c);
    expect(codePointToKeysym("😀".codePointAt(0)!)).toBe(UNICODE_KEYSYM_OFFSET | 0x1f600);
    expect(codePointToKeysym(0x0a)).toBe(XK_RETURN);
    expect(codePointToKeysym(0x09)).toBe(XK_TAB);

    // Reject lone surrogates, control chars, and out-of-range values.
    expect(codePointToKeysym(0xd800)).toBeNull();
    expect(codePointToKeysym(0xdfff)).toBeNull();
    expect(codePointToKeysym(0x00)).toBeNull();
    expect(codePointToKeysym(0x7f)).toBeNull();
    expect(codePointToKeysym(0x110000)).toBeNull();
    expect(codePointToKeysym(-1)).toBeNull();
  });

  it("normalizes CRLF and keeps surrogate pairs intact when encoding text", () => {
    const entries = encodeTextToKeysyms("你好, AI😀\r\n下一行");
    expect(entries.map((entry) => entry.keysym)).toEqual([
      UNICODE_KEYSYM_OFFSET | 0x4f60,
      UNICODE_KEYSYM_OFFSET | 0x597d,
      0x2c,
      0x20,
      0x41,
      0x49,
      UNICODE_KEYSYM_OFFSET | 0x1f600,
      XK_RETURN,
      UNICODE_KEYSYM_OFFSET | 0x4e0b,
      UNICODE_KEYSYM_OFFSET | 0x4e00,
      UNICODE_KEYSYM_OFFSET | 0x884c,
    ]);
    // Lone surrogate embedded in string is safely skipped without throwing.
    expect(encodeTextToKeysyms(`a\ud800b`).map((entry) => entry.keysym)).toEqual([0x61, 0x62]);
  });

  it("dispatches Unicode key down/up pairs over connected RFB and ignores view-only/disconnected", () => {
    const calls: Array<[number, string | undefined, boolean | undefined]> = [];
    const rfb = {
      viewOnly: false,
      _rfbConnectionState: "connected",
      sendKey: (keysym: number, code?: string, down?: boolean) => {
        calls.push([keysym, code, down]);
      },
    };
    expect(sendUnicodeText(rfb, "炬灵😀")).toBe(3);
    // Modifier releases precede the 3 character down+up pairs.
    expect(calls.slice(-6)).toEqual([
      [UNICODE_KEYSYM_OFFSET | 0x70ac, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x70ac, undefined, false],
      [UNICODE_KEYSYM_OFFSET | 0x7075, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x7075, undefined, false],
      [UNICODE_KEYSYM_OFFSET | 0x1f600, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x1f600, undefined, false],
    ]);

    expect(sendUnicodeText({ ...rfb, viewOnly: true }, "中文")).toBe(0);
    expect(sendUnicodeText({ ...rfb, _rfbConnectionState: "disconnected" }, "中文")).toBe(0);
    expect(sendUnicodeText(rfb, "")).toBe(0);
  });
});

describe("desktop noVNC IME UI and event isolation", () => {
  it("toggles on Alt+I, respects IME composition, sends on Enter, and never interferes with regular keys", () => {
    const { body, documentTarget, windowTarget } = createFakeDom();
    const sentKeys: Array<[number, string | undefined, boolean | undefined]> = [];
    const rfb = {
      viewOnly: false,
      _rfbConnectionState: "connected",
      focus: vi.fn(),
      sendKey: (keysym: number, code?: string, down?: boolean) => {
        sentKeys.push([keysym, code, down]);
      },
    };

    const detach = attachDesktopIme(rfb, {
      mount: body as unknown as HTMLElement,
      documentTarget: documentTarget as unknown as Document,
      windowTarget: windowTarget as unknown as Window,
    });

    const panel = body.findById("desktop-ime-panel")!;
    const input = body.findById("desktop-ime-input")!;
    expect(panel.hidden).toBe(true);

    // Regular shortcuts are NOT intercepted.
    expect(isDesktopImeShortcut({ altKey: true, code: "KeyI" })).toBe(true);
    expect(isDesktopImeShortcut({ ctrlKey: true, code: "KeyI" })).toBe(false);
    const regularStop = vi.fn();
    windowTarget.dispatch("keydown", {
      key: "a",
      code: "KeyA",
      altKey: false,
      stopPropagation: regularStop,
    });
    expect(regularStop).not.toHaveBeenCalled();
    expect(panel.hidden).toBe(true);

    // Alt+I opens and focuses the IME input bar.
    const prevent = vi.fn();
    const stop = vi.fn();
    windowTarget.dispatch("keydown", {
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      code: "KeyI",
      key: "i",
      preventDefault: prevent,
      stopPropagation: stop,
    });
    expect(prevent).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(panel.hidden).toBe(false);
    expect(input.focus).toHaveBeenCalledOnce();

    // Enter during IME composition must NOT send premature raw text.
    input.value = "nihao";
    input.dispatch("compositionstart");
    input.dispatch("keydown", { key: "Enter", isComposing: true, stopPropagation: vi.fn() });
    expect(sentKeys).toHaveLength(0);
    expect(input.value).toBe("nihao");

    // Enter after compositionend dispatches Unicode keysyms and clears the field.
    input.value = "你好世界";
    input.dispatch("compositionend");
    const enterPrevent = vi.fn();
    input.dispatch("keydown", {
      key: "Enter",
      isComposing: false,
      preventDefault: enterPrevent,
      stopPropagation: vi.fn(),
    });
    expect(enterPrevent).toHaveBeenCalledOnce();
    expect(input.value).toBe("");
    expect(sentKeys.slice(-8)).toEqual([
      [UNICODE_KEYSYM_OFFSET | 0x4f60, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x4f60, undefined, false],
      [UNICODE_KEYSYM_OFFSET | 0x597d, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x597d, undefined, false],
      [UNICODE_KEYSYM_OFFSET | 0x4e16, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x4e16, undefined, false],
      [UNICODE_KEYSYM_OFFSET | 0x754c, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x754c, undefined, false],
    ]);

    // Escape closes the bar and restores focus to the RFB canvas.
    input.dispatch("keydown", {
      key: "Escape",
      isComposing: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    expect(panel.hidden).toBe(true);
    expect(rfb.focus).toHaveBeenCalledOnce();

    detach();
    expect(body.findById("desktop-ime")).toBeNull();
  });

  it("ships desktop-ime.js with zero innerHTML usage in image files and build context", () => {
    const computerRoot = path.resolve(import.meta.dirname, "../../computer");
    const imeSource = readFileSync(path.join(computerRoot, "desktop-ime.js"), "utf8");
    const embed = readFileSync(path.join(computerRoot, "embed.html"), "utf8");
    const dockerfile = readFileSync(path.join(computerRoot, "Dockerfile"), "utf8");
    const dockerfileI18n = readFileSync(path.join(computerRoot, "Dockerfile.i18n"), "utf8");

    expect(imeSource).not.toContain("innerHTML");
    expect(imeSource).not.toContain("outerHTML");
    expect(imeSource).not.toContain("insertAdjacentHTML");
    expect(embed).toContain("desktop-ime.js");
    expect(embed).toContain("attachDesktopIme");
    expect(dockerfile).toContain("desktop-ime.js");
    expect(dockerfileI18n).toContain("desktop-ime.js");
    expect(COMPUTER_IMAGE_CONTEXT_FILES).toContain("desktop-ime.js");
    expect(embed).toContain('name="viewport"');
    expect(embed).toContain("max-width: calc(100vw - 24px)");
  });

  it("pins toggle & input panel inside position:fixed safe viewport and enforces strict same-origin postMessage sync", () => {
    expect(isTrustedImeOrigin("https://torchling.example", "https://torchling.example")).toBe(true);
    expect(isTrustedImeOrigin("https://evil.example", "https://torchling.example")).toBe(false);
    expect(isTrustedImeOrigin("null", "https://torchling.example")).toBe(false);
    expect(isTrustedImeOrigin("*", "https://torchling.example")).toBe(false);
    expect(isTrustedImeOrigin("https://torchling.example", "null")).toBe(false);

    const { body, documentTarget, windowTarget, parentWindow, parentPostMessage } = createFakeDom();
    const rfb = {
      viewOnly: false,
      _rfbConnectionState: "connected",
      focus: vi.fn(),
      sendKey: vi.fn(),
    };

    const detach = attachDesktopIme(rfb, {
      mount: body as unknown as HTMLElement,
      documentTarget: documentTarget as unknown as Document,
      windowTarget: windowTarget as unknown as Window,
    });

    const root = body.findById("desktop-ime")!;
    const panel = body.findById("desktop-ime-panel")!;
    const input = body.findById("desktop-ime-input")!;

    // Both root container and panel enforce safe-viewport fixed positioning.
    expect(root.getAttribute("data-safe-viewport")).toBe("true");
    expect(root.style.position).toBe("fixed");
    expect(root.style.maxWidth).toBe("calc(100vw - 24px)");
    expect(panel.getAttribute("data-safe-viewport")).toBe("true");
    expect(panel.style.position).toBe("fixed");
    expect(panel.style.maxWidth).toBe("calc(100vw - 24px)");

    // Reject untrusted origins, opaque "null" origin, wrong source, or arbitrary payloads.
    windowTarget.dispatch("message", {
      origin: "https://evil.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE, open: true },
    });
    windowTarget.dispatch("message", {
      origin: "null",
      source: parentWindow,
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE, open: true },
    });
    windowTarget.dispatch("message", {
      origin: "https://torchling.example",
      source: {},
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE, open: true },
    });
    windowTarget.dispatch("message", {
      origin: "https://torchling.example",
      source: parentWindow,
      data: "alert(1)",
    });
    windowTarget.dispatch("message", {
      origin: "https://torchling.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE, open: true, malicious: "x" },
    });
    expect(panel.hidden).toBe(true);
    expect(parentPostMessage).not.toHaveBeenCalled();

    // Accept strict same-origin parent toggle message and echo state back to parent origin.
    windowTarget.dispatch("message", {
      origin: "https://torchling.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE },
    });
    expect(panel.hidden).toBe(false);
    expect(input.focus).toHaveBeenCalledOnce();
    expect(parentPostMessage).toHaveBeenLastCalledWith(
      { type: DESKTOP_IME_STATE_MESSAGE, open: true },
      "https://torchling.example",
    );

    // Explicit close message closes panel and echoes open: false.
    windowTarget.dispatch("message", {
      origin: "https://torchling.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE, open: false },
    });
    expect(panel.hidden).toBe(true);
    expect(parentPostMessage).toHaveBeenLastCalledWith(
      { type: DESKTOP_IME_STATE_MESSAGE, open: false },
      "https://torchling.example",
    );

    detach();
    // Detached listener must ignore subsequent messages.
    parentPostMessage.mockClear();
    windowTarget.dispatch("message", {
      origin: "https://torchling.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_TOGGLE_MESSAGE, open: true },
    });
    expect(parentPostMessage).not.toHaveBeenCalled();
  });

  it("recovers trusted host origin from location.href inside opaque sandboxed iframes and handles commit messages", () => {
    expect(
      resolveTrustedImeOrigin({
        location: {
          origin: "null",
          href: "https://daqing.torchling.example/novnc/session/control/t/embed.html",
        },
      }),
    ).toBe("https://daqing.torchling.example");
    expect(
      resolveTrustedImeOrigin({
        location: { origin: "null", href: "about:blank" },
      }),
    ).toBeNull();

    const { body, documentTarget, windowTarget, parentWindow, parentPostMessage } = createFakeDom();
    // Simulate opaque sandbox iframe: location.origin === "null", location.href carries proxied URL.
    Object.assign(windowTarget.location, {
      origin: "null",
      href: "https://daqing.torchling.example/novnc/session/control/t/embed.html?view_only=false",
    });
    const sentKeys: Array<[number, string | undefined, boolean | undefined]> = [];
    const rfb = {
      viewOnly: false,
      _rfbConnectionState: "connected",
      focus: vi.fn(),
      sendKey: (keysym: number, code?: string, down?: boolean) => {
        sentKeys.push([keysym, code, down]);
      },
    };

    const detach = attachDesktopIme(rfb, {
      mount: body as unknown as HTMLElement,
      documentTarget: documentTarget as unknown as Document,
      windowTarget: windowTarget as unknown as Window,
      showOverlay: false,
    });

    // showOverlay: false mounts no duplicate corner widget, yet wires the commit bridge.
    expect(body.findById("desktop-ime")).toBeNull();

    // Untrusted origin, opaque "null" sender, wrong source, or extra fields MUST be rejected.
    windowTarget.dispatch("message", {
      origin: "https://evil.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_COMMIT_MESSAGE, text: "恶意", requestId: "r-evil" },
    });
    windowTarget.dispatch("message", {
      origin: "null",
      source: parentWindow,
      data: { type: DESKTOP_IME_COMMIT_MESSAGE, text: "空源", requestId: "r-null" },
    });
    windowTarget.dispatch("message", {
      origin: "https://daqing.torchling.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_COMMIT_MESSAGE, text: "注入", extra: true },
    });
    expect(sentKeys).toHaveLength(0);
    expect(parentPostMessage).not.toHaveBeenCalled();

    // Trusted parent commit message dispatches RFB Unicode keysyms and echoes ack to concrete origin.
    windowTarget.dispatch("message", {
      origin: "https://daqing.torchling.example",
      source: parentWindow,
      data: { type: DESKTOP_IME_COMMIT_MESSAGE, text: "中文", requestId: "ime-1" },
    });
    expect(sentKeys.slice(-4)).toEqual([
      [UNICODE_KEYSYM_OFFSET | 0x4e2d, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x4e2d, undefined, false],
      [UNICODE_KEYSYM_OFFSET | 0x6587, undefined, true],
      [UNICODE_KEYSYM_OFFSET | 0x6587, undefined, false],
    ]);
    expect(parentPostMessage).toHaveBeenLastCalledWith(
      {
        type: DESKTOP_IME_COMMIT_ACK_MESSAGE,
        ok: true,
        count: 2,
        requestId: "ime-1",
      },
      "https://daqing.torchling.example",
    );

    detach();
  });
});
