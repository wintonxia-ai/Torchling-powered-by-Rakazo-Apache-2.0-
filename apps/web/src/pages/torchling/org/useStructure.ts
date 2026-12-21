import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { getActiveSpaceId, getStructure, subscribeSpace } from "./api";

export function useStructure(uid: string, mode: "readonly" | "design") {
  const space = useSyncExternalStore(subscribeSpace, getActiveSpaceId);
  const query = useQuery({
    queryKey: ["torchling", "org-structure", uid, space, mode],
    queryFn: ({ signal }) => getStructure(signal, mode),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  useEventListener(window, "focus", () => void query.refetch());
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) void query.refetch();
  });
  useEventListener(document, "visibilitychange", () => {
    if (!document.hidden) void query.refetch();
  });
  return query;
}
