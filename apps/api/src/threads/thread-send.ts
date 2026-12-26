import { ORPCError } from "@orpc/server";
import type { CodexLiveCatalog } from "@rakazo/adapters";
import { nativeCalendarDeviceDigest } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { AttachmentValidationError, ClientError, MODEL_REQUIRED_SEND_ERROR } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { resolveExternalMail } from "../../../../packages/adapters/src/runs/assembly/run-trust.js";
import { assertTeachingSendAllowed } from "../bots/taught-skills.js";
import type { RouterDeps } from "../router.js";
import { botsRunOwnModels, modelSetup } from "../routes/shared.js";
import { confirmChatCharter } from "../routes/stage-a/live/org-confirm.js";
import { parse } from "../routes/torchling-work/model.js";
import { manualSend } from "../routes/torchling-work-binding/ticket.js";
import { localChat } from "../torchling/stage-a-gateway/chat.js";
import { dispatchPrefix } from "./project-draft-dispatch.js";
import { isStopMessage } from "./thread-stop.js";
import { takeoverReleaser } from "./thread-takeover.js";
import {
  replyParentBotId,
  resolveThreadTarget,
  sendTargetBotIds,
  sendThreadMessage,
} from "./thread-target.js";

export type UserSendInput = Parameters<typeof sendThreadMessage>[3] & {
  botId?: string;
  groupId?: string;
  threadId?: string;
  mailRefId?: string;
  nativeCalendarDeviceKey?: string;
};

const CLIENT_MODEL_OVERRIDE_KEYS = [
  "model",
  "modelOverride",
  "modelId",
  "modelProvider",
  "modelConnection",
] as const;

export function stripClientModelOverrides<T extends object>(
  input: T,
): { sanitized: T; stripped: boolean } {
  let stripped = false;
  const record = input as Record<string, unknown>;
  for (const key of CLIENT_MODEL_OVERRIDE_KEYS) {
    if (key in record && record[key] !== undefined) {
      stripped = true;
      break;
    }
  }
  if (!stripped) return { sanitized: input, stripped: false };
  const copy: Record<string, unknown> = { ...record };
  for (const key of CLIENT_MODEL_OVERRIDE_KEYS) delete copy[key];
  return { sanitized: copy as T, stripped: true };
}

/**
 * A message the signed-in person sends into a chat, from the composer or on their behalf: the
 * model and teaching checks every such send passes before the message is saved and routed.
 */
export async function sendAsUser(
  deps: RouterDeps & { codexCatalog?: CodexLiveCatalog },
  actor: Actor,
  rawInput: UserSendInput,
  startRoutines?: Parameters<typeof sendThreadMessage>[5],
  nativeSessionId?: string,
  workTicketDigest?: string,
  runtimeSessionId?: string,
) {
  const { sanitized: strippedInput, stripped } = stripClientModelOverrides(rawInput);
  let input = strippedInput;
  // Reserved instructions must never create a model run, message or optimistic receipt.
  if (/^确认组织成员(?:\s|$)/u.test(input.text?.trim() ?? "") && companyWorkspaceOrg()) {
    throw new ClientError("BAD_REQUEST", "请在当前负责人的单独会话中使用成员提案的确认按钮");
  }
  if (workTicketDigest) parse(manualSend, input);
  const target = await resolveThreadTarget(deps.prisma, actor, input);
  if (stripped && target.kind === "bot" && companyWorkspaceOrg()) {
    const ownedPrivate = await deps.prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS(
        SELECT 1 FROM public.bots b
        JOIN torchling_governance.visible_workspaces(${companyWorkspaceOrg()}, ${actor.userId}) v
          ON v.id = b."spaceId"
        WHERE b.id = ${target.botId}
          AND b."spaceId" = ${actor.spaceId}
          AND b."userId" = ${actor.userId}
          AND v.kind IN ('private', 'ai-organization')
          AND NOT EXISTS (
            SELECT 1 FROM torchling_governance.public_bot_catalog pub
            WHERE pub.org = ${companyWorkspaceOrg()} AND pub.bot = b.id
          )
      ) AS ok`;
    if (!ownedPrivate[0]?.ok) {
      throw new ClientError(
        "FORBIDDEN",
        "公共服务与项目空间 Bot 的模型由管理员统一配置，不支持在对话中切换",
      );
    }
  }
  if (input.text?.includes("[[external_mail:"))
    throw new ClientError("BAD_REQUEST", "请使用邮件选择器");
  if (input.mailRefId) {
    if (
      target.kind !== "bot" ||
      workTicketDigest ||
      startRoutines ||
      input.artifactIds?.length ||
      input.replyQuotes?.length ||
      !(await resolveExternalMail(deps.prisma, actor, target.threadId, input.mailRefId))
    )
      throw new ClientError("FORBIDDEN", "邮件不可用，请重新选择");
    input = { ...input, text: "[[external_mail:" + input.mailRefId + "]]\n" + (input.text ?? "") };
  }
  if (target.kind === "bot") {
    await assertTeachingSendAllowed(deps.prisma, actor.spaceId, target.botId);
    if (
      !input.mailRefId &&
      !workTicketDigest &&
      !startRoutines &&
      !isStopMessage(input) &&
      !input.clientNonce?.startsWith(dispatchPrefix) &&
      !/^确认组织纲领(?:\s|$)/u.test(input.text?.trim() ?? "")
    ) {
      const sent = await localChat(deps, actor, target, input, runtimeSessionId ?? nativeSessionId);
      if (sent) return sent;
    }
  }
  const setup = await modelSetup(deps, actor);
  // A bot with its own runnable model needs no main model, and stopping work needs none.
  const replied =
    target.kind === "group" ? await replyParentBotId(deps.prisma, target, input) : undefined;
  const noModel =
    setup.needsModel &&
    !(await botsRunOwnModels(deps, actor, sendTargetBotIds(target, input, replied)));
  if (noModel && !isStopMessage(input)) {
    throw new ORPCError("BAD_REQUEST", { message: MODEL_REQUIRED_SEND_ERROR });
  }
  const confirmingImages = input.imageHandling === "confirm" && Boolean(input.artifactIds?.length);
  // Reuse the funding modelSetup resolved; a send never asks billing twice.
  const deployment = setup.hasDeployment
    ? { provider: deps.env.defaultProvider, model: deps.env.defaultModel }
    : null;
  const deviceKey = nativeSessionId && target.kind === "bot" && input.nativeCalendarDeviceKey;
  const sent = await sendThreadMessage(
    {
      ...deps,
      maxAttachmentsPerMessage: deps.env.maxAttachmentsPerMessage,
      imageAdmission: confirmingImages
        ? {
            secrets: deps.secrets,
            deployment,
            hostedProvider: setup.creditsAvailable ? deployment?.provider : undefined,
            codexCatalog: deps.codexCatalog,
          }
        : undefined,
    },
    actor,
    target,
    {
      ...input,
      noModel,
      nativeCalendarSessionId: deviceKey ? nativeSessionId : undefined,
      nativeCalendarDeviceDigest: deviceKey ? nativeCalendarDeviceDigest(deviceKey) : undefined,
    },
    takeoverReleaser(deps, actor, target),
    startRoutines,
    workTicketDigest,
  ).catch((error: unknown) => {
    if (error instanceof AttachmentValidationError) {
      throw new ClientError("BAD_REQUEST", error.message);
    }
    throw error;
  });
  if (workTicketDigest) return sent;
  const confirmation =
    /^确认组织纲领 ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
      input.text?.trim() ?? "",
    );
  const org = companyWorkspaceOrg();
  if (org && confirmation && target.kind === "bot" && input.clientNonce) {
    if (!nativeSessionId) throw new ClientError("FORBIDDEN", "请通过负责人会话的确认按钮核对纲领");
    await confirmChatCharter(
      deps.prisma,
      { actor, sessionId: nativeSessionId },
      target.botId,
      target.threadId,
      input.clientNonce,
      confirmation[1]!,
    );
  }
  return sent;
}

/** Thread events after which a task may read differently. Progress and activity change nothing. */
export const TASK_EVENTS: ReadonlySet<string> = new Set([
  "thread.message.created",
  "thread.message.updated",
  "thread.ask",
  "thread.choice",
  "run.started",
  "run.waiting_input",
  "computer.takeover.requested",
  "run.completed",
  "run.failed",
  "run.cancelled",
]);

/**
 * The person's own task for a message they sent, with the message's seq; null when it joined
 * someone else's. A send names the run that holds the chat, which in a shared Space can be
 * another member's; the message itself names its own run.
 */
export async function ownSentTask(
  prisma: PrismaClient,
  actor: Actor,
  sent: { threadId: string; clientNonce: string; taskId: string },
): Promise<{ taskId: string; seq: number | undefined } | null> {
  const message = await prisma.message.findFirst({
    where: { threadId: sent.threadId, clientNonce: sent.clientNonce },
    select: { runId: true, seq: true },
  });
  const run = message?.runId
    ? await prisma.run.findFirst({
        where: { id: message.runId, userId: actor.userId },
        select: { taskId: true },
      })
    : null;
  if (run) return { taskId: run.taskId, seq: message?.seq };
  const task = await prisma.task.findFirst({
    where: { id: sent.taskId, userId: actor.userId },
    select: { id: true },
  });
  return task ? { taskId: task.id, seq: message?.seq } : null;
}
