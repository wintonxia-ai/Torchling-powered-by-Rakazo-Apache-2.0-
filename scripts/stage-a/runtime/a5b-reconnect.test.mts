import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, Queue } from "@rakazo/local-runtime";
import { expect, it, vi } from "vitest";
import { command, event, identity, live } from "#a5b-fixtures";
import type { Authority } from "#a5b-gateway";
import { Gateway } from "#a5b-gateway";
import { acquire } from "../../../packages/local-runtime/src/cli/lock.js";
import type { Disconnect } from "../../../packages/local-runtime/src/transport/reconnect.js";
import {
  backoff,
  closed,
  reconnect,
  rejection,
  tlsFailure,
} from "../../../packages/local-runtime/src/transport/reconnect.js";

it.each([
  { name: "stale proof", prefix: 0, lostAck: false, offline: 1, resends: [], denied: true },
  { name: "first receipt offline", prefix: 0, lostAck: false, offline: 1, resends: ["1"] },
  { name: "only final receipt offline", prefix: 1, lostAck: false, offline: 1, resends: ["2"] },
  {
    name: "two ordered receipts offline",
    prefix: 0,
    lostAck: false,
    offline: 2,
    resends: ["1", "2"],
  },
  { name: "last ACK lost", prefix: 1, lostAck: true, offline: 0, resends: [] },
  { name: "fully acknowledged", prefix: 1, lostAck: false, offline: 0, resends: [] },
  { name: "lost ACK and unseen tail", prefix: 1, lostAck: true, offline: 1, resends: ["2"] },
  {
    name: "legacy reconciliation",
    prefix: 0,
    lostAck: false,
    offline: 1,
    resends: ["1"],
    legacy: true,
  },
  {
    name: "legacy duplicate commit",
    prefix: 1,
    lostAck: true,
    offline: 0,
    resends: ["1"],
    legacy: true,
  },
])("reconciles $name after a real SQLite reopen", async (scenario) => {
  vi.useFakeTimers();
  const dir = mkdtempSync(join(tmpdir(), "a5b-resume-"));
  const db = join(dir, "queue.sqlite");
  let starts = 0;
  let publish: (f: ReturnType<typeof event>) => void = () => {
    throw Error("not started");
  };
  const committed = new Set<string>(),
    wire: string[] = [];
  const faults: unknown[] = [];
  let serverAck = 0;
  const open = (connectionId: string, localAck: number) => {
    const client = {
      connectionId,
      installationId: "i",
      deviceId: "dev",
      userId: "u",
      capabilities: ["runtime.v1"],
      v: 1 as const,
    };
    const authority: Authority = {
      authenticate: async () => true,
      reconcile: async (_, cursors) => {
        expect(cursors).toEqual(
          connectionId === "cx" ? [] : [{ runId: "r", ack: String(localAck) }],
        );
        return scenario.legacy
          ? true
          : cursors.map((c) => ({ runId: c.runId, ack: String(serverAck) }));
      },
      current: async () => live,
      async commit(_, f) {
        expect(f.connectionId).toBe(connectionId);
        committed.add(f.seq);
        while (committed.has(String(serverAck + 1))) serverAck++;
        return { conflict: false, throughSeq: String(serverAck), gap: false };
      },
      receipt: async () => {},
      reserve: async () => {
        throw Error("unexpected reservation");
      },
    };
    const gateway = new Gateway(client, authority, (frame) => {
      if (scenario.lostAck && connectionId === "cx" && frame.kind === "ack") return;
      socket.onmessage({ data: JSON.stringify(frame) });
    });
    let inbound = Promise.resolve();
    const socket = {
      readyState: 1,
      onopen() {},
      onclose() {},
      onmessage(_e: { data: string }) {},
      send(text: string) {
        const frame = JSON.parse(text);
        if (frame.kind === "event" && connectionId === "new") wire.push(frame.seq);
        inbound = inbound
          .then(() => gateway.receive(frame))
          .catch((e) => {
            faults.push(e);
          });
      },
      close(code?: number) {
        if (code) faults.push(code);
        this.readyState = 3;
        gateway.disconnect();
        this.onclose();
      },
    };
    const proof = {
      identity,
      session: "session",
      turn: "turn",
      process: "process",
      lock: "lock",
      fence: live.fence,
      authorized: true,
      throughSeq: String(localAck),
    };
    const rt = boot(
      db,
      "wss://runtime.invalid",
      { connectionId, deviceId: "dev", installationId: "i" },
      {
        preflight() {},
        resolve: async () => ({ live, identity, authorized: true }),
        proof: async () =>
          scenario.denied && connectionId === "new" ? { ...proof, lock: "other" } : proof,
        async start(_f, _guard, checkpoint, append) {
          starts++;
          checkpoint(proof);
          publish = append;
          for (let n = 1; n <= scenario.prefix; n++) append(event(n));
          return true;
        },
        interrupt: async () => false,
        decide: async () => {},
      },
      () => socket as unknown as WebSocket,
    );
    socket.onopen();
    return { gateway, rt };
  };
  const first = open("cx", 0);
  try {
    await vi.advanceTimersByTimeAsync(0);
    await first.gateway.deliver(command());
    await vi.advanceTimersByTimeAsync(0);
    expect(first.rt.queue.status("r")).toBe("finished");
    first.rt.disconnect();
    for (let n = 1; n <= scenario.offline; n++) publish(event(scenario.prefix + n));
    const localAck = scenario.lostAck ? 0 : scenario.prefix;
    expect(first.rt.queue.cursors()[0]?.ack).toBe(String(localAck));
    first.rt.queue.close();
    const second = open("new", localAck);
    try {
      await vi.advanceTimersByTimeAsync(0);
      if (scenario.denied) {
        expect(faults).toEqual([1008]);
        expect(wire).toEqual([]);
        // A hard refusal has already closed the handle. Read the durable cursor
        // from a fresh SQLite connection, including the unacknowledged event.
        const saved = new Queue(db);
        try {
          expect(saved.cursors()[0]?.ack).toBe("0");
          expect(saved.hasTail("r", "1")).toBe(true);
        } finally {
          saved.close();
        }
        expect(starts).toBe(1);
        return;
      }
      expect(faults).toEqual([]);
      expect(wire).toEqual(scenario.resends);
      const total = scenario.prefix + scenario.offline;
      expect(second.rt.queue.cursors()[0]?.ack).toBe(String(total));
      expect(committed.size).toBe(total);
      await second.gateway.deliver(command({ connectionId: "new" }));
      await vi.advanceTimersByTimeAsync(45000);
      expect(faults).toEqual([]);
      expect(starts).toBe(1);
      expect(wire).toEqual(scenario.resends);
    } finally {
      second.rt.disconnect();
      second.rt.queue.close();
    }
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("serializes 30 flaps, renegotiates a full inventory and drops superseded callbacks", async () => {
  vi.useFakeTimers();
  const jitter = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const ids = new Set<string>(),
    delays: number[] = [];
  let calls = 0;
  type Sim = {
    readyState: number;
    onopen: () => void;
    onmessage: (m: { data: string }) => void;
    onclose: (e: { code: number }) => void;
    send: (s: string) => void;
    close: () => void;
  };
  const sockets: Sim[] = [];
  const log = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const rt = boot(
    ":memory:",
    "wss://runtime.invalid",
    { connectionId: "first", deviceId: "dev", installationId: "i" },
    {
      preflight() {
        calls++;
      },
      async discover() {
        return {
          os: { platform: "win32", release: "10", arch: "x64" },
          agents: [],
          isolationVerified: false,
          nodeKind: "local",
          hostname: "local",
          runtimeVersion: "3.0.1-stage-a",
        };
      },
      async resolve() {
        throw Error("unexpected work");
      },
      async proof() {
        throw Error("unexpected proof");
      },
      async interrupt() {
        return false;
      },
      async start() {
        throw Error("duplicate");
      },
      async decide() {},
    },
    (url, id) => {
      expect(url.startsWith("wss://")).toBe(true);
      expect(ids.has(id)).toBe(false);
      ids.add(id);
      const frames: string[] = [];
      const socket: Sim = {
        readyState: 1,
        onopen() {},
        onmessage() {},
        onclose() {},
        close() {
          this.readyState = 3;
        },
        send(s) {
          const f = JSON.parse(s);
          frames.push(f.kind);
          if (f.kind === "hello")
            this.onmessage({
              data: JSON.stringify({
                kind: "inventory_challenge",
                v: 1,
                connectionId: id,
                deviceId: "dev",
                sequence: 1,
                challenge: "9182056a-c1f4-4295-b481-d40b3de660ad",
                serverNow: new Date().toISOString(),
              }),
            });
          if (f.kind === "inventory") {
            expect(frames).toEqual(["hello", "inventory"]);
            expect(rt.online()).toBe(false);
            this.onmessage({
              data: JSON.stringify({
                kind: "ready",
                v: 1,
                deviceId: "dev",
                connectionId: id,
                capabilitiesDigest: f.capabilitiesDigest,
                policy: {
                  protocolVersion: 1,
                  minClientVersion: "3.0.1-stage-a",
                  withdrawnVersions: [],
                },
              }),
            });
          }
        },
      };
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    (state, _, delay) => {
      if (state === "retrying") delays.push(delay ?? 0);
    },
  );
  try {
    for (let i = 0; i <= 30; i++) {
      const s = sockets[i]!;
      expect(sockets).toHaveLength(i + 1);
      s.onopen();
      await vi.advanceTimersByTimeAsync(0);
      expect(rt.online()).toBe(true);
      const random = i < 6 ? 0.5 : i % 2 === 0 ? 0 : 0.9;
      jitter.mockReturnValue(random);
      const stale = s.onclose;
      s.readyState = 3;
      stale({ code: i < 30 ? 1006 : 4403 });
      expect(rt.online()).toBe(false);
      expect(s.onmessage).toBeNull();
      expect(s.onopen).toBeNull();
      expect(s.onclose).toBeNull();
      expect(vi.getTimerCount()).toBe(i < 30 ? 1 : 0);
      stale({ code: 1006 });
      if (i < 30) {
        const expected = i < 6 ? Math.min(30000, 1000 * 2 ** i) : random === 0 ? 24000 : 30000;
        expect(delays[i]).toBe(expected);
        await vi.advanceTimersByTimeAsync(expected - 1);
        expect(sockets).toHaveLength(i + 1);
        await vi.advanceTimersByTimeAsync(1);
        stale({ code: 4403 });
      }
    }
    await vi.advanceTimersByTimeAsync(60000);
    expect(ids.size).toBe(31);
    expect(calls).toBe(1);
    expect(log).not.toHaveBeenCalled();
    expect(backoff(0, () => 0)).toBe(800);
    expect(backoff(1, () => 0.9)).toBe(2320);
    expect(backoff(20, () => 1)).toBe(30000);
  } finally {
    rt.disconnect();
    rt.queue.close();
    vi.useRealTimers();
    jitter.mockRestore();
    log.mockRestore();
  }
});

it.each([
  rejection(401),
  rejection(403),
  closed(4403),
  rejection(426, "client_withdrawn"),
  rejection(426, "client_too_old"),
  closed(4426),
  closed(1015),
  rejection(409),
])("obeys Retry-After then hard stops on $reason", async (refusal) => {
  vi.useFakeTimers();
  let attempts = 0;
  let drop: (failure: Disconnect) => void = () => {};
  const rt = reconnect(
    "first",
    (_id, _previous, lost) => {
      attempts++;
      drop = lost;
      return {
        close() {},
        online() {
          return false;
        },
      };
    },
    () => {},
  );
  try {
    drop(rejection(429, undefined, "61"));
    await vi.advanceTimersByTimeAsync(60999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);
    drop(refusal);
    await vi.advanceTimersByTimeAsync(300000);
    expect(attempts).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(tlsFailure({ cause: { code: "ERR_TLS_CERT_ALTNAME_INVALID" } })).toBe(true);
  } finally {
    rt.close();
    vi.useRealTimers();
  }
});

it("rejects duplicate starts and reacquires the OS file lock after abrupt process exit", () => {
  const dir = mkdtempSync(join(tmpdir(), "runtime-lock-")),
    file = join(dir, "device.lock");
  try {
    const release = acquire(file);
    try {
      expect(() => acquire(file)).toThrow("同一设备");
      acquire(join(dir, "other.lock"))();
    } finally {
      release();
    }
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        "import {acquire} from './packages/local-runtime/src/cli/lock.ts';const unlock=acquire(process.argv[1]);process.exit(79)",
        file,
      ],
      { windowsHide: true },
    );
    expect(child.status).toBe(79);
    acquire(file)();
  } finally {
    rmSync(dir, { recursive: true });
  }
});
