import { expect, it, vi } from "vitest";
import type { Harness } from "../harness/session.js";
import { Turn } from "../harness/turn.js";
import { command, header, identity, live } from "../queue/fixtures.js";
import { Queue } from "../queue/store.js";
import { connect } from "../transport/socket.js";
import { boot } from "./index.js";

it("outbound WSS, accepted before launch, heartbeat cannot extend the lease", async () => {
  vi.useFakeTimers();
  const lease = { ...live, expiresAt: new Date(Date.now() + 16000).toISOString() };
  const stop = vi.fn(async () => true);
  const sent: string[] = [];
  const socket = {
    readyState: 1,
    send: (text: string) => sent.push(JSON.parse(text).kind),
    close() {
      socket.onclose();
    },
    onopen: () => {},
    onclose: () => {},
    onmessage: (_e: { data: string }) => {},
  };
  const start = vi.fn(async () => {
    expect(sent).toContain("accepted");
    return false;
  });
  const rt = boot(
    ":memory:",
    "wss://runtime.invalid",
    { connectionId: "cx", deviceId: "dev", installationId: "i" },
    {
      preflight() {},
      resolve: async () => ({ live: lease, identity, authorized: true }),
      start,
      interrupt: stop,
      proof: async () => {
        throw Error("unavailable");
      },
      decide: async () => {},
    },
    (url) => {
      expect(url).toBe("wss://runtime.invalid/v1/runtime/connect");
      return socket as unknown as WebSocket;
    },
  );
  try {
    socket.onopen();
    const data = JSON.stringify(command({ lease }));
    socket.onmessage({ data });
    socket.onmessage({ data });
    await vi.advanceTimersByTimeAsync(15000);
    expect(start).toHaveBeenCalledOnce();
    expect(sent).toEqual(["hello", "accepted", "accepted", "heartbeat"]);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(stop).toHaveBeenCalledOnce();
    expect(rt.queue.status("r")).toBe("finished");
  } finally {
    rt.disconnect();
    rt.queue.close();
    vi.useRealTimers();
  }
});
it("rejects unencrypted or credential-bearing URLs before connecting", () => {
  const q = new Queue(":memory:");
  try {
    for (const url of [
      "ws://runtime.invalid",
      "wss://test@runtime.invalid",
      "wss://runtime.invalid/?a=1",
    ])
      expect(() => connect(url, { ...header, installationId: "i" }, q, async () => {})).toThrow();
  } finally {
    q.close();
  }
});
it("pins the approved effect, rejects tampering and consumes each denial once", async () => {
  const respond = vi.fn(),
    checkpoint = vi.fn();
  const harness: Harness = {
    probe: async () => ({ enabled: true }),
    open: async () => "s",
    prompt: async () => ({ threadId: "s", turnId: "t" }),
    async *events() {
      yield {
        kind: "permission",
        threadId: "s",
        turnId: "t",
        rpcId: "number:42",
        effect: "file",
        itemId: "item",
        requestDigest: "a".repeat(64),
      };
      yield { kind: "terminal", threadId: "s", turnId: "t", status: "completed" };
    },
    resume: async () => "s",
    respondPermission: respond,
    cancel: async () => ({ status: "interrupted", exit: 0 }),
    close: async () => 0,
  };
  const turn = new Turn(harness);
  const result = await turn.run(
    command(),
    {
      cwd: "workspace",
      model: "model",
      input: "test",
      identity,
      lock: "l",
      process: "p",
      cursor: "0",
    },
    {
      guard() {},
      checkpoint,
      inspect: async () => ({
        target: command().spec,
        count: 1,
        bytes: 1,
        contentDigest: "a".repeat(64),
      }),
      request(req) {
        expect(() =>
          turn.decide({ ...req, decision: "allow", effect: { ...req.effect, bytes: 2 } }),
        ).toThrow();
        turn.decide({ ...req, decision: "deny" });
        expect(() => turn.decide({ ...req, decision: "allow" })).toThrow();
      },
    },
  );
  expect(checkpoint).toHaveBeenCalledOnce();
  expect(result.exit).toBe(0);
  expect(respond).toHaveBeenCalledWith("number:42", false);
});
