import { IdListSchema, IdSchema } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
export function transfer(
  ancestors: readonly string[],
  from: string,
  to: string,
  kind: "delegate" | "return" = "delegate",
) {
  const chain = IdListSchema.parse(ancestors);
  if (!chain.length || chain.at(-1) !== IdSchema.parse(from) || chain.length > 4)
    throw Error("原始委派链不可核实");
  IdSchema.parse(to);
  if (kind === "return") {
    if (chain.length < 2 || chain.at(-2) !== to) throw Error("只能回传给原委派方");
    return { chain, depth: chain.length - 1, dispatch: false };
  }
  if (chain.includes(to)) throw Error("禁止循环委派");
  if (chain.length === 4) throw Error("已达三层转手上限");
  return { chain: IdListSchema.parse([...chain, to]), depth: chain.length, dispatch: true };
}

export function assertOneHop(ancestors: readonly string[], from: string, to: string) {
  try {
    const hop = transfer(ancestors, from, to);
    if (hop.depth === 1) return hop.chain;
  } catch {
    throw new ClientError("FORBIDDEN", "禁止自派或循环委派", "DELEGATION_CYCLE");
  }
  throw new ClientError("FORBIDDEN", "仅主 Bot 可以委派成员", "DELEGATION_DEPTH_LIMIT");
}
