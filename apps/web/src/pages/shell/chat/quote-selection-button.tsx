import { Button, cn } from "@rakazo/ui-web";
import { TextQuote } from "lucide-react";
import type { RefObject } from "react";
import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isDetachedRange, resolveQuoteSelection } from "../../../lib/chat/quote-selection";
import { desktopBridge } from "../../../lib/platform/desktop";
import { useEventListener } from "../../../lib/use-event-listener";
import { useKeepAliveActive } from "../../../shell-v3/KeepAliveHost";
import {
  isApplePlatform,
  isComposingKey,
  isEditableTarget,
  isQuoteShortcut,
  quoteShortcutLabel,
} from "../shell-shortcuts";

export const QuoteSelectionButton = memo(function QuoteSelectionButton({
  range,
  onQuote,
}: {
  range: Range;
  onQuote: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [placement, setPlacement] = useState<{
    top: number;
    left: number;
    above: boolean;
  } | null>(null);

  const update = () => {
    if (isDetachedRange(range)) {
      setPlacement(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const width = buttonRef.current?.offsetWidth ?? 0;
    const height = buttonRef.current?.offsetHeight ?? 0;
    const above = rect.top >= height + 8;
    setPlacement({
      top: above ? rect.top - 8 : rect.bottom + 8,
      left: Math.min(
        Math.max(rect.left + rect.width / 2, width / 2 + 8),
        window.innerWidth - width / 2 - 8,
      ),
      above,
    });
  };
  useLayoutEffect(update, [range]);
  useEventListener(window, "resize", update);
  // Scroll doesn't bubble — listen on the capture phase to catch any scroller.
  useEventListener(window, "scroll", update, { capture: true, passive: true });

  return createPortal(
    // The wrapper owns the offset so the button's pressed nudge cannot move it.
    <div
      data-quote-selection
      style={placement ? { top: placement.top, left: placement.left } : { visibility: "hidden" }}
      className={cn(
        "fixed z-50 -translate-x-1/2",
        placement?.above === false ? "translate-y-0" : "-translate-y-full",
      )}
    >
      <Button
        ref={buttonRef}
        variant="floating"
        size="sm"
        data-testid="quote-selection"
        onMouseDown={(event) => {
          // Keep the highlight alive until the click commits the quote.
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={onQuote}
        className="px-3 shadow-md"
      >
        <TextQuote strokeWidth={2} />
        添加到聊天
        <span className="hidden text-label text-muted-foreground pointer-fine:inline">
          {quoteShortcutLabel({ desktop: Boolean(desktopBridge()), apple: isApplePlatform() })}
        </span>
      </Button>
    </div>,
    document.body,
  );
});

type GenericQuoteDraft = {
  messageId: string;
  text: string;
  range: Range;
  rangeText: string;
};

/**
 * Shared text-selection quote overlay for chat surfaces (e.g. Supervision, CompanyPrivateChat).
 * Pops up "添加到聊天 (Ctrl+L / ⌘L)" when a non-empty plain-text selection sits inside a single
 * `[data-quote-message-id]` element within `containerRef`. Intercepts Ctrl+L / Cmd+L ONLY while a
 * valid message selection is active; otherwise leaves the shortcut to the browser address bar.
 */
export const QuoteSelectionOverlay = memo(function QuoteSelectionOverlay({
  containerRef,
  enabled = true,
  contentVersion,
  onQuote,
}: {
  containerRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  contentVersion?: unknown;
  onQuote: (quote: { messageId: string; text: string }) => void;
}) {
  const slotActive = useKeepAliveActive();
  const [draft, setDraft] = useState<GenericQuoteDraft | null>(null);
  const selectingWithMouse = useRef(false);

  const applyQuote = useCallback(() => {
    const selection = window.getSelection();
    if (
      !enabled ||
      !draft ||
      !selection ||
      selection.isCollapsed ||
      !selection.rangeCount ||
      isDetachedRange(draft.range) ||
      draft.range.toString() !== draft.rangeText
    ) {
      return false;
    }
    const range = selection.getRangeAt(0);
    if (
      range.compareBoundaryPoints(Range.START_TO_START, draft.range) !== 0 ||
      range.compareBoundaryPoints(Range.END_TO_END, draft.range) !== 0
    ) {
      return false;
    }
    selection.removeAllRanges();
    onQuote({ messageId: draft.messageId, text: draft.text });
    setDraft(null);
    return true;
  }, [draft, enabled, onQuote]);

  useLayoutEffect(() => {
    if (!enabled) {
      setDraft(null);
      return;
    }
    setDraft((prev) =>
      prev && (isDetachedRange(prev.range) || prev.range.toString() !== prev.rangeText)
        ? null
        : prev,
    );
  }, [enabled, contentVersion]);

  const evaluateSelection = useCallback(() => {
    if (!enabled) {
      setDraft(null);
      return;
    }
    const resolved = resolveQuoteSelection(window.getSelection(), containerRef.current);
    setDraft((prev) => {
      if (!resolved) return null;
      if (
        prev &&
        prev.messageId === resolved.messageId &&
        prev.text === resolved.text &&
        prev.range.compareBoundaryPoints(Range.START_TO_START, resolved.range) === 0 &&
        prev.range.compareBoundaryPoints(Range.END_TO_END, resolved.range) === 0
      ) {
        return prev;
      }
      return resolved;
    });
  }, [containerRef, enabled]);

  useEventListener(
    document,
    "mousedown",
    (event) => {
      selectingWithMouse.current = true;
      if ((event.target as Element | null)?.closest?.("[data-quote-selection]")) return;
      setDraft(null);
    },
    true,
  );
  useEventListener(
    document,
    "mouseup",
    () => {
      selectingWithMouse.current = false;
      evaluateSelection();
    },
    true,
  );
  useEventListener(slotActive ? document : null, "selectionchange", () => {
    if (!selectingWithMouse.current) evaluateSelection();
  });
  useEventListener(slotActive ? window : null, "keydown", (event) => {
    if (event.defaultPrevented || isComposingKey(event)) return;
    if (event.key === "Escape") {
      setDraft(null);
      return;
    }
    if (!enabled || isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
      return;
    }
    const host = { desktop: Boolean(desktopBridge()), apple: isApplePlatform() };
    if (isQuoteShortcut(event, host) && applyQuote()) {
      event.preventDefault();
    }
  });
  useEventListener(window, "blur", () => {
    selectingWithMouse.current = false;
  });

  if (!enabled || !draft) return null;
  return <QuoteSelectionButton range={draft.range} onQuote={applyQuote} />;
});
