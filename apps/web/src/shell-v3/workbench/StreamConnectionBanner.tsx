import { Button } from "@rakazo/ui-web";
import { RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useEventListener } from "../../lib/use-event-listener";

export type StreamConnectionState = "idle" | "connected" | "reconnecting" | "disconnected";

export type StreamStatusStore = {
  get: () => StreamConnectionState;
  set: (next: StreamConnectionState) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createStreamStatusStore(): StreamStatusStore {
  let state: StreamConnectionState = "idle";
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next) {
      if (state === next) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const noopSubscribe = () => () => {};
const idleSnapshot = (): StreamConnectionState => "idle";
const RECOVERED_FADE_MS = 3_000;

/**
 * Self-contained stream & network connection status bar.
 * Uses an external store and browser offline/online events so status transitions never re-render
 * the chat composer or transcript (zero typing flicker, zero polling timers).
 */
export function StreamConnectionBanner({
  store,
  onReload,
}: {
  store?: StreamStatusStore;
  onReload?: () => Promise<unknown> | undefined;
}) {
  const streamState = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.get : idleSnapshot,
    idleSnapshot,
  );
  const [offline, setOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false,
  );
  const [recovered, setRecovered] = useState(false);
  const [reloading, setReloading] = useState(false);
  const hadDisruption = useRef(offline);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearFadeTimer = () => {
    if (fadeTimer.current !== null) {
      clearTimeout(fadeTimer.current);
      fadeTimer.current = null;
    }
  };

  const announceRecovered = () => {
    clearFadeTimer();
    setRecovered(true);
    fadeTimer.current = setTimeout(() => {
      fadeTimer.current = null;
      setRecovered(false);
    }, RECOVERED_FADE_MS);
  };

  useEffect(() => clearFadeTimer, []);

  useEventListener(window, "offline", () => {
    clearFadeTimer();
    hadDisruption.current = true;
    setRecovered(false);
    setOffline(true);
  });

  useEventListener(window, "online", () => {
    setOffline(false);
    if (hadDisruption.current) {
      hadDisruption.current = false;
      announceRecovered();
    }
  });

  useEffect(() => {
    if (streamState === "reconnecting" || streamState === "disconnected") {
      clearFadeTimer();
      hadDisruption.current = true;
      setRecovered(false);
      return;
    }
    if (streamState === "connected" && !offline && hadDisruption.current) {
      hadDisruption.current = false;
      announceRecovered();
    }
  }, [streamState, offline]);

  const handleReload = async () => {
    if (!onReload || reloading) return;
    setReloading(true);
    try {
      await onReload();
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        hadDisruption.current = false;
        announceRecovered();
      }
    } catch {
      // Keep the banner visible so the user can retry again.
    } finally {
      setReloading(false);
    }
  };

  if (offline) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="stream-connection-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-label text-foreground"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <WifiOff
            className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span>网络已断开，正在尝试自动重连…</span>
        </span>
      </div>
    );
  }

  if (streamState === "disconnected") {
    return (
      <div
        role="alert"
        data-testid="stream-connection-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-1.5 text-label text-foreground"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <WifiOff className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
          <span>实时连接已中断，自动重连未成功。</span>
        </span>
        {onReload && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={reloading}
            onClick={() => void handleReload()}
          >
            <RefreshCw className="size-3" aria-hidden="true" />
            {reloading ? "正在加载…" : "重新加载会话"}
          </Button>
        )}
      </div>
    );
  }

  if (streamState === "reconnecting") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="stream-connection-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-label text-foreground"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <WifiOff
            className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span>实时连接已中断，正在尝试自动重连…</span>
        </span>
        {onReload && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={reloading}
            onClick={() => void handleReload()}
          >
            重新加载会话
          </Button>
        )}
      </div>
    );
  }

  if (recovered) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="stream-connection-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-label text-foreground"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Wifi
            className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
          <span>连接已恢复</span>
        </span>
      </div>
    );
  }

  return null;
}
