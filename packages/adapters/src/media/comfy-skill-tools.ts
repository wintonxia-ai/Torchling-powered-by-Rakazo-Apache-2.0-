import { createHash, randomUUID } from "node:crypto";
import type { AdapterContext, ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import type { BoundTorchSkill, ExternalEffect, PrismaClient } from "@rakazo/db";
import {
  boundTorchSkills,
  companyWorkspaceOrg,
  isUniqueViolation,
  torchRoleSkillIssue,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { z } from "zod";
import type { ComfyGatewayClientLike } from "./comfy-gateway-client.js";
import {
  ComfyGatewayError,
  createComfyGatewayClientFromEnv,
  sha256Hex,
} from "./comfy-gateway-client.js";
import type {
  ComfyOutputFormat,
  ComfySkillId,
  ComfyToolName,
  ComfyWorkflowId,
} from "./comfy-schemas.js";
import {
  COMFY_SKILL_IDS,
  COMFY_WORKFLOW_IDS,
  mergeAndValidateComfyArgs,
  validateSourceImageBytes,
} from "./comfy-schemas.js";

export const COMFY_JOB_KIND = "comfy_skill_job";
export const COMFY_AUDIT_EVENT_KIND = "comfy-job-audit";
export const COMFY_UNAVAILABLE = "本地视觉创作工具未配置或当前岗位未授权。";

export const COMFY_SUBMISSIONS_PER_RUN: Record<ComfyToolName, number> = {
  comfy_generate_2d: 4,
  comfy_image_to_3d: 2,
};

export const COMFY_JOB_DEADLINE_MS: Record<ComfyToolName, number> = {
  comfy_generate_2d: 180_000,
  comfy_image_to_3d: 600_000,
};

export const comfySavedRequestSchema = z.object({
  tool: z.enum(["comfy_generate_2d", "comfy_image_to_3d"]),
  skillId: z.enum(["SK-701", "SK-702"]),
  workflowId: z.enum(["z_image_turbo_v1", "step1x_3d_v1"]),
  outputFormat: z.enum(["png", "webp", "glb", "stl", "obj"]),
  executionId: z.string().min(1),
  threadGeneration: z.number().int().nonnegative().optional(),
  sourceArtifactId: z.string().min(1).optional(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

export const comfySavedResultSchema = z.object({
  remoteJobId: z.string().min(1).optional(),
  remoteStatus: z.string().optional(),
  queuePosition: z.number().int().nonnegative().optional(),
  progress: z.number().min(0).max(100).optional(),
  artifactId: z.string().min(1).optional(),
  lastNoticeAt: z.number().int().nonnegative().optional(),
  lastNoticeKey: z.string().optional(),
  deliveryFailures: z.number().int().nonnegative().optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
});

export type ComfySavedRequest = z.infer<typeof comfySavedRequestSchema>;
export type ComfySavedResult = z.infer<typeof comfySavedResultSchema>;

export type ComfyRunRef = {
  id: string;
  threadId: string;
  botId: string;
  userId: string;
  spaceId: string;
};

export type ComfyAuthorizedBinding = {
  skillId: ComfySkillId;
  version: string;
  params: Record<string, string | number | boolean>;
};

export type ComfyAuditEntry = {
  jobId: string;
  remoteJobId?: string;
  tool: ComfyToolName;
  skillId: ComfySkillId;
  workflowId: ComfyWorkflowId;
  status:
    | "comfy_submitting"
    | "comfy_queued"
    | "comfy_polling"
    | "comfy_completed"
    | "comfy_failed"
    | "comfy_cancelled";
  artifactId?: string;
  errorCode?: string;
};

export type ComfySkillResolver = (
  scope: { spaceId: string; userId: string; botId: string },
  tool: ComfyToolName,
) => Promise<ComfyAuthorizedBinding | null>;

export function extractAuthorizedComfyBindings(
  rows: readonly BoundTorchSkill[],
): Partial<Record<ComfyToolName, ComfyAuthorizedBinding>> {
  const result: Partial<Record<ComfyToolName, ComfyAuthorizedBinding>> = {};
  for (const tool of ["comfy_generate_2d", "comfy_image_to_3d"] as const) {
    const skillId = COMFY_SKILL_IDS[tool];
    const matched = rows.find(
      (row) =>
        row.skill === skillId &&
        row.active &&
        !torchRoleSkillIssue(row) &&
        Array.isArray(row.item.manifest?.tool_requirements?.suggested) &&
        row.item.manifest.tool_requirements.suggested.includes(tool),
    );
    if (matched) {
      result[tool] = {
        skillId,
        version: matched.version,
        params: matched.params ?? {},
      };
    }
  }
  return result;
}

/**
 * Live server-side check of whether the current Bot holds active, valid SK-701 / SK-702 bindings.
 * Fails closed when enterprise workspace is unconfigured or query fails.
 */
export async function resolveAuthorizedComfyTools(
  prisma: Pick<PrismaClient, "$queryRaw" | "$executeRaw">,
  scope: { spaceId: string; userId: string; botId: string },
): Promise<{
  generate2d: boolean;
  imageTo3d: boolean;
  bindings: Partial<Record<ComfyToolName, ComfyAuthorizedBinding>>;
}> {
  if (!companyWorkspaceOrg()) {
    return { generate2d: false, imageTo3d: false, bindings: {} };
  }
  try {
    const rows = await boundTorchSkills(prisma, scope);
    const bindings = extractAuthorizedComfyBindings(rows);
    return {
      generate2d: Boolean(bindings.comfy_generate_2d),
      imageTo3d: Boolean(bindings.comfy_image_to_3d),
      bindings,
    };
  } catch (error) {
    getLogger().warn("comfy.skill_authorization_lookup_failed", {
      "bot.id": scope.botId,
      "space.id": scope.spaceId,
      error,
    });
    return { generate2d: false, imageTo3d: false, bindings: {} };
  }
}

export async function recordComfyAuditEvent(
  deps: {
    prisma?: Pick<PrismaClient, "$executeRaw">;
    onAuditEvent?: (entry: ComfyAuditEntry) => Promise<void> | void;
  },
  scope: { spaceId: string; userId: string; botId: string },
  entry: ComfyAuditEntry,
): Promise<void> {
  // Explicitly construct allowlisted audit record so secrets/signatures/raw payloads never leak.
  const sanitized: ComfyAuditEntry = {
    jobId: entry.jobId,
    ...(entry.remoteJobId ? { remoteJobId: entry.remoteJobId } : {}),
    tool: entry.tool,
    skillId: entry.skillId,
    workflowId: entry.workflowId,
    status: entry.status,
    ...(entry.artifactId ? { artifactId: entry.artifactId } : {}),
    ...(entry.errorCode ? { errorCode: entry.errorCode } : {}),
  };
  if (deps.onAuditEvent) {
    await deps.onAuditEvent(sanitized);
    return;
  }
  const org = companyWorkspaceOrg();
  if (!org || !deps.prisma) return;
  const detail = JSON.stringify(sanitized);
  const digest = sha256Hex(detail);
  const stream = `comfy-skill:${scope.botId}`;
  const operationId = `comfy-audit:${entry.jobId}:${entry.status}:${randomUUID()}`;
  const lockKey = JSON.stringify([org, scope.spaceId, stream]);
  try {
    await deps.prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey},0))`;
    await deps.prisma.$executeRaw`
      INSERT INTO torchling_governance.a_event
        (org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,rev_after,digest,detail_ref,recipient_ref,part)
      SELECT ${org},${scope.spaceId},${stream},coalesce(max(seq),0)+1,${randomUUID()}::uuid,${operationId},${COMFY_AUDIT_EVENT_KIND},${scope.userId},${entry.jobId},'1',${digest},${detail},${scope.userId},0
      FROM torchling_governance.a_event WHERE org=${org} AND space_id=${scope.spaceId} AND stream_id=${stream}`;
  } catch (error) {
    getLogger().warn("comfy.audit_event_skipped", { "comfy.job_id": entry.jobId, error });
  }
}

export async function readAuthorizedSourceImage(options: {
  prisma: PrismaClient;
  artifacts: ArtifactStore;
  context: AdapterContext;
  run: ComfyRunRef;
  sourceArtifactId: string;
  maxUploadSizeBytes?: number;
}): Promise<
  | {
      ok: true;
      mimeType: "image/png" | "image/jpeg" | "image/webp";
      base64: string;
      sha256: string;
    }
  | { ok: false; error: string }
> {
  const { prisma, artifacts, context, run, sourceArtifactId, maxUploadSizeBytes } = options;
  const artifact = await prisma.artifact.findFirst({
    where: {
      id: sourceArtifactId,
      spaceId: run.spaceId,
      userId: run.userId,
      botId: run.botId,
    },
    select: { id: true, storageKey: true, mimeType: true, size: true },
  });
  if (!artifact) {
    return { ok: false, error: "未找到当前空间内已授权的源图片产物。" };
  }
  const limit = maxUploadSizeBytes ?? ATTACHMENT_MAX_BYTES;
  if (artifact.size > limit) {
    return { ok: false, error: "源图片产物超出体积上限。" };
  }
  let bytes: Uint8Array;
  try {
    bytes = await artifacts.get(artifact.storageKey, context);
  } catch {
    return { ok: false, error: "无法读取或解密源图片产物。" };
  }
  const checked = validateSourceImageBytes(bytes, limit);
  if (!checked.ok) return checked;
  return {
    ok: true,
    mimeType: checked.mimeType,
    base64: Buffer.from(bytes).toString("base64"),
    sha256: sha256Hex(bytes),
  };
}

export type ComfyToolSubmitResult =
  | { error: string; jobId?: string }
  | {
      jobId: string;
      status: "queued" | "running" | "deferred_gpu_busy" | "completed" | "failed" | "cancelled";
      workflowId: ComfyWorkflowId;
      queuePosition?: number;
      artifactId?: string;
      message: string;
    };

export async function submitComfySkillFromTool(options: {
  name: ComfyToolName;
  args: Record<string, unknown>;
  executionId: string;
  recoverOnly?: boolean;
  prisma: PrismaClient;
  artifacts?: ArtifactStore;
  jobs: JobPublisher;
  context: AdapterContext;
  run: ComfyRunRef;
  threadGeneration?: number;
  maxUploadSizeBytes?: number;
  client?: ComfyGatewayClientLike | null;
  resolveSkill?: ComfySkillResolver;
  onAuditEvent?: (entry: ComfyAuditEntry) => Promise<void> | void;
  schedulePoll: (jobId: string, tool: ComfyToolName, createdAt?: Date) => Promise<void>;
}): Promise<ComfyToolSubmitResult | undefined> {
  const { name, args, executionId, prisma, artifacts, context, run } = options;
  const skillId = COMFY_SKILL_IDS[name];
  const workflowId = COMFY_WORKFLOW_IDS[name];

  const client = options.client !== undefined ? options.client : createComfyGatewayClientFromEnv();
  if (!client?.enabled) {
    return options.recoverOnly ? undefined : { error: COMFY_UNAVAILABLE };
  }

  // Real-time server-side authorization verification against active SK-701 / SK-702 binding.
  const binding = options.resolveSkill
    ? await options.resolveSkill(run, name)
    : ((await resolveAuthorizedComfyTools(prisma, run)).bindings[name] ?? null);
  if (!binding) {
    return options.recoverOnly ? undefined : { error: COMFY_UNAVAILABLE };
  }

  // Idempotent lookup of an earlier submission for the same tool call.
  const prior = await prisma.externalEffect.findFirst({
    where: {
      runId: run.id,
      kind: COMFY_JOB_KIND,
      request: { path: ["executionId"], equals: executionId },
    },
  });
  if (prior) {
    const saved = comfySavedResultSchema.safeParse(prior.result);
    if (prior.status === "comfy_completed" && saved.success && saved.data.artifactId) {
      return {
        jobId: prior.id,
        status: "completed",
        workflowId,
        artifactId: saved.data.artifactId,
        message: "任务已完成并交付至对话。",
      };
    }
    if (prior.status === "comfy_failed") {
      return {
        jobId: prior.id,
        status: "failed",
        workflowId,
        message:
          saved.success && saved.data.errorMessage ? saved.data.errorMessage : "任务执行失败。",
      };
    }
    if (prior.status === "comfy_cancelled") {
      return {
        jobId: prior.id,
        status: "cancelled",
        workflowId,
        message: "任务已取消。",
      };
    }
    if (saved.success && saved.data.remoteJobId) {
      await options.schedulePoll(prior.id, name, prior.createdAt);
      return {
        jobId: prior.id,
        status:
          saved.data.remoteStatus === "running" || saved.data.remoteStatus === "deferred_gpu_busy"
            ? saved.data.remoteStatus
            : "queued",
        workflowId,
        ...(saved.data.queuePosition !== undefined
          ? { queuePosition: saved.data.queuePosition }
          : {}),
        message: "任务已在队列中处理，完成后将自动回传至对话。",
      };
    }
    if (options.recoverOnly) return undefined;
    return {
      jobId: prior.id,
      error: "任务提交状态不确定，请勿自动重复提交。",
    };
  }
  if (options.recoverOnly) return undefined;

  // Merge whitelisted bot_skill_bindings.param_overrides defaults + user overrides, then strictly validate.
  const validated =
    name === "comfy_generate_2d"
      ? mergeAndValidateComfyArgs("comfy_generate_2d", binding.params, args)
      : mergeAndValidateComfyArgs("comfy_image_to_3d", binding.params, args);
  if (!validated.success) {
    return {
      error: `参数未通过白名单校验：${validated.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("；")}`,
    };
  }

  let sourceImage:
    | { mimeType: "image/png" | "image/jpeg" | "image/webp"; base64: string; sha256: string }
    | undefined;
  let outputFormat: ComfyOutputFormat;
  let gatewayParams: Record<string, string | number | boolean>;
  let sourceArtifactId: string | undefined;

  if (name === "comfy_generate_2d") {
    const data = validated.data as {
      prompt: string;
      negative_prompt?: string;
      aspect_ratio: string;
      lighting?: string;
      tone?: string;
      steps?: number;
      cfg?: number;
      seed?: number;
      output_format?: "png" | "webp";
    };
    outputFormat = data.output_format ?? "png";
    gatewayParams = {
      prompt: data.prompt,
      aspect_ratio: data.aspect_ratio,
      output_format: outputFormat,
      ...(data.negative_prompt !== undefined ? { negative_prompt: data.negative_prompt } : {}),
      ...(data.lighting !== undefined ? { lighting: data.lighting } : {}),
      ...(data.tone !== undefined ? { tone: data.tone } : {}),
      ...(data.steps !== undefined ? { steps: data.steps } : {}),
      ...(data.cfg !== undefined ? { cfg: data.cfg } : {}),
      ...(data.seed !== undefined ? { seed: data.seed } : {}),
    };
  } else {
    if (!artifacts) return { error: "空间产物存储当前不可用。" };
    const data = validated.data as {
      source_artifact_id: string;
      output_format: "glb" | "stl" | "obj";
      target_faces?: number;
      texture_resolution?: 512 | 1024 | 2048;
      seed?: number;
    };
    sourceArtifactId = data.source_artifact_id;
    const loaded = await readAuthorizedSourceImage({
      prisma,
      artifacts,
      context,
      run,
      sourceArtifactId,
      maxUploadSizeBytes: options.maxUploadSizeBytes,
    });
    if (!loaded.ok) return { error: loaded.error };
    sourceImage = {
      mimeType: loaded.mimeType,
      base64: loaded.base64,
      sha256: loaded.sha256,
    };
    outputFormat = data.output_format;
    gatewayParams = {
      output_format: outputFormat,
      ...(data.target_faces !== undefined ? { target_faces: data.target_faces } : {}),
      ...(data.texture_resolution !== undefined
        ? { texture_resolution: data.texture_resolution }
        : {}),
      ...(data.seed !== undefined ? { seed: data.seed } : {}),
    };
  }

  // Reserve a durable slot in public.external_effects (0 SQL, no cloud billing).
  const org = companyWorkspaceOrg();
  const limit = COMFY_SUBMISSIONS_PER_RUN[name];
  let reservation: ExternalEffect | null = null;
  const savedRequest: ComfySavedRequest = {
    tool: name,
    skillId,
    workflowId,
    outputFormat,
    executionId,
    ...(options.threadGeneration !== undefined
      ? { threadGeneration: options.threadGeneration }
      : {}),
    ...(sourceArtifactId ? { sourceArtifactId } : {}),
    params: gatewayParams,
  };

  for (let slot = 0; slot < limit; slot++) {
    try {
      reservation = await prisma.externalEffect.create({
        data: {
          ...(org
            ? {
                id: createHash("sha256")
                  .update(JSON.stringify([org, run.id, COMFY_JOB_KIND, name, executionId]))
                  .digest("hex"),
              }
            : {}),
          spaceId: run.spaceId,
          runId: run.id,
          kind: COMFY_JOB_KIND,
          idempotencyKey: `comfy:${run.id}:${name}:${slot}`,
          status: "comfy_submitting",
          request: savedRequest,
          result: {},
        },
      });
      break;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  if (!reservation) {
    return { error: `本轮已达到提交上限（每轮最多 ${limit} 次）。` };
  }

  await recordComfyAuditEvent({ prisma, onAuditEvent: options.onAuditEvent }, run, {
    jobId: reservation.id,
    tool: name,
    skillId,
    workflowId,
    status: "comfy_submitting",
  });

  try {
    const submitted = await client.submitJob(
      {
        workflowId,
        params: gatewayParams,
        clientJobId: reservation.id,
        spaceId: run.spaceId,
        ...(sourceImage ? { sourceImage } : {}),
      },
      context.signal,
    );
    const nextResult: ComfySavedResult = {
      remoteJobId: submitted.jobId,
      remoteStatus: submitted.status,
      ...(submitted.queuePosition !== undefined ? { queuePosition: submitted.queuePosition } : {}),
    };
    await prisma.externalEffect.updateMany({
      where: { id: reservation.id, status: "comfy_submitting" },
      data: { status: "comfy_queued", result: nextResult },
    });
    await recordComfyAuditEvent({ prisma, onAuditEvent: options.onAuditEvent }, run, {
      jobId: reservation.id,
      remoteJobId: submitted.jobId,
      tool: name,
      skillId,
      workflowId,
      status: "comfy_queued",
    });
    await options.schedulePoll(reservation.id, name, reservation.createdAt);
    const queueHint =
      submitted.status === "deferred_gpu_busy"
        ? "当前算力资源繁忙，任务已顺延排队，完成后将自动回传至对话。"
        : submitted.queuePosition && submitted.queuePosition > 0
          ? `任务已进入队列（前方排队 ${submitted.queuePosition} 项），完成后将自动回传至对话。`
          : "任务已受理并开始处理，完成后将自动回传至对话。";
    return {
      jobId: reservation.id,
      status: submitted.status,
      workflowId,
      ...(submitted.queuePosition !== undefined ? { queuePosition: submitted.queuePosition } : {}),
      message: queueHint,
    };
  } catch (error) {
    const errorCode = error instanceof ComfyGatewayError ? error.code : "submit_failed";
    const errorMessage =
      error instanceof ComfyGatewayError && error.code === "queue_full"
        ? "本地创作队列已满，请稍后再试。"
        : error instanceof ComfyGatewayError && error.code === "timeout"
          ? "提交本地创作任务超时，请稍后重试。"
          : "提交本地创作任务失败，请稍后重试。";
    await prisma.externalEffect.updateMany({
      where: { id: reservation.id, status: "comfy_submitting" },
      data: {
        status: "comfy_failed",
        result: { errorCode, errorMessage },
      },
    });
    await recordComfyAuditEvent({ prisma, onAuditEvent: options.onAuditEvent }, run, {
      jobId: reservation.id,
      tool: name,
      skillId,
      workflowId,
      status: "comfy_failed",
      errorCode,
    });
    return { jobId: reservation.id, error: errorMessage };
  }
}
