import { useTimeout } from "@rakazo/chat-ui/hooks";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";

// Retire the old query on every scope or visibility change. No timed data reads.
export function useCustomerRead<T extends { expiresAt?: number | null }>(
  key: string[],
  read: (signal: AbortSignal) => Promise<T>,
) {
  const [revision, setRevision] = useState(0);
  const [suspended, setSuspended] = useState(document.hidden);
  const refresh = () => {
    setSuspended(document.hidden);
    setRevision((v) => v + 1);
  };
  const discard = () => {
    setSuspended(true);
    setRevision((v) => v + 1);
  };
  useEventListener(window, "focus", refresh);
  useEventListener(window, "pagehide", discard);
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) refresh();
  });
  useEventListener(document, "visibilitychange", () => (document.hidden ? discard() : refresh()));
  const query = useQuery({
    queryKey: [...key, revision],
    queryFn: ({ signal }) => read(signal),
    enabled: !suspended,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const deadline = query.data?.expiresAt;
  const delay = deadline == null ? null : Math.max(0, deadline - Date.now());
  useTimeout(discard, delay, deadline);
  return {
    data: suspended || query.isFetching || query.isError || delay === 0 ? undefined : query.data,
    error: query.error,
    isError: query.isError || suspended || delay === 0,
    refetch: refresh,
    discard,
    revision,
  };
}
