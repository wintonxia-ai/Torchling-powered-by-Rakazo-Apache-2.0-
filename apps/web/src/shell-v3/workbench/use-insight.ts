import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext, useLayoutEffect, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import { LiveSlots } from "../../stage-a/live/slots";
import { useLiveRefresh } from "../../stage-a/live/transport";
import { AccessLost, readWorkbench } from "./target";

export type Focus = {
  uid: string;
  bot: string;
  thread?: string;
  assignment?: string;
  service?: boolean;
  restricted?: boolean;
  project?: string;
  version?: string | null;
};
export function route(focus: Focus, section: string, extra?: Record<string, string>) {
  const { bot, thread, assignment, service, project } = focus;
  const params = new URLSearchParams({
    bot,
    ...(thread ? { thread } : {}),
    ...(assignment ? { assignment } : {}),
    ...(service ? { service: "1" } : {}),
    ...(project ? { project } : {}),
    ...extra,
  });
  return `/insights/${section}?${params}`;
}
type Envelope<T> = {
  uid: string;
  botId: string;
  assignmentId: string | null;
  spaceId: string;
  data: T;
};
export function revokeInsight(focus: Focus) {
  window.dispatchEvent(
    new CustomEvent("torchling:context-denied", {
      detail: `${route(focus, "context")}:${focus.uid}`,
    }),
  );
}
export function useInsight<T>(focus: Focus, section: string, extra?: Record<string, string>) {
  const path = route(focus, section, extra);
  const key = `${path}:${focus.uid}`;
  const client = useQueryClient();
  const [lost, deny] = useState<string>();
  const guarded = section === "context" && (focus.service || focus.restricted);
  const revoked = lost === key;
  const prefix = ["torchling", "insights", focus.uid, focus.bot, path];
  useEventListener(window as EventTarget, "torchling:context-denied", (event) => {
    if ((event as CustomEvent<string>).detail !== key) return;
    deny(key);
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
  });
  useLiveRefresh(
    () => query.isEnabled && query.refetch({ cancelRefetch: false }),
    () => deny(key),
  );
  const query = useQuery<Envelope<T>>({
    enabled: !revoked,
    queryKey: ["torchling", "insights", focus.uid, focus.bot, path, focus.version],
    // An around-page changes the last visible ID. Retain the scroll position of
    // this same thread's cards while its new message version is revalidated.
    placeholderData: (previous, old) =>
      section === "context" &&
      focus.thread &&
      !revoked &&
      old?.queryKey[2] === focus.uid &&
      old.queryKey[3] === focus.bot &&
      old.queryKey[4] === path
        ? previous
        : undefined,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await readWorkbench<Envelope<T>>(focus.uid, path, signal).catch(
        (e: unknown) => {
          if (!signal.aborted && e instanceof AccessLost && section === "context")
            revokeInsight(focus);
          throw e;
        },
      );
      if (response.botId !== focus.bot || response.assignmentId !== (focus.assignment ?? null))
        throw new AccessLost();
      return response;
    },
  });
  const conversation =
    focus.assignment ??
    focus.thread ??
    (query.data?.data as { conversationId?: string } | undefined)?.conversationId;
  useEventListener(window as EventTarget, "torchling:context-updated", (event) => {
    const detail = (event as CustomEvent<{ conversationId: string; botId: string }>).detail;
    if (
      section === "context" &&
      conversation &&
      detail?.botId === focus.bot &&
      detail.conversationId === conversation &&
      !revoked
    )
      void client.invalidateQueries({ queryKey: prefix });
  });
  const live = useContext(LiveSlots);
  const watch = !live.Provide && guarded && query.data && !revoked ? route(focus, "access") : null;
  const uid = focus.uid;
  useLayoutEffect(() => {
    if (!watch) return;
    const abort = new AbortController();
    async function monitor(target: string) {
      try {
        while (!abort.signal.aborted) await readWorkbench(uid, target, abort.signal);
      } catch {
        if (!abort.signal.aborted)
          window.dispatchEvent(new CustomEvent("torchling:context-denied", { detail: key }));
      }
    }
    void monitor(watch);
    return () => abort.abort();
  }, [watch, key, uid]);
  useEventListener(window, "focus", () => {
    if (guarded && !revoked) void query.refetch();
    else if (revoked) deny(undefined);
  });
  return { ...query, revoked };
}
