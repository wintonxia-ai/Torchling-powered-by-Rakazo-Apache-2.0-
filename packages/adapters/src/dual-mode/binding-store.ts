import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { InboundEvent } from "@rakazo/contracts/dual-mode";
import type { Prisma, PrismaClient } from "@rakazo/db";

export const DUAL_MODE_BINDING_KEY_PREFIX = "dm_binding:";
export const DUAL_MODE_EVENT_KEY_PREFIX = "dm_event:";
export const DUAL_MODE_BINDING_KIND = "dual_mode.binding";
export const DUAL_MODE_INBOUND_EVENT_KIND = "dual_mode.inbound_event";

const UUID_V4_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;
const MAX_CAS_ATTEMPTS = 8;

export type DualModeJobStatus = "queued" | "running" | "succeeded" | "failed";

export interface DualModeBindingRoute {
  readonly bindingId: string;
  readonly orgId: string;
  readonly spaceId: string;
  readonly threadId: string;
  readonly botId: string;
  readonly userId: string;
  readonly runId: string;
  readonly messageId?: string;
  readonly resourceId: string;
  readonly resourceType: string;
}

export interface DualModeBindingState {
  readonly latestRev: number;
  readonly latestVersion?: string;
  readonly baseVersion?: string;
  readonly humanPatchSummary?: string;
  readonly gateStatus?: Record<string, unknown>;
  readonly thumbnailRef?: string;
  readonly jobId?: string;
  readonly jobStatus?: DualModeJobStatus;
  readonly progressPct?: number;
  readonly resultRef?: string;
  readonly lastError?: Record<string, unknown>;
  readonly lastEventId?: string;
  readonly lastEventType?: InboundEvent["event"];
  readonly updatedAt: string;
}

export interface DualModeBindingRecord {
  readonly bindingId: string;
  readonly route: DualModeBindingRoute;
  readonly state: DualModeBindingState;
  readonly status: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Public snapshot returned to authenticated same-user/same-space callers.
 * Physically omits internal routing keys (`threadId`, `spaceId`, `runId`, `orgId`, `userId`, `botId`).
 */
export interface DualModeBindingPublicSnapshot {
  readonly bindingId: string;
  readonly resourceId: string;
  readonly resourceType: string;
  readonly latestRev: number;
  readonly latestVersion?: string;
  readonly baseVersion?: string;
  readonly humanPatchSummary?: string;
  readonly gateStatus?: Record<string, unknown>;
  readonly thumbnailRef?: string;
  readonly jobId?: string;
  readonly jobStatus?: DualModeJobStatus;
  readonly progressPct?: number;
  readonly resultRef?: string;
  readonly lastError?: Record<string, unknown>;
  readonly lastEventType?: InboundEvent["event"];
  readonly updatedAt: string;
}

export interface CreateDualModeBindingInput {
  readonly bindingId?: string;
  readonly orgId: string;
  readonly spaceId: string;
  readonly threadId: string;
  readonly botId: string;
  readonly userId: string;
  readonly runId: string;
  readonly messageId?: string;
  readonly resourceId: string;
  readonly resourceType: string;
  readonly jobId?: string;
  readonly jobStatus?: DualModeJobStatus;
}

export interface RecordInboundEventInput {
  readonly eventId: string;
  readonly bindingId: string;
  readonly event: InboundEvent;
  readonly now?: Date;
}

export interface RecordInboundEventResult {
  readonly deduplicated: boolean;
  readonly eventId: string;
  readonly bindingId: string;
  readonly payloadDigest: string;
}

export interface AdvanceBindingRevInput {
  readonly bindingId: string;
  readonly incomingRev: number;
  readonly eventId?: string;
  readonly latestVersion?: string;
  readonly baseVersion?: string;
  readonly humanPatchSummary?: string;
  readonly gateStatus?: Record<string, unknown>;
  readonly thumbnailRef?: string;
  readonly now?: Date;
}

export interface AdvanceBindingRevResult {
  readonly advanced: boolean;
  readonly skipped: boolean;
  readonly previousRev: number;
  readonly currentRev: number;
  readonly record: DualModeBindingRecord;
}

export interface UpdateBindingJobInput {
  readonly bindingId: string;
  readonly eventId?: string;
  readonly eventType: "job.progress" | "job.completed" | "job.failed";
  readonly jobId: string;
  readonly jobStatus: DualModeJobStatus;
  readonly progressPct?: number;
  readonly resultRef?: string;
  readonly lastError?: Record<string, unknown>;
  readonly now?: Date;
}

export interface UpdateBindingJobResult {
  readonly updated: boolean;
  readonly skipped: boolean;
  readonly record: DualModeBindingRecord;
}

export class DualModeBindingError extends Error {
  override readonly name = "DualModeBindingError";

  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: "BINDING_INVALID" | "BINDING_NOT_FOUND" | "IDEMPOTENCY_CONFLICT",
    message: string,
  ) {
    super(message);
  }
}

export interface DualModeBindingStore {
  createBinding(input: CreateDualModeBindingInput): Promise<DualModeBindingRecord>;
  resolveBinding(bindingId: string): Promise<DualModeBindingRecord | null>;
  recordInboundEventOnce(input: RecordInboundEventInput): Promise<RecordInboundEventResult>;
  advanceBindingRev(input: AdvanceBindingRevInput): Promise<AdvanceBindingRevResult>;
  updateBindingJob(input: UpdateBindingJobInput): Promise<UpdateBindingJobResult>;
}

/**
 * Projects a binding record into a public snapshot without leaking internal routing IDs.
 */
export function toPublicBindingSnapshot(
  record: DualModeBindingRecord,
): DualModeBindingPublicSnapshot {
  const { route, state } = record;
  return {
    bindingId: route.bindingId,
    resourceId: route.resourceId,
    resourceType: route.resourceType,
    latestRev: state.latestRev,
    ...(state.latestVersion !== undefined ? { latestVersion: state.latestVersion } : {}),
    ...(state.baseVersion !== undefined ? { baseVersion: state.baseVersion } : {}),
    ...(state.humanPatchSummary !== undefined
      ? { humanPatchSummary: state.humanPatchSummary }
      : {}),
    ...(state.gateStatus !== undefined ? { gateStatus: state.gateStatus } : {}),
    ...(state.thumbnailRef !== undefined ? { thumbnailRef: state.thumbnailRef } : {}),
    ...(state.jobId !== undefined ? { jobId: state.jobId } : {}),
    ...(state.jobStatus !== undefined ? { jobStatus: state.jobStatus } : {}),
    ...(state.progressPct !== undefined ? { progressPct: state.progressPct } : {}),
    ...(state.resultRef !== undefined ? { resultRef: state.resultRef } : {}),
    ...(state.lastError !== undefined ? { lastError: state.lastError } : {}),
    ...(state.lastEventType !== undefined ? { lastEventType: state.lastEventType } : {}),
    updatedAt: state.updatedAt,
  };
}

export function bindingIdempotencyKey(bindingId: string): string {
  return `${DUAL_MODE_BINDING_KEY_PREFIX}${bindingId}`;
}

export function eventIdempotencyKey(eventId: string): string {
  return `${DUAL_MODE_EVENT_KEY_PREFIX}${eventId}`;
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) {
        sorted[key] = canonicalizeJson(child);
      }
    }
    return sorted;
  }
  return value;
}

export function computeCanonicalEventDigest(bindingId: string, event: InboundEvent): string {
  const canonical = JSON.stringify(canonicalizeJson({ bindingId, event }));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function digestsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function assertUuidV4(value: string, fieldName: string): void {
  if (!UUID_V4_RE.test(value)) {
    throw new DualModeBindingError(400, "BINDING_INVALID", `${fieldName} must be a valid UUIDv4`);
  }
}

function assertNonEmpty(value: string, fieldName: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new DualModeBindingError(400, "BINDING_INVALID", `${fieldName} must be non-empty`);
  }
}

function isTerminalJobStatus(status: DualModeJobStatus | undefined): boolean {
  return status === "succeeded" || status === "failed";
}

function parseBindingRecord(row: {
  kind: string;
  status: string;
  request: unknown;
  result: unknown;
  createdAt: Date;
  updatedAt: Date;
}): DualModeBindingRecord | null {
  if (row.kind !== DUAL_MODE_BINDING_KIND) return null;
  if (!row.request || typeof row.request !== "object" || Array.isArray(row.request)) return null;
  const req = row.request as Record<string, unknown>;
  const res =
    row.result && typeof row.result === "object" && !Array.isArray(row.result)
      ? (row.result as Record<string, unknown>)
      : {};
  if (
    typeof req.bindingId !== "string" ||
    typeof req.orgId !== "string" ||
    typeof req.spaceId !== "string" ||
    typeof req.threadId !== "string" ||
    typeof req.botId !== "string" ||
    typeof req.userId !== "string" ||
    typeof req.runId !== "string" ||
    typeof req.resourceId !== "string" ||
    typeof req.resourceType !== "string"
  ) {
    return null;
  }
  const latestRev =
    typeof res.latestRev === "number" && Number.isSafeInteger(res.latestRev) && res.latestRev >= 0
      ? res.latestRev
      : 0;
  const route: DualModeBindingRoute = {
    bindingId: req.bindingId,
    orgId: req.orgId,
    spaceId: req.spaceId,
    threadId: req.threadId,
    botId: req.botId,
    userId: req.userId,
    runId: req.runId,
    ...(typeof req.messageId === "string" ? { messageId: req.messageId } : {}),
    resourceId: req.resourceId,
    resourceType: req.resourceType,
  };
  const state: DualModeBindingState = {
    latestRev,
    ...(typeof res.latestVersion === "string" ? { latestVersion: res.latestVersion } : {}),
    ...(typeof res.baseVersion === "string" ? { baseVersion: res.baseVersion } : {}),
    ...(typeof res.humanPatchSummary === "string"
      ? { humanPatchSummary: res.humanPatchSummary }
      : {}),
    ...(res.gateStatus && typeof res.gateStatus === "object" && !Array.isArray(res.gateStatus)
      ? { gateStatus: res.gateStatus as Record<string, unknown> }
      : {}),
    ...(typeof res.thumbnailRef === "string" ? { thumbnailRef: res.thumbnailRef } : {}),
    ...(typeof res.jobId === "string" ? { jobId: res.jobId } : {}),
    ...(res.jobStatus === "queued" ||
    res.jobStatus === "running" ||
    res.jobStatus === "succeeded" ||
    res.jobStatus === "failed"
      ? { jobStatus: res.jobStatus }
      : {}),
    ...(typeof res.progressPct === "number" ? { progressPct: res.progressPct } : {}),
    ...(typeof res.resultRef === "string" ? { resultRef: res.resultRef } : {}),
    ...(res.lastError && typeof res.lastError === "object" && !Array.isArray(res.lastError)
      ? { lastError: res.lastError as Record<string, unknown> }
      : {}),
    ...(typeof res.lastEventId === "string" ? { lastEventId: res.lastEventId } : {}),
    ...(res.lastEventType === "canvas.saved" ||
    res.lastEventType === "job.progress" ||
    res.lastEventType === "job.completed" ||
    res.lastEventType === "job.failed"
      ? { lastEventType: res.lastEventType }
      : {}),
    updatedAt: typeof res.updatedAt === "string" ? res.updatedAt : row.updatedAt.toISOString(),
  };
  return {
    bindingId: route.bindingId,
    route,
    state,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

interface StoredEventEnvelope {
  readonly eventId: string;
  readonly bindingId: string;
  readonly eventType: InboundEvent["event"];
  readonly payloadDigest: string;
  readonly event: InboundEvent;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

export type ExternalEffectPrismaClient = Pick<PrismaClient, "externalEffect">;

/**
 * 0-SQL `DualModeBindingStore` backed by Prisma's existing `public.external_effects` table
 * (`@@unique([idempotencyKey])` O(1) lookup, monotonic `updatedAt` CAS for `rev` advancement).
 */
export class PrismaDualModeBindingStore implements DualModeBindingStore {
  constructor(private readonly prisma: ExternalEffectPrismaClient) {}

  async createBinding(input: CreateDualModeBindingInput): Promise<DualModeBindingRecord> {
    const bindingId = input.bindingId ?? randomUUID();
    assertUuidV4(bindingId, "bindingId");
    assertNonEmpty(input.orgId, "orgId");
    assertNonEmpty(input.spaceId, "spaceId");
    assertNonEmpty(input.threadId, "threadId");
    assertNonEmpty(input.botId, "botId");
    assertNonEmpty(input.userId, "userId");
    assertNonEmpty(input.runId, "runId");
    assertNonEmpty(input.resourceId, "resourceId");
    assertNonEmpty(input.resourceType, "resourceType");

    const now = new Date();
    const route: DualModeBindingRoute = {
      bindingId,
      orgId: input.orgId,
      spaceId: input.spaceId,
      threadId: input.threadId,
      botId: input.botId,
      userId: input.userId,
      runId: input.runId,
      ...(input.messageId ? { messageId: input.messageId } : {}),
      resourceId: input.resourceId,
      resourceType: input.resourceType,
    };
    const state: DualModeBindingState = {
      latestRev: 0,
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.jobStatus ? { jobStatus: input.jobStatus } : {}),
      updatedAt: now.toISOString(),
    };
    const row = await this.prisma.externalEffect.create({
      data: {
        spaceId: input.spaceId,
        runId: input.runId,
        kind: DUAL_MODE_BINDING_KIND,
        idempotencyKey: bindingIdempotencyKey(bindingId),
        status: "active",
        request: route as unknown as Prisma.InputJsonValue,
        result: state as unknown as Prisma.InputJsonValue,
      },
    });
    const parsed = parseBindingRecord(row);
    if (!parsed) {
      throw new DualModeBindingError(400, "BINDING_INVALID", "Failed to parse created binding");
    }
    return parsed;
  }

  async resolveBinding(bindingId: string): Promise<DualModeBindingRecord | null> {
    if (!UUID_V4_RE.test(bindingId)) return null;
    const row = await this.prisma.externalEffect.findUnique({
      where: { idempotencyKey: bindingIdempotencyKey(bindingId) },
    });
    if (!row) return null;
    return parseBindingRecord(row);
  }

  async recordInboundEventOnce(input: RecordInboundEventInput): Promise<RecordInboundEventResult> {
    assertNonEmpty(input.eventId, "eventId");
    assertUuidV4(input.bindingId, "bindingId");

    const binding = await this.resolveBinding(input.bindingId);
    if (!binding) {
      throw new DualModeBindingError(404, "BINDING_NOT_FOUND", "Dual-mode binding not found");
    }

    const key = eventIdempotencyKey(input.eventId);
    const payloadDigest = computeCanonicalEventDigest(input.bindingId, input.event);
    const envelope: StoredEventEnvelope = {
      eventId: input.eventId,
      bindingId: input.bindingId,
      eventType: input.event.event,
      payloadDigest,
      event: input.event,
    };

    const existing = await this.prisma.externalEffect.findUnique({
      where: { idempotencyKey: key },
    });
    if (existing) {
      return this.verifyExistingEvent(existing, input.eventId, input.bindingId, payloadDigest);
    }

    try {
      await this.prisma.externalEffect.create({
        data: {
          spaceId: binding.route.spaceId,
          runId: binding.route.runId,
          kind: DUAL_MODE_INBOUND_EVENT_KIND,
          idempotencyKey: key,
          status: "recorded",
          request: envelope as unknown as Prisma.InputJsonValue,
          result: {
            recordedAt: (input.now ?? new Date()).toISOString(),
          } as unknown as Prisma.InputJsonValue,
        },
      });
      return {
        deduplicated: false,
        eventId: input.eventId,
        bindingId: input.bindingId,
        payloadDigest,
      };
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const raced = await this.prisma.externalEffect.findUnique({
        where: { idempotencyKey: key },
      });
      if (!raced) throw error;
      return this.verifyExistingEvent(raced, input.eventId, input.bindingId, payloadDigest);
    }
  }

  async advanceBindingRev(input: AdvanceBindingRevInput): Promise<AdvanceBindingRevResult> {
    assertUuidV4(input.bindingId, "bindingId");
    if (!Number.isSafeInteger(input.incomingRev) || input.incomingRev < 1) {
      throw new DualModeBindingError(
        400,
        "BINDING_INVALID",
        "incomingRev must be a positive integer",
      );
    }
    const key = bindingIdempotencyKey(input.bindingId);

    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
      const row = await this.prisma.externalEffect.findUnique({
        where: { idempotencyKey: key },
      });
      const current = row ? parseBindingRecord(row) : null;
      if (!row || !current) {
        throw new DualModeBindingError(404, "BINDING_NOT_FOUND", "Dual-mode binding not found");
      }

      if (input.incomingRev <= current.state.latestRev) {
        return {
          advanced: false,
          skipped: true,
          previousRev: current.state.latestRev,
          currentRev: current.state.latestRev,
          record: current,
        };
      }

      const nextTimestamp = new Date(
        Math.max((input.now ?? new Date()).getTime(), row.updatedAt.getTime() + 1),
      );
      const nextState: DualModeBindingState = {
        ...current.state,
        latestRev: input.incomingRev,
        ...(input.latestVersion !== undefined ? { latestVersion: input.latestVersion } : {}),
        ...(input.baseVersion !== undefined ? { baseVersion: input.baseVersion } : {}),
        ...(input.humanPatchSummary !== undefined
          ? { humanPatchSummary: input.humanPatchSummary }
          : {}),
        ...(input.gateStatus !== undefined ? { gateStatus: input.gateStatus } : {}),
        ...(input.thumbnailRef !== undefined ? { thumbnailRef: input.thumbnailRef } : {}),
        ...(input.eventId !== undefined ? { lastEventId: input.eventId } : {}),
        lastEventType: "canvas.saved",
        updatedAt: nextTimestamp.toISOString(),
      };

      const updated = await this.prisma.externalEffect.updateMany({
        where: {
          idempotencyKey: key,
          kind: DUAL_MODE_BINDING_KIND,
          updatedAt: row.updatedAt,
        },
        data: {
          result: nextState as unknown as Prisma.InputJsonValue,
          updatedAt: nextTimestamp,
        },
      });
      if (updated.count === 1) {
        return {
          advanced: true,
          skipped: false,
          previousRev: current.state.latestRev,
          currentRev: input.incomingRev,
          record: {
            ...current,
            state: nextState,
            updatedAt: nextTimestamp,
          },
        };
      }
    }

    throw new DualModeBindingError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "Concurrent rev update could not settle after retries",
    );
  }

  async updateBindingJob(input: UpdateBindingJobInput): Promise<UpdateBindingJobResult> {
    assertUuidV4(input.bindingId, "bindingId");
    const key = bindingIdempotencyKey(input.bindingId);

    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
      const row = await this.prisma.externalEffect.findUnique({
        where: { idempotencyKey: key },
      });
      const current = row ? parseBindingRecord(row) : null;
      if (!row || !current) {
        throw new DualModeBindingError(404, "BINDING_NOT_FOUND", "Dual-mode binding not found");
      }

      // Do not allow stale progress events to reopen a terminal job of the same jobId.
      if (
        current.state.jobId === input.jobId &&
        isTerminalJobStatus(current.state.jobStatus) &&
        input.jobStatus === "running"
      ) {
        return { updated: false, skipped: true, record: current };
      }

      const nextTimestamp = new Date(
        Math.max((input.now ?? new Date()).getTime(), row.updatedAt.getTime() + 1),
      );
      const nextStatus =
        input.jobStatus === "succeeded" || input.jobStatus === "failed"
          ? input.jobStatus
          : current.status;
      const nextState: DualModeBindingState = {
        ...current.state,
        jobId: input.jobId,
        jobStatus: input.jobStatus,
        ...(input.progressPct !== undefined ? { progressPct: input.progressPct } : {}),
        ...(input.resultRef !== undefined ? { resultRef: input.resultRef } : {}),
        ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
        ...(input.eventId !== undefined ? { lastEventId: input.eventId } : {}),
        lastEventType: input.eventType,
        updatedAt: nextTimestamp.toISOString(),
      };

      const updated = await this.prisma.externalEffect.updateMany({
        where: {
          idempotencyKey: key,
          kind: DUAL_MODE_BINDING_KIND,
          updatedAt: row.updatedAt,
        },
        data: {
          status: nextStatus,
          result: nextState as unknown as Prisma.InputJsonValue,
          updatedAt: nextTimestamp,
        },
      });
      if (updated.count === 1) {
        return {
          updated: true,
          skipped: false,
          record: {
            ...current,
            status: nextStatus,
            state: nextState,
            updatedAt: nextTimestamp,
          },
        };
      }
    }

    throw new DualModeBindingError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "Concurrent job update could not settle after retries",
    );
  }

  private verifyExistingEvent(
    row: { kind: string; request: unknown },
    eventId: string,
    bindingId: string,
    payloadDigest: string,
  ): RecordInboundEventResult {
    if (row.kind !== DUAL_MODE_INBOUND_EVENT_KIND) {
      throw new DualModeBindingError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Event idempotency key collides with another effect kind",
      );
    }
    const stored =
      row.request && typeof row.request === "object" && !Array.isArray(row.request)
        ? (row.request as Partial<StoredEventEnvelope>)
        : undefined;
    if (
      !stored ||
      stored.bindingId !== bindingId ||
      typeof stored.payloadDigest !== "string" ||
      !digestsEqual(stored.payloadDigest, payloadDigest)
    ) {
      throw new DualModeBindingError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Event idempotency key reused with a different payload",
      );
    }
    return {
      deduplicated: true,
      eventId,
      bindingId,
      payloadDigest,
    };
  }
}

/**
 * In-memory `DualModeBindingStore` with identical key structure and conflict/monotonicity
 * guarantees for isolated tests and local mock harnesses.
 */
export class InMemoryDualModeBindingStore implements DualModeBindingStore {
  private readonly bindings = new Map<string, DualModeBindingRecord>();
  private readonly events = new Map<string, StoredEventEnvelope>();

  async createBinding(input: CreateDualModeBindingInput): Promise<DualModeBindingRecord> {
    const bindingId = input.bindingId ?? randomUUID();
    assertUuidV4(bindingId, "bindingId");
    assertNonEmpty(input.orgId, "orgId");
    assertNonEmpty(input.spaceId, "spaceId");
    assertNonEmpty(input.threadId, "threadId");
    assertNonEmpty(input.botId, "botId");
    assertNonEmpty(input.userId, "userId");
    assertNonEmpty(input.runId, "runId");
    assertNonEmpty(input.resourceId, "resourceId");
    assertNonEmpty(input.resourceType, "resourceType");

    const key = bindingIdempotencyKey(bindingId);
    if (this.bindings.has(key)) {
      throw new DualModeBindingError(409, "IDEMPOTENCY_CONFLICT", "Binding already exists");
    }

    const now = new Date();
    const record: DualModeBindingRecord = {
      bindingId,
      route: {
        bindingId,
        orgId: input.orgId,
        spaceId: input.spaceId,
        threadId: input.threadId,
        botId: input.botId,
        userId: input.userId,
        runId: input.runId,
        ...(input.messageId ? { messageId: input.messageId } : {}),
        resourceId: input.resourceId,
        resourceType: input.resourceType,
      },
      state: {
        latestRev: 0,
        ...(input.jobId ? { jobId: input.jobId } : {}),
        ...(input.jobStatus ? { jobStatus: input.jobStatus } : {}),
        updatedAt: now.toISOString(),
      },
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    this.bindings.set(key, record);
    return record;
  }

  async resolveBinding(bindingId: string): Promise<DualModeBindingRecord | null> {
    if (!UUID_V4_RE.test(bindingId)) return null;
    return this.bindings.get(bindingIdempotencyKey(bindingId)) ?? null;
  }

  async recordInboundEventOnce(input: RecordInboundEventInput): Promise<RecordInboundEventResult> {
    assertNonEmpty(input.eventId, "eventId");
    assertUuidV4(input.bindingId, "bindingId");

    const binding = await this.resolveBinding(input.bindingId);
    if (!binding) {
      throw new DualModeBindingError(404, "BINDING_NOT_FOUND", "Dual-mode binding not found");
    }

    const key = eventIdempotencyKey(input.eventId);
    const payloadDigest = computeCanonicalEventDigest(input.bindingId, input.event);
    const existing = this.events.get(key);
    if (existing) {
      if (
        existing.bindingId !== input.bindingId ||
        !digestsEqual(existing.payloadDigest, payloadDigest)
      ) {
        throw new DualModeBindingError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Event idempotency key reused with a different payload",
        );
      }
      return {
        deduplicated: true,
        eventId: input.eventId,
        bindingId: input.bindingId,
        payloadDigest,
      };
    }

    this.events.set(key, {
      eventId: input.eventId,
      bindingId: input.bindingId,
      eventType: input.event.event,
      payloadDigest,
      event: input.event,
    });
    return {
      deduplicated: false,
      eventId: input.eventId,
      bindingId: input.bindingId,
      payloadDigest,
    };
  }

  async advanceBindingRev(input: AdvanceBindingRevInput): Promise<AdvanceBindingRevResult> {
    assertUuidV4(input.bindingId, "bindingId");
    if (!Number.isSafeInteger(input.incomingRev) || input.incomingRev < 1) {
      throw new DualModeBindingError(
        400,
        "BINDING_INVALID",
        "incomingRev must be a positive integer",
      );
    }

    const key = bindingIdempotencyKey(input.bindingId);
    const current = this.bindings.get(key);
    if (!current) {
      throw new DualModeBindingError(404, "BINDING_NOT_FOUND", "Dual-mode binding not found");
    }

    if (input.incomingRev <= current.state.latestRev) {
      return {
        advanced: false,
        skipped: true,
        previousRev: current.state.latestRev,
        currentRev: current.state.latestRev,
        record: current,
      };
    }

    const nextTimestamp = new Date(
      Math.max((input.now ?? new Date()).getTime(), current.updatedAt.getTime() + 1),
    );
    const nextState: DualModeBindingState = {
      ...current.state,
      latestRev: input.incomingRev,
      ...(input.latestVersion !== undefined ? { latestVersion: input.latestVersion } : {}),
      ...(input.baseVersion !== undefined ? { baseVersion: input.baseVersion } : {}),
      ...(input.humanPatchSummary !== undefined
        ? { humanPatchSummary: input.humanPatchSummary }
        : {}),
      ...(input.gateStatus !== undefined ? { gateStatus: input.gateStatus } : {}),
      ...(input.thumbnailRef !== undefined ? { thumbnailRef: input.thumbnailRef } : {}),
      ...(input.eventId !== undefined ? { lastEventId: input.eventId } : {}),
      lastEventType: "canvas.saved",
      updatedAt: nextTimestamp.toISOString(),
    };
    const nextRecord: DualModeBindingRecord = {
      ...current,
      state: nextState,
      updatedAt: nextTimestamp,
    };
    this.bindings.set(key, nextRecord);
    return {
      advanced: true,
      skipped: false,
      previousRev: current.state.latestRev,
      currentRev: input.incomingRev,
      record: nextRecord,
    };
  }

  async updateBindingJob(input: UpdateBindingJobInput): Promise<UpdateBindingJobResult> {
    assertUuidV4(input.bindingId, "bindingId");
    const key = bindingIdempotencyKey(input.bindingId);
    const current = this.bindings.get(key);
    if (!current) {
      throw new DualModeBindingError(404, "BINDING_NOT_FOUND", "Dual-mode binding not found");
    }

    if (
      current.state.jobId === input.jobId &&
      isTerminalJobStatus(current.state.jobStatus) &&
      input.jobStatus === "running"
    ) {
      return { updated: false, skipped: true, record: current };
    }

    const nextTimestamp = new Date(
      Math.max((input.now ?? new Date()).getTime(), current.updatedAt.getTime() + 1),
    );
    const nextStatus =
      input.jobStatus === "succeeded" || input.jobStatus === "failed"
        ? input.jobStatus
        : current.status;
    const nextState: DualModeBindingState = {
      ...current.state,
      jobId: input.jobId,
      jobStatus: input.jobStatus,
      ...(input.progressPct !== undefined ? { progressPct: input.progressPct } : {}),
      ...(input.resultRef !== undefined ? { resultRef: input.resultRef } : {}),
      ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
      ...(input.eventId !== undefined ? { lastEventId: input.eventId } : {}),
      lastEventType: input.eventType,
      updatedAt: nextTimestamp.toISOString(),
    };
    const nextRecord: DualModeBindingRecord = {
      ...current,
      status: nextStatus,
      state: nextState,
      updatedAt: nextTimestamp,
    };
    this.bindings.set(key, nextRecord);
    return { updated: true, skipped: false, record: nextRecord };
  }
}
