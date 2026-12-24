import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cadIdentity } from "../../../packages/adapters/src/doc-engine/cad-cache.ts";
import {
  cadDigest,
  checkCadOutput,
  parseCadFrames,
} from "../../../packages/adapters/src/doc-engine/cad-output.ts";
import { cadArgv } from "../../../packages/adapters/src/doc-engine/cad-sandbox.ts";
import { createCadPreviewVectors } from "../../../packages/contracts/src/doc-engine/cad-preview.ts";
import { withCadSlot } from "../v1130/collab-guard.mjs";
import { ensureEmpty, guardedExecution, proveExit } from "./cad-supervisor.mjs";

const id = "a".repeat(64);
test("all isolation arguments, no mounts, pinned single image", () => {
  const args = cadArgv(`offline/cli@sha256:${id}`, "dwg", randomUUID());
  for (const option of [
    "network=none",
    "read-only",
    "cap-drop=ALL",
    "security-opt=no-new-privileges",
    "pids-limit=64",
    "memory=3584m",
    "memory-swap=3584m",
    "cpus=2",
    "user=65534:65534",
    "ipc=none",
    "oom-score-adj=800",
    "cgroup-parent=torchling-cad.slice",
    "pull=never",
    "rm",
    "log-driver=none",
    "tmpfs=/tmp:rw,noexec,nosuid,nodev,size=768m,mode=1777",
  ])
    assert(args.includes(`--${option}`));
});
test("competing tenants have concurrency one and zero shared hits", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cad-fake-"));
  let active = 0,
    max = 0;
  const start = Promise.withResolvers(),
    finish = Promise.withResolvers();
  const secret = randomBytes(32),
    doc = randomUUID(),
    rev = randomUUID(),
    gen = randomUUID(),
    cache = new Set();
  const run = (org) =>
    withCadSlot(async () => {
      active++;
      max = Math.max(max, active);
      start.resolve();
      try {
        const loc = cadIdentity(secret, 1, org, doc, rev, id, id, gen);
        assert(!cache.has(loc.key));
        cache.add(loc.key);
        await finish.promise;
      } finally {
        active--;
      }
    }, dir);
  try {
    const a = run("a");
    await start.promise;
    await assert.rejects(run("b"), { code: "EEXIST" });
    finish.resolve();
    await a;
    await run("b");
    assert.equal(max, 1);
    assert.equal(cache.size, 2);
  } finally {
    finish.resolve();
    await rmdir(dir);
  }
});
test("lease loss kills and waits for the exact id, orphan or uncertain exit quarantines", async () => {
  const calls = [],
    lease = new AbortController();
  const fake = async (a) => {
    calls.push(a);
    return "";
  };
  let quarantined = false;
  const run = async (terminate) =>
    guardedExecution({
      signal: lease.signal,
      ms: 10000,
      execute: async (signal) => {
        lease.abort();
        signal.throwIfAborted();
      },
      terminate,
      quarantine: () => {
        quarantined = true;
      },
    });
  await assert.rejects(run(() => proveExit(id, fake)));
  assert.deepEqual(calls.slice(0, 2), [
    ["kill", id],
    ["wait", id],
  ]);
  assert(!quarantined);
  await assert.rejects(
    ensureEmpty(async () => id),
    /orphan/,
  );
  await assert.rejects(
    guardedExecution({
      signal: new AbortController().signal,
      ms: 100,
      execute: async () => {
        throw Error("truncated");
      },
      terminate: () => proveExit(id, async () => id),
      quarantine: () => {
        quarantined = true;
      },
    }),
    /unconfirmed/,
  );
  assert(quarantined);
  await assert.rejects(proveExit(id.slice(0, 12), fake));
});
test("validated framed DXF survives arbitrary chunk boundaries and fails on duplicate, digest or truncation", async () => {
  const { dxf, request, drawing } = createCadPreviewVectors(),
    bytes = Buffer.from(dxf);
  const frame = Buffer.concat([
    Buffer.from(`CAD1 dxf ${bytes.length} ${cadDigest(bytes)}\n`),
    bytes,
  ]);
  async function* chunks(b) {
    for (let n = 0; n < b.length; n += 7) yield b.subarray(n, n + 7);
  }
  const frames = await parseCadFrames(chunks(frame));
  assert.deepEqual(
    checkCadOutput(frames, request.revisionId, drawing.generation, "dxf", ["unverified"]).manifest,
    drawing,
  );
  for (const bad of [
    frame.subarray(0, -1),
    Buffer.concat([frame, frame]),
    Buffer.concat([frame.subarray(0, -1), Buffer.from("x")]),
  ])
    await assert.rejects(parseCadFrames(chunks(bad)));
});

test("deadline terminates the executor and proves exit before return", async () => {
  const events = [];
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(
      guardedExecution({
        signal: new AbortController().signal,
        ms: 5,
        execute: (signal) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
          ),
        terminate: () =>
          proveExit(id, async (args) => {
            events.push(args[0]);
            return "";
          }),
        quarantine: () => assert.fail("exit was confirmed"),
      }),
      /timed_out/,
    );
    assert.deepEqual(events, ["kill", "wait", "ps", "ps"]);
  } finally {
    clearTimeout(keepAlive);
  }
});
