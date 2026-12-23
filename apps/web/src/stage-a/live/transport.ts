import { StatusFrameSchema, StreamFrameSchema } from "@rakazo/contracts/stage-a/dto";
import { abortableDelay } from "@rakazo/core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { receiveDebugFrame } from "../schedule/debug-session";
import type { Domain } from "./reducer";
import { OrderedFeed } from "./reducer";

const base = "/api/v1/torchling/stage-a";
type Listener = (action: "refresh" | "lost" | "revoked", domain: Domain) => void;
const listeners = new Set<Listener>();
let active: AbortController | undefined;
export function announce(action: Parameters<Listener>[0], domain: Domain = "conversation") {
  if (action !== "refresh" && domain === "conversation") {
    active?.abort();
    active = undefined;
  }
  for (const fire of [...listeners]) fire(action, domain);
}
export function currentGrant() {
  active ??= new AbortController();
  return active.signal;
}
export function watch(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
// Mount once per authenticated workspace. Reconnection is transport-only.
export function connectStatus(subscriptionId: string, spaceId: string) {
  let closed = false,
    attempt = 0,
    socket: WebSocket | undefined;
  const lifetime = new AbortController();
  let pending: AbortController | undefined;
  const feed = new OrderedFeed(
    subscriptionId,
    (frame) => {
      if (frame.kind === "revoked") {
        receiveDebugFrame(frame);
        announce("revoked", frame.domain);
        if (frame.domain === "conversation") {
          closed = true;
          socket?.close();
        }
      } else {
        if (frame.kind === "snapshot") pending?.abort();
        attempt = 0;
        announce("refresh");
      }
    },
    () => {
      announce("lost");
      socket?.close(4000, "resync");
    },
  );
  function open() {
    if (closed) return;
    const url = new URL(base + "/status", location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    feed.resync();
    let connection: WebSocket;
    try {
      connection = new WebSocket(url);
    } catch {
      // Let the caller finish installing the subscription before notifying listeners.
      queueMicrotask(() => {
        if (!closed) announce("lost");
      });
      return;
    }
    socket = connection;
    const deadline = new AbortController();
    pending = deadline;
    function lost() {
      if (closed || socket !== connection) return;
      socket = undefined;
      deadline.abort();
      feed.resync();
      announce("lost");
      connection.close();
      void abortableDelay(Math.min(30000, 1000 * 2 ** attempt++), lifetime.signal).then(open);
    }
    void abortableDelay(8000, deadline.signal).then(() => {
      if (!deadline.signal.aborted) lost();
    });
    connection.onopen = () => {
      if (!closed && socket === connection)
        connection.send(JSON.stringify({ subscriptionId, spaceId, lastAck: feed.lastAck }));
    };
    connection.onmessage = (e) => {
      if (closed || connection !== socket) return;
      try {
        feed.accept(StatusFrameSchema.parse(JSON.parse(e.data)));
      } catch {
        lost();
      }
    };
    connection.onclose = (e) => {
      if (closed || socket !== connection) return;
      deadline.abort();
      if (e.code === 1008) {
        announce("revoked");
        return;
      }
      lost();
    };
  }
  open();
  return () => {
    closed = true;
    pending?.abort();
    lifetime.abort();
    socket?.close();
    feed.reset();
    announce("lost");
  };
}
export function useLiveRefresh(
  refresh: () => unknown,
  clear?: () => void,
  domain: Domain = "conversation",
) {
  const client = useQueryClient();
  const ref = useRef({ refresh, clear });
  ref.current = { refresh, clear };
  useEffect(
    () =>
      watch((event, which) => {
        if (event === "refresh") {
          void ref.current.refresh();
          return;
        }
        if (which !== "conversation" && which !== domain) return;
        ref.current.clear?.();
        const predicate = (q: { queryKey: readonly unknown[] }) => {
          const k = q.queryKey.join("/");
          return which === "debug"
            ? /debug|inference/.test(k)
            : which === "execution"
              ? /execution|harness|task|binding/.test(k)
              : /torchling|ai-member|ai-organizations|debug|inference|notification|thread|search|preview|message/.test(
                  k,
                );
        };
        void client.cancelQueries({ predicate }, { revert: false });
        client.removeQueries({ predicate });
      }),
    [client, domain],
  );
}
export async function readStream(
  turn: string,
  message: string,
  signal: AbortSignal,
  delta: (text: string) => void,
  refresh: () => void,
  projectId?: string,
) {
  const reconcile = () => {
    signal.throwIfAborted();
    delta("");
    refresh();
  };
  let text = "",
    done = false,
    missing = false;
  const feed = new OrderedFeed(
    turn,
    (raw) => {
      const frame = StreamFrameSchema.parse(raw);
      if (frame.messageId !== message) throw Error("消息已切换");
      if (frame.kind === "delta") {
        text += frame.text;
        delta(text);
      } else done = true;
    },
    () => {
      missing = true;
    },
  );
  const response = await fetch(base + "/turns/" + encodeURIComponent(turn) + "/stream", {
    signal,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "text/event-stream",
      ...(projectId ? { "x-rakazo-space-id": projectId } : {}),
    },
  });
  signal.throwIfAborted();
  if (response.status === 403 || response.status === 401) {
    return reconcile();
  }
  if (!response.ok || !response.body) throw Error("连接中断");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (!done && !missing) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      buffer = (buffer + part.value).replaceAll("\r\n", "\n");
      const records = buffer.split("\n\n");
      buffer = records.pop() ?? "";
      if (buffer.length > 524288) throw Error("片段过长");
      if (records.some((record) => /^event: *revoked/m.test(record))) {
        return reconcile();
      }
      for (const record of records) {
        if (done || missing) break;
        if (/^event: *snapshot/m.test(record)) {
          missing = true;
          break;
        }
        const data = /^data: *(.*)$/m.exec(record)?.[1];
        if (data) feed.accept(JSON.parse(data));
      }
    }
  } finally {
    await reader.cancel();
  }
  signal.throwIfAborted();
  if (!done && !missing) throw Error("连接中断");
  reconcile();
}
export function useTurnText(
  conversation: string | undefined,
  message: string | undefined,
  refresh: () => void,
  projectId?: string,
) {
  const key = JSON.stringify([conversation, message, projectId]);
  const [value, set] = useState({ key, text: "" });
  const ref = useRef(refresh);
  ref.current = refresh;
  useEffect(() => {
    const show = (text: string) => set({ key, text });
    show("");
    if (!conversation || !message) return;
    const ac = new AbortController(),
      signal = AbortSignal.any([ac.signal, currentGrant()]);
    void readStream(
      conversation + ":" + message,
      message,
      signal,
      show,
      () => ref.current(),
      projectId,
    ).catch(() => {
      if (!signal.aborted) {
        show("");
        ref.current();
      }
    });
    return () => ac.abort();
  }, [conversation, message, projectId, key]);
  return value.key === key ? value.text : "";
}
