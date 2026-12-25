import { randomUUID } from "node:crypto";
import type { InboundEvent } from "@rakazo/contracts/dual-mode";
import { describe, expect, it } from "vitest";
import type { DualModeBindingStore, ExternalEffectPrismaClient } from "./binding-store.js";
import {
  bindingIdempotencyKey,
  DUAL_MODE_BINDING_KIND,
  DUAL_MODE_INBOUND_EVENT_KIND,
  DualModeBindingError,
  eventIdempotencyKey,
  InMemoryDualModeBindingStore,
  PrismaDualModeBindingStore,
  toPublicBindingSnapshot,
} from "./binding-store.js";

interface MockEffectRow {
  id: string;
  spaceId: string;
  runId: string;
  kind: string;
  idempotencyKey: string;
  status: string;
  request: unknown;
  result: unknown;
  createdAt: Date;
  updatedAt: Date;
}

function createMockPrismaExternalEffect(): {
  prisma: ExternalEffectPrismaClient;
  rows: Map<string, MockEffectRow>;
} {
  const rows = new Map<string, MockEffectRow>();
  let seq = 0;

  const prisma = {
    externalEffect: {
      findUnique: async ({ where }: { where: { idempotencyKey: string } }) => {
        const found = rows.get(where.idempotencyKey);
        return found ? { ...found } : null;
      },
      create: async ({
        data,
      }: {
        data: {
          spaceId: string;
          runId: string;
          kind: string;
          idempotencyKey: string;
          status: string;
          request: unknown;
          result?: unknown;
        };
      }) => {
        if (rows.has(data.idempotencyKey)) {
          const err = new Error("Unique constraint failed") as Error & { code: string };
          err.code = "P2002";
          throw err;
        }
        const now = new Date();
        const row: MockEffectRow = {
          id: `eff_${++seq}`,
          spaceId: data.spaceId,
          runId: data.runId,
          kind: data.kind,
          idempotencyKey: data.idempotencyKey,
          status: data.status,
          request: structuredClone(data.request),
          result: data.result !== undefined ? structuredClone(data.result) : null,
          createdAt: now,
          updatedAt: now,
        };
        rows.set(data.idempotencyKey, row);
        return { ...row };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { idempotencyKey: string; kind: string; updatedAt: Date };
        data: { status?: string; result?: unknown; updatedAt?: Date };
      }) => {
        const current = rows.get(where.idempotencyKey);
        if (
          !current ||
          current.kind !== where.kind ||
          current.updatedAt.getTime() !== where.updatedAt.getTime()
        ) {
          return { count: 0 };
        }
        const updated: MockEffectRow = {
          ...current,
          status: data.status ?? current.status,
          result: data.result !== undefined ? structuredClone(data.result) : current.result,
          updatedAt: data.updatedAt ?? new Date(current.updatedAt.getTime() + 1),
        };
        rows.set(where.idempotencyKey, updated);
        return { count: 1 };
      },
    },
  } as unknown as ExternalEffectPrismaClient;

  return { prisma, rows };
}

function makeCanvasSavedEvent(bindingId: string, rev: number): InboundEvent {
  return {
    event: "canvas.saved",
    payload: {
      binding_id: bindingId,
      resource_id: "res_sld_01",
      base_version: `v${rev - 1}`,
      new_version: `v${rev}`,
      rev,
      human_patch_summary: `第 ${rev} 次画布修订`,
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
          display_status_zh: "待复核",
        },
      },
      thumbnail_ref: "https://cdn.example.com/thumb.png",
    },
  };
}

function runContractSuite(name: string, createStore: () => DualModeBindingStore) {
  describe(`DualModeBindingStore (${name})`, () => {
    it("creates opaque UUIDv4 bindings, resolves O(1), and omits internal IDs from public snapshots", async () => {
      const store = createStore();
      const created = await store.createBinding({
        orgId: "org_01",
        spaceId: "spc_secret_01",
        threadId: "thr_secret_01",
        botId: "bot_01",
        userId: "usr_01",
        runId: "run_01",
        messageId: "msg_01",
        resourceId: "res_sld_01",
        resourceType: "sld_topology",
      });

      expect(created.bindingId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(created.state.latestRev).toBe(0);

      const resolved = await store.resolveBinding(created.bindingId);
      expect(resolved?.route.threadId).toBe("thr_secret_01");
      expect(await store.resolveBinding("not-a-uuid")).toBeNull();
      expect(await store.resolveBinding(randomUUID())).toBeNull();

      const snapshot = toPublicBindingSnapshot(created);
      const serialized = JSON.stringify(snapshot);
      expect(serialized).not.toContain("thr_secret_01");
      expect(serialized).not.toContain("spc_secret_01");
      expect(serialized).not.toContain("threadId");
      expect(serialized).not.toContain("spaceId");
      expect(serialized).not.toContain("runId");
      expect(snapshot.latestRev).toBe(0);
      expect(snapshot.bindingId).toBe(created.bindingId);
    });

    it("deduplicates identical inbound event replays and throws 409 on tampered payload (RT-11)", async () => {
      const store = createStore();
      const binding = await store.createBinding({
        orgId: "org_01",
        spaceId: "spc_01",
        threadId: "thr_01",
        botId: "bot_01",
        userId: "usr_01",
        runId: "run_01",
        resourceId: "res_01",
        resourceType: "equipment_intake",
      });

      const eventId = randomUUID();
      const eventA: InboundEvent = {
        event: "job.progress",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job_100",
          progress_pct: 45,
          status: "running",
        },
      };

      const first = await store.recordInboundEventOnce({
        eventId,
        bindingId: binding.bindingId,
        event: eventA,
      });
      expect(first.deduplicated).toBe(false);

      // Identical replay (different key insertion order) -> deduplicated: true
      const reordered: InboundEvent = {
        payload: {
          status: "running",
          progress_pct: 45,
          job_id: "job_100",
          binding_id: binding.bindingId,
        },
        event: "job.progress",
      };
      const replay = await store.recordInboundEventOnce({
        eventId,
        bindingId: binding.bindingId,
        event: reordered,
      });
      expect(replay.deduplicated).toBe(true);

      // Tampered payload with same eventId -> 409 IDEMPOTENCY_CONFLICT
      const tampered: InboundEvent = {
        event: "job.progress",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job_100",
          progress_pct: 99,
          status: "running",
        },
      };
      await expect(
        store.recordInboundEventOnce({
          eventId,
          bindingId: binding.bindingId,
          event: tampered,
        }),
      ).rejects.toMatchObject({
        status: 409,
        code: "IDEMPOTENCY_CONFLICT",
      });
    });

    it("enforces strictly monotonic rev advancement and ignores out-of-order/duplicate rev (RT-12)", async () => {
      const store = createStore();
      const binding = await store.createBinding({
        orgId: "org_01",
        spaceId: "spc_01",
        threadId: "thr_01",
        botId: "bot_01",
        userId: "usr_01",
        runId: "run_01",
        resourceId: "res_sld_01",
        resourceType: "sld_topology",
      });

      const rev5 = await store.advanceBindingRev({
        bindingId: binding.bindingId,
        incomingRev: 5,
        latestVersion: "v5",
        humanPatchSummary: "第 5 次保存",
      });
      expect(rev5.advanced).toBe(true);
      expect(rev5.skipped).toBe(false);
      expect(rev5.previousRev).toBe(0);
      expect(rev5.currentRev).toBe(5);

      const staleRev4 = await store.advanceBindingRev({
        bindingId: binding.bindingId,
        incomingRev: 4,
        latestVersion: "v4",
        humanPatchSummary: "旧版回滚企图",
      });
      expect(staleRev4.advanced).toBe(false);
      expect(staleRev4.skipped).toBe(true);
      expect(staleRev4.currentRev).toBe(5);
      expect(staleRev4.record.state.latestVersion).toBe("v5");

      const duplicateRev5 = await store.advanceBindingRev({
        bindingId: binding.bindingId,
        incomingRev: 5,
        latestVersion: "v5-dup",
      });
      expect(duplicateRev5.advanced).toBe(false);
      expect(duplicateRev5.skipped).toBe(true);
      expect(duplicateRev5.currentRev).toBe(5);
      expect(duplicateRev5.record.state.latestVersion).toBe("v5");

      const rev6 = await store.advanceBindingRev({
        bindingId: binding.bindingId,
        incomingRev: 6,
        latestVersion: "v6",
      });
      expect(rev6.advanced).toBe(true);
      expect(rev6.previousRev).toBe(5);
      expect(rev6.currentRev).toBe(6);

      // Terminal job status does not regress on late running progress event.
      await store.updateBindingJob({
        bindingId: binding.bindingId,
        eventType: "job.completed",
        jobId: "job_1",
        jobStatus: "succeeded",
        progressPct: 100,
        resultRef: "draft_1",
      });
      const lateProgress = await store.updateBindingJob({
        bindingId: binding.bindingId,
        eventType: "job.progress",
        jobId: "job_1",
        jobStatus: "running",
        progressPct: 80,
      });
      expect(lateProgress.skipped).toBe(true);
      expect(lateProgress.record.state.jobStatus).toBe("succeeded");
    });
  });
}

runContractSuite("InMemoryDualModeBindingStore", () => new InMemoryDualModeBindingStore());
runContractSuite("PrismaDualModeBindingStore", () => {
  const { prisma } = createMockPrismaExternalEffect();
  return new PrismaDualModeBindingStore(prisma);
});

describe("PrismaDualModeBindingStore 0-SQL ExternalEffect key conventions", () => {
  it("persists bindings under dm_binding:<uuid> and events under dm_event:<eventId>", async () => {
    const { prisma, rows } = createMockPrismaExternalEffect();
    const store = new PrismaDualModeBindingStore(prisma);

    const binding = await store.createBinding({
      orgId: "org_01",
      spaceId: "spc_01",
      threadId: "thr_01",
      botId: "bot_01",
      userId: "usr_01",
      runId: "run_01",
      resourceId: "res_sld_01",
      resourceType: "sld_topology",
    });

    const bindingRow = rows.get(bindingIdempotencyKey(binding.bindingId));
    expect(bindingRow?.kind).toBe(DUAL_MODE_BINDING_KIND);
    expect(bindingRow?.idempotencyKey).toBe(`dm_binding:${binding.bindingId}`);

    const eventId = randomUUID();
    const ev = makeCanvasSavedEvent(binding.bindingId, 3);
    await store.recordInboundEventOnce({ eventId, bindingId: binding.bindingId, event: ev });

    const eventRow = rows.get(eventIdempotencyKey(eventId));
    expect(eventRow?.kind).toBe(DUAL_MODE_INBOUND_EVENT_KIND);
    expect(eventRow?.idempotencyKey).toBe(`dm_event:${eventId}`);

    // Invalid rev fails with 400 DualModeBindingError.
    await expect(
      store.advanceBindingRev({ bindingId: binding.bindingId, incomingRev: 0 }),
    ).rejects.toBeInstanceOf(DualModeBindingError);
  });
});
