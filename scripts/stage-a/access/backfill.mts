import { arg, exportSchema, hash, main, print, read } from "./inventory.mts";
import { plan, resolveOld } from "./plan.mts";

// Immutable shadow records. Production storage commits each source hash once, inside its short transaction.
export function backfill(input: unknown, expected: string, batch: string, revision: string) {
  const s = exportSchema.parse(input),
    p = plan(s);
  if (p.planHash !== expected || s.scope !== batch || s.revision !== revision)
    throw Error("批次、来源或修订漂移");
  const rows = p.rows.map((entry, i) => {
    const old = s.rows[i];
    if (entry.unresolved || !old || hash(old) !== entry.sourceHash)
      return { sourceHash: entry.sourceHash, paused: true, reason: entry.reason };
    const projection = resolveOld(old);
    if (hash(projection) !== entry.afterHash) throw Error("双读摘要不一致");
    return { sourceHash: entry.sourceHash, paused: false, original: old.original, projection };
  });
  return { batch, revision, planHash: p.planHash, rows };
}
export type Shadow = ReturnType<typeof backfill>;
if (main(import.meta.url))
  print(backfill(read(arg("snapshot")), arg("plan"), arg("batch"), arg("expected-revision")));
