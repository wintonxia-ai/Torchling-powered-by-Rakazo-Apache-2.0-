import type { compare } from "./compare.mts";
import { readBoth } from "./compare.mts";
import { arg, flag, main, print, read } from "./inventory.mts";
import type { switchWriter } from "./switch.mts";
export function rollback(
  result: ReturnType<typeof compare>,
  pointer: ReturnType<typeof switchWriter>,
  batch: string,
) {
  if (
    !result.ready ||
    result.batch !== batch ||
    pointer.cohort !== batch ||
    pointer.plan !== result.planHash ||
    pointer.previous !== "legacy" ||
    pointer.shadowHash !== result.shadowHash
  )
    throw Error("来源或指针漂移，保留差异并暂停");
  return {
    batch,
    from: pointer.writer,
    writer: pointer.previous,
    verifiedOnly: true,
    preserveNewWrites: true,
    restoreGrants: false,
  };
}
if (main(import.meta.url)) {
  if (!flag("verify-only")) throw Error("回退只验证，不覆盖现存记录");
  print(
    rollback(readBoth(), read(arg("pointer")) as ReturnType<typeof switchWriter>, arg("batch")),
  );
}
