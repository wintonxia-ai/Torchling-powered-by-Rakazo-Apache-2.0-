import { isDeepStrictEqual } from "node:util";
import type { AgentToolExecutionObserver } from "@rakazo/adapter-kit";
import {
  BACKGROUND_HELPER_TRIGGER,
  batchActions,
  connectorKindFromToolName,
  connectorToolApprovalIdentity,
  displayName,
  isBotDispatchReceipt,
  isBotDispatchTool,
  isPersonalCalendarWrite,
  isRetiredConnector,
  isRetiredConnectorTool,
  repeatsDeniedAction,
  resolveActionApprovalForTools,
  resolveBotAddress,
  toolRequiresExplicitApproval,
  toolResultTaintsRun,
} from "@rakazo/core";
import { normalizedHttpUrl } from "@rakazo/core/egress";
import { toolEffectIdempotencyKey } from "@rakazo/core/node/approval-effect-key";
import { companyWorkspaceOrg, isTrainingTool, managedDesktop } from "@rakazo/db";
import { approvalActionName, buildApprovalAskBlock } from "../../approvals/approval-ask.js";
import {
  isInternalTermination,
  isTerminatingReplyResult,
  resolveDuplicateEffectGate,
} from "../../approvals/approval-effect.js";
import { scheduleApprovalExpiry } from "../../approvals/approval-expiry.js";
import { resolveAutoReviewChecker } from "../../approvals/auto-review.js";
import { argumentGiven } from "../../bots/update-bot-patch.js";
import { phoneAppUsage } from "../../devices/tools/phone-app-usage.js";
import { PHONE_APP_USAGE_TOOL } from "../../devices/tools/phone-app-usage.tool-definition.js";
import { docTools } from "../../doc-engine/run-doc-tools.js";
import { LOCAL_BROWSER_TOOL_NAMES } from "../../local-browser/local-browser.tool-definition.js";
import { localBrowserToolHandlers } from "../../local-browser/local-browser-tools.js";
import { listChatTranscripts, readChatMeeting } from "../../meetings/meeting-chat.js";
import {
  meetingTranscriptArgs,
  READ_MEETING_TRANSCRIPT,
} from "../../meetings/meeting-chat.tool-definition.js";
import { reportBotMessageWait } from "../../messaging/bot-messages.js";
import { IMAGE_RETURNING_COMPUTER_TOOLS } from "../../models/model-vision.js";
import { MODEL_CANNOT_SEE_MESSAGE } from "../../models/model-vision.prompt.js";
import { aiOrgRoutingPeers } from "../../models/torchling-router/routing-peers.js";
import { personalCalendarTools } from "../../personal-calendar/personal-calendar.tool-definition.js";
import { calendarTool } from "../../personal-calendar/run-calendar-tool.js";
import { strategicInitiativeToolAllowed } from "../../routines/strategic-initiative.js";
import { scheduleRunSecretsExpiry } from "../../secrets/run-secrets-expiry.js";
import { withApprovedTool, withCalendarTarget } from "../../stage-a/access/check-action.js";
import { currentAccess, toolDecision } from "../../stage-a/access/dispatch-guard.js";
import { evaluatePolicy } from "../../stage-a/composition/effective-policy.js";
import { MANAGED_DESKTOP_ACTION_TOOLS } from "../../stage-a/composition/paid-tools.js";
import {
  isHelperRead,
  isOutsideRead,
  markMailRead,
  mountedPersonalTool,
  personalReads,
} from "../../stage-a/composition/personal-tools.js";
import { readToolRules } from "../../stage-a/composition/policy-read.js";
import { digest } from "../../stage-a/intent/digest.js";
import { executeStorageTool } from "../../storage/run-storage.js";
import { storageNames } from "../../storage/storage.tool-definition.js";
import { COMFY_SKILL_TOOL_NAMES } from "../../tools/comfy-skill.tool-definition.js";
import { hasUntrustedMailRef } from "../../tools/meta-creation-guard.js";
import { nativeWorkTool } from "../../tools/native-work/handler.js";
import {
  isNativeTool,
  nativeInputs,
  nativeTools,
  nativeWrites,
} from "../../tools/native-work/native-work.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  isRunTainted,
  markReadOutsideContent,
  nextMutatingEffectOccurrence,
  pauseForApproval,
  persistTurnCheckpoint,
} from "../assembly/run-context.js";
import { isSubagentToolExecution, recordEffect } from "../lifecycle/run-effects.js";
import { enqueueSteeringContinuation, renewRunLease } from "../lifecycle/run-lifecycle.js";
import { notifyRun } from "../lifecycle/run-notifications.js";
import { noteComputerTaskStep, publishNarrationBeforeAsk } from "../lifecycle/run-progress.js";
import { logToolRefusal } from "../turn/tool-completion-audit.js";
import { refusal, refusalCode } from "../turn/tool-refusal.js";
import { organizationGate } from "./org-policy.js";
import { auditToolCall } from "./run-tool-audit.js";
import type { ToolHandler } from "./run-tool-gate.js";
import { calendarException, gateToolCall } from "./run-tool-gate.js";
import type { ToolRequest } from "./run-tool-request.js";
import {
  prepareScheduleUpdateApproval,
  prepareToolRequest,
  resolveToolRequest,
} from "./run-tool-request.js";
import { reviewToolCall } from "./run-tool-review.js";
import {
  BUILTIN_AGENT_TOOL_NAMES,
  PAGE_BROWSER_TOOL_NAMES,
  READ_ONLY_AGENT_TOOLS,
  SUBAGENT_HIDDEN_TOOLS,
} from "./run-tool-selection.js";
import { computerTools, pageBrowserTool } from "./run-tools-computer.js";
import { emailTools } from "./run-tools-email.js";
import { feedbackTools } from "./run-tools-feedback.js";
import { fileTools } from "./run-tools-files.js";
import { fleetTools } from "./run-tools-fleet.js";
import { cloudAgentTool, connectorTool, integrationTools } from "./run-tools-integrations.js";
import { memoryTools } from "./run-tools-memory.js";
import { messagingTools } from "./run-tools-messaging.js";
import { pageTools } from "./run-tools-pages.js";
import { preferenceTools } from "./run-tools-preferences.js";
import { purchaseTools } from "./run-tools-purchases.js";
import { secretTools } from "./run-tools-secrets.js";
import { taskTools } from "./run-tools-tasks.js";
import {
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
  USER_COMPUTER_SHELL_TOOL,
  USER_COMPUTER_TOOLS,
  userComputerAct,
  userComputerList,
  userComputerObserve,
  userComputerShell,
} from "./run-tools-user-computer.js";

/** The owner's own computer: its shell, screen and computer list. */
const ownComputerResult = (tool: string) =>
  USER_COMPUTER_TOOLS.has(tool) || tool === "user_computer_list";

const TOOL_HANDLERS = new Map<string, ToolHandler>([
  ...[...storageNames].map((name) => [name, executeStorageTool] as const),
  ...Object.entries(docTools),
  ...Object.entries(computerTools),
  ...Object.entries(fileTools),
  ...Object.entries(pageTools),
  ...Object.entries(memoryTools),
  [
    READ_MEETING_TRANSCRIPT,
    async (ctx, call) => {
      const input = meetingTranscriptArgs.safeParse(call.args);
      if (!input.success || !ctx.source.meetingChat || (await ctx.trust.receivedOutsideMessage())) {
        return call.finish({ error: "A meeting in this bot’s chat is required." });
      }
      const { meeting_id, offset, before } = input.data;
      if (!meeting_id)
        return call.finish(await listChatTranscripts(ctx.deps.prisma, ctx.run, before));
      const transcript = await readChatMeeting(ctx.deps.prisma, ctx.run, meeting_id, offset);
      return call.finish(transcript ?? { error: "The meeting transcript is unavailable." });
    },
  ],
  ...Object.entries(integrationTools),
  ...Object.entries(taskTools),
  ...Object.entries(messagingTools),
  ...Object.entries(secretTools),
  ...Object.entries(fleetTools),
  ["user_computer_list", userComputerList],
  [USER_COMPUTER_SHELL_TOOL, userComputerShell],
  [USER_COMPUTER_OBSERVE_TOOL, userComputerObserve],
  [USER_COMPUTER_ACT_TOOL, userComputerAct],
  ...Object.entries(purchaseTools),
  ...Object.entries(preferenceTools),
  ...Object.entries(feedbackTools),
  ...Object.entries(emailTools),
  ...personalCalendarTools.map(({ name }) => [name, calendarTool] as const),
  [PHONE_APP_USAGE_TOOL, phoneAppUsage],
  ...[...PAGE_BROWSER_TOOL_NAMES].map((name) => [name, pageBrowserTool] as const),
  ...Object.entries(localBrowserToolHandlers),
  ...nativeTools.map(({ name }) => [name, nativeWorkTool] as const),
]);

export function toolHandler(name: string): ToolHandler {
  return (
    TOOL_HANDLERS.get(name) ?? (name.startsWith("cloud_agent_") ? cloudAgentTool : connectorTool)
  );
}

/** Run one tool call of this run's model: gate it, then hand it to its tool family. */
export async function applyTool(
  ctx: RunContext,
  name: string,
  args: Record<string, unknown>,
  executionId: string,
  _route?: unknown,
  observer?: AgentToolExecutionObserver,
) {
  ctx.state.toolStarted = true;
  const access = currentAccess(ctx.runId);
  if (
    access &&
    (ctx.run.trigger === BACKGROUND_HELPER_TRIGGER || isSubagentToolExecution(executionId)) &&
    (!isHelperRead(name) || !mountedPersonalTool(access.initial.ctx, access.initial.step, name))
  )
    return refusal("helper_tool_unavailable", "后台助手仅可调用本轮授权的只读工具");
  if (isNativeTool(name)) {
    if (
      !access ||
      !companyWorkspaceOrg() ||
      _route ||
      ctx.tools.connector.has(name) ||
      !mountedPersonalTool(access.initial.ctx, access.initial.step, name)
    )
      return refusal("tool_not_offered", "个人工具未授权");
    if (!nativeInputs[name].safeParse(args).success)
      return refusal("invalid_arguments", "请检查个人工具参数。");
    if (name === "torchling_mail_list") markMailRead(ctx);
  }
  if (access && isOutsideRead(name)) {
    // Set the flag before the first await. A parallel write must not race the read's result.
    ctx.state.tainted = true;
    ctx.state.taintedBeyondOwnComputer = true;
  }
  // Refused there: a routine with its owner's computer is never offered update_bot.
  if (ctx.source.ownerComputerRoutine) return dispatchTool(ctx, name, args, executionId, observer);
  // A bot naming itself in bot_id means its own settings. Dropping it here sends the call down
  // the own path everywhere: preparation, the stored approval, the handler and its taint check.
  if (
    name === "update_bot" &&
    typeof args.bot_id === "string" &&
    args.bot_id.trim() === ctx.bot.id
  ) {
    const { bot_id: _self, ...own } = args;
    args = own;
  }
  if (name === "update_bot" && ownFieldsBesideInstructions(args).length)
    return applyOwnUpdateWithInstructions(ctx, args, executionId, observer);
  return dispatchTool(ctx, name, args, executionId, observer);
}

/** The other fields an own update_bot call changes along with its instructions, if it does. */
function ownFieldsBesideInstructions(args: Record<string, unknown>): string[] {
  const { instructions, instructions_offset, instructionsOffset, bot_id, ...rest } = args;
  if (
    argumentGiven(bot_id) ||
    !argumentGiven(instructions) ||
    // Zero is the default offset, which the update drops, so only a later page makes this a read.
    ((instructions_offset ?? instructionsOffset) !== 0 &&
      argumentGiven(instructions_offset ?? instructionsOffset))
  )
    return [];
  // Only the gate sets these; a model sending them is ignored.
  const { previousInstructions, previousInstructionsFromBaseline, reason, ...fields } = rest;
  return Object.keys(fields).filter((key) => argumentGiven(fields[key]));
}

/**
 * An own update_bot call that changes instructions along with other fields runs as two calls:
 * the other fields first, as they would alone, then the instructions, which may be held for
 * approval. An approval therefore only ever covers the instructions it shows.
 */
async function applyOwnUpdateWithInstructions(
  ctx: RunContext,
  args: Record<string, unknown>,
  executionId: string,
  observer: AgentToolExecutionObserver | undefined,
) {
  const others = ownFieldsBesideInstructions(args);
  const { approvedReplays } = ctx.tools;
  // Resuming after the instructions were approved: the other fields were saved before they
  // were held, so only the instructions replay.
  const resumingInstructions =
    approvedReplays.nextToolName() === "update_bot" &&
    typeof (approvedReplays.nextRequest() as { previousInstructions?: unknown } | undefined)
      ?.previousInstructions === "string";
  const profile = resumingInstructions
    ? undefined
    : await dispatchTool(
        ctx,
        "update_bot",
        Object.fromEntries(others.map((key) => [key, args[key]])),
        executionId,
        observer,
      );
  if (profile && isInternalTermination(profile)) return profile;
  if (profile && isToolError(profile))
    return { error: `${errorText(profile)} Your instructions were not saved either.` };
  const set = await dispatchTool(
    ctx,
    "update_bot",
    { instructions: args.instructions },
    executionId,
    observer,
  );
  if (isInternalTermination(set)) return set;
  // A profile part that only repeated current values was answered as a read; it saved nothing.
  // When resuming, it was saved before the instructions were held.
  const changed =
    profile && "ok" in (profile as object) ? (profile as Record<string, unknown>) : {};
  const saved = !profile || "ok" in changed ? others : [];
  if (isToolError(set))
    return {
      error: `${saved.length ? `Your ${saved.join(", ")} changes were saved, but your instructions were not: ` : ""}${errorText(set)}`,
    };
  return { ...changed, ...(set as Record<string, unknown>), saved: [...saved, "instructions"] };
}

function errorText(result: unknown): string {
  const error = (result as { error?: unknown }).error;
  return typeof error === "string" ? error : "it was refused.";
}

// A Stage-A authorization admits the tool to the native gate. It is not a
// review of this effect. Resolve a stricter enterprise requirement before the
// gate can claim the effect, then let the gate reauthorize and claim the same row.
async function askPolicyOwner(
  ctx: RunContext,
  request: ToolRequest,
  effectId: string,
  reviewReason?: string,
) {
  const { deps, run, runId, bot } = ctx;
  const { name, args, executionId } = request;
  if (!(await renewRunLease(deps, runId, ctx.workerId, ctx.fence))) return pauseForApproval(ctx);
  if (ctx.replyMode === "chat") await publishNarrationBeforeAsk(ctx);
  await ctx.computer.checkpoint.flush();
  await persistTurnCheckpoint(ctx, executionId);
  await ctx.settleRunningHelpers();
  const batch = (request.resolvedTool ?? ctx.tools.connector.get(name))?.batch;
  const paused = await deps.events.pauseRunForInput({
    spaceId: run.spaceId,
    threadId: run.threadId,
    botId: run.botId,
    runId,
    attemptId: ctx.attempt.id,
    leaseOwner: ctx.workerId,
    leaseFence: ctx.fence,
    onPaused: async (tx) => {
      await scheduleRunSecretsExpiry(deps.jobs, runId)(tx);
      await scheduleApprovalExpiry(deps.jobs, tx, { trigger: run.trigger, runId, effectId });
    },
    blocks: [
      buildApprovalAskBlock(
        effectId,
        name,
        name === "update_bot" && "previousInstructions" in args ? { ...args, botId: bot.id } : args,
        ctx.secrets,
        {
          onceOnly: true,
          reviewReason,
          batch,
          summary: request.fleetSummary,
        },
      ),
    ],
  });
  if (!paused) throw Error("审批等待状态已变化，请重试");
  await enqueueSteeringContinuation(deps, paused.continuationRunId);
  await reportBotMessageWait(deps, run, bot, "approve " + name, ctx.attempt.id);
  await notifyRun(deps, run, {
    kind: "help",
    title: displayName(bot.name, "Bot") + " needs approval",
    body: approvalActionName(name, args, batch, ctx.secrets),
    botId: bot.id,
    threadId: run.threadId,
  });
  return pauseForApproval(ctx);
}

type ToolGate = Awaited<ReturnType<typeof gateToolCall>>;
async function reviewPolicyCall(
  ctx: RunContext,
  request: ToolRequest,
  observer: AgentToolExecutionObserver | undefined,
  orgId: string,
  scheduledApproval: unknown,
  manual: boolean,
  batch: ReturnType<typeof batchActions> | undefined,
  nativeRefusal?: ToolGate,
): Promise<ToolGate> {
  const { runId, run, deps, state } = ctx;
  const { name, args, executionId, replayEffectToolName: kind, approvedEffectKey } = request;
  const denied = () => ({ result: refusal("approval_denied", "当前工具或审批授权已失效") });
  const access = currentAccess(runId);
  const initial = access ? await toolDecision(access, name, args, executionId, "tool") : undefined;
  // A native refusal may also mean a hard denial. Only a live confirm can start review.
  if (nativeRefusal && initial?.decision !== "confirm") return nativeRefusal;
  if (access && (!initial || (!initial.allowed && initial.decision !== "confirm"))) return denied();
  if (initial?.decision === "confirm") manual = true;
  const connector = request.resolvedTool ?? ctx.tools.connector.get(name);
  const identity = connectorToolApprovalIdentity(name, request.connectorCall.route);
  const providers = ctx.tools.connectedPlugins.map((p) => p.provider);
  const connectorKind = connectorKindFromToolName(identity.name, providers);
  const names = batch?.actions.length ? batch.actions : [identity.name];
  const resolved = resolveActionApprovalForTools({
    tools: names.map((tool) => ({
      name: tool,
      aliases: tool === identity.name ? identity.aliases : undefined,
      connectorKind: connectorKindFromToolName(tool, providers),
      readOnly: connector?.readOnly,
    })),
    wrapper: batch ? { name, connectorKind } : undefined,
    rules: await ctx.trust.loadApprovalRules(),
  });
  if (resolved.decision === "deny" || (batch && !batch.complete)) return denied();
  manual ||=
    resolved.decision === "ask" ||
    toolRequiresExplicitApproval(name) ||
    !!connector?.explicitApproval ||
    !!(request.purchase || request.cardUse || request.loginUse) ||
    (await organizationGate(deps.prisma, orgId, run, names, connectorKind)) === "ask";
  if (name === "schedule_update" && !approvedEffectKey) {
    const refusal = await prepareScheduleUpdateApproval(ctx, request);
    if (refusal) return { result: refusal };
  }
  request.heldForApproval = true;
  request.ignoresAllowRules = true;
  // Reserve once, exactly as the native gate does. A reviewed first attempt
  // reuses the reservation without fabricating an approved replay.
  const single =
    (name === "request_secret" && args.oneTimeCode === undefined) || name === "connect_app";
  const occurrence =
    approvedEffectKey || single ? 0 : nextMutatingEffectOccurrence(ctx, kind, args, executionId);
  const fingerprint = toolEffectIdempotencyKey(runId, kind, args);
  const key = approvedEffectKey ?? toolEffectIdempotencyKey(runId, kind, args, occurrence);
  const applied = await recordEffect(
    deps,
    run,
    kind,
    key,
    request.effectRequest,
    executionId,
    state.effects.consumedIds,
    batch?.actions,
  );
  const { effect } = applied;
  if (
    effect.kind !== kind ||
    effect.idempotencyKey !== key ||
    effect.runId !== runId ||
    effect.spaceId !== run.spaceId
  )
    return denied();
  const status = resolveDuplicateEffectGate(effect, name);
  if (status.action === "return") return { result: status.result, replayed: true };
  if (status.action === "uncertain") return denied();
  const approved = status.action === "execute";
  if (
    approved !== !!approvedEffectKey ||
    (approved && !isDeepStrictEqual(effect.request, scheduledApproval))
  )
    return denied();
  if (!approved) {
    if (!isDeepStrictEqual(effect.request, request.effectRequest)) return denied();
    const prior = await deps.prisma.externalEffect.findMany({
      where: { runId, kind, status: "denied" },
      select: { request: true, result: true },
    });
    if (
      repeatsDeniedAction({
        toolName: kind,
        args,
        denied: prior.filter((x) => x.result == null).map((x) => x.request),
      })
    )
      return denied();
    let passed = !manual && effect.reviewDecision === "pass";
    let reason = effect.reviewReason ?? undefined;
    if (!manual && !effect.reviewDecision) {
      const settings = await ctx.trust.loadApprovalModel();
      const primary = settings?.primary;
      const checker = primary
        ? {
            provider: primary.provider,
            model: primary.modelId,
            thinkingLevel: primary.thinkingLevel,
            credentialId: primary.credentialId,
            creditOfferingId: primary.creditOfferingId,
          }
        : settings
          ? null
          : resolveAutoReviewChecker();
      const result = await reviewToolCall(ctx, {
        name,
        args,
        connectorKind,
        matchingRules: resolved.matchingRules,
        gated: true,
        applied,
        reviewSettings: settings,
        checker,
        memberChecker: settings?.primarySource === "member",
        injectedReview: undefined,
        newSiteUrl: undefined,
        savedContextWrite: false,
        ownComputerAction: false,
        pageUrl: undefined,
      });
      reason = result?.reason;
      passed =
        result?.decision === "allow" &&
        !!(await deps.prisma.externalEffect.findFirst({
          where: { id: effect.id, runId, status: "intended", reviewDecision: "pass" },
          select: { id: true },
        }));
    }
    ctx.context.signal.throwIfAborted();
    if (!passed) {
      state.approval.request ??= askPolicyOwner(ctx, request, effect.id, reason);
      return { result: await state.approval.request };
    }
  }
  const gateCtx =
    approved || single
      ? ctx
      : {
          ...ctx,
          state: {
            ...state,
            effects: {
              ...state.effects,
              restoredPending: { fingerprint, occurrence, executionId },
            },
          },
        };
  const invoke = () => gateToolCall(gateCtx, request, observer);
  const gate =
    approved && initial && access
      ? await withApprovedTool(effect.id, runId, access.initial.ctx.scope, initial, invoke)
      : await invoke();
  if (gateCtx !== ctx && gateCtx.state.pageUrlUncertain) state.pageUrlUncertain = true;
  if (
    "call" in gate &&
    (gate.call.applied?.effect.id !== effect.id ||
      !gate.call.claimedEffect ||
      (approved
        ? gate.call.applied.effect.status !== "approved"
        : gate.call.applied.effect.reviewDecision !== "pass"))
  ) {
    const rejection = denied();
    if (gate.call.claimedEffect) await gate.call.finish(rejection.result);
    return rejection;
  }
  return gate;
}

async function dispatchTool(
  ctx: RunContext,
  name: string,
  args: Record<string, unknown>,
  executionId: string,
  observer: AgentToolExecutionObserver | undefined,
) {
  ctx.context.signal.throwIfAborted();
  // A call turned away before its tool runs is logged by its refusal code. `target` is the
  // connector tool a catalog call resolved to.
  const logRefusal = <T>(refused: T, target?: string): T => {
    const logged = logToolRefusal(
      {
        spaceId: ctx.run.spaceId,
        threadId: ctx.thread.id,
        botId: ctx.bot.id,
        runId: ctx.runId,
        trigger: ctx.run.trigger,
      },
      name,
      refused,
      ctx.secrets,
      target === name ? undefined : target,
    );
    if (logged) {
      ctx.state.toolRefusals ??= new Map();
      ctx.state.toolRefusals.set(executionId, logged);
    }
    return refused;
  };
  // Refused before the gate, it read nothing: no site's content entered the run through it. One
  // whose sites were already recorded keeps them.
  const refuse = <T>(refused: T, target?: string): T => {
    ctx.state.resultOrigins ??= new Map();
    if (!ctx.state.resultOrigins.has(executionId))
      ctx.state.resultOrigins.set(executionId, new Set());
    return logRefusal(refused, target);
  };
  const draftTool = ctx.deps.projectDraftTool;
  const invokeProjectTool = (replayOnly = false) =>
    draftTool!({
      replayOnly,
      runId: ctx.runId,
      taskId: ctx.task.id,
      userId: ctx.run.userId,
      spaceId: ctx.run.spaceId,
      botId: ctx.bot.id,
      leaseOwner: ctx.workerId,
      fence: ctx.fence,
      executionId,
      tool: name,
      body: Object.keys(args).length === 1 && typeof args.body === "string" ? args.body : undefined,
    });
  const coordinatorMessage =
    name === "message_bot" &&
    ctx.tools.offered.some((t) => t.name === name && !t.route) &&
    !args.files;
  const privateTraining =
    isTrainingTool(name) && ctx.tools.offered.some((t) => t.name === name && !t.route);
  if (isRetiredConnectorTool(name, ctx.tools.connector.get(name)?.route))
    return refuse(refusal("tool_not_offered", "Tool unavailable."));
  if (
    storageNames.has(name) &&
    !ctx.tools.offered.some((tool) => tool.name === name && !tool.route)
  )
    return refuse(
      Object.assign(refusal("tool_not_offered", "Storage access denied (403)."), { status: 403 }),
    );
  if (
    COMFY_SKILL_TOOL_NAMES.has(name) &&
    (!ctx.tools.offered.some((tool) => tool.name === name && !tool.route) ||
      Boolean(ctx.thread.groupId) ||
      Boolean(ctx.thread.externalConversationId) ||
      ctx.run.trigger !== "user" ||
      !ctx.source.ownerStartedRun ||
      (await isRunTainted(ctx)))
  )
    return refuse(
      Object.assign(refusal("tool_not_offered", "本地视觉创作工具未授权或当前会话不可用。"), {
        status: 403,
      }),
    );
  if (
    draftTool &&
    !isNativeTool(name) &&
    !storageNames.has(name) &&
    name !== "project_draft_append" &&
    !coordinatorMessage &&
    !privateTraining
  )
    return refuse(await invokeProjectTool());
  if (
    name === "project_draft_append" &&
    (!draftTool || !ctx.tools.offered.some((t) => t.name === name && !t.route))
  )
    return refuse(
      refusal("tool_not_offered", "Project drafts are unavailable in this conversation."),
    );
  if (!strategicInitiativeToolAllowed(name, ctx.run)) {
    return refuse(
      refusal(
        "daily_check_in_tool_not_allowed",
        "Daily check-ins can only ask the user. Put any reminder in your final reply.",
      ),
    );
  }
  if (ctx.state.handedOff) {
    return refuse(
      refusal(
        "stage_handed_off",
        "This stage was handed off. End the turn without more tool calls.",
      ),
    );
  }
  if (ctx.tools.disabled.has(name)) {
    return refuse(refusal("tool_disabled", "This tool is disabled for this bot."));
  }
  // A routine with its owner's computer may run only what it was offered, whatever name the
  // runtime emits. It is offered no catalog or connector tool, so no call of its remaps either.
  if (ctx.source.ownerComputerRoutine && !ctx.tools.offered.some((tool) => tool.name === name)) {
    return refuse(refusal("tool_not_offered", `${name} is not available in this run.`));
  }
  // Only offered tools reach the model, but a runtime can still emit any name, and a connector
  // tool named like a local one still runs the local handler.
  if (
    ctx.run.trigger === BACKGROUND_HELPER_TRIGGER &&
    (BUILTIN_AGENT_TOOL_NAMES.has(name) || TOOL_HANDLERS.has(name)) &&
    (SUBAGENT_HIDDEN_TOOLS.has(name) || !ctx.tools.builtins.some((tool) => tool.name === name))
  ) {
    return refuse(
      refusal(
        "helper_tool_unavailable",
        `${name} is not available to a subagent. Say in your result what the parent should do.`,
      ),
    );
  }
  if (Object.hasOwn(memoryTools, name) && !ctx.tools.offered.some((tool) => tool.name === name)) {
    return refuse(
      refusal("memory_tool_unavailable", "This memory tool is unavailable in this run."),
    );
  }
  if (PAGE_BROWSER_TOOL_NAMES.has(name) && !ctx.computer.pageBrowserAllowed) {
    return refuse(
      refusal("page_browser_unavailable", "Page browser is unavailable on this computer."),
    );
  }
  if (
    LOCAL_BROWSER_TOOL_NAMES.has(name) &&
    !ctx.tools.offered.some((tool) => tool.name === name && !tool.route)
  ) {
    return refuse(
      Object.assign(
        refusal("E_SPACE_FORBIDDEN", "本机 Chrome 协同仅限个人零同行私有空间的本人交互对话使用。"),
        { code: "E_SPACE_FORBIDDEN" as const },
      ),
    );
  }
  if (IMAGE_RETURNING_COMPUTER_TOOLS.has(name) && !ctx.computer.acceptsImages) {
    return refuse(refusal("model_cannot_see_images", MODEL_CANNOT_SEE_MESSAGE));
  }
  // The site gate normalizes the URL. Bind the same value before replay lookup and Stage-A review.
  if (name === "web_fetch" && currentAccess(ctx.runId)) {
    const url = normalizedHttpUrl(String(args.url ?? ""));
    if (url) args = { ...args, url };
  }
  const scheduledApproval = ctx.tools.approvedReplays.nextRequest();
  // resolveToolRequest consumes the queue, so retain the approved request for the row comparison.
  const request = await resolveToolRequest(ctx, name, args, executionId);
  if ("error" in request) return refuse(request);
  const route = request.connectorCall.route;
  if (
    isRetiredConnectorTool(request.name, route) ||
    (route?.connectionId &&
      ctx.context.connectedConnections?.some(
        (account) =>
          account.id === route.connectionId &&
          isRetiredConnector(account.externalId, account.connectorId),
      ))
  )
    return refuse(refusal("tool_not_offered", "Tool unavailable."));
  // A catalog call resolves to a connector tool after the checks above; one named like a local
  // tool (message_agent, cloud_agent_*, ...) would otherwise run that local handler instead.
  if (request.catalogRemapped && toolHandler(request.name) !== connectorTool) {
    return refuse(
      refusal("connector_name_conflict", "Connector tool name conflicts with a built-in tool"),
      request.name,
    );
  }
  const refused = await prepareToolRequest(ctx, request);
  if (refused) return refuse(refused, request.name);
  const orgId = companyWorkspaceOrg();
  let targets: Set<string> | undefined;
  let batch: ReturnType<typeof batchActions> | undefined;
  let calendar: Awaited<ReturnType<typeof calendarException>>;
  let manual = false,
    auto = false;
  if (orgId) {
    const { spaceId, userId, threadId, botId } = ctx.run;
    const initial = currentAccess(ctx.runId)?.initial;
    const scope = initial?.ctx.scope;
    const personal = !!initial && mountedPersonalTool(initial.ctx, initial.step, request.name);
    if (
      scope &&
      (scope.orgId !== orgId ||
        scope.spaceId !== spaceId ||
        scope.userId !== userId ||
        scope.threadId !== threadId ||
        scope.botId !== botId)
    )
      return refuse(refusal("approval_denied", "工具执行范围不匹配"), request.name);
    const enterprise = await readToolRules(
      ctx.deps.prisma,
      { orgId, spaceId, userId, threadId, botId, channel: "native" },
      request.args,
    );
    const builtin = BUILTIN_AGENT_TOOL_NAMES.has(request.name);
    const connector = builtin
      ? undefined
      : (request.resolvedTool ?? ctx.tools.connector.get(request.name));
    batch = connector?.batch ? batchActions(connector.batch, request.args) : undefined;
    const write = builtin
      ? !READ_ONLY_AGENT_TOOLS.has(request.name) && !(personal && personalReads.has(request.name))
      : connector?.readOnly !== true || !!batch;
    // A clean saved turn and the approved FIFO key identify a single resumed
    // call. A second attempt alone is a conservative review hint, not external
    // content. Never clear the run's taint or exempt any subsequent call.
    const replay =
      !!request.approvedEffectKey &&
      request.nextApprovedTool === request.name &&
      ctx.run.trigger === "user" &&
      ctx.source.ownerStartedRun &&
      !ctx.source.replaysOutsideContent &&
      ctx.state.markedOutsideContent === false &&
      !ctx.state.outsideText &&
      ctx.state.effects.restoredPending?.executionId === request.executionId &&
      ctx.state.effects.restoredPending.fingerprint ===
        toolEffectIdempotencyKey(ctx.runId, request.replayEffectToolName, request.args) &&
      !(await ctx.trust.receivedOutsideMessage());
    manual = replay || (personal && request.name === "schedule_create" && !!request.args.watch);
    const managedDesktopAction =
      builtin &&
      MANAGED_DESKTOP_ACTION_TOOLS.has(request.name) &&
      !ctx.thread.groupId &&
      ctx.run.trigger === "user" &&
      ctx.source.ownerStartedRun &&
      (await managedDesktop(ctx.deps.prisma, { userId, spaceId }, botId))?.enabled === true;
    const managedNative = managedDesktopAction && scope?.channel === "native";
    const tainted =
      write && !replay && (!managedDesktopAction || managedNative) && (await isRunTainted(ctx));
    calendar =
      builtin &&
      isPersonalCalendarWrite(request.name) &&
      !tainted &&
      !request.heldForApproval &&
      !request.ignoresAllowRules
        ? await calendarException(ctx, request.name, request.args)
        : undefined;
    for (const action of [request.name, ...(batch?.actions ?? [])]) {
      const verdict = evaluatePolicy({
        action,
        layers: enterprise ? { enterprise } : {},
        actorId: userId,
        personal: personal || managedNative,
        calendar: calendar?.proof,
        group: !!ctx.thread.groupId,
        tainted,
        sources: ctx.state.taintSource
          ? [{ source: ctx.state.taintSource, tainted: true }]
          : undefined,
        write,
        connector: !builtin,
        requiresApproval: request.heldForApproval || !!connector?.explicitApproval,
        count: batch?.actions.length ?? 1,
        bytes: Buffer.byteLength(JSON.stringify(request.args)),
        now: Date.now(),
      });
      if (verdict.decision === "deny")
        return refuse(refusal("approval_denied", "当前策略禁止此操作"), request.name);
      manual ||= verdict.decision === "manual_confirm";
      auto ||= verdict.decision === "auto_review";
    }
    if (scope && isBotDispatchTool(request.name)) {
      const seats = await aiOrgRoutingPeers(ctx.deps.prisma, orgId, ctx.run);
      const { bot_ids, bot_id, confirm_name } = request.args;
      const ids = request.name === "handoff_to_bot" && Array.isArray(bot_ids) ? bot_ids : [bot_id];
      targets = new Set<string>();
      if (
        scope.channel !== "native" ||
        route ||
        !seats.some((s) => s.self) ||
        !ids.length ||
        !ctx.tools.offered.some((t) => t.name === request.name && !t.route)
      )
        return refuse(refusal("approval_denied", "本轮禁止派发"), request.name);
      for (const id of ids) {
        const target = resolveBotAddress(seats, {
          botId: typeof id === "string" ? id : undefined,
          name: typeof confirm_name === "string" ? confirm_name : undefined,
        });
        if (!target || target.self)
          return refuse(
            refusal("approval_denied", "目标 Bot 不在当前 AI 组织有效协作范围内"),
            request.name,
          );
        targets.add(target.id);
      }
    }
  }
  const taints = (result: unknown) =>
    isBotDispatchTool(request.name)
      ? !targets ||
        hasUntrustedMailRef(result) ||
        !isBotDispatchReceipt(request.name, result, targets)
      : !nativeWrites.includes(request.name) && toolResultTaintsRun(request.name);
  noteComputerTaskStep(ctx.state.reply, request.name);
  const invoke = async () => {
    if (orgId && (manual || auto))
      return reviewPolicyCall(ctx, request, observer, orgId, scheduledApproval, manual, batch);
    const native = await gateToolCall(ctx, request, observer);
    if (
      orgId &&
      "result" in native &&
      refusalCode(native.result) === "approval_denied" &&
      currentAccess(ctx.runId) &&
      !request.approvedEffectKey
    )
      return reviewPolicyCall(
        ctx,
        request,
        observer,
        orgId,
        scheduledApproval,
        true,
        batch,
        native,
      );
    return native;
  };
  const gate = calendar
    ? await withCalendarTarget(
        ctx.runId,
        request.executionId,
        request.name,
        digest(request.args),
        calendar.proof,
        invoke,
      )
    : await invoke();
  if ("result" in gate) {
    if (gate.replayed && name === "project_draft_append") return invokeProjectTool(true);
    const ownProfile = name === "update_bot" && !argumentGiven(args.bot_id);
    if (gate.replayed && taints(gate.result) && !ownProfile) {
      await markReadOutsideContent(ctx, gate.result, {
        ownComputer: ownComputerResult(request.name),
        byToolName: true,
      });
    }
    // A held call may still run and a replayed one already did, so neither read nothing.
    return logRefusal(gate.result, request.name);
  }
  // Only a call that ran can have taken in outside content; one refused above, or whose approval
  // was denied, never did. A call that failed partway still counts.
  const runHandler = async () => {
    let result: unknown;
    try {
      result =
        gate.call.name === "project_draft_append"
          ? await gate.call.finish(await invokeProjectTool())
          : await toolHandler(gate.call.name)(ctx, gate.call);
      return result;
    } finally {
      // Editing its own profile returns only what this run wrote; a child's profile is another
      // bot's.
      const ownProfile = name === "update_bot" && !argumentGiven(args.bot_id);
      if (taints(result) && !ownProfile)
        await markReadOutsideContent(ctx, result, {
          ownComputer: ownComputerResult(name),
          byToolName: true,
        });
    }
  };
  if (!gate.call.applied) return runHandler();
  let outcome: "success" | "failure" = "failure";
  try {
    const result = await runHandler();
    if (!isToolError(result)) outcome = "success";
    return result;
  } finally {
    const route = gate.call.connectorCall.route;
    await auditToolCall(ctx, gate.call.name, outcome, {
      effectId: gate.call.applied.effect.id,
      autoApproved: gate.call.bypassApproval,
      ...(route?.connectionId && {
        connectorId: route.connectorId,
        connectionId: route.connectionId,
      }),
    });
  }
}

export function isToolError(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  if ("error" in result) return true;
  return isTerminatingReplyResult(result);
}
