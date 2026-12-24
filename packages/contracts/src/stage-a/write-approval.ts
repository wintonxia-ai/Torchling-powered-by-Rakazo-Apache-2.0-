import { z } from "zod";
import {
  CountSchema,
  DigestSchema,
  IdSchema,
  RefSchema,
  RevisionSchema,
  UtcSchema,
} from "./common.js";
import { WriteEffectSchema } from "./permission.js";
import { runtimeScopeInput as legacyScope } from "./scope-digest.js";

export const WriteModeSchema = z.enum(["approve_writes", "workspace_write_approved"]);
export type WriteMode = z.infer<typeof WriteModeSchema>;
export function isWriteMode(mode: unknown): mode is WriteMode {
  return mode === "approve_writes" || mode === "workspace_write_approved";
}
const commit = z.string().regex(/^[a-f0-9]{40}$/);
export const PolicyHeadSchema = z.strictObject({
  policyEpoch: RevisionSchema,
  policyDigest: DigestSchema,
});
export type PolicyHead = z.infer<typeof PolicyHeadSchema>;
export const IsolationEvidenceSchema = z
  .strictObject({
    mode: WriteModeSchema,
    agentId: z.literal("codex"),
    protocolVersion: z.literal("app-server/stdio"),
    runtimeVersion: z.literal("3.0.9"),
    binaryVersion: IdSchema,
    deviceId: IdSchema,
    sourceRootRef: DigestSchema,
    worktreeRef: DigestSchema,
    baseCommit: commit,
    proofDigest: DigestSchema,
    jobVerified: z.literal(true),
    sandboxVerified: z.literal(true),
    sourceReadOnly: z.literal(true),
    expiresAt: UtcSchema,
  })
  .refine((p) => p.sourceRootRef !== p.worktreeRef);
export type IsolationEvidence = z.infer<typeof IsolationEvidenceSchema>;
export const WriteBudgetSchema = z.strictObject({
  maxCount: z.int().positive().max(5),
  maxBytes: z.int().positive().max(10485760),
});
export const ChangeSummarySchema = z.union([
  z.strictObject({ added: CountSchema, removed: CountSchema }),
  z.strictObject({ beforeDigest: DigestSchema }),
]);
export type InspectRequest = {
  itemId: string;
  requestDigest: string;
  action: "file" | "command";
  worktreeRef: string;
  rpcId: string;
};
export const InspectionSchema = z.strictObject({
  path: z.string().min(1).max(1024),
  target: RefSchema,
  count: z.int().positive().max(5),
  bytes: CountSchema.max(10485760),
  contentDigest: DigestSchema,
  change: ChangeSummarySchema,
  reversible: z.boolean(),
  worktreeRef: DigestSchema,
  commandDigest: DigestSchema.optional(),
});
export type Inspection = z.infer<typeof InspectionSchema>;
export const WriteRequestSchema = PolicyHeadSchema.extend({
  isolationDigest: DigestSchema,
  worktreeRef: DigestSchema,
  change: ChangeSummarySchema,
  expiresAt: UtcSchema,
});
export const WriteApprovalSchema = WriteRequestSchema.extend({
  approvalId: z.uuid(),
  runId: IdSchema,
  commandId: IdSchema,
  rpcId: IdSchema,
  fence: RevisionSchema,
  scopeDigest: DigestSchema,
  mode: WriteModeSchema,
  effect: WriteEffectSchema,
  decision: z.enum(["pending", "allow", "deny"]),
  review: z.enum(["pass", "ask", "error"]),
  risk: z.enum(["file", "command", "irreversible", "threshold"]),
}).refine((a) => a.effect.approvalId === a.approvalId);
export type WriteApproval = z.infer<typeof WriteApprovalSchema>;
export const RenewPolicyDecisionSchema = PolicyHeadSchema.extend({ permitUntil: UtcSchema });
export type RenewPolicyDecision = z.infer<typeof RenewPolicyDecisionSchema>;
export const WorktreeReceiptSchema = z.strictObject({
  baseCommit: commit,
  changedFiles: z
    .array(DigestSchema)
    .max(5)
    .refine((a) => new Set(a).size === a.length),
  patchDigest: DigestSchema,
  verification: z.enum(["passed", "failed", "unverified"]),
  cleanupRef: DigestSchema,
  worktreeRef: DigestSchema,
});
export type WorktreeReceipt = z.infer<typeof WorktreeReceiptSchema>;
export function approvalPreimage(digest: string) {
  return new TextEncoder().encode(`torchling/write-approval/v1\0${DigestSchema.parse(digest)}`);
}
// Keep both existing preimages unchanged. The brokered profile has its own
// domain, mirrored by the CLI's independent dispatchIdentity implementation.
export function runtimeScopeInput(...args: Parameters<typeof legacyScope>) {
  const [q, profile, lease, runId, digest] = args;
  if (!("isolation" in q)) return legacyScope(...args);
  if (q.mode !== profile.permissionMode) throw Error("permission mismatch");
  const {
    orgId,
    spaceId,
    userId,
    botId,
    rootRef: workspace,
    runtimeVersion: version,
    mode,
    workId,
    baseCommit,
    policyDigest,
    admissionDigest,
  } = q;
  const { deviceId, installationId, accountRef, bindingId, bindingRevision } = lease;
  return {
    orgId,
    spaceId,
    userId,
    botId,
    workspace,
    version,
    deviceId,
    installationId,
    accountRef,
    bindingId,
    bindingRevision,
    engine: profile.agentId,
    domain: "torchling/write/v1",
    runId,
    profileDigest: digest(profile),
    mode,
    workId,
    baseCommit,
    policyDigest,
    admissionDigest,
  };
}
export function runtimeScopeDigest(...args: Parameters<typeof legacyScope>) {
  return args[4](runtimeScopeInput(...args));
}
export function decisionPreimage(digest: string) {
  return new TextEncoder().encode(`torchling/write-decision/v1\n${DigestSchema.parse(digest)}`);
}
