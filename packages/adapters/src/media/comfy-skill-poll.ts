import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import { mediaPollJob } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { persistMessageInTransaction } from "../runs/assembly/run-messages.js";
import { attachWorkspaceFileToThread } from "../storage/thread-artifacts.js";
import type { ComfyGatewayClientLike, ComfyJobStatusResponse } from "./comfy-gateway-client.js";
import { ComfyGatewayError, createComfyGatewayClientFromEnv } from "./comfy-gateway-client.js";
import type { ComfyOutputFormat, ComfyToolName } from "./comfy-schemas.js";
import type {
  ComfyAuditEntry,
  ComfyRunRef,
  ComfySavedRequest,
  ComfySavedResult,
} from "./comfy-skill-tools.js";
import {
  COMFY_JOB_DEADLINE_MS,
  COMFY_JOB_KIND,
  comfySavedRequestSchema,
  comfySavedResultSchema,
  recordComfyAuditEvent,
} from "./comfy-skill-tools.js";

/** Stale poll claim lease; a live worker finishes downloading well within this window. */
export const COMFY_ABANDONED_POLL_LOCK_MS = 2 * 60_000;
/** Reconciler picks up stalled active jobs untouched longer than this. */
export const COMFY_STALLED_MS = 60_000;
/** Submitting jobs with no remote jobId older than this are marked failed. */
export const COMFY_SUBMIT_STUCK_MS = 2 * 60_000;
/** Minimum interval between lightweight progress notices in chat. */
export const COMFY_PROGRESS_NOTICE_THROTTLE_MS = 15_000;
/** Maximum delivery failures before settling the job as failed. */
const MAX_DELIVERY_FAILURES = 3;

const ACTIVE_COMFY_STATUSES = ["comfy_queued", "comfy_polling"];

export interface ComfyPollDeps {
  prisma: PrismaClient;
  jobs: JobPublisher;
  events: Pick<ThreadEvents, "notify" | "publishSpaceChange">;
  artifacts?: ArtifactStore;
  maxUploadSizeBytes?: number;
  comfyGateway?: ComfyGatewayClientLike | null;
  onAuditEvent?: (entry: ComfyAuditEntry) => Promise<void> | void;
  now?: () => number;
}

/**
 * Adaptive polling interval:
 * - 2D (`comfy_generate_2d`): 3s initial -> ramps up to 10s
 * - 3D (`comfy_image_to_3d`): 5s initial -> ramps up to 20s
 */
export function nextComfyPollAt(tool: ComfyToolName, createdAt: Date, now = Date.now()): Date {
  const ageMs = Math.max(0, now - createdAt.getTime());
  const [minMs, maxMs] = tool === "comfy_generate_2d" ? [3_000, 10_000] : [5_000, 20_000];
  const delay = Math.min(maxMs, Math.max(minMs, Math.round(ageMs / 6)));
  return new Date(now + delay);
}

/** Enqueue a background poll on the shared `media.poll` queue (0 SQL, full RLS + Space pause support). */
export async function scheduleComfyPoll(
  jobs: JobPublisher,
  jobId: string,
  tool: ComfyToolName,
  createdAt = new Date(),
  now = Date.now(),
): Promise<void> {
  await jobs.enqueue(mediaPollJob(jobId, nextComfyPollAt(tool, createdAt, now))).catch((error) => {
    getLogger().warn("comfy.poll_deferred", { "comfy.job_id": jobId, error });
  });
}

function outputFileName(tool: ComfyToolName, format: ComfyOutputFormat): string {
  const base = tool === "comfy_generate_2d" ? "local-hd-image" : "generated-3d-model";
  return `${base}.${format}`;
}

async function recipientRemains(
  db: Prisma.TransactionClient,
  run: ComfyRunRef,
  threadGeneration: number | undefined,
): Promise<boolean> {
  const thread = await db.thread.updateMany({
    where: {
      id: run.threadId,
      spaceId: run.spaceId,
      ...(threadGeneration === undefined ? {} : { historyCompactionGeneration: threadGeneration }),
    },
    data: { nextEventSeq: { increment: 0 } },
  });
  if (!thread.count) return false;
  const [member, bot] = await Promise.all([
    db.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
      select: { id: true },
    }),
    db.bot.findFirst({
      where: { id: run.botId, spaceId: run.spaceId, archivedAt: null },
      select: { id: true },
    }),
  ]);
  return Boolean(member && bot);
}

function progressNoticeForStatus(
  req: ComfySavedRequest,
  status: "queued" | "running" | "deferred_gpu_busy",
  queuePosition: number | undefined,
  progress: number | undefined,
): { key: string; text: string } | null {
  const label = req.tool === "comfy_generate_2d" ? "本地高清生图" : "图片转 3D 模型";
  if (status === "deferred_gpu_busy") {
    return {
      key: "deferred_gpu_busy",
      text: `${label}正在等待空闲算力窗口，稍后自动继续执行。`,
    };
  }
  if (status === "queued" && queuePosition !== undefined && queuePosition > 0) {
    return {
      key: `queued:${queuePosition}`,
      text: `${label}排队中（当前位次：第 ${queuePosition} 位），完成后将自动回传结果。`,
    };
  }
  if (status === "running" && progress !== undefined) {
    const bucket = Math.floor(progress / 25) * 25;
    if (bucket >= 25 && bucket < 100) {
      return {
        key: `running:${bucket}`,
        text: `${label}正在生成中（约 ${bucket}%），完成后将自动交付至对话。`,
      };
    }
  }
  return null;
}

async function postNotice(
  deps: Pick<ComfyPollDeps, "prisma" | "events">,
  run: ComfyRunRef,
  threadGeneration: number | undefined,
  text: string,
): Promise<void> {
  const committed = await deps.prisma.$transaction(async (tx) => {
    if (!(await recipientRemains(tx, run, threadGeneration))) return null;
    return persistMessageInTransaction(
      tx,
      run,
      "bot",
      [{ kind: "text", text }],
      true,
      undefined,
      true,
    );
  });
  if (committed) {
    await deps.events
      .notify(run.threadId, committed.eventSeq, committed.firstResponseRunId)
      .catch(() => undefined);
  }
}

async function cancelAndSettle(
  deps: ComfyPollDeps,
  client: ComfyGatewayClientLike | null,
  job: { id: string; run: ComfyRunRef },
  req: ComfySavedRequest,
  saved: ComfySavedResult,
  terminalStatus: "comfy_cancelled" | "comfy_failed",
  errorCode: string,
  noticeText?: string,
): Promise<void> {
  if (client?.enabled && saved.remoteJobId) {
    await client.cancelJob(saved.remoteJobId).catch((error) => {
      getLogger().warn("comfy.cancel_forward_failed", { "comfy.job_id": job.id, error });
    });
  }
  const outcome = await deps.prisma.$transaction(async (tx) => {
    const updated = await tx.externalEffect.updateMany({
      where: {
        id: job.id,
        status: { in: ["comfy_submitting", ...ACTIVE_COMFY_STATUSES] },
      },
      data: {
        status: terminalStatus,
        result: { ...saved, errorCode, ...(noticeText ? { errorMessage: noticeText } : {}) },
      },
    });
    if (!updated.count) return { settled: false, posted: null };
    let posted: Awaited<ReturnType<typeof persistMessageInTransaction>> | null = null;
    if (noticeText && (await recipientRemains(tx, job.run, req.threadGeneration))) {
      posted = await persistMessageInTransaction(
        tx,
        job.run,
        "bot",
        [{ kind: "text", text: noticeText }],
        true,
        undefined,
        true,
      );
    }
    return { settled: true, posted };
  });
  if (outcome.settled) {
    if (outcome.posted) {
      await deps.events
        .notify(job.run.threadId, outcome.posted.eventSeq, outcome.posted.firstResponseRunId)
        .catch(() => undefined);
    }
    await recordComfyAuditEvent({ prisma: deps.prisma, onAuditEvent: deps.onAuditEvent }, job.run, {
      jobId: job.id,
      remoteJobId: saved.remoteJobId,
      tool: req.tool,
      skillId: req.skillId,
      workflowId: req.workflowId,
      status: terminalStatus,
      errorCode,
    });
  }
}

/**
 * Poll one active Comfy skill job, emit throttled progress bubbles, and on completion
 * atomically persist the artifact via `attachWorkspaceFileToThread` and deliver the
 * image/3D card into the chat thread.
 */
export async function pollComfySkillJob(
  deps: ComfyPollDeps,
  payload: { jobId: string },
): Promise<void> {
  const artifacts = deps.artifacts;
  if (!artifacts) return;
  const now = (deps.now ?? Date.now)();
  const job = await deps.prisma.externalEffect.findFirst({
    where: {
      id: payload.jobId,
      kind: COMFY_JOB_KIND,
      status: { in: ACTIVE_COMFY_STATUSES },
    },
    select: {
      id: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      request: true,
      result: true,
      run: {
        select: {
          id: true,
          threadId: true,
          botId: true,
          userId: true,
          spaceId: true,
          thread: { select: { groupId: true } },
        },
      },
    },
  });
  if (!job) return;

  const parsedReq = comfySavedRequestSchema.safeParse(job.request);
  const parsedRes = comfySavedResultSchema.safeParse(job.result);
  const { thread, ...run } = job.run;
  if (!parsedReq.success) {
    await deps.prisma.externalEffect.updateMany({
      where: { id: job.id, status: { in: ACTIVE_COMFY_STATUSES } },
      data: { status: "comfy_failed", result: { errorCode: "corrupt_request" } },
    });
    return;
  }
  const req = parsedReq.data;
  const saved: ComfySavedResult = parsedRes.success ? parsedRes.data : {};
  const client =
    deps.comfyGateway !== undefined ? deps.comfyGateway : createComfyGatewayClientFromEnv();

  // If recipient chat was cleared or bot/member gone, cancel remotely and close quietly.
  if (!(await recipientRemains(deps.prisma, run, req.threadGeneration))) {
    await cancelAndSettle(
      deps,
      client,
      { id: job.id, run },
      req,
      saved,
      "comfy_cancelled",
      "recipient_gone",
    );
    return;
  }

  // Enforce per-workflow hard deadline with remote cancellation forwarding.
  const deadlineMs = COMFY_JOB_DEADLINE_MS[req.tool];
  if (now - job.createdAt.getTime() >= deadlineMs) {
    const label = req.tool === "comfy_generate_2d" ? "本地高清生图" : "图片转 3D 模型";
    await cancelAndSettle(
      deps,
      client,
      { id: job.id, run },
      req,
      saved,
      "comfy_cancelled",
      "timeout",
      `${label}任务已超时并自动取消，请稍后重试或调整参数。`,
    );
    return;
  }

  if (!client?.enabled || !saved.remoteJobId) {
    await cancelAndSettle(
      deps,
      client,
      { id: job.id, run },
      req,
      saved,
      "comfy_failed",
      "gateway_unavailable",
      "本地创作服务当前不可用，任务已结束。",
    );
    return;
  }

  // Acquire poll lease atomically so concurrent workers never double-deliver.
  const claimed = await deps.prisma.externalEffect.updateMany({
    where: {
      id: job.id,
      OR: [
        { status: "comfy_queued" },
        {
          status: "comfy_polling",
          updatedAt: { lt: new Date(now - COMFY_ABANDONED_POLL_LOCK_MS) },
        },
      ],
    },
    data: { status: "comfy_polling" },
  });
  if (!claimed.count) {
    await scheduleComfyPoll(deps.jobs, job.id, req.tool, job.createdAt, now);
    return;
  }

  // If a previous attempt already attached the artifact, finish publishing idempotently.
  if (saved.artifactId) {
    const existingArtifact = await deps.prisma.artifact.findFirst({
      where: {
        id: saved.artifactId,
        spaceId: run.spaceId,
        userId: run.userId,
        botId: run.botId,
      },
    });
    if (existingArtifact) {
      const { messageBlockForArtifact } = await import("@rakazo/core");
      const block = messageBlockForArtifact(existingArtifact);
      const committed = await deps.prisma.$transaction(async (tx) => {
        const done = await tx.externalEffect.updateMany({
          where: { id: job.id, status: "comfy_polling" },
          data: { status: "comfy_completed", result: saved },
        });
        if (!done.count) return null;
        if (!(await recipientRemains(tx, run, req.threadGeneration))) return null;
        return persistMessageInTransaction(tx, run, "bot", [block], undefined, undefined, true);
      });
      if (committed) {
        await deps.events
          .notify(run.threadId, committed.eventSeq, committed.firstResponseRunId)
          .catch(() => undefined);
      }
      await recordComfyAuditEvent({ prisma: deps.prisma, onAuditEvent: deps.onAuditEvent }, run, {
        jobId: job.id,
        remoteJobId: saved.remoteJobId,
        tool: req.tool,
        skillId: req.skillId,
        workflowId: req.workflowId,
        status: "comfy_completed",
        artifactId: saved.artifactId,
      });
      return;
    }
  }

  let status: ComfyJobStatusResponse;
  try {
    status = await client.getJob(saved.remoteJobId);
  } catch (error) {
    await deps.prisma.externalEffect.updateMany({
      where: { id: job.id, status: "comfy_polling" },
      data: { status: "comfy_queued" },
    });
    getLogger().warn("comfy.poll_get_job_failed", { "comfy.job_id": job.id, error });
    await scheduleComfyPoll(deps.jobs, job.id, req.tool, job.createdAt, now);
    return;
  }

  if (status.status === "failed") {
    const label = req.tool === "comfy_generate_2d" ? "本地高清生图" : "图片转 3D 模型";
    await cancelAndSettle(
      deps,
      null,
      { id: job.id, run },
      req,
      saved,
      "comfy_failed",
      status.errorCode ?? "remote_failed",
      `${label}执行失败${status.errorMessage ? `：${status.errorMessage}` : "，请调整参数后重试。"}`,
    );
    return;
  }

  if (status.status === "cancelled") {
    const label = req.tool === "comfy_generate_2d" ? "本地高清生图" : "图片转 3D 模型";
    await cancelAndSettle(
      deps,
      null,
      { id: job.id, run },
      req,
      saved,
      "comfy_cancelled",
      status.errorCode ?? "remote_cancelled",
      `${label}任务已取消。`,
    );
    return;
  }

  if (status.status !== "completed") {
    const notice = progressNoticeForStatus(
      req,
      status.status,
      status.queuePosition,
      status.progress,
    );
    const shouldNotify =
      notice !== null &&
      notice.key !== saved.lastNoticeKey &&
      (saved.lastNoticeAt === undefined ||
        now - saved.lastNoticeAt >= COMFY_PROGRESS_NOTICE_THROTTLE_MS);
    const nextResult: ComfySavedResult = {
      ...saved,
      remoteStatus: status.status,
      ...(status.queuePosition !== undefined ? { queuePosition: status.queuePosition } : {}),
      ...(status.progress !== undefined ? { progress: status.progress } : {}),
      ...(shouldNotify && notice ? { lastNoticeAt: now, lastNoticeKey: notice.key } : {}),
    };
    await deps.prisma.externalEffect.updateMany({
      where: { id: job.id, status: "comfy_polling" },
      data: { status: "comfy_queued", result: nextResult },
    });
    if (shouldNotify && notice) {
      await postNotice(deps, run, req.threadGeneration, notice.text);
    }
    await scheduleComfyPoll(deps.jobs, job.id, req.tool, job.createdAt, now);
    return;
  }

  // Terminal completed: download artifact, validate MIME/magic/size, attach atomically, post card.
  try {
    const downloaded = await client.downloadArtifact(saved.remoteJobId, req.outputFormat, {
      maxUploadSizeBytes: deps.maxUploadSizeBytes,
    });
    const operationId = `comfy.deliver:${job.id}`;
    const attached = await attachWorkspaceFileToThread(
      {
        prisma: deps.prisma,
        artifacts,
        maxUploadSizeBytes: deps.maxUploadSizeBytes,
        events: deps.events,
      },
      {
        spaceId: run.spaceId,
        userId: run.userId,
        botId: run.botId,
        groupId: thread.groupId ?? undefined,
        runId: run.id,
        filePath: outputFileName(req.tool, downloaded.format),
        bytes: downloaded.bytes,
        operationId,
        onAttached: async (tx, artifact) => {
          const checkpointed = await tx.externalEffect.updateMany({
            where: { id: job.id, status: "comfy_polling" },
            data: {
              status: "comfy_polling",
              result: {
                ...saved,
                remoteStatus: "completed",
                artifactId: artifact.id,
              },
            },
          });
          if (!checkpointed.count) {
            throw new Error("Comfy artifact was already checkpointed");
          }
        },
      },
    );

    const committed = await deps.prisma.$transaction(async (tx) => {
      const done = await tx.externalEffect.updateMany({
        where: { id: job.id, status: "comfy_polling" },
        data: {
          status: "comfy_completed",
          result: {
            ...saved,
            remoteStatus: "completed",
            artifactId: attached.artifactId,
          },
        },
      });
      if (!done.count) return null;
      if (!(await recipientRemains(tx, run, req.threadGeneration))) return null;
      return persistMessageInTransaction(
        tx,
        run,
        "bot",
        [attached.block],
        undefined,
        undefined,
        true,
      );
    });
    if (committed) {
      await deps.events
        .notify(run.threadId, committed.eventSeq, committed.firstResponseRunId)
        .catch(() => undefined);
    }
    await recordComfyAuditEvent({ prisma: deps.prisma, onAuditEvent: deps.onAuditEvent }, run, {
      jobId: job.id,
      remoteJobId: saved.remoteJobId,
      tool: req.tool,
      skillId: req.skillId,
      workflowId: req.workflowId,
      status: "comfy_completed",
      artifactId: attached.artifactId,
    });
  } catch (error) {
    const failures = (saved.deliveryFailures ?? 0) + 1;
    const hardInvalid =
      error instanceof ComfyGatewayError &&
      (error.code === "artifact_too_large" || error.code === "invalid_artifact");
    if (hardInvalid || failures >= MAX_DELIVERY_FAILURES) {
      const errorCode = error instanceof ComfyGatewayError ? error.code : "delivery_failed";
      const notice =
        error instanceof ComfyGatewayError && error.code === "artifact_too_large"
          ? "生成的产物超出空间上传大小上限，未能交付，请调低面数或贴图分辨率后重试。"
          : "产物校验或交付失败，请稍后重试。";
      await cancelAndSettle(
        deps,
        null,
        { id: job.id, run },
        req,
        saved,
        "comfy_failed",
        errorCode,
        notice,
      );
      return;
    }
    await deps.prisma.externalEffect.updateMany({
      where: { id: job.id, status: "comfy_polling" },
      data: {
        status: "comfy_queued",
        result: { ...saved, deliveryFailures: failures },
      },
    });
    await scheduleComfyPoll(deps.jobs, job.id, req.tool, job.createdAt, now);
  }
}

/**
 * Crash-recovery sweeper: re-enqueues stalled Comfy skill jobs and forwards cancellation
 * for jobs that exceeded their hard deadline while workers were offline.
 */
export async function reconcileComfyJobs(
  deps: Pick<ComfyPollDeps, "prisma" | "jobs" | "events" | "comfyGateway" | "onAuditEvent" | "now">,
): Promise<void> {
  const now = (deps.now ?? Date.now)();
  const client =
    deps.comfyGateway !== undefined ? deps.comfyGateway : createComfyGatewayClientFromEnv();
  const pageSize = 100;
  let after: string | undefined;

  for (;;) {
    const page = await deps.prisma.externalEffect.findMany({
      where: {
        kind: COMFY_JOB_KIND,
        status: { in: ["comfy_submitting", ...ACTIVE_COMFY_STATUSES] },
        updatedAt: { lt: new Date(now - COMFY_STALLED_MS) },
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: pageSize,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: {
        id: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        request: true,
        result: true,
        run: {
          select: {
            id: true,
            threadId: true,
            botId: true,
            userId: true,
            spaceId: true,
          },
        },
      },
    });

    for (const job of page) {
      const parsedReq = comfySavedRequestSchema.safeParse(job.request);
      const parsedRes = comfySavedResultSchema.safeParse(job.result);
      if (!parsedReq.success) {
        await deps.prisma.externalEffect.updateMany({
          where: { id: job.id, status: { in: ["comfy_submitting", ...ACTIVE_COMFY_STATUSES] } },
          data: { status: "comfy_failed", result: { errorCode: "corrupt_request" } },
        });
        continue;
      }
      const req = parsedReq.data;
      const saved: ComfySavedResult = parsedRes.success ? parsedRes.data : {};

      if (job.status === "comfy_submitting" && !saved.remoteJobId) {
        if (now - job.updatedAt.getTime() >= COMFY_SUBMIT_STUCK_MS) {
          await cancelAndSettle(
            deps,
            null,
            { id: job.id, run: job.run },
            req,
            saved,
            "comfy_failed",
            "submit_abandoned",
            "本地创作任务提交中断，请重试。",
          );
        }
        continue;
      }

      const deadlineMs = COMFY_JOB_DEADLINE_MS[req.tool];
      if (now - job.createdAt.getTime() >= deadlineMs) {
        const label = req.tool === "comfy_generate_2d" ? "本地高清生图" : "图片转 3D 模型";
        await cancelAndSettle(
          deps,
          client,
          { id: job.id, run: job.run },
          req,
          saved,
          "comfy_cancelled",
          "reconciler_timeout",
          `${label}任务已超时并由系统自动取消，请稍后重试。`,
        );
        continue;
      }

      await deps.jobs
        .enqueue({
          ...mediaPollJob(job.id, nextComfyPollAt(req.tool, job.createdAt, now)),
          keepExisting: true,
          replaceLockedBefore: new Date(now - COMFY_ABANDONED_POLL_LOCK_MS),
        })
        .catch((error) =>
          getLogger().warn("comfy.poll_recovery_deferred", { "comfy.job_id": job.id, error }),
        );
    }

    if (page.length < pageSize) return;
    after = page.at(-1)?.id;
  }
}
