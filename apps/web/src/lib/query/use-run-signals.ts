import { useEffect, useEffectEvent } from "react";
import { useEventListener } from "../use-event-listener";
import { followStream } from "./follow-stream";
import { rpcForSpace } from "./rpc";
import { useSpaceRpc } from "./space-rpc";

export function useRunSignals(refresh: () => void, enabled = true, home?: string) {
  const bound = useSpaceRpc();
  const client = home ? rpcForSpace(home) : bound;
  const onSignal = useEffectEvent(() => {
    if (document.visibilityState === "visible") refresh();
  });
  useEffect(() => {
    if (!enabled) return;
    return followStream(
      (signal) => client.notifications.subscribe(undefined, { signal }),
      (frame) => {
        if (
          frame.type === "runs" ||
          frame.type === "routines" ||
          frame.type === "directMessage" ||
          frame.type === "alert"
        )
          onSignal();
      },
    );
  }, [client, enabled]);
  useEventListener(enabled ? window : null, "focus", refresh);
  useEventListener(enabled ? document : null, "visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
}
