import type { DocToolName } from "@rakazo/contracts/doc-engine";
import { docInputs } from "@rakazo/contracts/doc-engine";
import { z } from "zod";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
export type DocRunService = (
  ctx: RunContext,
  name: DocToolName,
  docId: string,
  input: Record<string, unknown>,
) => Promise<unknown>;
let service: DocRunService | undefined;
export function registerDocRunService(dispatch: DocRunService) {
  if (service && service !== dispatch)
    throw new Error("Document authorization service already bound");
  service = dispatch;
  return () => {
    if (service === dispatch) service = undefined;
  };
}
function handler(name: DocToolName): ToolHandler {
  return async (ctx, call) => {
    const { docId, ...args } = call.args;
    const id = z.uuid().safeParse(docId);
    const denied = name === "doc_apply_patch" && args.mode === "human_accept";
    if (denied) {
      if (service && id.success) await service(ctx, name, id.data, { mode: "human_accept" });
      return call.finish({ ok: false, status: 403, code: "HUMAN_ONLY_ACTION" });
    }
    if (!id.success || !docInputs[name].safeParse(args).success)
      return call.finish({ ok: false, status: 400, code: "INVALID_DOC_INPUT" });
    if (!service) return call.finish({ ok: false, status: 503, code: "DOC_ENGINE_UNAVAILABLE" });
    return call.finish(await service(ctx, name, id.data, args));
  };
}
export const docTools: Record<DocToolName, ToolHandler> = {
  doc_outline: handler("doc_outline"),
  doc_read_range: handler("doc_read_range"),
  doc_propose_patch: handler("doc_propose_patch"),
  doc_apply_patch: handler("doc_apply_patch"),
  doc_diff_revisions: handler("doc_diff_revisions"),
};
