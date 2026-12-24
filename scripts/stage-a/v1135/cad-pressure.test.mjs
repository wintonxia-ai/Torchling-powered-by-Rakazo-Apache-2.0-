import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GiB, pressure, withCadSlot } from "../v1130/collab-guard.mjs";
import { cadPressure, clear } from "./cad-supervisor.mjs";

test("health rejects a residual supervisor slot, legacy lock or quarantine before docker", async () => {
  for (const lock of [
    "/var/lib/torchling-cad/cad.lock",
    "/run/torchling-collab/cad.lock",
    "/var/lib/torchling-cad/unconfirmed",
  ]) {
    await assert.rejects(
      clear(
        async (path) => path !== lock,
        async () => assert.fail("must stop before docker"),
      ),
      /capability_disabled/,
    );
  }
  let checked = false;
  await clear(
    async () => true,
    async () => {
      checked = true;
    },
  );
  assert.equal(checked, true);
});

test("holding a real CAD slot skips only its own lock and idle checks reject a residual lock", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cad-slot-"));
  const lock = join(directory, "cad.lock");
  const checked = [];
  const isAbsent = async (file) => {
    checked.push(file);
    return file !== "/var/lib/torchling-cad/cad.lock" || !existsSync(lock);
  };
  const checkContainers = async () => checked.push("containers");
  try {
    await withCadSlot(async () => {
      assert.equal(await readFile(lock, "utf8"), String(process.pid));
      await clear(isAbsent, checkContainers, true);
      assert.deepEqual(checked, [
        "/var/lib/torchling-cad/unconfirmed",
        "/run/torchling-collab/cad.lock",
        "containers",
      ]);
      assert.ok(existsSync(lock));
    }, directory);
    assert.ok(!existsSync(lock));
    await writeFile(lock, "orphan", { flag: "wx" });
    await assert.rejects(clear(isAbsent, checkContainers, false), /capability_disabled/);
    assert.equal(await readFile(lock, "utf8"), "orphan");
  } finally {
    await rm(lock, { force: true });
    await rmdir(directory);
  }
});

const trace = (available, at = 100000) => ({
  at,
  available: available * GiB,
  peak: 20 * GiB,
  quota: 50 * GiB,
  psi: 0,
  swap: 0,
  oomKills: 0,
  cadPeak: 4 * GiB,
});
const fresh = trace(40),
  guard = { at: fresh.at, level: "open", sample: fresh };
const gate = (v, used = 4, other = 0) =>
  cadPressure(trace(v), guard, guard, other, used * GiB, 100001);
test("29/28/24/20 boundaries and remaining, not double-counted reservation", () => {
  for (const [n, level] of [
    [29, "open"],
    [28.99, "hold"],
    [28, "hold"],
    [27.99, "hold"],
    [24, "hold"],
    [23.99, "drain"],
    [20, "drain"],
    [19.99, "seal"],
  ])
    assert.equal(gate(n).level, level);
  assert(!gate(28).actions.includes("retire-idle"));
  assert(gate(27.99).actions.includes("retire-idle"));
  assert.equal(gate(33, 0).level, "open");
  assert.equal(gate(33, 0, 1).level, "hold");
  assert.equal(gate(31, 2).level, "open");
});
test("freshness, missing sample, rollback, stricter guard and peak brakes", () => {
  const check = (change, now = 100001, g = guard) =>
    cadPressure({ ...fresh, ...change }, g, guard, 0, 0, now).level;
  for (const x of [
    { swap: 1 },
    { oomKills: 1 },
    { at: 99999 },
    { cadPeak: undefined },
    { quota: 51 * GiB },
  ])
    assert.equal(check(x), "seal");
  assert.equal(check({}, 115000), "seal");
  assert.equal(check({ psi: 1 }), "hold");
  assert.equal(check({ peak: 30 * GiB }), "hold");
  assert.equal(check({}, 100001, { ...guard, level: "drain" }), "drain");
});
test("recovers only above 29 and after 60 seconds", () => {
  let prev = pressure(trace(27, 0));
  prev = pressure(trace(29, 65000), prev);
  assert.equal(prev.level, "hold");
  prev = pressure(trace(30, 70000), prev);
  assert.equal(pressure(trace(30, 129999), prev).level, "hold");
  assert.equal(pressure(trace(30, 130000), prev).level, "open");
});
