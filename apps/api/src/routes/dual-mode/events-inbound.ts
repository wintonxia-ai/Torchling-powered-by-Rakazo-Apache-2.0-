import type { KeyObject } from "node:crypto";
import { createPublicKey, verify } from "node:crypto";
import type { DualModeBindingRecord, DualModeBindingStore } from "@rakazo/adapters/dual-mode";
import { DualModeBindingError, toPublicBindingSnapshot } from "@rakazo/adapters/dual-mode";
import type { ClientVerification } from "@rakazo/adapters/external-ai-org";
import { signatureBytes } from "@rakazo/adapters/external-ai-org";
import type { Actor } from "@rakazo/contracts";
import type { InboundEvent } from "@rakazo/contracts/dual-mode";
import { validateInboundEvent } from "@rakazo/contracts/dual-mode";
import type { ExternalClient } from "@rakazo/contracts/external-ai-org";
import { ExternalError, inboundHeaders } from "@rakazo/contracts/external-ai-org";
import type { Hono } from "hono";
import { readBoundedBytes } from "../../http/http-body.js";
import { checkTransport } from "../external-ai-org/auth.js";

const MAX_INBOUND_BODY_BYTES = 65_536;
const MAX_CLOCK_SKEW_SECONDS = 60;

export type DualModePublicKeyResolver = (
  keyId: string,
) => Promise<KeyObject | undefined> | KeyObject | undefined;

export interface DualModeBindingUpdateNotification {
  readonly eventId: string;
  readonly event: InboundEvent;
  readonly binding: DualModeBindingRecord;
  readonly previousRev: number;
  readonly currentRev: number;
}

export interface DualModeInboundEventsDeps {
  readonly bindingStore: DualModeBindingStore;
  readonly resolvePublicKey: DualModePublicKeyResolver;
  readonly onBindingUpdated?: (
    notification: DualModeBindingUpdateNotification,
  ) => Promise<void> | void;
  readonly nowMs?: () => number;
}

export type DualModeSessionActor = Pick<Actor, "userId" | "spaceId">;

export interface DualModeSnapshotDeps {
  readonly bindingStore: DualModeBindingStore;
  readonly sessionFor: (request: Request) => Promise<{ actor: DualModeSessionActor } | null>;
}

/**
 * Adapts Direction A/B `ClientVerification` + client list into a `keyId -> Ed25519 KeyObject` resolver.
 */
export function createPublicKeyResolverFromVerification(
  verification: ClientVerification,
  clients: readonly ExternalClient[],
): DualModePublicKeyResolver {
  const byClientId = new Map<string, ExternalClient>(
    clients.map((client) => [client.clientId, client]),
  );
  return (keyId: string): KeyObject | undefined => {
    try {
      const clientId = verification.eventClient(keyId);
      if (clientId) {
        const client = byClientId.get(clientId);
        return client ? verification.key(client, keyId) : undefined;
      }
      for (const client of clients) {
        const key = verification.key(client, keyId);
        if (key) return key;
      }
      return undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * Adapts a static map or record of `kid -> Ed25519 KeyObject` into a `DualModePublicKeyResolver`.
 */
export function createPublicKeyResolverFromMap(
  keys: ReadonlyMap<string, KeyObject> | Readonly<Record<string, KeyObject>>,
): DualModePublicKeyResolver {
  if (keys instanceof Map) {
    return (keyId) => keys.get(keyId);
  }
  const record = keys as Readonly<Record<string, KeyObject>>;
  return (keyId) => (Object.hasOwn(record, keyId) ? record[keyId] : undefined);
}

/**
 * Parses `EXTERNAL_AI_VERIFY_RINGS` / `DUAL_MODE_VERIFY_RINGS` JSON into a fail-closed
 * `kid -> Ed25519 KeyObject` resolver without requiring database queries.
 * Returns an always-undefined resolver when unconfigured or invalid.
 */
export function createPublicKeyResolverFromVerifyRings(
  rawRings?: string,
): DualModePublicKeyResolver {
  if (!rawRings || rawRings.trim().length === 0) {
    return () => undefined;
  }
  const byKid = new Map<string, KeyObject>();
  try {
    const parsed: unknown = JSON.parse(rawRings);
    if (!Array.isArray(parsed)) return () => undefined;
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const keys = (entry as { keys?: unknown }).keys;
      if (!Array.isArray(keys)) continue;
      for (const item of keys) {
        if (!item || typeof item !== "object") continue;
        const { kid, publicKey } = item as { kid?: unknown; publicKey?: unknown };
        if (
          typeof kid !== "string" ||
          kid.length === 0 ||
          typeof publicKey !== "string" ||
          !publicKey.startsWith("-----BEGIN PUBLIC KEY-----")
        ) {
          continue;
        }
        const keyObj = createPublicKey(publicKey);
        if (keyObj.asymmetricKeyType === "ed25519" && !byKid.has(kid)) {
          byKid.set(kid, keyObj);
        }
      }
    }
  } catch {
    return () => undefined;
  }
  return createPublicKeyResolverFromMap(byKid);
}

interface VerifiedSignedInbound {
  readonly keyId: string;
  readonly eventId: string;
  readonly rawBody: unknown;
}

async function verifySignedDualModeInbound(
  req: Request,
  resolvePublicKey: DualModePublicKeyResolver,
  nowMs: number,
): Promise<VerifiedSignedInbound> {
  checkTransport(req);
  const url = new URL(req.url);
  const invalidSignature = new ExternalError(401, "INVALID_SIGNATURE");

  const parsedHeaders = inboundHeaders.safeParse({
    "X-Nexus-Key-Id": req.headers.get("X-Nexus-Key-Id"),
    "X-Nexus-Timestamp": req.headers.get("X-Nexus-Timestamp"),
    "X-Nexus-Signature": req.headers.get("X-Nexus-Signature"),
    "Idempotency-Key": req.headers.get("Idempotency-Key"),
  });
  if (!parsedHeaders.success || url.search || req.method !== "POST") {
    throw invalidSignature;
  }

  const keyId = parsedHeaders.data["X-Nexus-Key-Id"];
  const timestamp = parsedHeaders.data["X-Nexus-Timestamp"];
  const signatureHeader = parsedHeaders.data["X-Nexus-Signature"];
  const eventId = parsedHeaders.data["Idempotency-Key"];

  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
    throw invalidSignature;
  }

  const bytes = await readBoundedBytes(req, MAX_INBOUND_BODY_BYTES, req.signal, {
    preallocateFromContentLength: false,
  });
  if (!bytes) {
    throw new ExternalError(413, "BODY_TOO_LARGE");
  }

  let publicKey: KeyObject | undefined;
  try {
    publicKey = await resolvePublicKey(keyId);
  } catch {
    throw invalidSignature;
  }
  if (publicKey?.asymmetricKeyType !== "ed25519") {
    throw invalidSignature;
  }

  const signingPayload = signatureBytes(url.pathname, timestamp, eventId, bytes);
  let signatureValid = false;
  try {
    const signatureRaw = Buffer.from(signatureHeader.slice("ed25519=".length), "base64url");
    signatureValid =
      signatureRaw.byteLength === 64 && verify(null, signingPayload, publicKey, signatureRaw);
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    throw invalidSignature;
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ExternalError(400, "SCHEMA_INVALID");
  }

  return { keyId, eventId, rawBody };
}

/**
 * Mounts the independent Dual-Mode inbound event webhook route:
 * `POST /events/inbound` (mounted under `/api/v1/dual-mode`).
 *
 * Strictly isolated from Direction A (`a_external_inbound_events`):
 * - Verifies Ed25519 signature + ±60s window + `Idempotency-Key` + 64KB bounded body;
 * - Enforces frozen `validateInboundEvent` (4 dotted events + recursive bare `threadId`/`spaceId` ban);
 * - Resolves opaque `binding_id` through 0-SQL `DualModeBindingStore`;
 * - Guarantees atomic event deduplication (200 replay vs 409 tampered payload) and monotonic `rev`.
 */
export function mountDualModeInboundEvents(app: Hono, deps: DualModeInboundEventsDeps): void {
  app.post("/events/inbound", async (c) => {
    c.header("Cache-Control", "no-store");
    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
    const now = new Date(nowMs);

    let signed: VerifiedSignedInbound;
    try {
      signed = await verifySignedDualModeInbound(c.req.raw, deps.resolvePublicKey, nowMs);
    } catch (error) {
      if (error instanceof ExternalError) {
        return c.json({ ok: false, code: error.code }, error.status);
      }
      return c.json({ ok: false, code: "INVALID_SIGNATURE" }, 401);
    }

    const validated = validateInboundEvent(signed.rawBody);
    if (!validated.ok) {
      return c.json(
        {
          ok: false,
          code: "SCHEMA_INVALID",
          issues: validated.issues,
        },
        400,
      );
    }

    const event = validated.value;
    const bindingId = event.payload.binding_id;

    const existingBinding = await deps.bindingStore.resolveBinding(bindingId);
    if (!existingBinding) {
      return c.json({ ok: false, code: "BINDING_NOT_FOUND" }, 404);
    }

    let recorded: Awaited<ReturnType<DualModeBindingStore["recordInboundEventOnce"]>>;
    try {
      recorded = await deps.bindingStore.recordInboundEventOnce({
        eventId: signed.eventId,
        bindingId,
        event,
        now,
      });
    } catch (error) {
      if (error instanceof DualModeBindingError) {
        return c.json({ ok: false, code: error.code }, error.status);
      }
      throw error;
    }

    if (recorded.deduplicated) {
      return c.json(
        {
          ok: true,
          accepted: true,
          deduplicated: true,
          eventId: signed.eventId,
          bindingId,
          event: event.event,
          latestRev: existingBinding.state.latestRev,
        },
        200,
      );
    }

    try {
      if (event.event === "canvas.saved") {
        const revResult = await deps.bindingStore.advanceBindingRev({
          bindingId,
          incomingRev: event.payload.rev,
          eventId: signed.eventId,
          baseVersion: event.payload.base_version,
          latestVersion: event.payload.new_version,
          humanPatchSummary: event.payload.human_patch_summary,
          gateStatus: event.payload.gate_status,
          thumbnailRef: event.payload.thumbnail_ref,
          now,
        });

        if (revResult.skipped) {
          return c.json(
            {
              ok: true,
              accepted: true,
              deduplicated: false,
              skippedStaleRev: true,
              eventId: signed.eventId,
              bindingId,
              event: event.event,
              latestRev: revResult.currentRev,
            },
            200,
          );
        }

        await deps.onBindingUpdated?.({
          eventId: signed.eventId,
          event,
          binding: revResult.record,
          previousRev: revResult.previousRev,
          currentRev: revResult.currentRev,
        });

        return c.json(
          {
            ok: true,
            accepted: true,
            deduplicated: false,
            skippedStaleRev: false,
            eventId: signed.eventId,
            bindingId,
            event: event.event,
            latestRev: revResult.currentRev,
          },
          202,
        );
      }

      if (event.event === "job.progress") {
        const jobResult = await deps.bindingStore.updateBindingJob({
          bindingId,
          eventId: signed.eventId,
          eventType: "job.progress",
          jobId: event.payload.job_id,
          jobStatus: "running",
          progressPct: event.payload.progress_pct,
          now,
        });
        if (jobResult.updated) {
          await deps.onBindingUpdated?.({
            eventId: signed.eventId,
            event,
            binding: jobResult.record,
            previousRev: jobResult.record.state.latestRev,
            currentRev: jobResult.record.state.latestRev,
          });
        }
        return c.json(
          {
            ok: true,
            accepted: true,
            deduplicated: false,
            eventId: signed.eventId,
            bindingId,
            event: event.event,
            latestRev: jobResult.record.state.latestRev,
          },
          202,
        );
      }

      if (event.event === "job.completed") {
        const jobResult = await deps.bindingStore.updateBindingJob({
          bindingId,
          eventId: signed.eventId,
          eventType: "job.completed",
          jobId: event.payload.job_id,
          jobStatus: "succeeded",
          progressPct: 100,
          resultRef: event.payload.result_ref,
          now,
        });
        if (jobResult.updated) {
          await deps.onBindingUpdated?.({
            eventId: signed.eventId,
            event,
            binding: jobResult.record,
            previousRev: jobResult.record.state.latestRev,
            currentRev: jobResult.record.state.latestRev,
          });
        }
        return c.json(
          {
            ok: true,
            accepted: true,
            deduplicated: false,
            eventId: signed.eventId,
            bindingId,
            event: event.event,
            latestRev: jobResult.record.state.latestRev,
          },
          202,
        );
      }

      const jobResult = await deps.bindingStore.updateBindingJob({
        bindingId,
        eventId: signed.eventId,
        eventType: "job.failed",
        jobId: event.payload.job_id,
        jobStatus: "failed",
        lastError: event.payload.error,
        now,
      });
      if (jobResult.updated) {
        await deps.onBindingUpdated?.({
          eventId: signed.eventId,
          event,
          binding: jobResult.record,
          previousRev: jobResult.record.state.latestRev,
          currentRev: jobResult.record.state.latestRev,
        });
      }
      return c.json(
        {
          ok: true,
          accepted: true,
          deduplicated: false,
          eventId: signed.eventId,
          bindingId,
          event: event.event,
          latestRev: jobResult.record.state.latestRev,
        },
        202,
      );
    } catch (error) {
      if (error instanceof DualModeBindingError) {
        return c.json({ ok: false, code: error.code }, error.status);
      }
      throw error;
    }
  });
}

/**
 * Mounts the authenticated same-user/same-space binding snapshot read route:
 * `GET /bindings/:bindingId/snapshot` (mounted under `/api/v1/dual-mode`).
 */
export function mountDualModeBindingSnapshot(app: Hono, deps: DualModeSnapshotDeps): void {
  app.get("/bindings/:bindingId/snapshot", async (c) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Vary", "Cookie");

    const session = await deps.sessionFor(c.req.raw);
    if (!session) {
      return c.json({ ok: false, code: "UNAUTHORIZED" }, 401);
    }

    const bindingId = c.req.param("bindingId");
    const binding = await deps.bindingStore.resolveBinding(bindingId);
    if (!binding) {
      return c.json({ ok: false, code: "BINDING_NOT_FOUND" }, 404);
    }

    if (
      binding.route.userId !== session.actor.userId ||
      binding.route.spaceId !== session.actor.spaceId
    ) {
      return c.json({ ok: false, code: "FORBIDDEN" }, 403);
    }

    return c.json({
      ok: true,
      snapshot: toPublicBindingSnapshot(binding),
    });
  });
}
