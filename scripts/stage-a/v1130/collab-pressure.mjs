import { readFile } from "node:fs/promises";
import { GiB, pressure, roomFits } from "./collab-guard.mjs";

// Deterministic offline trace replay only. This must never create load on the deployment host.
export const trace = [32, 32, 29, 28.5, 27, 23, 19, 31, 31, 31, 31, 31].map((v, i) => ({
  at: 30000 * i,
  available: v * GiB,
  swap: 0,
  psi: 0,
  quota: 50 * GiB,
  peak: (64 - v) * GiB,
  oomKills: 0,
}));
export function replay(samples) {
  if (!Array.isArray(samples) || !samples.length) throw Error("empty trace");
  const windows = [];
  let prev;
  for (const sample of samples) {
    if (prev && sample.at <= prev.at) throw Error("nonmonotonic sample");
    const gate = pressure(sample, prev);
    windows.push({
      at: gate.at,
      level: gate.level,
      actions: gate.actions,
      native: roomFits({
        gate,
        available: sample.available,
        other: 28 * GiB,
        engine: "yjs",
        used: 0,
        measuredPeak: 256 * 2 ** 20,
        active: 0,
      }),
      office: roomFits({
        gate,
        available: sample.available,
        other: 28 * GiB,
        engine: "office",
        used: 0,
        measuredPeak: 2 * GiB,
        active: 0,
      }),
      accepted: gate.accepted,
    });
    prev = gate;
  }
  return {
    offline: true,
    windows,
    minimumGiB: Math.min(...samples.map((s) => s.available)) / GiB,
    peakGiB: Math.max(...samples.map((s) => s.peak)) / GiB,
    accepted: windows.every((w) => w.accepted),
  };
}
if (import.meta.main) {
  const file = process.argv[2];
  const result = replay(file ? JSON.parse(await readFile(file, "utf8")) : trace);
  console.log(JSON.stringify(result));
  if (file && !result.accepted) process.exitCode = 1;
}
