import type { ThreadMessage } from "@rakazo/contracts";
import { truncateReplyQuote } from "@rakazo/contracts";
import { isPendingSendMessage } from "../composer/pending-send";

function isInvisibleControlCode(code: number): boolean {
  // ASCII C0 (except \t=0x09, \n=0x0A, \r=0x0D), DEL + C1, zero-width/bidi/BOM formatting chars.
  if (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)) return true;
  if (code >= 0x7f && code <= 0x9f) return true;
  if (code >= 0x200b && code <= 0x200f) return true;
  if (code >= 0x202a && code <= 0x202e) return true;
  if (code >= 0x2060 && code <= 0x206f) return true;
  return code === 0xfeff;
}

function stripInvisibleControlChars(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n");
  let out = "";
  for (let i = 0; i < normalized.length; i += 1) {
    if (!isInvisibleControlCode(normalized.charCodeAt(i))) out += normalized[i];
  }
  return out;
}

/**
 * Normalizes a DOM text selection into safe plain text: strips invisible control/bidi characters,
 * normalizes line endings, trims surrounding whitespace, and caps length without splitting surrogate pairs.
 */
export function sanitizeQuoteText(raw: string): string {
  const cleaned = stripInvisibleControlChars(raw).trim();
  return truncateReplyQuote(cleaned);
}

/**
 * Formats a quoted excerpt alongside a follow-up prompt as plain Markdown blockquote text.
 */
export function formatQuotedPrompt(quote: string, prompt: string, maxLength = 12_000): string {
  const cleanQuote = sanitizeQuoteText(quote);
  if (!cleanQuote) return prompt;
  const quotedBlock = cleanQuote
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  const combined = prompt.trim() ? `${quotedBlock}\n\n${prompt}` : quotedBlock;
  return combined.slice(0, maxLength);
}

/**
 * Safely appends a plain-text blockquote excerpt to an existing composer draft without ever
 * overwriting or discarding existing draft text (preserving leading text offsets for mention
 * bindings). Returns the original draft unchanged if the cleaned quote is empty.
 */
export function appendQuotedDraft(
  existingDraft: string,
  quote: string,
  maxLength = 12_000,
): string {
  const cleanQuote = sanitizeQuoteText(quote);
  if (!cleanQuote) return existingDraft;
  const quotedBlock = cleanQuote
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  if (!existingDraft) return `${quotedBlock}\n\n`.slice(0, maxLength);
  const separator = existingDraft.endsWith("\n\n")
    ? ""
    : existingDraft.endsWith("\n")
      ? "\n"
      : "\n\n";
  const remaining = maxLength - existingDraft.length - separator.length;
  if (remaining <= 0) return existingDraft;
  return `${existingDraft}${separator}${quotedBlock.slice(0, remaining)}`;
}

/**
 * Resolves a text selection to the message it quotes. A quote stays scoped to
 * one Markdown text region; selections that cross regions or include message
 * chrome and structured cards get no affordance. The excerpt is capped at
 * capture so an oversized selection never fails the send.
 */
export function quoteDraftForSelection(
  selection: {
    startContent: Pick<HTMLElement, "dataset"> | null;
    endContent: Pick<HTMLElement, "dataset"> | null;
    text: string;
  },
  messageById: ReadonlyMap<string, ThreadMessage>,
): { message: ThreadMessage; text: string } | null {
  const { startContent, endContent } = selection;
  const message =
    startContent && startContent === endContent
      ? messageById.get(startContent.dataset.quoteMessageId ?? "")
      : undefined;
  const text = sanitizeQuoteText(selection.text);
  // A send not stored yet has no message a reply can point at.
  if (!message || !text || isPendingSendMessage(message)) return null;
  return { message, text };
}

/**
 * Resolves a browser Selection inside a single `[data-quote-message-id]` region into a plain-text
 * quote target. Optionally scoped to a container element.
 */
export function resolveQuoteSelection(
  selection: Selection | null,
  container?: Element | null,
): { messageId: string; text: string; range: Range; rangeText: string } | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const contentOf = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(
      "[data-quote-message-id]",
    ) ?? null;
  const startContent = contentOf(range.startContainer);
  if (!startContent) return null;
  if (container && !container.contains(startContent)) return null;
  const endContent = contentOf(lastSelectedText(range));
  if (!endContent || startContent !== endContent) return null;
  const messageId = startContent.dataset.quoteMessageId?.trim();
  if (!messageId) return null;
  const text = sanitizeQuoteText(selection.toString());
  if (!text) return null;
  return { messageId, text, range, rangeText: range.toString() };
}

/**
 * The last text a range actually covers. A triple-click selects a paragraph by
 * ending the range at offset 0 of whatever follows it — the next message, or
 * the composer when it is the latest — so the end container misplaces it.
 * Trailing chrome between the two (icon buttons, empty announcers) has no text.
 */
export function lastSelectedText(range: Range): Node {
  const { endContainer, endOffset, commonAncestorContainer } = range;
  if (endContainer.nodeType === Node.TEXT_NODE && endOffset > 0) return endContainer;
  const walker = document.createTreeWalker(commonAncestorContainer, NodeFilter.SHOW_TEXT);
  const after =
    endContainer.nodeType === Node.TEXT_NODE ? null : endContainer.childNodes[endOffset];
  if (after) {
    walker.currentNode = after;
  } else if (endContainer.nodeType === Node.TEXT_NODE) {
    walker.currentNode = endContainer;
  } else {
    let last: Node = endContainer;
    while (last.lastChild) last = last.lastChild;
    if (last.nodeType === Node.TEXT_NODE && last.textContent?.trim()) return last;
    walker.currentNode = last;
  }
  for (let node = walker.previousNode(); node; node = walker.previousNode()) {
    if (!range.intersectsNode(node)) break;
    if (node.textContent?.trim()) return node;
  }
  return endContainer;
}

/** A range the page no longer shows: collapsed by an edit, or left outside the document. */
export function isDetachedRange(range: Range): boolean {
  return range.collapsed || !document.contains(range.commonAncestorContainer);
}

function nearestElement(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement;
}

function isHiddenOrInertElement(el: Element | null): boolean {
  return Boolean(el?.closest("[inert], [hidden], [aria-hidden='true']"));
}

function isEditableElement(el: Element | null): boolean {
  return Boolean(el?.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * Resolves a non-empty visible plain-text selection outside chat message regions (`[data-quote-message-id]`)
 * for cross-page Ctrl+L / Cmd+L quoting (e.g. from /w/mail or /w/space back to /w/workbench).
 * Returns null for empty/collapsed/whitespace-only, detached, hidden/inert, editable, or message-scoped
 * selections so the caller never intercepts the browser address bar or in-page message quote overlays.
 */
export function resolveCrossPageQuoteSelection(
  selection: Selection | null,
): { text: string; range: Range } | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (isDetachedRange(range)) return null;
  const startEl = nearestElement(range.startContainer);
  const endEl = nearestElement(lastSelectedText(range));
  if (!startEl || !endEl) return null;
  if (isHiddenOrInertElement(startEl) || isHiddenOrInertElement(endEl)) return null;
  if (isEditableElement(startEl) || isEditableElement(endEl)) return null;
  if (startEl.closest("[data-quote-message-id]") || endEl.closest("[data-quote-message-id]")) {
    return null;
  }
  const text = sanitizeQuoteText(selection.toString());
  if (!text) return null;
  return { text, range };
}
