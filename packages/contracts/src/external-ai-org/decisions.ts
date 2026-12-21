import { z } from "zod";
import { noPrecheckedDisclaimer } from "./jobs.js";
import { digestSchema, etag, externalId } from "./protocol.js";

const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\0") && s.trim().length > 0);
export const microgridScript = z.strictObject({
  stationId: externalId,
  targetResourceId: externalId,
  baseVersion: etag,
  scriptLanguage: externalId,
  scriptBody: text(64000),
  diffUnified: text(64000),
});
export const gateRequest = z.strictObject({ dispatchId: z.uuid(), script: microgridScript });
export const staticResult = z
  .strictObject({
    checkId: externalId,
    pass: z.boolean(),
    scriptSha256: digestSchema,
    violations: z.array(text(512)).max(128),
    checkedAt: z.iso.datetime({ offset: true }),
  })
  .refine((v) => !v.pass || !v.violations.length);
export const simulationResult = z
  .strictObject({
    simId: externalId,
    checkId: externalId,
    scriptSha256: digestSchema,
    pass: z.boolean(),
    riskLevel: z.enum(["low", "medium", "high"]),
    impactSummary: text(4000),
    metrics: z.record(externalId, z.json()),
    simulatedAt: z.iso.datetime({ offset: true }),
  })
  .refine((v) => noPrecheckedDisclaimer(v));
export type GateReport = {
  script: z.infer<typeof microgridScript>;
  check: z.infer<typeof staticResult>;
  simulation: z.infer<typeof simulationResult> | null;
};
const endpoint = z.strictObject({
  endpointUrl: z.url({ protocol: /^https$/ }),
  timeoutMs: z.int().positive().max(15000).default(8000),
  allowedRoles: z.array(z.literal("station_ops_admin")).min(1),
});
export const toolConfig = z.strictObject({
  hosts: z.array(z.hostname()),
  microgrid_static_check: endpoint,
  microgrid_simulate: endpoint,
  tenant: externalId,
  sub: externalId,
  acl_epoch: z.int().positive(),
  role: z.literal("station_ops_admin"),
  stationId: externalId,
  targetResourceId: externalId,
  baseVersion: etag,
});
const decisionKind = z.enum(["lead_review", "asset_review", "microgrid_control"]);
export const externalDecisionRequest = z.strictObject({
  dispatchId: z.uuid(),
  workItemId: z.uuid(),
  threadId: text(160),
  decisionKind,
  attestationId: z.uuid().optional(),
  scriptSha256: digestSchema.optional(),
});
export const externalWriteback = z.strictObject({
  decisionKind,
  resourceId: externalId,
  ifMatchVersion: etag,
  requiresConfirmIdentity: z.boolean(),
  requiresDisclaimerAck: z.boolean(),
  disclaimerText: z.string().nullable(),
  writebackStatus: z.enum([
    "pending_decision",
    "queued",
    "succeeded",
    "conflict_412",
    "dead_letter",
    "rejected",
  ]),
  conflictNotice: z.string().nullable(),
  gate: z
    .strictObject({
      attestationId: z.uuid(),
      stationId: externalId,
      scriptSha256: digestSchema,
      diffUnified: text(64000),
      staticCheck: staticResult,
      simulation: simulationResult,
      expiresAt: z.iso.datetime({ offset: true }),
    })
    .nullable(),
});
export const conflictNotice =
  "目标资源版本已变更（412 冲突），已停止自动回写，请核对最新状态后重新决策";
export const approvalPayload = z.strictObject({
  decisionId: z.uuid(),
  resourceId: externalId,
  baseVersion: etag,
  approvedBy: text(160),
  eventId: z.uuid(),
  extTenantId: externalId,
  extUserId: externalId,
  approved: z.literal(true),
});
export const deploymentPayload = approvalPayload
  .extend({
    ...microgridScript.shape,
    scriptSha256: digestSchema,
    staticCheckId: externalId,
    simulationId: externalId,
    rollbackToken: z.string().regex(/^[\w-]{43}$/),
  })
  .refine((v) => v.resourceId === v.targetResourceId);
