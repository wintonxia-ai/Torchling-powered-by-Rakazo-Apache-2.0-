import { useCallback, useRef, useState } from "react";
import { useEventListener } from "../../../../../lib/use-event-listener";
import type { DesignHistoryApi, DesignHistoryOptions, HistoryEntry } from "./contracts";

const MAX_HISTORY = 50;
const NAME_INTERVAL = 400;

export function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    ((target instanceof HTMLElement && target.isContentEditable) ||
      !!target.closest(
        'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"]',
      ))
  );
}

export function guardShortcut(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    isEditableTarget(event.target) ||
    isEditableTarget(document.activeElement) ||
    !!document.querySelector(
      '[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"],dialog[open]',
    )
  );
}

export function useDesignHistory({
  current,
  enabled,
  restore,
}: DesignHistoryOptions): DesignHistoryApi {
  const past = useRef<HistoryEntry[]>([]);
  const future = useRef<HistoryEntry[]>([]);
  const lastName = useRef<number | undefined>(undefined);
  const [sizes, setSizes] = useState({ past: 0, future: 0 });
  const sync = useCallback(() => {
    setSizes({ past: past.current.length, future: future.current.length });
  }, []);
  const clear = useCallback(() => {
    past.current = [];
    future.current = [];
    lastName.current = undefined;
    sync();
  }, [sync]);

  const push = useCallback<DesignHistoryApi["push"]>(
    (previous, coalesce) => {
      if (!enabled) return;
      // Compare edit times directly so background-tab timer throttling cannot extend a batch.
      const now = Date.now();
      if (
        coalesce !== "name" ||
        lastName.current === undefined ||
        now - lastName.current >= NAME_INTERVAL
      ) {
        past.current.push(previous);
        if (past.current.length > MAX_HISTORY) past.current.shift();
      }
      lastName.current = coalesce === "name" ? now : undefined;
      future.current = [];
      sync();
    },
    [enabled, sync],
  );

  const travel = useCallback(
    (redo: boolean) => {
      if (!enabled || !current) return;
      const entry = (redo ? future : past).current.pop();
      if (!entry) return;
      (redo ? past : future).current.push(current);
      lastName.current = undefined;
      sync();
      restore(entry);
    },
    [enabled, current, restore, sync],
  );
  const undo = useCallback(() => travel(false), [travel]);
  const redo = useCallback(() => travel(true), [travel]);
  const canUndo = enabled && !!current && sizes.past > 0;
  const canRedo = enabled && !!current && sizes.future > 0;

  useEventListener(enabled ? window : null, "keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || guardShortcut(event)) return;
    const key = event.key.toLowerCase();
    const forward = key === "y" || (key === "z" && event.shiftKey);
    if (forward ? !canRedo : key !== "z" || !canUndo) return;
    event.preventDefault();
    travel(forward);
  });

  return { canUndo, canRedo, push, undo, redo, clear };
}
