import { z } from "zod";
import { documentAnchor } from "./core.js";

const base = { baseRevisionId: z.uuid(), baseEtag: z.string().min(8).max(128) };
const changes = {
  ops: z
    .array(
      z.strictObject({
        op: z.enum(["replace_block", "replace_range", "replace_text", "replace_lines"]),
        get anchor() {
          return documentAnchor;
        },
        beforeText: z.string().max(100000),
        afterText: z.string().max(100000),
      }),
    )
    .min(1)
    .max(200),
  rationale: z.string().trim().min(1).max(1000),
};
export const humanAccept = z.strictObject({
  mode: z.literal("human_accept"),
  patchId: z.uuid(),
  ...base,
});
export const botDirect = z.strictObject({
  mode: z.literal("bot_direct"),
  botId: z.string().trim().min(1).max(160),
  workId: z.uuid(),
  attemptId: z.uuid(),
  ...base,
  ...changes,
});
export const applyDocumentPatch = z.discriminatedUnion("mode", [humanAccept, botDirect]);
export const docInputs = {
  doc_outline: z.strictObject({ revisionId: z.uuid().optional() }),
  doc_read_range: z.strictObject({
    revisionId: z.uuid().optional(),
    get anchor() {
      return documentAnchor;
    },
    maxChars: z.int().positive().max(100000).optional(),
  }),
  doc_propose_patch: z.strictObject({
    ...base,
    ...changes,
    workId: z.uuid().optional(),
    attemptId: z.uuid().optional(),
  }),
  doc_apply_patch: applyDocumentPatch,
  doc_diff_revisions: z.strictObject({ fromRevisionId: z.uuid(), toRevisionId: z.uuid() }),
};
export type DocToolName = keyof typeof docInputs;
export type PatchInput = z.infer<typeof applyDocumentPatch>;
export type ProposalInput = z.infer<typeof docInputs.doc_propose_patch>;
export type DocOp = ProposalInput["ops"][number];
