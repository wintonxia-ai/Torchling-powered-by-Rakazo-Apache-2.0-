import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { clientVerification, signatureBytes } from "@rakazo/adapters/external-ai-org";
import type { InboundEvent } from "@rakazo/contracts/dual-mode";
import type { ExternalClient } from "@rakazo/contracts/external-ai-org";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { InMemoryDualModeBindingStore } from "../../../../../packages/adapters/src/dual-mode/index.js";
import type { DualModeBindingUpdateNotification, DualModeSessionActor } from "./mount.js";
import {
  createPublicKeyResolverFromMap,
  createPublicKeyResolverFromVerification,
  mountDualModeRoutes,
} from "./mount.js";

const keyPair = generateKeyPairSync("ed25519");
const wrongKeyPair = generateKeyPairSync("ed25519");
const publicPem = keyPair.publicKey.export({ type: "spki", format: "pem" }).toString();

const INBOUND_PATH = "/api/v1/dual-mode/events/inbound";
const INBOUND_URL = `https://api.example.com${INBOUND_PATH}`;

function signInboundRequest(
  body: unknown,
  options: {
    eventId?: string;
    keyId?: string;
    timestampSec?: number;
    privateKey?: typeof keyPair.privateKey;
    rawBody?: string;
    extraHeaders?: Record<string, string>;
    url?: string;
  } = {},
): Request {
  const eventId = options.eventId ?? randomUUID();
  const keyId = options.keyId ?? "nexus-k1";
  const timestamp = String(options.timestampSec ?? Math.floor(Date.now() / 1000));
  const serialized = options.rawBody ?? JSON.stringify(body);
  const bytes = Buffer.from(serialized, "utf8");
  const url = new URL(options.url ?? INBOUND_URL);
  const sig = sign(
    null,
    signatureBytes(url.pathname, timestamp, eventId, bytes),
    options.privateKey ?? keyPair.privateKey,
  ).toString("base64url");

  return new Request(url.href, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Nexus-Key-Id": keyId,
      "X-Nexus-Timestamp": timestamp,
      "X-Nexus-Signature": `ed25519=${sig}`,
      "Idempotency-Key": eventId,
      ...options.extraHeaders,
    },
    body: serialized,
  });
}

function validPayloads(bindingId: string): Record<InboundEvent["event"], InboundEvent["payload"]> {
  return {
    "canvas.saved": {
      binding_id: bindingId,
      resource_id: "res_sld_01",
      base_version: "v1",
      new_version: "v2",
      rev: 2,
      human_patch_summary: "补充断路器选型并完成一次接线校核",
      gate_status: {
        gate_model: {
          gate_kind: "gate_model",
          display_gate_label: "图模完整",
          passed: true,
          display_status_zh: "已通过",
        },
        gate_rules: {
          gate_kind: "gate_rules",
          display_gate_label: "规则校核",
          passed: true,
          display_status_zh: "已通过",
        },
        gate_human: {
          gate_kind: "gate_human",
          display_gate_label: "人工复核",
          passed: false,
          display_status_zh: "待人工复核",
        },
      },
      thumbnail_ref: "https://cdn.example.com/thumb-v2.png",
    },
    "job.progress": {
      binding_id: bindingId,
      job_id: "job_01",
      progress_pct: 60,
      status: "running",
    },
    "job.completed": {
      binding_id: bindingId,
      job_id: "job_01",
      result_ref: "draft_01",
    },
    "job.failed": {
      binding_id: bindingId,
      job_id: "job_01",
      error: { code: "PARSE_TIMEOUT", message: "图纸解析超时" },
    },
  };
}

function setupHarness(nowMs = Date.parse("2026-12-26T00:00:00.000Z")) {
  const store = new InMemoryDualModeBindingStore();
  const notifications: DualModeBindingUpdateNotification[] = [];
  let activeActor: DualModeSessionActor | null = null;
  let clockMs = nowMs;

  const app = new Hono();
  mountDualModeRoutes(app, {
    inboundEvents: {
      bindingStore: store,
      resolvePublicKey: createPublicKeyResolverFromMap({ "nexus-k1": keyPair.publicKey }),
      onBindingUpdated: (notification) => {
        notifications.push(notification);
      },
      nowMs: () => clockMs,
    },
    snapshot: {
      bindingStore: store,
      sessionFor: async () => (activeActor ? { actor: activeActor } : null),
    },
  });

  return {
    app,
    store,
    notifications,
    setActor: (actor: DualModeSessionActor | null) => {
      activeActor = actor;
    },
    setClockMs: (ms: number) => {
      clockMs = ms;
    },
    nowSec: () => Math.floor(clockMs / 1000),
  };
}

describe("RT-10: POST /api/v1/dual-mode/events/inbound rejects bare threadId/spaceId anywhere in tree", () => {
  const forbiddenKeys = [
    "threadId",
    "spaceId",
    "thread_id",
    "space_id",
    "ThreadId",
    "SPACE_ID",
    "Space_Id",
    "THREADID",
  ];

  it("blocks forbidden session keys at top level, inside payload, and inside nested payload.error arrays", async () => {
    const { app, store, notifications, nowSec } = setupHarness();
    const binding = await store.createBinding({
      orgId: "org_1",
      spaceId: "spc_secret",
      threadId: "thr_secret",
      botId: "bot_1",
      userId: "usr_1",
      runId: "run_1",
      resourceId: "res_1",
      resourceType: "equipment_intake",
    });

    for (const key of forbiddenKeys) {
      // 1. Top-level injection
      const topLevel = {
        event: "job.progress",
        [key]: "leaked_val",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job_1",
          progress_pct: 10,
          status: "running",
        },
      };
      const res1 = await app.request(signInboundRequest(topLevel, { timestampSec: nowSec() }));
      expect(res1.status).toBe(400);
      expect((await res1.json()).code).toBe("SCHEMA_INVALID");

      // 2. Payload-level injection
      const payloadLevel = {
        event: "job.progress",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job_1",
          progress_pct: 10,
          status: "running",
          [key]: "leaked_val",
        },
      };
      const res2 = await app.request(signInboundRequest(payloadLevel, { timestampSec: nowSec() }));
      expect(res2.status).toBe(400);
      expect((await res2.json()).code).toBe("SCHEMA_INVALID");

      // 3. Deeply nested inside payload.error array (job.failed allows free-form error record)
      const nestedArray = {
        event: "job.failed",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job_1",
          error: {
            code: "FAIL",
            nested: [{ details: [{ [key]: "leaked_val" }] }],
          },
        },
      };
      const res3 = await app.request(signInboundRequest(nestedArray, { timestampSec: nowSec() }));
      expect(res3.status).toBe(400);
      expect((await res3.json()).code).toBe("SCHEMA_INVALID");
    }

    expect(notifications).toHaveLength(0);
  });
});

describe("RT-11: event-payload mismatch (all 12 pairs), signature/window 401, replay 200 vs tamper 409", () => {
  it("rejects all 12 event-name/payload mismatch combinations with 400 SCHEMA_INVALID", async () => {
    const { app, store, notifications, nowSec } = setupHarness();
    const binding = await store.createBinding({
      orgId: "org_1",
      spaceId: "spc_1",
      threadId: "thr_1",
      botId: "bot_1",
      userId: "usr_1",
      runId: "run_1",
      resourceId: "res_1",
      resourceType: "sld_topology",
    });

    const payloads = validPayloads(binding.bindingId);
    const eventNames = Object.keys(payloads) as Array<InboundEvent["event"]>;
    let mismatchCount = 0;

    for (const eventName of eventNames) {
      for (const payloadSource of eventNames) {
        if (eventName === payloadSource) continue;
        mismatchCount += 1;
        const body = { event: eventName, payload: payloads[payloadSource] };
        const res = await app.request(signInboundRequest(body, { timestampSec: nowSec() }));
        expect(res.status).toBe(400);
        expect((await res.json()).code).toBe("SCHEMA_INVALID");
      }
    }

    expect(mismatchCount).toBe(12);
    expect(notifications).toHaveLength(0);
  });

  it("enforces Ed25519 signature, ±60s window, 64KB body cap, and forbids internal headers", async () => {
    const { app, store, nowSec } = setupHarness();
    const binding = await store.createBinding({
      orgId: "org_1",
      spaceId: "spc_1",
      threadId: "thr_1",
      botId: "bot_1",
      userId: "usr_1",
      runId: "run_1",
      resourceId: "res_1",
      resourceType: "sld_topology",
    });
    const validBody: InboundEvent = {
      event: "job.progress",
      payload: {
        binding_id: binding.bindingId,
        job_id: "job_1",
        progress_pct: 25,
        status: "running",
      },
    };

    // Wrong Ed25519 key -> 401
    const badSig = await app.request(
      signInboundRequest(validBody, {
        timestampSec: nowSec(),
        privateKey: wrongKeyPair.privateKey,
      }),
    );
    expect(badSig.status).toBe(401);

    // Unknown key id -> 401
    const unknownKid = await app.request(
      signInboundRequest(validBody, { timestampSec: nowSec(), keyId: "unknown-kid" }),
    );
    expect(unknownKid.status).toBe(401);

    // Timestamp outside ±60s (-61s and +61s) -> 401
    const tooOld = await app.request(
      signInboundRequest(validBody, { timestampSec: nowSec() - 61 }),
    );
    expect(tooOld.status).toBe(401);
    const tooFuture = await app.request(
      signInboundRequest(validBody, { timestampSec: nowSec() + 61 }),
    );
    expect(tooFuture.status).toBe(401);

    // Exact ±60s boundary succeeds (202)
    const exactBoundary = await app.request(
      signInboundRequest(validBody, { timestampSec: nowSec() - 60 }),
    );
    expect(exactBoundary.status).toBe(202);

    // Oversized body (> 64KB) -> 413 BODY_TOO_LARGE
    const hugeBody = JSON.stringify({
      event: "job.failed",
      payload: {
        binding_id: binding.bindingId,
        job_id: "job_1",
        error: { blob: "x".repeat(70_000) },
      },
    });
    const tooLarge = await app.request(
      signInboundRequest(null, { rawBody: hugeBody, timestampSec: nowSec() }),
    );
    expect(tooLarge.status).toBe(413);

    // Internal headers forbidden -> 403
    for (const header of ["Cookie", "x-rakazo-space-id", "x-bot-token", "x-api-key"]) {
      const forbidden = await app.request(
        signInboundRequest(validBody, {
          timestampSec: nowSec(),
          extraHeaders: { [header]: "forbidden" },
        }),
      );
      expect(forbidden.status).toBe(403);
    }
  });

  it("returns 200 deduplicated on identical replay and 409 IDEMPOTENCY_CONFLICT on tampered replay", async () => {
    const { app, store, notifications, nowSec } = setupHarness();
    const binding = await store.createBinding({
      orgId: "org_1",
      spaceId: "spc_secret",
      threadId: "thr_secret",
      botId: "bot_1",
      userId: "usr_1",
      runId: "run_1",
      messageId: "msg_1",
      resourceId: "res_1",
      resourceType: "equipment_intake",
    });

    const eventId = randomUUID();
    const eventBody: InboundEvent = {
      event: "job.completed",
      payload: {
        binding_id: binding.bindingId,
        job_id: "job_99",
        result_ref: "draft_99",
      },
    };

    const firstRes = await app.request(
      signInboundRequest(eventBody, { eventId, timestampSec: nowSec() }),
    );
    expect(firstRes.status).toBe(202);
    const firstJson = await firstRes.json();
    expect(firstJson).toMatchObject({
      ok: true,
      accepted: true,
      deduplicated: false,
      eventId,
      bindingId: binding.bindingId,
      event: "job.completed",
    });
    // Response must never leak internal routing identifiers.
    expect(JSON.stringify(firstJson)).not.toContain("thr_secret");
    expect(JSON.stringify(firstJson)).not.toContain("spc_secret");
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.binding.route.threadId).toBe("thr_secret");
    expect(notifications[0]?.binding.route.messageId).toBe("msg_1");

    // Identical replay -> 200 deduplicated: true, no duplicate callback
    const replayRes = await app.request(
      signInboundRequest(eventBody, { eventId, timestampSec: nowSec() }),
    );
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toMatchObject({
      ok: true,
      accepted: true,
      deduplicated: true,
      eventId,
    });
    expect(notifications).toHaveLength(1);

    // Same eventId with tampered payload -> 409 IDEMPOTENCY_CONFLICT
    const tamperedBody: InboundEvent = {
      event: "job.completed",
      payload: {
        binding_id: binding.bindingId,
        job_id: "job_99",
        result_ref: "draft_tampered",
      },
    };
    const conflictRes = await app.request(
      signInboundRequest(tamperedBody, { eventId, timestampSec: nowSec() }),
    );
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toEqual({ ok: false, code: "IDEMPOTENCY_CONFLICT" });
    expect(notifications).toHaveLength(1);
  });

  it("supports ClientVerification ring adapter for key resolution", async () => {
    const verification = clientVerification(
      JSON.stringify([
        {
          clientId: "nexusone-dual-mode",
          activeKid: "ring-k1",
          keys: [{ kid: "ring-k1", publicKey: publicPem }],
        },
      ]),
    );
    const clients = [
      { clientId: "nexusone-dual-mode", keyId: "ring-k1", publicKey: publicPem },
    ] as ExternalClient[];
    const store = new InMemoryDualModeBindingStore();
    const binding = await store.createBinding({
      orgId: "org_1",
      spaceId: "spc_1",
      threadId: "thr_1",
      botId: "bot_1",
      userId: "usr_1",
      runId: "run_1",
      resourceId: "res_1",
      resourceType: "sld_topology",
    });

    const app = new Hono();
    mountDualModeRoutes(app, {
      inboundEvents: {
        bindingStore: store,
        resolvePublicKey: createPublicKeyResolverFromVerification(verification, clients),
      },
    });

    const res = await app.request(
      signInboundRequest(
        {
          event: "job.progress",
          payload: {
            binding_id: binding.bindingId,
            job_id: "job_ring",
            progress_pct: 50,
            status: "running",
          },
        },
        { keyId: "ring-k1" },
      ),
    );
    expect(res.status).toBe(202);
  });
});

describe("RT-12: canvas.saved monotonic rev guard & authenticated binding snapshot isolation", () => {
  it("prevents rev rollback (5 -> 4 -> 5 -> 6) and enforces same-user/same-space snapshot access", async () => {
    const { app, store, notifications, setActor, nowSec } = setupHarness();
    const binding = await store.createBinding({
      orgId: "org_1",
      spaceId: "spc_owner",
      threadId: "thr_owner",
      botId: "bot_1",
      userId: "usr_owner",
      runId: "run_1",
      messageId: "msg_card_1",
      resourceId: "res_sld_01",
      resourceType: "sld_topology",
    });

    const makeSaved = (rev: number): InboundEvent => ({
      event: "canvas.saved",
      payload: {
        ...(validPayloads(binding.bindingId)["canvas.saved"] as Extract<
          InboundEvent,
          { event: "canvas.saved" }
        >["payload"]),
        base_version: `v${rev - 1}`,
        new_version: `v${rev}`,
        rev,
        human_patch_summary: `保存版本 rev=${rev}`,
      },
    });

    // Deliver rev=5
    const r5 = await app.request(signInboundRequest(makeSaved(5), { timestampSec: nowSec() }));
    expect(r5.status).toBe(202);
    expect(await r5.json()).toMatchObject({ skippedStaleRev: false, latestRev: 5 });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.currentRev).toBe(5);

    // Out-of-order rev=4 -> ignored idempotently, stays at rev=5
    const r4 = await app.request(signInboundRequest(makeSaved(4), { timestampSec: nowSec() }));
    expect(r4.status).toBe(200);
    expect(await r4.json()).toMatchObject({ skippedStaleRev: true, latestRev: 5 });
    expect(notifications).toHaveLength(1);

    // Duplicate rev=5 (new eventId) -> ignored idempotently, stays at rev=5
    const r5Dup = await app.request(signInboundRequest(makeSaved(5), { timestampSec: nowSec() }));
    expect(r5Dup.status).toBe(200);
    expect(await r5Dup.json()).toMatchObject({ skippedStaleRev: true, latestRev: 5 });
    expect(notifications).toHaveLength(1);

    // Newer rev=6 -> advances monotonically
    const r6 = await app.request(signInboundRequest(makeSaved(6), { timestampSec: nowSec() }));
    expect(r6.status).toBe(202);
    expect(await r6.json()).toMatchObject({ skippedStaleRev: false, latestRev: 6 });
    expect(notifications).toHaveLength(2);
    expect(notifications[1]?.previousRev).toBe(5);
    expect(notifications[1]?.currentRev).toBe(6);

    const snapshotUrl = `https://api.example.com/api/v1/dual-mode/bindings/${binding.bindingId}/snapshot`;

    // Unauthenticated -> 401
    setActor(null);
    const unauth = await app.request(snapshotUrl);
    expect(unauth.status).toBe(401);

    // Different user in same space -> 403
    setActor({ userId: "usr_other", spaceId: "spc_owner" });
    const otherUser = await app.request(snapshotUrl);
    expect(otherUser.status).toBe(403);

    // Same user in different space -> 403
    setActor({ userId: "usr_owner", spaceId: "spc_other" });
    const otherSpace = await app.request(snapshotUrl);
    expect(otherSpace.status).toBe(403);

    // Unknown binding -> 404
    setActor({ userId: "usr_owner", spaceId: "spc_owner" });
    const missing = await app.request(
      `https://api.example.com/api/v1/dual-mode/bindings/${randomUUID()}/snapshot`,
    );
    expect(missing.status).toBe(404);

    // Owner in same space -> 200 with monotonic latestRev=6 and zero leaked routing IDs
    const ok = await app.request(snapshotUrl);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
    expect(ok.headers.get("vary")).toBe("Cookie");
    const body = await ok.json();
    expect(body).toMatchObject({
      ok: true,
      snapshot: {
        bindingId: binding.bindingId,
        resourceId: "res_sld_01",
        resourceType: "sld_topology",
        latestRev: 6,
        latestVersion: "v6",
        humanPatchSummary: "保存版本 rev=6",
      },
    });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("thr_owner");
    expect(raw).not.toContain("spc_owner");
    expect(raw).not.toContain("threadId");
    expect(raw).not.toContain("spaceId");
    expect(raw).not.toContain("runId");
  });
});
