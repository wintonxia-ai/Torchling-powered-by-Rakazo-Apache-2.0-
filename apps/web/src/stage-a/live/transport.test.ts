// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { connectStatus, readStream, watch } from "./transport";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("stays closed until a matching snapshot after handshake timeout or disconnect", async () => {
  vi.useFakeTimers();
  const sockets: Socket[] = [];
  class Socket {
    constructor() {
      sockets.push(this);
    }
    close = vi.fn();
    onmessage!: (e: { data: string }) => void;
    onclose!: (e: { code: number }) => void;
    frame(id: string) {
      this.onmessage({
        data: JSON.stringify({
          kind: "snapshot",
          subscriptionId: id,
          seq: "1",
          accessEpoch: "1",
          object: { id: "m", digest: "a".repeat(64), rev: "3" },
        }),
      });
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  const events: string[] = [];
  const stop = watch((e) => events.push(e));
  const close = connectStatus("s", "space");
  try {
    sockets[0]!.frame("other");
    await vi.advanceTimersByTimeAsync(9000);
    expect(events).toEqual(["lost"]);
    sockets[0]!.frame("s");
    expect(events).toEqual(["lost"]);
    sockets[1]!.frame("s");
    sockets[1]!.onclose({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(events).toEqual(["lost", "refresh", "lost"]);
    sockets[2]!.frame("s");
    sockets[2]!.onclose({ code: 1008 });
    await vi.advanceTimersByTimeAsync(30000);
    expect(events.slice(-2)).toEqual(["refresh", "revoked"]);
    expect(sockets).toHaveLength(3);
  } finally {
    stop();
    close();
  }
});

it.each([403, 200])("reconciles the project turn locally on stream denial (%s)", async (status) => {
  const global = vi.fn(),
    clear = vi.fn(),
    history = vi.fn();
  const off = watch(global);
  const fetchStream = vi.fn(async () => new Response("event: revoked\n\n", { status }));
  vi.stubGlobal("fetch", fetchStream);
  try {
    await readStream("dm:1", "1", new AbortController().signal, clear, history, "project");
    expect(fetchStream).toHaveBeenCalledWith(
      expect.stringContaining("/dm%3A1/stream"),
      expect.objectContaining({
        headers: { Accept: "text/event-stream", "x-rakazo-space-id": "project" },
      }),
    );
    expect(clear).toHaveBeenCalledWith("");
    expect(history).toHaveBeenCalledOnce();
    expect(global).not.toHaveBeenCalled();
  } finally {
    off();
  }
});
