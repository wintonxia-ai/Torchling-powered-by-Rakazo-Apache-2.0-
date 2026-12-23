// Run pair-e2e.mts with A5B_CLI and A5B_CLOCK_LEGACY pointing at the two extracted bin/main.mjs files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RuntimeService } from "../../../apps/api/src/torchling/stage-a-gateway/runtime.js";
import { digest } from "../../../packages/local-runtime/src/transport/protocol.js";

type Context = {
  native: RuntimeService;
  command(
    args: string[],
    input?: string,
    trusted?: boolean,
    probe?: { version: string; skew: number; mode: string; engine?: string },
  ): {
    stop(): Promise<void>;
    log(): string;
    end(code: number): Promise<string>;
  };
  dir: string;
  id: string;
  token: string;
  wss: string;
  cert: string;
  pgVersion: string;
  waitUntil(test: () => boolean): Promise<void>;
  snapshot(): Promise<{
    last_capabilities_at: Date;
    capabilities_digest: string;
    runtime_version: string;
  }>;
  drop(): void;
  connections(): number;
};
export async function clockMatrix(ctx: Context) {
  const { dir, id, command, native, connections, waitUntil, snapshot, pgVersion } = ctx;
  assert.match(pgVersion, /^15\./);
  const rows: object[] = [];
  const slot = () => native.find(id);
  const released = () => waitUntil(() => !slot());
  const status = async () => JSON.parse(await command(["status"]).end(0)).devices[0];
  const current = "3.0.8",
    legacy = "3.0.6";
  const system = process.env;
  const tool = join(dir, "engine");
  mkdirSync(tool);
  const src = join(tool, "ClockEngine.cs");
  const engine = join(tool, "codex.exe");
  const marker = join(dir, "probe.pid");
  writeFileSync(
    src,
    `using System;
  using System.Diagnostics;
  using System.IO;
  class ClockEngine {
    static void Main() {
      string p=Path.Combine(Environment.GetEnvironmentVariable("TEMP"),"probe.pid");
      if(File.Exists(p+".arm") && !File.Exists(p)) {
        File.WriteAllText(p,Process.GetCurrentProcess().Id.ToString());
        System.Threading.Thread.Sleep(30000);
      }
      Console.WriteLine("diagnostic fixture");
    }
  }`,
  );
  execFileSync(
    join(system.SystemRoot ?? "", "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
    ["/nologo", "/platform:x64", "/out:" + engine, src],
    { windowsHide: true },
  );
  async function accepted(version: string, skew: number, mode = "normal") {
    const before = connections();
    const start = Date.now();
    const client = command(["start"], "", true, {
      version,
      skew,
      mode,
      engine: mode === "normal" ? undefined : engine,
    });
    let cancelMs: number | undefined;
    if (mode === "cancel") {
      await waitUntil(() => existsSync(marker) && !!readFileSync(marker, "utf8"));
      const pid = Number(readFileSync(marker, "utf8"));
      process.kill(pid, 0);
      assert(!slot()?.gateway.readyForDispatch());
      const at = Date.now();
      ctx.drop();
      await waitUntil(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch (error) {
          assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
          return true;
        }
      });
      cancelMs = Date.now() - at;
      assert(cancelMs < 5000);
      assert(!client.log().includes("probeMs="));
    }
    await waitUntil(() => client.log().includes("已连接并完成对账"));
    const elapsedMs = Date.now() - start;
    const row = await snapshot();
    assert.equal(row.runtime_version, version);
    assert.match(row.capabilities_digest, /^[a-f0-9]{64}$/);
    assert(
      row.last_capabilities_at.getTime() >= start &&
        row.last_capabilities_at.getTime() <= Date.now() + 1,
    );
    assert(slot()?.gateway.readyForDispatch() && !slot()?.gateway.readyForDispatch(true));
    const { lastState } = await status();
    assert.equal(lastState, "已对账");
    assert.equal(client.log().includes("wire=inventory_challenge"), version === current);
    const probeMs = Number(client.log().match(/probeMs=(\d+)/)?.[1]);
    if (mode === "slow") assert(probeMs >= 50000 && probeMs <= 60000);
    const attempts = connections() - before;
    assert.equal(attempts, mode === "cancel" ? 2 : 1);
    assert.equal(client.log().split("wire=ready").length - 1, 1);
    let refresh: boolean | undefined;
    if (skew === 86000 && version === current) {
      refresh = await native.requestProbe(id, randomUUID());
      assert(refresh && (await snapshot()).last_capabilities_at > row.last_capabilities_at);
    }
    await client.stop();
    await released();
    rows.push({
      version,
      skew,
      mode,
      attempts,
      elapsedMs,
      probeMs,
      lastState,
      ...row,
      refresh,
      cancelMs,
    });
  }
  for (const skew of [86000, 3600000, -600000]) await accepted(current, skew);
  for (const skew of [0, 59000, -59000]) await accepted(legacy, skew);
  for (const [version, skew, mode, reason] of [
    [legacy, 86000, "normal", "inventory_clock_skew"],
    [legacy, -61000, "normal", "inventory_clock_skew"],
    [current, 0, "tamper", "inventory_digest_invalid"],
  ] as const) {
    const before = await snapshot();
    const client = command(["start"], "", true, { version, skew, mode });
    const log = await client.end(1);
    assert(log.includes("wire=" + reason));
    assert(!log.includes("wire=ready") && !log.includes("wire=dispatch") && !log.includes("重连"));
    await released();
    assert.deepEqual(await snapshot(), before);
    const { lastState, lastReason } = await status();
    if (version === current) {
      assert(log.includes("能力上报被拒（" + reason + "）"));
      assert.equal(lastState, "能力上报被拒");
      assert.equal(lastReason, reason);
    }
    rows.push({
      version,
      skew,
      mode,
      reason,
      ready: false,
      dispatch: false,
      unchanged: true,
      lastState,
      lastReason,
    });
  }
  const { WebSocket } = createRequire(resolve("apps/api/package.json"))("ws");
  const facts = {
    runtimeVersion: current,
    os: { platform: "win32", release: "10", arch: "x64" },
    isolationVerified: false,
    agents: [],
  };
  // Exercise the 3.0.7 challenge and strict hello shape independently of
  // the pre-challenge 3.0.6 binary used by pair-e2e.
  {
    const connectionId = randomUUID();
    const runtimeVersion = "3.0.7";
    const ws = new WebSocket(ctx.wss, {
      ca: readFileSync(ctx.cert),
      headers: {
        Authorization: "Bearer " + ctx.token,
        "x-runtime-space": "s",
        "x-runtime-connection": connectionId,
        "x-runtime-version": runtimeVersion,
        "x-runtime-protocol": "1",
      },
    });
    const read = async () =>
      JSON.parse(String((await once(ws, "message", { signal: AbortSignal.timeout(5000) }))[0]));
    const hdr = { connectionId, deviceId: id, v: 1 };
    await once(ws, "open");
    try {
      ws.send(JSON.stringify({ ...hdr, kind: "hello", installationId: id, cursors: [] }));
      const challenge = await read();
      assert.equal(challenge.kind, "inventory_challenge");
      const inventory = { ...facts, runtimeVersion };
      ws.send(
        JSON.stringify({
          ...hdr,
          ...inventory,
          kind: "inventory",
          nodeKind: "local",
          hostname: "test",
          capabilitiesDigest: digest(inventory),
          probedAt: challenge.serverNow,
          probeMs: 0,
          sequence: challenge.sequence,
          challenge: challenge.challenge,
        }),
      );
      const ready = await read();
      assert.equal(ready.kind, "ready");
      assert(!("harnessEnvelopeV1" in ready));
      rows.push({ version: runtimeVersion, mode: "legacy-v1-frames", ready: true });
    } finally {
      ws.close();
    }
    await released();
  }
  let previous = "";
  for (const [mode, reason] of [
    ["missing", "inventory_challenge_invalid"],
    ["cross", "inventory_challenge_invalid"],
    ["replay", "inventory_challenge_invalid"],
    ["descending", "inventory_out_of_order"],
    ["stale_timestamp", "inventory_stale"],
    ["expired", "inventory_stale"],
  ] as const) {
    const connectionId = randomUUID();
    const ws = new WebSocket(ctx.wss, {
      ca: readFileSync(ctx.cert),
      headers: {
        Authorization: "Bearer " + ctx.token,
        "x-runtime-space": "s",
        "x-runtime-connection": connectionId,
        "x-runtime-version": current,
        "x-runtime-protocol": "1",
      },
    });
    const hdr = { connectionId, deviceId: id, v: 1 };
    const send = (f: object) => ws.send(JSON.stringify({ ...hdr, ...f }));
    const read = async () =>
      JSON.parse(String((await once(ws, "message", { signal: AbortSignal.timeout(5000) }))[0]));
    const seen: string[] = [];
    ws.on("message", (data: Buffer) => seen.push(JSON.parse(String(data)).kind));
    await once(ws, "open");
    send({ kind: "hello", installationId: id, cursors: [] });
    const first = await read();
    assert.equal(first.kind, "inventory_challenge");
    const gateway = slot()!.gateway;
    assert(!gateway.readyForDispatch(true));
    assert(!gateway.readyForDispatch());
    const frame = {
      kind: "inventory",
      ...facts,
      nodeKind: "local",
      hostname: "test",
      capabilitiesDigest: digest(facts),
      probedAt: first.serverNow,
      probeMs: 0,
      sequence: first.sequence,
      challenge: first.challenge,
      probeRequestId: undefined,
    };
    let pending: Promise<void> | undefined;
    if (mode === "replay" || mode === "descending") {
      send(frame);
      assert.equal((await read()).kind, "ready");
      if (mode === "descending") {
        const next = read();
        pending = assert.rejects(native.requestProbe(id, randomUUID()));
        const second = await next;
        assert.equal(second.sequence, 2);
        assert.notEqual(first.challenge, second.challenge);
        Object.assign(frame, {
          probedAt: second.serverNow,
          challenge: second.challenge,
          probeRequestId: second.probeRequestId,
        });
      }
    }
    if (mode === "missing") frame.challenge = undefined;
    if (mode === "cross") {
      assert(previous && previous !== first.challenge);
      frame.challenge = previous;
    }
    if (mode === "stale_timestamp")
      frame.probedAt = new Date(Date.parse(first.serverNow) - 61000).toISOString();
    previous = first.challenge;
    const before = await snapshot();
    seen.length = 0;
    const started = performance.now();
    if (mode === "expired") {
      const timer = setInterval(() => send({ kind: "heartbeat", active: [] }), 14000);
      try {
        await delay(61000);
      } finally {
        clearInterval(timer);
      }
    }
    const closed = once(ws, "close", { signal: AbortSignal.timeout(5000) });
    send(frame);
    assert.equal((await read()).reason, reason);
    const [code] = await closed;
    await pending;
    assert.equal(code, 1008);
    assert.deepEqual(seen, ["inventory_rejected"]);
    assert(!gateway.readyForDispatch() && !gateway.readyForDispatch(true));
    await released();
    assert.deepEqual(await snapshot(), before);
    rows.push({
      mode,
      reason,
      code,
      elapsedMs: Math.round(performance.now() - started),
      unchanged: true,
      readyAfterRejection: false,
      dispatch: false,
    });
  }
  writeFileSync(marker + ".arm", "1");
  await accepted(current, 0, "cancel");
  await accepted(current, 0, "slow");
  return { pgVersion, rows };
}
