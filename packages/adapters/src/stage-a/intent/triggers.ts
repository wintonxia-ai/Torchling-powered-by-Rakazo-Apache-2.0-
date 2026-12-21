import type { Trigger } from "@rakazo/contracts/stage-a";
import { TriggerSchema } from "@rakazo/contracts/stage-a";
export type Change = "goal" | "scope" | "risk" | "rules" | "logic";
export function triggers(
  input: readonly Trigger[],
  changes: readonly Change[],
  validPrior: boolean,
  child = false,
) {
  const reasons = new Set(input.map((x) => TriggerSchema.parse(x)));
  if (!reasons.size) throw Error("缺少触发依据");
  const chat = [...reasons].every((x) => x === "01" || x === "02");
  if (chat && !changes.length && !child) return { reasons: [...reasons], mode: "silent" as const };
  if (changes.includes("goal")) reasons.add("07");
  if (changes.includes("logic")) reasons.add("08");
  const workflow = reasons.has("12") || reasons.has("05") || reasons.has("08");
  if (
    !validPrior &&
    (child || ![...reasons].some((x) => ["03", "04", "05", "06", "07", "08"].includes(x)))
  )
    reasons.add(workflow ? "05" : "04");
  const formal = [...reasons].some((x) => ["03", "04", "05", "06", "07", "08"].includes(x));
  const mode =
    validPrior &&
    (child || reasons.has("12") || !formal) &&
    !reasons.has("06") &&
    !reasons.has("07") &&
    !reasons.has("08")
      ? changes.length
        ? "delta"
        : "reuse"
      : validPrior && changes.length && child
        ? "delta"
        : "full";
  return { reasons: [...reasons].sort(), mode };
}
