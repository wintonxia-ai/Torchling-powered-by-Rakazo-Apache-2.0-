/**
 * Lightweight desktop IME input bridge for the chrome-less noVNC embed.
 *
 * Desktop browsers running Debian noVNC 1.3 do not forward local OS IME
 * composition text (Sogou / WeChat / system Pinyin) directly from the VNC
 * canvas. This bridge offers a compact collapsible input bar (button or Alt+I)
 * that accepts native IME composition and sends each committed Unicode scalar
 * value over RFB using standard X11 Unicode keysyms (0x01000000 | codePoint).
 */

import { isRfbConnected, releaseModifierKeys } from "./clipboard-bridge.js";

export const UNICODE_KEYSYM_OFFSET = 0x01000000;
export const XK_RETURN = 0xff0d;
export const XK_TAB = 0xff09;
export const DESKTOP_IME_TOGGLE_MESSAGE = "torchling:desktop-ime-toggle";
export const DESKTOP_IME_STATE_MESSAGE = "torchling:desktop-ime-state";
export const DESKTOP_IME_COMMIT_MESSAGE = "torchling:desktop-ime-commit";
export const DESKTOP_IME_COMMIT_ACK_MESSAGE = "torchling:desktop-ime-commit-ack";
const MAX_COMMIT_TEXT_LENGTH = 16_384;
const MAX_REQUEST_ID_LENGTH = 128;

/**
 * Validate that a postMessage origin strictly matches the expected same-origin
 * http(s) origin. Rejects wildcards, opaque "null" origins, and cross-origin senders.
 *
 * @param {unknown} origin
 * @param {unknown} expectedOrigin
 * @returns {boolean}
 */
export function isTrustedImeOrigin(origin, expectedOrigin) {
  if (typeof origin !== "string" || typeof expectedOrigin !== "string") return false;
  if (!origin || !expectedOrigin || origin === "null" || expectedOrigin === "null") return false;
  if (origin === "*" || expectedOrigin === "*") return false;
  if (!/^https?:\/\//i.test(expectedOrigin)) return false;
  return origin === expectedOrigin;
}

/**
 * Resolve the trusted host http(s) origin for postMessage validation.
 * In opaque-origin sandboxed iframes ("allow-scripts allow-pointer-lock" without
 * "allow-same-origin"), window.location.origin can be "null" while location.href
 * still carries the concrete proxied URL. Fails closed (returns null) if no valid
 * http(s) origin can be derived.
 *
 * @param {{ location?: { origin?: unknown, href?: unknown } } | null | undefined} windowTarget
 * @param {unknown} [explicitOrigin]
 * @returns {string | null}
 */
export function resolveTrustedImeOrigin(windowTarget, explicitOrigin) {
  if (isTrustedImeOrigin(explicitOrigin, explicitOrigin)) return explicitOrigin;
  const locOrigin = windowTarget?.location?.origin;
  if (isTrustedImeOrigin(locOrigin, locOrigin)) return locOrigin;
  const href = windowTarget?.location?.href;
  if (typeof href === "string" && href) {
    try {
      const parsed = new URL(href);
      if (isTrustedImeOrigin(parsed.origin, parsed.origin)) return parsed.origin;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Parse a strict allowlist toggle message from the parent modal top bar.
 * Rejects arbitrary strings, unknown types, or unexpected fields.
 *
 * @param {unknown} data
 * @returns {{ type: "torchling:desktop-ime-toggle", open?: boolean } | null}
 */
function parseImeToggleMessage(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (data.type !== DESKTOP_IME_TOGGLE_MESSAGE) return null;
  const keys = Object.keys(data);
  if (!keys.every((key) => key === "type" || key === "open")) return null;
  if ("open" in data && typeof data.open !== "boolean") return null;
  return typeof data.open === "boolean"
    ? { type: DESKTOP_IME_TOGGLE_MESSAGE, open: data.open }
    : { type: DESKTOP_IME_TOGGLE_MESSAGE };
}

/**
 * Parse a strict allowlist text-commit message from the parent modal Chinese IME bar.
 *
 * @param {unknown} data
 * @returns {{ type: "torchling:desktop-ime-commit", text: string, requestId?: string } | null}
 */
function parseImeCommitMessage(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (data.type !== DESKTOP_IME_COMMIT_MESSAGE) return null;
  const keys = Object.keys(data);
  if (!keys.every((key) => key === "type" || key === "text" || key === "requestId")) return null;
  if (
    typeof data.text !== "string" ||
    data.text.length === 0 ||
    data.text.length > MAX_COMMIT_TEXT_LENGTH
  ) {
    return null;
  }
  if (
    "requestId" in data &&
    (typeof data.requestId !== "string" ||
      data.requestId.length === 0 ||
      data.requestId.length > MAX_REQUEST_ID_LENGTH)
  ) {
    return null;
  }
  return typeof data.requestId === "string"
    ? { type: DESKTOP_IME_COMMIT_MESSAGE, text: data.text, requestId: data.requestId }
    : { type: DESKTOP_IME_COMMIT_MESSAGE, text: data.text };
}

/**
 * Convert a Unicode scalar value to an X11/RFB keysym.
 * Returns null for invalid code points, lone UTF-16 surrogates, or unsupported
 * control characters so malformed input is dropped safely.
 *
 * @param {number} codePoint
 * @param {(cp: number) => number | undefined} [lookupKeysym]
 * @returns {number | null}
 */
export function codePointToKeysym(codePoint, lookupKeysym) {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return null;
  // Reject UTF-16 surrogate halves.
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null;
  if (codePoint === 0x0a || codePoint === 0x0d) return XK_RETURN;
  if (codePoint === 0x09) return XK_TAB;
  // Drop remaining C0 control characters and DEL.
  if (codePoint < 0x20 || codePoint === 0x7f) return null;
  // Printable ASCII and Latin-1 map 1:1 to X11 keysyms.
  if (codePoint <= 0x7e || (codePoint >= 0xa0 && codePoint <= 0xff)) return codePoint;
  if (codePoint < 0xa0) return null;
  if (typeof lookupKeysym === "function" && codePoint <= 0xffff) {
    const looked = lookupKeysym(codePoint);
    if (typeof looked === "number" && Number.isInteger(looked) && looked > 0) return looked;
  }
  return (UNICODE_KEYSYM_OFFSET | codePoint) >>> 0;
}

/**
 * Encode a JS string into a sequence of RFB key tap descriptors, iterating by
 * Unicode code point so astral characters (e.g. Emoji) stay intact.
 *
 * @param {string} text
 * @param {{ lookupKeysym?: (cp: number) => number | undefined }} [options]
 * @returns {Array<{ keysym: number, code: string | undefined }>}
 */
export function encodeTextToKeysyms(text, options = {}) {
  if (typeof text !== "string" || !text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const result = [];
  for (const ch of normalized) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const keysym = codePointToKeysym(cp, options.lookupKeysym);
    if (keysym === null) continue;
    const code = keysym === XK_RETURN ? "Enter" : keysym === XK_TAB ? "Tab" : undefined;
    result.push({ keysym, code });
  }
  return result;
}

/**
 * Send Unicode text character-by-character over RFB using Unicode keysyms.
 *
 * @param {{ viewOnly?: boolean, sendKey?: (keysym: number, code?: string, down?: boolean) => void, _rfbConnectionState?: string }} rfb
 * @param {string} text
 * @param {{ lookupKeysym?: (cp: number) => number | undefined }} [options]
 * @returns {number} count of characters dispatched
 */
export function sendUnicodeText(rfb, text, options = {}) {
  if (!rfb || rfb.viewOnly || typeof text !== "string" || !text || !isRfbConnected(rfb)) return 0;
  const sendKey = rfb.sendKey?.bind(rfb);
  if (!sendKey) return 0;
  const entries = encodeTextToKeysyms(text, options);
  if (entries.length === 0) return 0;
  releaseModifierKeys(sendKey);
  for (const { keysym, code } of entries) {
    sendKey(keysym, code, true);
    sendKey(keysym, code, false);
  }
  return entries.length;
}

/** @param {{ altKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, shiftKey?: boolean, code?: string, key?: string } | null | undefined} event */
export function isDesktopImeShortcut(event) {
  if (!event?.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  return event.code === "KeyI" || event.key === "i" || event.key === "I";
}

/** @param {unknown} target */
export function isDesktopImeTarget(target) {
  if (!target || typeof target !== "object") return false;
  if (typeof target.closest === "function") {
    return Boolean(target.closest('[data-desktop-ime="true"]'));
  }
  return false;
}

/**
 * Mount a compact, collapsible desktop Chinese IME input bar in the corner of
 * the noVNC viewport and wire the controlled parent-frame postMessage bridge.
 * All DOM nodes are constructed exclusively with createElement and textContent
 * without raw HTML parsing.
 *
 * @param {{ viewOnly?: boolean, sendKey?: Function, focus?: () => void, _rfbConnectionState?: string }} rfb
 * @param {{ mount?: HTMLElement | null, lookupKeysym?: (cp: number) => number | undefined, documentTarget?: Document, windowTarget?: Window, expectedOrigin?: string, showOverlay?: boolean }} [options]
 * @returns {() => void} detach
 */
export function attachDesktopIme(rfb, options = {}) {
  if (!rfb || rfb.viewOnly) return () => {};
  const documentTarget = options.documentTarget ?? globalThis.document;
  const windowTarget = options.windowTarget ?? documentTarget?.defaultView ?? globalThis;
  const showOverlay = options.showOverlay !== false;
  const mount = options.mount ?? documentTarget?.body;
  if (
    showOverlay &&
    (!documentTarget || !mount || typeof documentTarget.createElement !== "function")
  ) {
    return () => {};
  }
  const expectedOrigin = resolveTrustedImeOrigin(windowTarget, options.expectedOrigin);

  const postToParent = (payload) => {
    const parent = windowTarget?.parent;
    if (!parent || parent === windowTarget || typeof parent.postMessage !== "function") return;
    if (!expectedOrigin || !isTrustedImeOrigin(expectedOrigin, expectedOrigin)) return;
    try {
      parent.postMessage(payload, expectedOrigin);
    } catch {
      // Ignore cross-frame delivery failures.
    }
  };

  if (!showOverlay) {
    const onCommitOnlyMessage = (event) => {
      if (!expectedOrigin || !isTrustedImeOrigin(event?.origin, expectedOrigin)) return;
      const parent = windowTarget?.parent;
      if (parent && parent !== windowTarget && event?.source !== parent) return;
      const commitMsg = parseImeCommitMessage(event?.data);
      if (!commitMsg) return;
      const sent = sendUnicodeText(rfb, commitMsg.text, { lookupKeysym: options.lookupKeysym });
      postToParent({
        type: DESKTOP_IME_COMMIT_ACK_MESSAGE,
        ok: sent > 0,
        count: sent,
        ...(commitMsg.requestId ? { requestId: commitMsg.requestId } : {}),
      });
    };
    windowTarget?.addEventListener?.("message", onCommitOnlyMessage);
    return () => {
      windowTarget?.removeEventListener?.("message", onCommitOnlyMessage);
    };
  }

  const root = documentTarget.createElement("div");
  root.id = "desktop-ime";
  root.setAttribute("data-desktop-ime", "true");
  root.setAttribute("data-safe-viewport", "true");
  if (root.style && typeof root.style === "object") {
    root.style.position = "fixed";
    root.style.top = "12px";
    root.style.right = "12px";
    root.style.maxWidth = "calc(100vw - 24px)";
    root.style.zIndex = "20";
    root.style.boxSizing = "border-box";
  }

  const toggle = documentTarget.createElement("button");
  toggle.id = "desktop-ime-toggle";
  toggle.type = "button";
  toggle.textContent = "中文输入";
  toggle.setAttribute("aria-label", "中文输入");
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("title", "中文输入 (Alt+I)");

  const panel = documentTarget.createElement("div");
  panel.id = "desktop-ime-panel";
  panel.setAttribute("data-safe-viewport", "true");
  panel.hidden = true;
  if (panel.style && typeof panel.style === "object") {
    panel.style.position = "fixed";
    panel.style.top = "48px";
    panel.style.right = "12px";
    panel.style.maxWidth = "calc(100vw - 24px)";
    panel.style.zIndex = "20";
    panel.style.boxSizing = "border-box";
  }

  const input = documentTarget.createElement("input");
  input.id = "desktop-ime-input";
  input.type = "text";
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("spellcheck", "false");
  input.setAttribute("placeholder", "输入中文后按 Enter 发送…");
  input.setAttribute("aria-label", "中文输入内容");

  const sendButton = documentTarget.createElement("button");
  sendButton.id = "desktop-ime-send";
  sendButton.type = "button";
  sendButton.textContent = "发送";

  const closeButton = documentTarget.createElement("button");
  closeButton.id = "desktop-ime-close";
  closeButton.type = "button";
  closeButton.textContent = "×";
  closeButton.setAttribute("aria-label", "关闭中文输入");
  closeButton.setAttribute("title", "关闭 (Esc)");

  panel.append(input, sendButton, closeButton);
  root.append(toggle, panel);
  mount.append(root);

  let open = false;
  let composing = false;

  const notifyParentState = (nextOpen) => {
    postToParent({ type: DESKTOP_IME_STATE_MESSAGE, open: nextOpen });
  };

  const setOpen = (next) => {
    open = Boolean(next);
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.classList.toggle("active", open);
    if (open) {
      input.focus?.();
    } else {
      composing = false;
      input.blur?.();
      rfb.focus?.();
    }
    notifyParentState(open);
  };

  const commit = () => {
    const value = input.value;
    if (!value) return 0;
    const sent = sendUnicodeText(rfb, value, { lookupKeysym: options.lookupKeysym });
    if (sent > 0) input.value = "";
    return sent;
  };

  const stopBubble = (event) => {
    event.stopPropagation?.();
  };

  const onToggleClick = (event) => {
    event.stopPropagation?.();
    setOpen(!open);
  };

  const onSendClick = (event) => {
    event.stopPropagation?.();
    commit();
    input.focus?.();
  };

  const onCloseClick = (event) => {
    event.stopPropagation?.();
    setOpen(false);
  };

  const onCompositionStart = () => {
    composing = true;
  };

  const onCompositionEnd = () => {
    composing = false;
  };

  const onInputKeyDown = (event) => {
    event.stopPropagation?.();
    const isImeBusy = composing || Boolean(event.isComposing) || event.keyCode === 229;
    if (event.key === "Enter") {
      if (isImeBusy) return;
      event.preventDefault?.();
      commit();
      return;
    }
    if (event.key === "Escape") {
      if (isImeBusy) return;
      event.preventDefault?.();
      setOpen(false);
    }
  };

  const onWindowKeyDown = (event) => {
    if (!isDesktopImeShortcut(event)) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    setOpen(!open);
  };

  const onWindowMessage = (event) => {
    if (!expectedOrigin || !isTrustedImeOrigin(event?.origin, expectedOrigin)) return;
    const parent = windowTarget?.parent;
    if (parent && parent !== windowTarget && event?.source !== parent) return;
    const commitMsg = parseImeCommitMessage(event?.data);
    if (commitMsg) {
      const sent = sendUnicodeText(rfb, commitMsg.text, { lookupKeysym: options.lookupKeysym });
      postToParent({
        type: DESKTOP_IME_COMMIT_ACK_MESSAGE,
        ok: sent > 0,
        count: sent,
        ...(commitMsg.requestId ? { requestId: commitMsg.requestId } : {}),
      });
      return;
    }
    const msg = parseImeToggleMessage(event?.data);
    if (!msg) return;
    setOpen(typeof msg.open === "boolean" ? msg.open : !open);
  };

  const bubbleEvents = ["keydown", "keyup", "keypress", "mousedown", "pointerdown"];
  for (const type of bubbleEvents) {
    root.addEventListener(type, stopBubble);
  }
  toggle.addEventListener("click", onToggleClick);
  sendButton.addEventListener("click", onSendClick);
  closeButton.addEventListener("click", onCloseClick);
  input.addEventListener("compositionstart", onCompositionStart);
  input.addEventListener("compositionend", onCompositionEnd);
  input.addEventListener("keydown", onInputKeyDown);
  windowTarget?.addEventListener?.("keydown", onWindowKeyDown, true);
  windowTarget?.addEventListener?.("message", onWindowMessage);

  return () => {
    for (const type of bubbleEvents) {
      root.removeEventListener(type, stopBubble);
    }
    toggle.removeEventListener("click", onToggleClick);
    sendButton.removeEventListener("click", onSendClick);
    closeButton.removeEventListener("click", onCloseClick);
    input.removeEventListener("compositionstart", onCompositionStart);
    input.removeEventListener("compositionend", onCompositionEnd);
    input.removeEventListener("keydown", onInputKeyDown);
    windowTarget?.removeEventListener?.("keydown", onWindowKeyDown, true);
    windowTarget?.removeEventListener?.("message", onWindowMessage);
    root.remove?.();
  };
}
