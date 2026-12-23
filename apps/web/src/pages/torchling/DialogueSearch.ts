import { useTimeout } from "@rakazo/chat-ui/hooks";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { withSpaceHeaders } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { searchGroup } from "./groups/api";

type Hit = { id: string; summary: string; messageId: string; createdAt: string };
type Contact = { kind: string; id: string; hasHistory?: boolean; readOnlyReason?: string };
export function useContentSearch(
  uid: string,
  space: string | null,
  query: string,
  contacts: Contact[],
) {
  const [term, update] = useState("");
  const [hidden, hide] = useState(document.hidden);
  useEventListener(document, "visibilitychange", () => hide(document.hidden));
  useTimeout(() => update(query), query === term ? null : 300, query);
  const scopes = contacts.filter((c) => c.kind !== "human" && (!c.readOnlyReason || c.hasHistory));
  const result = useQuery({
    queryKey: [
      "torchling",
      "search",
      uid,
      space,
      term,
      scopes.map((c) => [c.kind, c.id, c.readOnlyReason]),
    ],
    retry: false,
    staleTime: 0,
    gcTime: 0,
    enabled: !!term && term === query && !hidden,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const hits = new Map<string, Hit>();
      let partial = false;
      async function find(path: string) {
        const r = await fetch("/api/v1/torchling/" + path + "?q=" + encodeURIComponent(term), {
          headers: withSpaceHeaders(undefined, space),
          cache: "no-store",
          signal,
        });
        if (r.status === 403 || r.status === 404) return [];
        if (!r.ok) throw Error("搜索暂不可用");
        const page: { uid: string; items: Hit[] } = await r.json();
        if (page.uid !== uid) throw Error("账号已变化");
        return page.items;
      }
      for (const hit of await find("dialogues")) hits.set("human:" + hit.id, hit);
      async function scan({ id, kind }: Contact) {
        signal.throwIfAborted();
        if (kind === "bot") {
          const [hit] = await find("company-bots/" + encodeURIComponent(id) + "/private-chat");
          if (hit) hits.set("bot:" + id, hit);
          return;
        }
        let before: number | null = null;
        do {
          signal.throwIfAborted();
          const page = await searchGroup(id, term, before, signal);
          const hit = page.items.at(-1);
          if (hit) {
            hits.set("group:" + id, { ...hit, id, summary: hit.body });
            return;
          }
          if (page.nextBeforeSeq === null || (before !== null && page.nextBeforeSeq >= before))
            return;
          before = page.nextBeforeSeq;
        } while (before !== null);
      }
      for (let offset = 0; offset < scopes.length; offset += 4) {
        const batch = await Promise.allSettled(scopes.slice(offset, offset + 4).map(scan));
        signal.throwIfAborted();
        if (batch.some((item) => item.status === "rejected")) partial = true;
      }
      return { hits, partial };
    },
  });
  const visible = !!query && term === query && !hidden && !result.isFetching && !result.isError;
  return {
    hits: visible ? result.data?.hits : undefined,
    loading: !!query && (term !== query || result.isFetching),
    partial: !!query && (result.isError || (visible && result.data?.partial)),
  };
}
