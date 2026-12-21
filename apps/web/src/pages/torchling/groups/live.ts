import type { InfiniteData } from "@tanstack/react-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import { getMessages } from "./api";
import type { Page } from "./types";

type History = InfiniteData<Page, number | null>;

// Extend the last continuous cursor on a committed event. Recheck the window for recalls.
// If a burst spans multiple windows, bridge the gap before publishing anything.
export async function refreshHead(
  group: string,
  head: Page,
  signal: AbortSignal,
  reconcile = false,
): Promise<Page> {
  const previous = head.items.at(-1)?.seq;
  const afterSeq = reconcile ? undefined : previous;
  const fresh = await getMessages(group, { afterSeq }, signal);
  if (afterSeq !== undefined && !fresh.items.length) return head;
  const items = [...fresh.items];
  let before = fresh.nextBeforeSeq;
  while (previous !== undefined && before !== null && before > previous) {
    const page = await getMessages(group, { beforeSeq: before, afterSeq }, signal);
    if (page.nextBeforeSeq !== null && page.nextBeforeSeq >= before)
      throw Error("群消息游标未前进");
    items.unshift(...page.items);
    before = page.nextBeforeSeq;
  }
  if (afterSeq !== undefined)
    return {
      items: [...head.items, ...items.filter((m) => m.seq > afterSeq)],
      nextBeforeSeq: head.nextBeforeSeq,
    };
  // The server's window is authoritative, including messages withdrawn since the last read.
  const keep = before === null ? [] : head.items.filter((m) => m.seq < before);
  return { items: [...keep, ...items], nextBeforeSeq: keep.length ? head.nextBeforeSeq : before };
}

export function useLiveGroup(
  uid: string,
  space: string,
  group: string,
  thread: string | undefined,
  ready: boolean,
) {
  const client = useQueryClient();
  const key = ["torchling", "group-messages", uid, space, group];
  const cycles = useRef(0);
  useLiveRefresh(() => tick.isEnabled && tick.refetch({ cancelRefetch: false }));
  const tick = useQuery({
    queryKey: ["torchling", "group-sync", uid, space, group, thread],
    enabled: !!thread && ready,
    initialData: null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const state = client.getQueryState<History>(key);
      const head = state?.data?.pages[0];
      if (!head || state.fetchStatus !== "idle") return null;
      cycles.current += 1;
      const next = await refreshHead(group, head, signal, cycles.current % 5 === 0);
      if (next === head) return null;
      signal.throwIfAborted();
      if (next.items.some((m) => m.threadId !== thread)) throw Error("群会话已变化");
      // A send, focus refresh or history load may have won the race.
      if (client.getQueryState(key)?.fetchStatus === "idle")
        client.setQueryData<History>(key, (old) =>
          old?.pages[0] === head ? { ...old, pages: [next, ...old.pages.slice(1)] } : old,
        );
      return null;
    },
  });
  useEffect(() => {
    if (tick.isError && thread)
      void client.invalidateQueries({
        queryKey: ["torchling", "group-messages", uid, space, group],
      });
  }, [tick.isError, client, uid, space, group, thread]);
}

export function useLogPosition(
  thread: string | undefined,
  last: number | undefined,
  highlight: string,
  located: boolean,
) {
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const latest = useRef<number | undefined>(undefined);
  const [unseen, mark] = useState(false);
  const jump = () => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
    following.current = true;
    mark(false);
  };
  useLayoutEffect(() => {
    following.current = !highlight;
    latest.current = undefined;
    mark(false);
  }, [thread, highlight]);
  useLayoutEffect(() => {
    if (!log.current || last === undefined) return;
    if (following.current) {
      log.current.scrollTop = log.current.scrollHeight;
    } else if (latest.current !== undefined && last > latest.current) mark(true);
    latest.current = last;
  }, [last, thread]);
  useLayoutEffect(() => {
    if (highlight && located)
      document.getElementById(`msg-${highlight}`)?.scrollIntoView?.({ block: "center" });
  }, [highlight, located]);
  function onScroll() {
    const el = log.current;
    if (!el) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
    if (following.current) mark(false);
  }
  return { log, onScroll, jump, unseen };
}
