import type {
  AdapterContext,
  ArtifactStore,
  BackgroundJob,
  JobPublisher,
} from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { ComfyGatewayClient } from "./comfy-gateway-client.js";
import {
  COMFY_STALLED_MS,
  nextComfyPollAt,
  pollComfySkillJob,
  reconcileComfyJobs,
  scheduleComfyPoll,
} from "./comfy-skill-poll.js";
import type { ComfyAuditEntry } from "./comfy-skill-tools.js";
import { COMFY_JOB_KIND, submitComfySkillFromTool } from "./comfy-skill-tools.js";

function validPngBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function validGlbBytes(): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes[0] = 0x67;
  bytes[1] = 0x6c;
  bytes[2] = 0x54;
  bytes[3] = 0x46;
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 2, true);
  view.setUint32(8, 24, true);
  return bytes;
}

type FakeEffect = {
  id: string;
  spaceId: string;
  runId: string;
  kind: string;
  idempotencyKey: string;
  status: string;
  request: Record<string, unknown>;
  result: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
};

type FakeArtifact = {
  id: string;
  spaceId: string;
  userId: string;
  botId: string;
  groupId: string | null;
  runId: string;
  name: string;
  description: string | null;
  mimeType: string;
  size: number;
  hash: string;
  storageKey: string;
  rootArtifactId: string | null;
  version: number;
};

type FakeMessage = {
  id: string;
  threadId: string;
  role: string;
  blocks: unknown[];
  eventSeq: number;
  firstResponseRunId: string | null;
};

function createHarness(initialNow = 1_760_000_000_000) {
  let nowMs = initialNow;
  let seq = 1;
  const effects = new Map<string, FakeEffect>();
  const artifactsDb = new Map<string, FakeArtifact>();
  const storage = new Map<string, Uint8Array>();
  const messages: FakeMessage[] = [];
  const enqueued: BackgroundJob[] = [];
  const notifications: { threadId: string; eventSeq: number }[] = [];
  const spaceChanges: { spaceId: string; topic: string }[] = [];
  const audits: ComfyAuditEntry[] = [];

  const run = {
    id: "run-1",
    threadId: "thread-1",
    botId: "bot-1",
    userId: "user-1",
    spaceId: "space-1",
    thread: { groupId: null as string | null },
  };

  function matchesWhere(row: FakeEffect, where: Record<string, unknown> | undefined): boolean {
    if (!where) return true;
    if (where.id !== undefined && row.id !== where.id) return false;
    if (where.runId !== undefined && row.runId !== where.runId) return false;
    if (where.kind !== undefined && row.kind !== where.kind) return false;
    if (where.status !== undefined) {
      if (typeof where.status === "string" && row.status !== where.status) return false;
      if (
        typeof where.status === "object" &&
        where.status !== null &&
        "in" in where.status &&
        !(where.status as { in: string[] }).in.includes(row.status)
      ) {
        return false;
      }
    }
    if (where.updatedAt && typeof where.updatedAt === "object" && "lt" in where.updatedAt) {
      if (!(row.updatedAt < (where.updatedAt as { lt: Date }).lt)) return false;
    }
    if (where.request && typeof where.request === "object") {
      const reqFilter = where.request as { path?: string[]; equals?: unknown };
      if (reqFilter.path?.length === 1 && row.request[reqFilter.path[0]!] !== reqFilter.equals) {
        return false;
      }
    }
    if (Array.isArray(where.OR)) {
      if (!(where.OR as Record<string, unknown>[]).some((sub) => matchesWhere(row, sub))) {
        return false;
      }
    }
    return true;
  }

  const tx: Record<string, unknown> = {
    externalEffect: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        for (const row of effects.values()) {
          if (matchesWhere(row, where)) return { ...row, run };
        }
        return null;
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        const list: (FakeEffect & { run: typeof run })[] = [];
        for (const row of effects.values()) {
          if (matchesWhere(row, where)) list.push({ ...row, run });
        }
        return list;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = (data.id as string | undefined) ?? `eff-${effects.size + 1}`;
        const row: FakeEffect = {
          id,
          spaceId: String(data.spaceId),
          runId: String(data.runId),
          kind: String(data.kind),
          idempotencyKey: String(data.idempotencyKey),
          status: String(data.status),
          request: (data.request as Record<string, unknown>) ?? {},
          result: (data.result as Record<string, unknown>) ?? {},
          createdAt: new Date(nowMs),
          updatedAt: new Date(nowMs),
        };
        effects.set(id, row);
        return row;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const row of effects.values()) {
          if (matchesWhere(row, where)) {
            if (data.status !== undefined) row.status = String(data.status);
            if (data.result !== undefined) row.result = data.result as Record<string, unknown>;
            row.updatedAt = new Date(nowMs);
            count++;
          }
        }
        return { count };
      },
    },
    artifact: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        for (const row of artifactsDb.values()) {
          if (where.id !== undefined && row.id !== where.id) continue;
          if (where.spaceId !== undefined && row.spaceId !== where.spaceId) continue;
          if (where.userId !== undefined && row.userId !== where.userId) continue;
          if (where.botId !== undefined && row.botId !== where.botId) continue;
          if (where.name !== undefined && row.name !== where.name) continue;
          return row;
        }
        return null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = `art-${artifactsDb.size + 1}`;
        const row: FakeArtifact = {
          id,
          spaceId: String(data.spaceId),
          userId: String(data.userId),
          botId: String(data.botId),
          groupId: (data.groupId as string | null) ?? null,
          runId: String(data.runId),
          name: String(data.name),
          description: (data.description as string | null) ?? null,
          mimeType: String(data.mimeType),
          size: Number(data.size),
          hash: String(data.hash),
          storageKey: String(data.storageKey),
          rootArtifactId: (data.rootArtifactId as string | null) ?? null,
          version: Number(data.version ?? 1),
        };
        artifactsDb.set(id, row);
        return row;
      },
    },
    thread: {
      updateMany: async ({ where }: { where: Record<string, unknown> }) => ({
        count: where.id === run.threadId && where.spaceId === run.spaceId ? 1 : 0,
      }),
      update: async () => {
        const next = seq++;
        return { nextEventSeq: next, nextMessageSeq: next, spaceId: run.spaceId };
      },
    },
    run: {
      findUnique: async () => ({
        status: "running",
        startedAt: new Date(nowMs),
        firstResponseAt: null,
        userId: run.userId,
        leaseOwner: null,
        leaseFence: 0,
      }),
      updateMany: async () => ({ count: 1 }),
    },
    spaceMember: {
      findUnique: async () => ({ id: "sm-1" }),
      findMany: async () => [],
    },
    threadRead: {
      upsert: async () => ({}),
      updateMany: async () => ({ count: 1 }),
    },
    bot: {
      findFirst: async () => ({ id: run.botId }),
    },
    message: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const eventSeq = seq++;
        const msg: FakeMessage = {
          id: `msg-${eventSeq}`,
          threadId: String(data.threadId),
          role: String(data.role),
          blocks: Array.isArray(data.blocks) ? (data.blocks as unknown[]) : [],
          eventSeq,
          firstResponseRunId: null,
        };
        messages.push(msg);
        return { ...msg, seq: eventSeq, createdAt: new Date(nowMs) };
      },
    },
    event: {
      create: async () => ({ id: `ev-${seq}`, seq: seq++ }),
    },
    threadEvent: {
      create: async () => ({ id: `te-${seq}`, seq }),
    },
    $executeRaw: async () => 1,
    $queryRaw: async () => [],
  };

  const prisma = {
    ...tx,
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient;

  const artifacts: ArtifactStore = {
    describe: () => ({
      id: "memory",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { stream: false },
    }),
    put: async ({ bytes }) => {
      const id = `blob-${storage.size + 1}`;
      storage.set(id, new Uint8Array(bytes));
      return { id, hash: String(bytes.byteLength) };
    },
    get: async (id) => {
      const bytes = storage.get(id);
      if (!bytes) throw new Error("missing artifact blob");
      return bytes;
    },
    remove: async (id) => {
      storage.delete(id);
    },
  };

  const jobs = {
    enqueue: async (job: BackgroundJob) => {
      enqueued.push(job);
    },
  } as unknown as JobPublisher;

  const events = {
    notify: async (threadId: string, eventSeq: number) => {
      notifications.push({ threadId, eventSeq });
    },
    publishSpaceChange: async (spaceId: string, topic: string) => {
      spaceChanges.push({ spaceId, topic });
    },
  };

  const context: AdapterContext = {
    operationId: "op-1",
    traceId: "trace-1",
    spaceId: run.spaceId,
    userId: run.userId,
    botId: run.botId,
    signal: new AbortController().signal,
  };

  return {
    getNow: () => nowMs,
    advanceMs: (delta: number) => {
      nowMs += delta;
    },
    run,
    prisma,
    artifacts,
    artifactsDb,
    storage,
    jobs,
    events,
    context,
    effects,
    messages,
    enqueued,
    notifications,
    spaceChanges,
    audits,
  };
}

describe("comfy-skill-poll lifecycle & recovery", () => {
  it("submits 2D job with merged presets, emits throttled progress, delivers PNG image card, and audits without leaking secrets", async () => {
    const h = createHarness();
    const secret = "super-secret-hmac-key-never-log";
    const png = validPngBytes();
    let pollStep = 0;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/v1/jobs") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body.workflowId).toBe("z_image_turbo_v1");
        // Bot preset aspect_ratio=16:9 merged, user lighting=natural overrode preset lighting=warm_soft
        expect(body.params).toMatchObject({
          prompt: "现代陶瓷台灯",
          aspect_ratio: "16:9",
          lighting: "natural",
          steps: 8,
          output_format: "png",
        });
        return new Response(
          JSON.stringify({ jobId: "remote_2d_1", status: "queued", queuePosition: 2 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/remote_2d_1")) {
        pollStep++;
        if (pollStep === 1) {
          return new Response(
            JSON.stringify({ jobId: "remote_2d_1", status: "running", progress: 50 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            jobId: "remote_2d_1",
            status: "completed",
            outputFormat: "png",
            mimeType: "image/png",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/remote_2d_1/artifact")) {
        return new Response(new Uint8Array(png), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const client = new ComfyGatewayClient({
      baseUrl: "https://100.88.2.3:8443",
      keyId: "key-1",
      secret,
      fetch: mockFetch,
      now: h.getNow,
    });

    const submitted = await submitComfySkillFromTool({
      name: "comfy_generate_2d",
      args: { prompt: "现代陶瓷台灯", lighting: "natural" },
      executionId: "exec-2d-1",
      prisma: h.prisma,
      artifacts: h.artifacts,
      jobs: h.jobs,
      context: h.context,
      run: h.run,
      threadGeneration: 0,
      client,
      resolveSkill: async () => ({
        skillId: "SK-701",
        version: "1.0.0",
        params: { aspect_ratio: "16:9", lighting: "warm_soft", steps: 8 },
      }),
      onAuditEvent: (entry) => {
        h.audits.push(entry);
      },
      schedulePoll: (jobId, tool, createdAt) =>
        scheduleComfyPoll(h.jobs, jobId, tool, createdAt, h.getNow()),
    });

    expect(submitted).toBeDefined();
    expect(submitted && "jobId" in submitted && submitted.jobId).toBeTruthy();
    const jobId = (submitted as { jobId: string }).jobId;
    expect(h.effects.get(jobId)?.status).toBe("comfy_queued");
    expect(h.enqueued.length).toBe(1);
    expect(h.enqueued[0]!.name).toBe("media.poll");

    // Poll 1: running 50% -> emits progress bubble & reschedules
    h.advanceMs(4_000);
    await pollComfySkillJob(
      {
        prisma: h.prisma,
        jobs: h.jobs,
        events: h.events,
        artifacts: h.artifacts,
        comfyGateway: client,
        onAuditEvent: (e) => {
          h.audits.push(e);
        },
        now: h.getNow,
      },
      { jobId },
    );
    expect(h.effects.get(jobId)?.status).toBe("comfy_queued");
    expect(h.messages).toHaveLength(1);
    expect(JSON.stringify(h.messages[0]!.blocks)).toContain("50%");

    // Poll 2: completed -> attaches PNG & delivers image card
    h.advanceMs(5_000);
    await pollComfySkillJob(
      {
        prisma: h.prisma,
        jobs: h.jobs,
        events: h.events,
        artifacts: h.artifacts,
        comfyGateway: client,
        onAuditEvent: (e) => {
          h.audits.push(e);
        },
        now: h.getNow,
      },
      { jobId },
    );
    expect(h.effects.get(jobId)?.status).toBe("comfy_completed");
    expect(h.messages).toHaveLength(2);
    const deliveredBlock = h.messages[1]!.blocks[0] as { kind: string; mimeType: string };
    expect(deliveredBlock.kind).toBe("image");
    expect(deliveredBlock.mimeType).toBe("image/png");
    expect(h.spaceChanges).toContainEqual({ spaceId: "space-1", topic: "artifacts" });
    expect(h.notifications.length).toBeGreaterThanOrEqual(2);

    // Audits recorded without any secret/signature leakage
    const auditJson = JSON.stringify(h.audits);
    expect(h.audits.map((a) => a.status)).toEqual([
      "comfy_submitting",
      "comfy_queued",
      "comfy_completed",
    ]);
    expect(auditJson).not.toContain(secret);
  });

  it("submits 3D job from authorized source image artifact and delivers GLB file card for Unified3DViewer", async () => {
    const h = createHarness();
    const srcPng = validPngBytes();
    const glb = validGlbBytes();
    const blob = await h.artifacts.put(
      { name: "concept.png", mimeType: "image/png", bytes: srcPng },
      h.context,
    );
    h.artifactsDb.set("art-source-1", {
      id: "art-source-1",
      spaceId: h.run.spaceId,
      userId: h.run.userId,
      botId: h.run.botId,
      groupId: null,
      runId: h.run.id,
      name: "concept.png",
      description: null,
      mimeType: "image/png",
      size: srcPng.byteLength,
      hash: "abc",
      storageKey: blob.id,
      rootArtifactId: null,
      version: 1,
    });

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/v1/jobs") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body.workflowId).toBe("step1x_3d_v1");
        expect(body.sourceImage.mimeType).toBe("image/png");
        expect(Buffer.from(body.sourceImage.base64, "base64")).toEqual(Buffer.from(srcPng));
        return new Response(JSON.stringify({ jobId: "remote_3d_1", status: "queued" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/jobs/remote_3d_1")) {
        return new Response(
          JSON.stringify({ jobId: "remote_3d_1", status: "completed", outputFormat: "glb" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/remote_3d_1/artifact")) {
        return new Response(new Uint8Array(glb), {
          status: 200,
          headers: { "Content-Type": "model/gltf-binary" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const client = new ComfyGatewayClient({
      baseUrl: "http://127.0.0.1:8189",
      keyId: "k1",
      secret: "s1",
      fetch: mockFetch,
      now: h.getNow,
    });

    const submitted = await submitComfySkillFromTool({
      name: "comfy_image_to_3d",
      args: { source_artifact_id: "art-source-1", output_format: "glb", target_faces: 40_000 },
      executionId: "exec-3d-1",
      prisma: h.prisma,
      artifacts: h.artifacts,
      jobs: h.jobs,
      context: h.context,
      run: h.run,
      client,
      resolveSkill: async () => ({ skillId: "SK-702", version: "1.0.0", params: {} }),
      onAuditEvent: (e) => {
        h.audits.push(e);
      },
      schedulePoll: (jobId, tool, createdAt) =>
        scheduleComfyPoll(h.jobs, jobId, tool, createdAt, h.getNow()),
    });

    const jobId = (submitted as { jobId: string }).jobId;
    await pollComfySkillJob(
      {
        prisma: h.prisma,
        jobs: h.jobs,
        events: h.events,
        artifacts: h.artifacts,
        comfyGateway: client,
        onAuditEvent: (e) => {
          h.audits.push(e);
        },
        now: h.getNow,
      },
      { jobId },
    );

    expect(h.effects.get(jobId)?.status).toBe("comfy_completed");
    const block = h.messages[0]!.blocks[0] as { kind: string; mimeType: string; name: string };
    expect(block.kind).toBe("file");
    expect(block.mimeType).toBe("model/gltf-binary");
    expect(block.name).toMatch(/\.glb$/);
  });

  it("cancels timed-out jobs remotely and reconciles stalled jobs after worker outage", async () => {
    const h = createHarness();
    const cancelCalls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/cancel") && init?.method === "POST") {
        cancelCalls.push(url);
        return new Response(JSON.stringify({ jobId: "remote_timeout", status: "cancelled" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const client = new ComfyGatewayClient({
      baseUrl: "http://127.0.0.1:8189",
      keyId: "k1",
      secret: "s1",
      fetch: mockFetch,
      now: h.getNow,
    });

    // Job A: stalled within deadline -> reconciler re-enqueues poll
    h.effects.set("job-stalled", {
      id: "job-stalled",
      spaceId: h.run.spaceId,
      runId: h.run.id,
      kind: COMFY_JOB_KIND,
      idempotencyKey: "comfy:run-1:comfy_generate_2d:0",
      status: "comfy_queued",
      request: {
        tool: "comfy_generate_2d",
        skillId: "SK-701",
        workflowId: "z_image_turbo_v1",
        outputFormat: "png",
        executionId: "ex-stalled",
        params: { prompt: "a", aspect_ratio: "1:1" },
      },
      result: { remoteJobId: "remote_stalled" },
      createdAt: new Date(h.getNow() - COMFY_STALLED_MS - 10_000),
      updatedAt: new Date(h.getNow() - COMFY_STALLED_MS - 10_000),
    });

    // Job B: past 2D hard deadline (180s) -> reconciler cancels remotely & settles
    h.effects.set("job-expired", {
      id: "job-expired",
      spaceId: h.run.spaceId,
      runId: h.run.id,
      kind: COMFY_JOB_KIND,
      idempotencyKey: "comfy:run-1:comfy_generate_2d:1",
      status: "comfy_queued",
      request: {
        tool: "comfy_generate_2d",
        skillId: "SK-701",
        workflowId: "z_image_turbo_v1",
        outputFormat: "png",
        executionId: "ex-expired",
        params: { prompt: "b", aspect_ratio: "1:1" },
      },
      result: { remoteJobId: "remote_timeout" },
      createdAt: new Date(h.getNow() - 200_000),
      updatedAt: new Date(h.getNow() - 120_000),
    });

    await reconcileComfyJobs({
      prisma: h.prisma,
      jobs: h.jobs,
      events: h.events,
      comfyGateway: client,
      onAuditEvent: (e) => {
        h.audits.push(e);
      },
      now: h.getNow,
    });

    expect(
      h.enqueued.some((j) => j.name === "media.poll" && j.payload.jobId === "job-stalled"),
    ).toBe(true);
    expect(cancelCalls.some((u) => u.includes("/v1/jobs/remote_timeout/cancel"))).toBe(true);
    expect(h.effects.get("job-expired")?.status).toBe("comfy_cancelled");
    expect(h.audits.some((a) => a.jobId === "job-expired" && a.status === "comfy_cancelled")).toBe(
      true,
    );

    // Poll interval sanity check (2D: 3s..10s, 3D: 5s..20s)
    const t0 = 1_760_000_000_000;
    expect(nextComfyPollAt("comfy_generate_2d", new Date(t0), t0).getTime() - t0).toBe(3_000);
    expect(nextComfyPollAt("comfy_generate_2d", new Date(t0 - 120_000), t0).getTime() - t0).toBe(
      10_000,
    );
    expect(nextComfyPollAt("comfy_image_to_3d", new Date(t0), t0).getTime() - t0).toBe(5_000);
    expect(nextComfyPollAt("comfy_image_to_3d", new Date(t0 - 300_000), t0).getTime() - t0).toBe(
      20_000,
    );
  });
});
