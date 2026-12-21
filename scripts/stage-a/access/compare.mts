import type { Shadow } from "./backfill.mts";
import { arg, exportSchema, flag, hash, main, print, read, sha } from "./inventory.mts";
import { plan, resolveOld } from "./plan.mts";

export function compare(input: unknown, shadow: Shadow) {
  const s = exportSchema.parse(input),
    p = plan(s);
  if (
    s.scope !== shadow.batch ||
    s.revision !== shadow.revision ||
    shadow.planHash !== p.planHash ||
    shadow.rows.length !== s.rows.length
  )
    throw Error("批次或计划不一致");
  let paused = 0,
    drift = 0;
  for (const [i, b] of shadow.rows.entries()) {
    const old = s.rows[i],
      expected = p.rows[i];
    if (!old || !expected || b.sourceHash !== hash(old)) {
      drift++;
      continue;
    }
    if (expected.unresolved || b.paused) {
      paused++;
      continue;
    }
    const n = b.projection;
    if (
      !n ||
      !b.original ||
      b.original !== old.original ||
      hash(resolveOld(old)) !== hash(n) ||
      sha(Buffer.from(n.userBytes, "base64")) !== old.selfHash ||
      n.id !== old.botId ||
      n.org !== old.org ||
      n.space !== old.space ||
      old.revoked.some((k) => n.active.includes(k))
    )
      drift++;
  }
  return {
    batch: s.scope,
    planHash: p.planHash,
    shadowHash: hash(shadow),
    total: s.rows.length,
    drift,
    paused,
    ready: drift === 0 && paused === 0,
  };
}
export function readBoth() {
  return compare(read(arg("snapshot")), read(arg("shadow")) as Shadow);
}
if (main(import.meta.url)) {
  if (!flag("read-both") || !flag("no-dispatch")) throw Error("禁止双派发");
  const result = readBoth();
  print(result);
  if (!result.ready) process.exitCode = 1;
}
