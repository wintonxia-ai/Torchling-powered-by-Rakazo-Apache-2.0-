import { z } from "zod";
import type { Id, Operation, Ref, Rejection, Scope, Trace } from "./common.js";
import {
  DigestSchema,
  IdSchema,
  RefSchema,
  RejectionSchema,
  StageAVersionSchema,
} from "./common.js";
import type { DebugRecord } from "./debug.js";
import type { RecallAndStopState, StatusFrame, StreamFrame } from "./events.js";
import type { IntentReviewDecision } from "./intent.js";
import type {
  BootProfile,
  BootSources,
  FullAccessGrant,
  HarnessTarget,
  Lease,
  LocalRuntimeProtocol,
  ReadonlyGrant,
  WriteGrant,
} from "./local-runtime.js";
import type { Effect, PermissionFourLayerCheck } from "./permission.js";
import type { PositionPin, PositionSixFields } from "./position.js";
import type { ApprovedSkill, StepLayers, StepRequest } from "./prompt.js";
import type {
  ExecutionContext,
  PersonalitySixDims,
  Resources,
  RuntimeSnapshot,
  StageAConfig,
  StepCandidate,
} from "./schedule.js";
import { ActualResourcesSchema } from "./schedule.js";
import type { PolicyHead } from "./write-approval.js";

// The composition root resolves this opaque handle to its current transaction.
// No transport schema accepts a transaction or a database client.
declare const txBrand: unique symbol;
export type StageATx = Readonly<{ [txBrand]: true }>;
export type PortResult<T> = Promise<T | Rejection>;
export const UsageReceiptSchema = z
  .object({
    v: StageAVersionSchema,
    operationId: IdSchema,
    rootId: IdSchema,
    receiptRef: RefSchema,
    status: z.enum(["unknown", "confirmed"]),
    usage: ActualResourcesSchema,
  })
  .strict()
  .refine(
    (r) => r.status === "unknown" || (r.usage.costMicros !== null && r.usage.currency !== null),
    "Unconfirmed cost",
  )
  .readonly();
export type UsageReceipt = z.infer<typeof UsageReceiptSchema>;
export const InferenceObservationSchema = z
  .object({
    phase: z.enum(["blocked", "sent", "usage", "unverified"]),
    wireDigest: DigestSchema.nullable(),
    evidence: RefSchema.optional(),
  })
  .strict()
  .readonly();
export type InferenceObservation = z.infer<typeof InferenceObservationSchema>;
export interface A1Ports {
  resolveExecutionContext(
    scopeFromSession: Scope,
    trace: Trace,
    signal: AbortSignal,
    taskRef?: Ref,
    pin?: PositionPin,
  ): PortResult<ExecutionContext>;
  checkAction(
    ctx: ExecutionContext,
    effect: Effect,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<PermissionFourLayerCheck>;
  renderPosition(
    pin: PositionPin,
    signal: AbortSignal,
  ): PortResult<Readonly<{ six: PositionSixFields; digest: string }>>;
  verifyOutbound(
    ctx: ExecutionContext,
    step: StepRequest,
    signal: AbortSignal,
  ): PortResult<PermissionFourLayerCheck>;
}
export interface A2Ports {
  reviewDraft(
    draft: Ref,
    changes: readonly Ref[],
    basis: readonly Ref[],
    tx: StageATx,
    signal: AbortSignal,
    parent?: Ref,
  ): PortResult<IntentReviewDecision>;
  selectModel(
    ctx: ExecutionContext,
    capability: Id,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Readonly<{ modelRef: Ref; routeReceipt: Ref }>>;
  readSkill(ctx: ExecutionContext, ref: Ref, signal: AbortSignal): PortResult<ApprovedSkill>;
  fitWindow(
    model: Ref,
    allowedLayers: StepLayers,
    reserveOut: number,
    signal: AbortSignal,
  ): PortResult<Readonly<{ layers: StepLayers; usage: Resources }>>;
  classifyEffect(
    args: Effect,
    policy: Ref,
    signal: AbortSignal,
  ): PortResult<Readonly<{ effect: Effect; requiredApprovals: readonly Ref[] }>>;
  // Deduplicate on orgId + actor + operationId + action, never on the billing root.
  // Replays reuse the reservation and settlement. A new attempt has its own operationId.
  reserve(
    root: Id,
    operation: Operation,
    bounds: Resources,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
  settle(
    reservation: Ref,
    usageReceipt: UsageReceipt,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
}
export interface A3Ports {
  planSteps(
    ctx: ExecutionContext,
    dims: PersonalitySixDims,
    candidates: readonly StepCandidate[],
    capacity: Resources,
    signal: AbortSignal,
  ): PortResult<RuntimeSnapshot>;
  buildStepRequest(
    layers: StepLayers,
    toolNames: readonly Id[],
    signal: AbortSignal,
  ): PortResult<StepRequest>;
  recordInference(
    trace: Trace,
    observed: InferenceObservation,
    usage: UsageReceipt | null,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
  readDebug(
    scope: Scope,
    turnId: Id,
    inferenceId: Id,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<DebugRecord>;
  saveMode(
    scope: Scope,
    dims: PersonalitySixDims,
    source: Ref,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
}
export interface A4Ports {
  commitTurn(
    tx: StageATx,
    origin: Trace,
    state: RecallAndStopState,
    signal: AbortSignal,
  ): PortResult<Ref>;
  recallAndStop(
    actor: Scope,
    origin: Trace,
    key: Operation,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<RecallAndStopState>;
  checkActive(origin: Trace, tx: StageATx, signal: AbortSignal): PortResult<RecallAndStopState>;
  subscribe(
    scope: Scope,
    object: Ref,
    signal: AbortSignal,
  ): PortResult<AsyncIterable<StreamFrame | StatusFrame>>;
  confirmOrganization(
    scope: Scope,
    object: Ref,
    key: Operation,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
  notify(scope: Scope, receipt: Ref, tx: StageATx, signal: AbortSignal): PortResult<Ref>;
}
// Only an authenticated server composition can open a reservation transaction.
type Dispatch = Extract<LocalRuntimeProtocol, { kind: "dispatch" }>;
type Registration<G extends ReadonlyGrant | FullAccessGrant | WriteGrant> = Readonly<{
  scope: Scope;
  dispatch: Dispatch & { grant: G; profile: HarnessTarget & { permissionMode: G["mode"] } };
}>;
export type RuntimeRegistration =
  | Registration<ReadonlyGrant>
  | Registration<FullAccessGrant>
  | Registration<WriteGrant>;
// Legacy v1 callers still validate optional dispatch fields at the reservation boundary.
export type ReadonlyRegistration = Readonly<{
  scope: Scope;
  dispatch: Dispatch;
  policy?: PolicyHead;
}>;
export interface HarnessAdapter {
  dispatch(
    frame: Extract<LocalRuntimeProtocol, { kind: "dispatch" }>,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
  cancel(
    frame: Extract<LocalRuntimeProtocol, { kind: "cancel" }>,
    tx: StageATx,
    signal: AbortSignal,
  ): PortResult<Ref>;
}
export interface DesktopBridge {
  capabilities(signal: AbortSignal): PortResult<readonly Id[]>;
  windowAction(
    action: "minimize" | "maximize" | "restore" | "close" | "drag",
    signal: AbortSignal,
  ): PortResult<true>;
  showRuntimeStatus(signal: AbortSignal): PortResult<true>;
  openPairing(signal: AbortSignal): PortResult<true>;
}
export interface A5Ports extends HarnessAdapter, DesktopBridge {
  assertCleanBoot(
    profile: BootProfile,
    resolved: BootSources,
    provenance: BootSources,
    signal: AbortSignal,
  ): PortResult<true>;
  checkLease(scope: Scope, lease: Lease, tx: StageATx, signal: AbortSignal): PortResult<true>;
  receiveFrame(frame: LocalRuntimeProtocol, tx: StageATx, signal: AbortSignal): PortResult<Ref>;
}
export interface StageAPorts extends A1Ports, A2Ports, A3Ports, A4Ports, A5Ports {
  readConfiguration(scope: Scope, signal: AbortSignal): PortResult<StageAConfig>;
}
export function createFailClosedStageAPorts(): StageAPorts {
  const deny = async () =>
    RejectionSchema.parse({
      code: "STAGE_A_UNAVAILABLE",
      reason: "Stage A capability unavailable",
      nextAction: "Check service configuration",
      safeToRetry: false,
    });
  return Object.freeze({
    resolveExecutionContext: deny,
    checkAction: deny,
    renderPosition: deny,
    verifyOutbound: deny,
    reviewDraft: deny,
    selectModel: deny,
    readSkill: deny,
    fitWindow: deny,
    classifyEffect: deny,
    reserve: deny,
    settle: deny,
    planSteps: deny,
    buildStepRequest: deny,
    recordInference: deny,
    readDebug: deny,
    saveMode: deny,
    commitTurn: deny,
    recallAndStop: deny,
    checkActive: deny,
    subscribe: deny,
    confirmOrganization: deny,
    notify: deny,
    assertCleanBoot: deny,
    checkLease: deny,
    receiveFrame: deny,
    dispatch: deny,
    cancel: deny,
    capabilities: deny,
    windowAction: deny,
    showRuntimeStatus: deny,
    openPairing: deny,
    readConfiguration: deny,
  });
}
