import type { RunContext } from "../runs/assembly/run-context.js";

type SpaceReader = (
  ctx: RunContext,
  ref: {
    space: string;
    entry: string;
    documentId: string;
    revisionId: string;
    offset: number;
  },
) => Promise<{ excerpt: string; size: number; media: string; nextOffset?: number }>;

// A projected file has a marker in storage and bytes only in the DOC engine.
// The run resolver stays in that engine, never in a tool argument.
let reader: SpaceReader | undefined;
export function registerSpaceReader(dispatch: SpaceReader) {
  if (reader) throw Error("Space document reader already bound");
  reader = dispatch;
  return () => {
    if (reader === dispatch) reader = undefined;
  };
}
export const readSpaceDocument: SpaceReader = async (ctx, ref) => {
  if (!reader) throw Error("Space document reader unavailable");
  return reader(ctx, ref);
};
