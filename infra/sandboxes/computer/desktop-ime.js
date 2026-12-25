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
 * the noVNC viewport. All DOM nodes are constructed exclusively with
 * createElement and textContent without raw HTML parsing.
 *
 * @param {{ viewOnly?: boolean, sendKey?: Function, focus?: () => void, _rfbConnectionState?: string }} rfb
 * @param {{ mount?: HTMLElement | null, lookupKeysym?: (cp: number) => number | undefined, documentTarget?: Document, windowTarget?: Window }} [options]
 * @returns {() => void} detach
 */
export function attachDesktopIme(rfb, options = {}) {
  if (!rfb || rfb.viewOnly) return () => {};
  const documentTarget = options.documentTarget ?? globalThis.document;
  const windowTarget = options.windowTarget ?? documentTarget?.defaultView ?? globalThis;
  const mount = options.mount ?? documentTarget?.body;
  if (!documentTarget || !mount || typeof documentTarget.createElement !== "function") {
    return () => {};
  }

  const root = documentTarget.createElement("div");
  root.id = "desktop-ime";
  root.setAttribute("data-desktop-ime", "true");

  const toggle = documentTarget.createElement("button");
  toggle.id = "desktop-ime-toggle";
  toggle.type = "button";
  toggle.textContent = "中文输入";
  toggle.setAttribute("aria-label", "中文输入");
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("title", "中文输入 (Alt+I)");

  const panel = documentTarget.createElement("div");
  panel.id = "desktop-ime-panel";
  panel.hidden = true;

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
  root.append(panel, toggle);
  mount.append(root);

  let open = false;
  let composing = false;

  const setOpen = (next) => {
    open = next;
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
    root.remove?.();
  };
}
