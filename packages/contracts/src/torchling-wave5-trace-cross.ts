import { z } from "zod";
import { wave5Move, wave5MoveChoice } from "./torchling-wave5-schedule.js";

export const wave5ExecutionSource = z
  .enum(["orca_local", "local_runtime", "gateway", "remote_runtime", "remote"])
  .transform((x) => (x === "orca_local" ? "local_runtime" : x === "remote" ? "remote_runtime" : x));
const id = z.uuid().toLowerCase(),
  v = z.int32().positive(),
  key = z.string().trim().min(1).max(180);
export const wave5Attempt = z.strictObject({
  attemptId: id,
  dispatchId: key,
  runId: key,
  execPath: wave5ExecutionSource,
  bindingId: id.nullable(),
  bindingVersion: v.nullable(),
  expectedRevision: v,
});
export const wave5ExecState = z.enum([
  "queued",
  "running",
  "disconnected_reconciling",
  "waiting_input",
  "succeeded_undelivered",
  "submitted",
  "failed",
  "stopped",
]);
export const wave5AttemptEvent = z
  .strictObject({
    eventId: id,
    seq: v,
    eventKind: key,
    execState: wave5ExecState.optional(),
    nodeKey: key.optional(),
    durationMs: z.int32().nonnegative().optional(),
    costMicros: z
      .string()
      .regex(/^\d{1,24}$/)
      .optional(),
    inputSummary: z.string().max(2000).optional(),
    toolName: key.optional(),
    artifactRef: key.optional(),
    artifactVersion: key.optional(),
    waitingForUserId: key.optional(),
    waitingQuestionId: key.optional(),
    exception: z
      .enum([
        "host_disconnected",
        "binding_invalid",
        "input_timeout",
        "runtime_failed",
        "delivery_conflict",
      ])
      .optional(),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((e) => e.execState !== "waiting_input" || !!(e.waitingQuestionId && e.waitingForUserId));
const check = { requestId: id, expectedAttemptId: id };
export const wave5Reply = z.strictObject({
  ...check,
  questionId: key,
  answer: z.string().trim().min(1).max(2000),
});
export const wave5Recover = z.strictObject({
  ...check,
  exceptionId: id,
  resolutionNote: z.string().trim().min(1).max(1000),
  expectedBindingVersion: v.nullable(),
  expectedRunId: key,
  expectedExecPath: wave5ExecutionSource,
});
export const wave5CrossDelegation = z.strictObject({
  endpointSide: z.enum(["source", "target"]),
  crossDeliveryId: id,
  handoffKey: key,
  artifactRef: key,
  artifactVersion: key,
  artifactHash: z.string().regex(/^[0-9a-f]{64}$/),
  order: z.unknown().optional(),
});
export const wave5ReplanPreview = z.strictObject({
  targets: z
    .array(z.strictObject({ spaceId: key, move: wave5Move, choice: wave5MoveChoice }))
    .min(2)
    .max(32),
  coordinatorUserId: key.optional(),
});
export const wave5ReplanConfirm = z.strictObject({
  planToken: z.string().max(55000),
  requestId: id,
  objectId: id,
});
export const wave5ReplanRecovery = z.strictObject({ planVersion: v, stepNo: v.optional() });
export type Wave5Attempt = z.infer<typeof wave5Attempt>;
export type Wave5AttemptEvent = z.infer<typeof wave5AttemptEvent>;
export type Wave5ReplanPreview = z.infer<typeof wave5ReplanPreview>;
export type Wave5Trace = {
  attemptId: string;
  runId: string;
  isCurrent: boolean;
  execState: z.infer<typeof wave5ExecState>;
  costStatus: "unknown" | "known";
  costMicros: string | null;
  events: unknown[];
  exceptions: unknown[];
  resolutions: unknown[];
};
