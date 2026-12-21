import type { compare } from "./compare.mts";
import { readBoth } from "./compare.mts";
import { arg, flag, main, print } from "./inventory.mts";
export function switchWriter(
  result: ReturnType<typeof compare>,
  cohort: string,
  plan: string,
  writer: string,
  closed: boolean,
) {
  if (
    !closed ||
    !writer ||
    writer === "legacy" ||
    !result.ready ||
    result.batch !== cohort ||
    result.planHash !== plan
  )
    throw Error("切换条件未满足");
  return { cohort, plan, writer, previous: "legacy", shadowHash: result.shadowHash };
}
if (main(import.meta.url))
  print(
    switchWriter(
      readBoth(),
      arg("cohort"),
      arg("plan"),
      arg("writer"),
      flag("drained") && flag("reconciled"),
    ),
  );
