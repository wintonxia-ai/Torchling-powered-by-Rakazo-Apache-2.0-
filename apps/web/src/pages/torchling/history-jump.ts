import { useLayoutEffect, useRef } from "react";
import { useEventListener } from "../../lib/use-event-listener";

const pulses = new WeakMap<Element, Animation>();
export function cancelHighlight(viewport: Element | null) {
  if (viewport) pulses.get(viewport)?.cancel();
}

export function highlightMessage(viewport: Element, row: Element) {
  cancelHighlight(viewport);
  const target = row.querySelector("[data-history-bubble]") ?? row;
  const ring = {
    borderRadius:
      getComputedStyle(target).borderRadius === "0px"
        ? "12px"
        : getComputedStyle(target).borderRadius,
    outline: "3px solid var(--tone-jade)",
    outlineOffset: "3px",
    boxShadow: "0 0 0 7px color-mix(in srgb, var(--tone-jade) 22%, transparent)",
  };
  const fade = {
    outline: "3px solid transparent",
    outlineOffset: "3px",
    boxShadow: "0 0 0 7px transparent",
  };
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const animation = target.animate?.(
    reduced ? [ring, ring] : [ring, { ...ring, offset: 0.73 }, fade],
    { duration: 2000, easing: "linear" },
  );
  if (animation) pulses.set(viewport, animation);
}

export type HistoryAction = {
  uid: string;
  channel: "thread" | "service" | "supervision" | "human";
  conversation: string;
  bot?: string;
  id: string;
  removed?: string[];
  denied?: boolean;
};
const eventName = "torchling:history-action";
export function historyAction(detail: HistoryAction) {
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}
export function useHistoryAction(
  uid: string | null,
  channel: HistoryAction["channel"],
  conversation: string | undefined,
  bot: string | undefined,
  act: (action: HistoryAction, signal: AbortSignal) => void,
) {
  const current = useRef<AbortController | null>(null);
  function cancel() {
    current.current?.abort();
  }
  useLayoutEffect(() => () => current.current?.abort(), [uid, channel, conversation, bot]);
  useEventListener(window as EventTarget, eventName, (event) => {
    const action = (event as CustomEvent<HistoryAction>).detail;
    if (
      !uid ||
      !conversation ||
      action.uid !== uid ||
      action.channel !== channel ||
      action.conversation !== conversation ||
      action.bot !== bot
    )
      return;
    cancel();
    current.current = new AbortController();
    act(action, current.current.signal);
  });
  return cancel;
}
