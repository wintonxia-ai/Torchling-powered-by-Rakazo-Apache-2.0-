import { createHmac } from "node:crypto";
import { open, readFile, rename, statfs, unlink, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
export const GiB = 2 ** 30;
export const cacheLimit = 50 * GiB;
const root = "/run/torchling-collab";
export function pressure(sample, previous) {
  const { at, available, swap, psi, quota, peak, oomKills } = sample;
  const valid =
    [at, available, swap, psi, quota, peak, oomKills].every((n) => Number.isFinite(n) && n >= 0) &&
    quota > 0 &&
    quota <= cacheLimit &&
    swap === 0 &&
    oomKills === 0;
  const low = available / GiB;
  let level =
    !valid || low < 20
      ? "seal"
      : low < 24
        ? "drain"
        : low < 29 || psi > 0 || peak > 33.4 * GiB
          ? "hold"
          : "open";
  const healthy = level === "open" && low > 29;
  const since = healthy ? (previous?.since ?? at) : undefined;
  if (level === "open" && previous?.level !== "open" && (since === undefined || at - since < 60000))
    level = "hold";
  const actions = [];
  if (level !== "open") actions.push("close-admission", "pause-conversions", "preview-only");
  if (low < 28) actions.push("retire-idle");
  if (level === "drain" || level === "seal") actions.push("stop-cad", "drain-cloud");
  if (level === "seal") actions.push("seal-writes", "retain-recovery", "release-non-db", "alert");
  const batch = level === "open" ? Math.min(4, (previous?.batch ?? 0) + 1) : 0;
  return {
    at,
    level,
    since,
    batch,
    actions,
    accepted: valid && low >= 28 && peak <= 33.4 * GiB,
    stable: valid && low >= 29 && psi === 0 && peak <= 33.4 * GiB,
  };
}
export function roomFits({ gate, available, other, engine, used, measuredPeak, active }) {
  if (
    ![available, other, used, measuredPeak, active].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !measuredPeak ||
    gate.level !== "open" ||
    !["office", "yjs"].includes(engine)
  )
    return false;
  const budget = (engine === "office" ? 4608 : 512) * 2 ** 20;
  return (
    active < gate.batch &&
    used + measuredPeak <= budget &&
    other <= 28.4 * GiB &&
    available - measuredPeak >= 29 * GiB
  );
}
// All CAD starters share this directory. An abandoned lock requires operator reconciliation.
export async function withCadSlot(work, directory = root) {
  const path = `${directory}/cad.lock`;
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(String(process.pid));
    return await work();
  } finally {
    await handle.close();
    await unlink(path);
  }
}
export function cacheKey(secret, org, doc, revision, digest) {
  if (
    !secret ||
    Buffer.byteLength(secret) < 32 ||
    ![org, doc, revision].every((v) => typeof v === "string" && v.length) ||
    !/^[a-f0-9]{64}$/.test(digest)
  )
    throw Error("invalid cache identity");
  return createHmac("sha256", secret)
    .update(JSON.stringify([org, doc, revision, digest]))
    .digest("hex");
}
// Only return keys of reproducible derivatives. The volume owner must recheck live references before unlink.
export function evictionPlan(entries, now, quota = cacheLimit) {
  if (!Number.isSafeInteger(quota) || quota <= 0 || quota > cacheLimit)
    throw Error("missing cache hard limit");
  let bytes = entries.reduce((sum, item) => sum + item.bytes, 0);
  const remove = [];
  for (const item of entries.toSorted((a, b) => a.lastUsed - b.lastUsed)) {
    if (
      item.kind !== "derived" ||
      item.active !== false ||
      item.reproducible !== true ||
      item.pinned !== false
    )
      continue;
    if (now - item.lastUsed >= 30 * 86400000 || bytes > quota) {
      remove.push(item.key);
      bytes -= item.bytes;
    }
  }
  return { remove, bytes, stop: bytes > quota };
}
export async function hostSample() {
  const [mem, pressureText, volume, events] = await Promise.all([
    readFile("/proc/meminfo", "utf8"),
    readFile("/proc/pressure/memory", "utf8"),
    statfs("/srv/torchling/collab-cache"),
    readFile("/sys/fs/cgroup/torchling.slice/torchling-collab.slice/memory.events", "utf8"),
  ]);
  const amount = (name) => Number(mem.match(new RegExp(`^${name}:\\s+(\\d+) kB`, "m"))?.[1]) * 1024;
  const available = amount("MemAvailable");
  return {
    at: Date.now(),
    available,
    swap: amount("SwapTotal"),
    peak: amount("MemTotal") - available,
    psi: Number(pressureText.match(/^full avg10=([\d.]+)/m)?.[1]),
    quota: volume.blocks * volume.bsize,
    oomKills: Number(events.match(/^oom_kill (\d+)/m)?.[1]),
  };
}
export async function watch() {
  let prior;
  for (;;) {
    let sample;
    try {
      sample = await hostSample();
    } catch {
      sample = { at: Date.now(), available: 0 };
    }
    const gate = pressure(sample, prior);
    await writeFile(`${root}/guard.next`, JSON.stringify({ ...gate, sample }), { mode: 0o640 });
    await rename(`${root}/guard.next`, `${root}/guard.json`);
    if (prior?.level !== gate.level) console.log(JSON.stringify(gate));
    prior = gate;
    await sleep(5000);
  }
}
if (import.meta.main && process.argv.includes("--watch")) {
  void watch().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
