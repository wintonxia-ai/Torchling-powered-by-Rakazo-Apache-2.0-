import { toast } from "@rakazo/ui-web";
import { useLayoutEffect, useState } from "react";
import type { useMessageScroll } from "../shell/chat/private-chat/use-message-scroll";
import { cancelHighlight, highlightMessage, useHistoryAction } from "./history-jump";

type Row = { id: string };
export async function findTurn<T extends Row>(
  id: string,
  signal: AbortSignal,
  load: (cursor?: string) => Promise<{ turns: T[]; before?: string }>,
) {
  const seen = new Set<string>();
  const rows: T[] = [];
  let before: string | undefined;
  // Topic lists normally span one page. Intervening or incomplete turns may push a hit back.
  for (let i = 0; i < 12; i++) {
    signal.throwIfAborted();
    const page = await load(before);
    signal.throwIfAborted();
    rows.unshift(...page.turns);
    if (page.turns.some((t) => t.id === id)) return rows;
    if (!page.before || seen.has(page.before) || !page.turns.length) break;
    before = page.before;
    seen.add(before);
  }
  return null;
}

export function useTurnJump<T extends Row>(options: {
  uid: string | null;
  channel: "service" | "supervision";
  conversation?: string;
  bot: string;
  scroll: ReturnType<typeof useMessageScroll>;
  load: (signal: AbortSignal, cursor?: string) => Promise<{ turns: T[]; before?: string }>;
  show: (rows: T[]) => void;
  remove: (ids: string[]) => void;
  fail: (error: unknown) => void;
}) {
  const { uid, channel, conversation, bot, scroll } = options;
  const [target, setTarget] = useState<{ id: string; signal: AbortSignal }>();
  const cancel = useHistoryAction(uid, channel, conversation, bot, (action, signal) => {
    setTarget(undefined);
    cancelHighlight(scroll.viewport.current);
    if (action.removed) {
      options.remove(action.removed);
      return;
    }
    void findTurn(action.id, signal, (before) => options.load(signal, before))
      .then((rows) => {
        if (signal.aborted) return;
        if (!rows) {
          toast.error("未找到这条消息，请刷新后重试");
          return;
        }
        options.show(rows);
        setTarget({ id: action.id, signal });
      })
      .catch((e: unknown) => {
        if (!signal.aborted) options.fail(e);
      });
  });
  useLayoutEffect(() => {
    const el = scroll.viewport.current;
    if (!el || !target || target.signal.aborted) return;
    const row = Array.from(el.querySelectorAll("[data-turn-id]")).find(
      (node) => node.getAttribute("data-turn-id") === target.id,
    );
    if (!row) return;
    scroll.center(row.querySelector("[data-history-bubble]") ?? row);
    highlightMessage(el, row);
    setTarget(undefined);
  }, [target, scroll]);
  return () => {
    cancel();
    cancelHighlight(scroll.viewport.current);
    scroll.latest();
  };
}
