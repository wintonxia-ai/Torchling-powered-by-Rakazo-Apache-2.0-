import { plainTextFromMarkdown } from "@rakazo/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { withSpaceHeaders } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { useLiveRefresh } from "../../stage-a/live/transport";
import { navigationKey, verifyAccess } from "../navigation-cache";
import type { PublicBot } from "../workspace-context";

export function previewText(text: string) {
  // The shared parser strips list and emphasis syntax while preserving code and math.
  // A shortened list item can end before the closing emphasis marker.
  const source = text.replace(/^(\s*(?:[-*+]\s+)?)(?:\*\*|~~)(?=\S)(?!.*(?:\*\*|~~))/gmu, "$1");
  return plainTextFromMarkdown(source).trim();
}

type Preview = { bot: string; projectId: string | null; summary: string; createdAt: string };
type Snapshot = { uid: string; spaceId: string; items: Preview[] };
export function visiblePreviews(
  snapshot: Snapshot | undefined,
  uid: string,
  spaceId: string | null,
  bots: ReadonlyMap<string, PublicBot>,
) {
  const allowed = new Map<string, Preview>();
  if (!snapshot || !spaceId || snapshot.uid !== uid || snapshot.spaceId !== spaceId) return allowed;
  for (const entry of snapshot.items) {
    const bot = bots.get(entry.bot);
    if (
      !bot ||
      (bot.projectId ?? null) !== entry.projectId ||
      (entry.projectId !== null && entry.projectId !== spaceId)
    )
      continue;
    if (entry.summary?.trim() && Number.isFinite(Date.parse(entry.createdAt)))
      allowed.set(entry.bot, {
        ...entry,
        summary: previewText(entry.summary),
      });
  }
  return allowed;
}
export function useServicePreviews(
  uid: string,
  spaceId: string | null,
  bots: ReadonlyMap<string, PublicBot>,
) {
  const client = useQueryClient();
  const [hidden, hide] = useState(document.hidden);
  const queryKey = [
    "torchling",
    "service-previews",
    uid,
    spaceId,
    navigationKey(uid, spaceId),
    [...bots.keys()].sort(),
  ];
  useLiveRefresh(() => result.isEnabled && result.refetch({ cancelRefetch: false }));
  const result = useQuery({
    queryKey,
    enabled: Boolean(spaceId && bots.size && !hidden),
    // These are chat excerpts, including non-public project messages.
    ...verifyAccess,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const r = await fetch("/api/v1/torchling/workbench/service-previews", {
        signal,
        cache: "no-store",
        headers: withSpaceHeaders(undefined, spaceId),
      });
      if (!r.ok) throw Error("无法读取会话预览");
      const data: Snapshot = await r.json();
      signal.throwIfAborted();
      if (data.uid !== uid || data.spaceId !== spaceId || !Array.isArray(data.items))
        throw Error("会话范围已变更");
      return data;
    },
  });
  const recheck = () => void client.resetQueries({ queryKey, exact: true });
  useEventListener(window, "focus", recheck);
  useEventListener(window, "pageshow", (e) => {
    if (e.persisted) recheck();
  });
  useEventListener(document, "visibilitychange", () => {
    hide(document.hidden);
    if (document.hidden) void client.cancelQueries({ queryKey, exact: true });
    else recheck();
  });
  return visiblePreviews(
    hidden || result.isError || !result.isFetchedAfterMount ? undefined : result.data,
    uid,
    spaceId,
    bots,
  );
}
