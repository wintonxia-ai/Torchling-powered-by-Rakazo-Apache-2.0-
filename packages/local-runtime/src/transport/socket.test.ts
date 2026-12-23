import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { probeEngines } from "../discovery/bounded.js";
import { runtimeVersion } from "../discovery/probe-agents.js";
import { Queue } from "../queue/store.js";
import { connect } from "./socket.js";

afterEach(() => vi.useRealTimers());
it("starts the 45s ready clock after sending inventory even when wall time jumps", async () => {
  vi.useFakeTimers();
  const queue = new Queue(":memory:");
  const lost = vi.fn();
  const header = { v: 1, deviceId: "dev", connectionId: "conn" };
  const socket = {
    readyState: 1,
    onopen() {},
    onmessage(_event: { data: string }) {},
    send: vi.fn(),
    close: vi.fn(),
  };
  const scan = vi.fn(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 50000));
    return {
      nodeKind: "local" as const,
      os: { platform: "win32" as const, arch: "x64", release: "10" },
      runtimeVersion,
      agents: [],
      hostname: "test",
      isolationVerified: false,
    };
  });
  const link = connect(
    "wss://runtime.invalid",
    { ...header, installationId: "dev" },
    queue,
    async () => {},
    () => socket as unknown as WebSocket,
    scan,
    lost,
  );
  try {
    socket.onopen();
    expect(scan).not.toHaveBeenCalled();
    const challenge = randomUUID();
    socket.onmessage({
      data: JSON.stringify({
        ...header,
        kind: "inventory_challenge",
        serverNow: new Date(0).toISOString(),
        challenge,
        sequence: 1,
      }),
    });
    await vi.advanceTimersByTimeAsync(45000);
    vi.setSystemTime(Date.now() + 3600000);
    await vi.advanceTimersByTimeAsync(5000);
    const messages = socket.send.mock.calls.map(([line]) => JSON.parse(line));
    expect(messages.filter((f) => f.kind === "heartbeat")).toHaveLength(3);
    expect(messages.at(-1)).toMatchObject({
      kind: "inventory",
      challenge,
      sequence: 1,
      probeMs: 50000,
      probedAt: new Date(50000).toISOString(),
    });
    await vi.advanceTimersByTimeAsync(44999);
    expect(lost).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(lost).toHaveBeenCalledWith({ reason: "network", phase: "ready" });
  } finally {
    link.close();
    queue.close();
  }
});
it("limits probes to two and cancels queued work before it starts", async () => {
  const controller = new AbortController();
  const started: number[] = [];
  const run = probeEngines(
    [1, 2, 3, 4],
    async (id) => {
      started.push(id);
      await delay(10000, undefined, { signal: controller.signal });
    },
    controller.signal,
  );
  controller.abort();
  await expect(run).rejects.toThrow();
  expect(started).toEqual([1, 2]);
});
