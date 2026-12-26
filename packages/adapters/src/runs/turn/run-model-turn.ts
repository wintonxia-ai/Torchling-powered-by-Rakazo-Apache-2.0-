import type { AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { historyCompactJob } from "@rakazo/adapter-kit";
import { modelRoleConnectionId } from "@rakazo/contracts";
import { BACKGROUND_HELPER_TRIGGER, isAppConnectionFollowUp, redactSecrets } from "@rakazo/core";
import { companyWorkspaceOrg, isDatabaseUnavailable, recordUsage } from "@rakazo/db";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import { getLogger } from "@rakazo/logging";
import { noteToolLookup } from "../../credential-providers/external-login-use.js";
import { loadBotMessageContext, messageBot } from "../../messaging/bot-messages.js";
import { forwardOwnerLetter } from "../../messaging/owner-leader-letter.js";
import { runTorchlingTurn } from "../../models/torchling-router/route.js";
import { isStrategicInitiativeRun } from "../../routines/strategic-initiative.js";
import { personSpeaker } from "../../runtime/context/history-speakers.js";
import { hasThreadPressure } from "../../runtime/context/thread-pressure.js";
import { currentAccess } from "../../stage-a/access/dispatch-guard.js";
import { platformFloor } from "../../stage-a/access/position.prompt.js";
import { paidTurn } from "../../stage-a/composition/paid-tools.js";
import { renderPersonaIdentity } from "../../stage-a/composition/persona-prompt.js";
import { personalTurn } from "../../stage-a/composition/personal-tools.js";
import {
  compileRuntimeHarness,
  resolveRuntimeDefaults,
  virtualMode,
} from "../../stage-a/composition/runtime-defaults.js";
import { usageWriter } from "../../stage-a/composition/usage-evidence.js";
import { backgroundHelpersAllowed } from "../../tasks/background-helpers.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { usesTorchlingSkillCatalog } from "../../tools/builtin-skills.prompt.js";
import { promptVersion } from "../assembly/prompt-version.js";
import type { AssembledTurn } from "../assembly/run-assembly.js";
import { isRunTainted } from "../assembly/run-context.js";
import {
  botEmailInstruction,
  currentTurnDataPrompt,
  runIdentityInstruction,
  userTurnInstructions,
} from "../assembly/run-instructions.prompt.js";
import {
  GROUP_UNADDRESSED_REPLY_GUIDANCE,
  runReplyGuidance,
} from "../assembly/run-replies.prompt.js";
import { isNoResponseReply, isPlaceholderText } from "../assembly/silent-reply.js";
import type { RunExecutorServices, RunHold } from "../lifecycle/run-attempt.js";
import { completeRun } from "../lifecycle/run-complete.js";
import { failRun, handoffEndedTurn, requeueRunAfterDatabaseOutage } from "../lifecycle/run-fail.js";
import { searchRunTools } from "../tools/run-tool-search.js";
import {
  followUpsOffered,
  greetingAuthorization,
  isGreetingToolDenial,
  offeredFleetTools,
  textOnlyGreeting,
} from "../tools/run-tool-selection.js";
import { applyTool } from "../tools/run-tools.js";
import { consumeRunEvents, turnOperationKind } from "./run-turn.js";
import { claimRunSteering } from "./run-turn-images.js";
import { appendToolCompletionAudit, toolCompletionOutcome } from "./tool-completion-audit.js";
import { toolResultFingerprint } from "./tool-loop.js";
import { keepToolStepResult } from "./tool-step-calls.js";

export async function privateTurnIdentity(...args: Parameters<typeof privateTurnProfile>) {
  return (await privateTurnProfile(...args)).text;
}
function genericProfile() {
  const style = renderPersonaIdentity({
    mode: virtualMode().dims,
    modeName: "通用协助",
    compact: true,
    separatePlatform: true,
  }).text;
  return {
    includesInstructions: false,
    text: compileRuntimeHarness({
      target: "native",
      l0: platformFloor,
      d1: "",
      six: null,
      style,
      compactStyle: style,
      skills: [],
      basis: [],
    }).prefix,
  };
}
async function privateTurnProfile(
  prisma: RunHold["deps"]["prisma"],
  orgId: string,
  run: Pick<RunHold["run"], "spaceId" | "userId" | "botId" | "threadId">,
  prompt?: string,
) {
  const { spaceId, userId, botId, threadId } = run;
  return prisma.$transaction(async (tx) => {
    const [tenant] = await tx.$queryRaw<
      { installed: boolean }[]
    >`SELECT set_config('app.org_id',${orgId},true),
 to_regclass('torchling_governance.a_bot_mode') IS NOT NULL AS installed
 WHERE current_setting('app.space_id',true)=${spaceId} AND current_setting('app.user_id',true)=${userId}
 AND current_setting('app.rls_bypass',true)='off'`;
    if (!tenant) throw Error("无权在此空间执行");
    if (!tenant.installed) return genericProfile();
    const query = async (sql: string, args: unknown[] = []) => {
      const rows = await tx.$queryRawUnsafe<unknown[]>(sql, ...args);
      return { rows, rowCount: rows.length };
    };
    const db = { query: query as EvolutionDB["query"] };
    const scope = { orgId, userId, spaceId, botId, threadId, channel: "native" as const };
    return {
      text: (
        await resolveRuntimeDefaults(scope, {
          db,
          dynamic: prompt
            ? {
                task: { goal: "", procedure: "", constraints: [], evidence: [] },
                untrusted: [],
                history: [],
                latest: [{ source: "conversation", trust: "untrusted", body: prompt }],
              }
            : undefined,
        })
      ).prefix,
      includesInstructions: true,
    };
  });
}
// Hold the entire greeting until the runtime, outbound validation and usage
// recording have finished. Only completeRun may publish, under the run's fence.
export async function* createdGreeting(
  request: AgentRunRequest,
  signal: AbortSignal,
  invoke: (input: AgentRunRequest, signal: AbortSignal) => AsyncIterable<AgentRuntimeEvent>,
  authorize: (input: AgentRunRequest) => Promise<void>,
  guarded: boolean,
): AsyncGenerator<AgentRuntimeEvent> {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const input = textOnlyGreeting(request);
    input.instructions = [genericProfile().text, input.instructions].join("\n");
    const controller = new AbortController();
    let denied = false;
    let text = "";
    let complete = false;
    if (!guarded) {
      const observe = input.onProviderDispatch;
      input.onProviderDispatch = async (event) => {
        await observe?.(event);
        if (
          event.phase === "sdk_result" &&
          (event.toolNames?.length || event.finishReason === "toolUse")
        ) {
          denied = true;
          controller.abort();
        }
      };
    }
    try {
      for await (const event of invoke(input, AbortSignal.any([signal, controller.signal]))) {
        signal.throwIfAborted();
        if (event.type === "usage" || event.type === "thinking") yield event;
        else if (event.type === "text") text += event.text;
        else if (event.type === "done") {
          text = event.text ?? text;
          complete = true;
        } else if (event.type === "yielded") {
          event.answer(false);
          throw Error("开场已中断");
        } else if (event.type !== "progress") {
          denied = true;
          controller.abort();
          break;
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (
        isDatabaseUnavailable(error) ||
        (!denied && error instanceof Error && error.name === "AbortError")
      )
        throw error;
      const rejected = isGreetingToolDenial(error);
      if (!rejected && !denied && !attempt) throw error;
      denied ||= rejected;
      complete = false;
    }
    signal.throwIfAborted();
    if (denied)
      getLogger().warn("created.tool-denied", { runId: request.runId, attempt: attempt + 1 });
    const usable =
      !denied &&
      complete &&
      text.trim() &&
      !isPlaceholderText(text) &&
      !isNoResponseReply(text, []);
    await authorize(input);
    signal.throwIfAborted();
    if (usable || attempt) {
      yield { type: "done", text: usable ? text.trim() : "你好，我能帮你做什么？" };
      return;
    }
  }
}

export async function runModelTurn(
  services: RunExecutorServices,
  hold: RunHold,
  turn: AssembledTurn,
) {
  const { deps, runId, workerId, fence } = hold;
  const { checkpointLoadError } = turn.saved;
  const { context } = turn.connected;
  const { resolved } = turn.model;
  const { activeModel } = turn.fallbacks;
  const { ctx } = turn;
  const { state } = turn.ctx;
  // Shutdown must not finalize the attempt. The finally block queues the run
  // when this worker still owns it.
  const interruptedByShutdown = async () => {
    if (!deps.shutdownSignal?.aborted) return false;
    if (!ctx.state.terminalCheckpointComplete) {
      await ctx.computer.checkpoint.flush().catch(() => undefined);
    }
    return true;
  };
  try {
    if (checkpointLoadError) throw checkpointLoadError;
    // Recorded only once setup is done, so a setup failure is not charged to the prompt.
    // A label for comparing releases: failing to record it never fails the run.
    await Promise.resolve()
      .then(() =>
        deps.prisma.run.updateMany({
          where: { id: runId, status: "running", leaseOwner: workerId, leaseFence: fence },
          data: { promptVersion: promptVersion() },
        }),
      )
      .catch((error: unknown) => getLogger().warn("run.prompt_version_failed", { error }));
    const access = currentAccess(runId);
    const orgId = !access && companyWorkspaceOrg();
    const personaIdentity =
      orgId && usesTorchlingSkillCatalog
        ? await privateTurnProfile(deps.prisma, orgId, hold.run, turn.records.task.prompt)
        : access
          ? undefined
          : genericProfile();
    const request = modelTurnRequest(services, hold, turn, personaIdentity);
    const runtimeContext = {
      ...context,
      signal: AbortSignal.any([context.signal, ctx.runtimeAbortController.signal]),
    };
    const { run } = hold;
    // An automatic task has no source message. It still needs its own authorization and hold.
    const peerMessage =
      orgId && run.trigger === "bot_message"
        ? await loadBotMessageContext(deps.prisma, run.sourceMessageId)
        : undefined;
    const invoke = (input: AgentRunRequest, signal: AbortSignal) =>
      orgId
        ? runTorchlingTurn(
            deps,
            {
              ...run,
              paidTurn: paidTurn(ctx, input),
              personalTurn: turn.tools.workOrderBound
                ? undefined
                : personalTurn(
                    ctx,
                    turn.capabilities.userComputer === "paired",
                    !!turn.computer.currentTurnFiles?.length ||
                      !!turn.turnContext.currentTurnImages?.length ||
                      !!turn.turnContext.turnBlocks?.some((b) => b.kind === "file"),
                  ),
              cleanOwnerTurn: async () =>
                ctx.source.ownerStartedRun &&
                !run.delegatedFromRunId &&
                !ctx.thread.helperBotId &&
                ctx.bot.parentBotId === null &&
                ctx.bot.spawnKey === null &&
                !ctx.source.replaysOutsideContent &&
                !(await isRunTainted(ctx)),
              peerMessage,
              forwardLetter: (letter) => forwardOwnerLetter(deps, orgId, run, letter),
              consult: (target, question) =>
                messageBot(deps, run, turn.records.bot, {
                  bot_id: target,
                  message: question,
                  intent: "question",
                  deliveryKey: `router-consult/${run.id}`,
                }),
              dispatchTool:
                run.trigger === "created"
                  ? undefined
                  : (name, args, id) => applyTool(ctx, name, args, id),
              directModel: turn.records.main?.manualChatSelection,
              allowHandoff:
                run.trigger === "user" &&
                !!run.sourceMessageId &&
                !turn.records.conversationThread.groupId &&
                !turn.records.conversationThread.externalConversationId,
              messageRef: run.sourceMessageId ?? run.taskId,
            },
            input,
            run.trigger === "created" ? input.prompt : turn.records.task.prompt,
            { ...runtimeContext, signal },
          )
        : deps.runtime.run(input, { ...runtimeContext, signal });
    const runtimeEvents =
      run.trigger === "created"
        ? createdGreeting(
            request,
            runtimeContext.signal,
            invoke,
            async (input) => {
              if (
                !ctx.state.lease.valid ||
                ctx.state.approval.pausePending ||
                deps.shutdownSignal?.aborted
              )
                throw Error("开场已停止");
              if (orgId && !(await greetingAuthorization.get(input)?.()))
                throw Error("开场授权已失效");
              if (access) {
                const decision = await access.ports.verifyOutbound(
                  access.initial.ctx,
                  access.initial.step,
                  runtimeContext.signal,
                );
                if (
                  !("allowed" in decision) ||
                  !decision.allowed ||
                  !(Date.parse(decision.validUntil) > Date.now())
                )
                  throw Error("开场授权已失效");
              }
              const { spaceId, botId, userId, threadId } = run;
              const live = await deps.prisma.run.findFirst({
                where: {
                  id: runId,
                  spaceId,
                  botId,
                  userId,
                  threadId,
                  trigger: "created",
                  status: "running",
                  leaseOwner: workerId,
                  leaseFence: fence,
                  bot: { userId, spaceId, archivedAt: null },
                  space: {
                    pausedAt: null,
                    deletingAt: null,
                    memberships: { some: { userId, member: { user: { deactivatedAt: null } } } },
                  },
                  thread: { botId, spaceId, userId, messages: { none: { runId, role: "bot" } } },
                },
                select: { id: true },
              });
              if (!live) throw Error("开场已结束或授权已变更");
            },
            !!orgId || !!access,
          )
        : invoke(request, runtimeContext.signal);
    if (await consumeRunEvents(ctx, runtimeEvents, request.model.billing === "organization"))
      return;
    if (await interruptedByShutdown()) return;
    await completeRun(ctx);
    // Retrieval does not enqueue legacy message-count work. Keep the completed
    // answer authoritative even if a competing edit invalidates this snapshot.
    if (orgId && services.contextStrategy === "retrieval" && run.trigger === "user") {
      await hasThreadPressure(deps.prisma, run, ctx.thread, request.model)
        .then(async (needed) => {
          if (needed)
            await deps.jobs.enqueue(
              historyCompactJob(ctx.thread.id, run.userId, {
                runId: run.id,
                generation: ctx.thread.historyCompactionGeneration,
              }),
            );
        })
        .catch(() => {
          getLogger().warn("Unable to enqueue thread compaction");
        });
    }
  } catch (turnError) {
    if (await interruptedByShutdown()) return;
    let caughtError = turnError;
    if (handoffEndedTurn(state, caughtError)) {
      try {
        await completeRun(ctx);
        return;
      } catch (completionError) {
        caughtError = completionError;
      }
    }
    if (isDatabaseUnavailable(caughtError)) {
      await requeueRunAfterDatabaseOutage(ctx);
      return;
    }
    await failRun(ctx, caughtError, {
      ownCredential: resolved.ownCredential,
      active: activeModel,
    });
  }
}

function modelTurnRequest(
  services: RunExecutorServices,
  hold: RunHold,
  turn: AssembledTurn,
  personaIdentity?: Awaited<ReturnType<typeof privateTurnProfile>>,
): AgentRunRequest {
  const { contextStrategy, resolveConnectedModel } = services;
  const { deps, run, runId, workerId, fence, secrets: runSecrets } = hold;
  const { takeoverResume } = hold.takeover;
  const { checkpointModelResolver } = turn.saved;
  const { agentEnvironmentInstruction, bot, thread } = turn.records;
  const { context } = turn.connected;
  const { people, speakers } = turn.thread;
  const {
    allowSilentEmptyRun,
    currentRunRequiresImageInput,
    currentTurnImages,
    currentTurnMessage,
    emptyResponseText,
    groupReplyOptional,
    memoryContext,
    scratchpadContext,
    ticketContext,
    turnBlocks,
  } = turn.turnContext;
  const { scripted } = turn.model;
  const { currentTurnFiles, pendingTurnFiles } = turn.computer;
  const {
    botEmail,
    computerModel,
    disabledBuiltinTools,
    emailInbox,
    groupContext,
    mainRunModel,
    messagingContext,
    ownerStartedRun,
    pageBrowserAllowed,
    replyMode,
    sourceMessage,
    userComputer,
  } = turn.capabilities;
  const { strategicBuiltins, taskCatalogInstruction, tools, unavailableToolReasons } = turn.tools;
  const { computerInstruction, workspaceInstruction } = turn.computerInstructions;
  const {
    agentSkillsLine,
    botDirectory,
    hasHistoricalContext,
    pluginLine,
    prompt,
    runtimeHistory,
    resumeHistoryMessageIds,
    resumeAnswerReplyContexts,
    taskPrompt,
    taughtSkillsLine,
    turnCheckpoint,
  } = turn.prompt;
  const {
    activeModel,
    fallbackKey,
    fallbackModelIds,
    fallbackModelKeys,
    fallbackModels,
    verbatimMcpServers,
  } = turn.fallbacks;
  const { ctx } = turn;
  const { script, state } = turn.ctx;
  const { effects } = turn.ctx.state;
  // The scripted runtime interprets the prompt as fixture commands.
  const currentTurnDataInPrompt =
    !scripted && (run.trigger === "user" || run.trigger === "follow_up");
  const redactedMemoryContext = memoryContext
    ? redactSecrets(memoryContext, runSecrets)
    : undefined;
  const redactedScratchpadContext = scratchpadContext
    ? redactSecrets(scratchpadContext, runSecrets)
    : undefined;
  // Keep these snapshots on the live turn. Replayed history comes from stored chat messages.
  const turnData = currentTurnDataInPrompt
    ? currentTurnDataPrompt(redactedMemoryContext, redactedScratchpadContext)
    : undefined;
  const access = currentAccess(runId);
  return {
    botId: bot.id,
    verbatimMcpServers,
    threadId: thread.id,
    runId,
    usageOperationKind: turnOperationKind(run),
    routineId: run.routineId,
    // Runtimes replay the original request because the new prompt only announces the connection.
    sourceMessageId: isAppConnectionFollowUp(run) ? null : run.sourceMessageId,
    onUsage: usageWriter(deps.prisma, async (event) => {
      if (event.accounted) return;
      await recordUsage(
        deps.prisma,
        mainRunModel.billing === "organization" ? { ...event, billing: "organization" } : event,
        {
          spaceId: run.spaceId,
          botId: bot.id,
          userId: run.userId,
          runId,
          parentRunId: runId,
          operationId: runId,
          operationKind: turnOperationKind(run, event.operationKind),
        },
      );
    }),
    prompt: turnData ? `${prompt}\n\n${turnData}` : prompt,
    ...(speakers &&
    (run.trigger === "user" || (run.trigger === "follow_up" && sourceMessage?.role === "user"))
      ? { promptSpeaker: personSpeaker(people, run.userId) }
      : {}),
    // Keep an explicit executor override, but let the runtime select
    // cache-aware context for connections declaring a cache window.
    contextStrategy: deps.contextStrategy,
    recentRoutineHistory: turn.records.historyReach === "recent",
    instructions: userTurnInstructions({
      personaIdentity: personaIdentity?.text,
      workOrderBound: tools.some((t) => t.name === "work_request_decision"),
      botInstructions: [
        runIdentityInstruction(
          personaIdentity?.includesInstructions ? { ...bot, instructions: "" } : bot,
          run.trigger,
        ),
        botEmail
          ? botEmailInstruction(botEmail, {
              // Only the tools this bot has: its owner may turn any of them off.
              read: emailInbox && !disabledBuiltinTools.has("read_email"),
              send: emailInbox && Boolean(deps.email) && !disabledBuiltinTools.has("send_email"),
              delete: emailInbox && !disabledBuiltinTools.has("delete_email"),
            })
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
      groupContext: groupReplyOptional
        ? [groupContext, GROUP_UNADDRESSED_REPLY_GUIDANCE].filter(Boolean).join("\n")
        : groupContext,
      messagingContext,
      redactedMemoryContext,
      redactedScratchpadContext,
      currentTurnDataInPrompt,
      redactedTicketContext: ticketContext ? redactSecrets(ticketContext, runSecrets) : undefined,
      hasHistoricalContext,
      // A background helper is not offered the history tools, so it gets no guidance on them.
      historyRetrievalEnabled:
        contextStrategy !== "current" && tools.some((tool) => tool.name === "search_history"),
      historyMyChats: ctx.source.myChatsAllowed,
      computerInstruction,
      pageBrowserAllowed,
      taskCatalogInstruction,
      workspaceInstruction,
      agentEnvironmentInstruction,
      botDirectory,
      pluginLine,
      agentSkillsLine,
      taughtSkillsLine,
      replyGuidance: runReplyGuidance(run.trigger, replyMode),
      // These runs get a narrow tool set, so guidance names only the tools they have.
      disabledBuiltinTools:
        isStrategicInitiativeRun(run) || run.trigger === BACKGROUND_HELPER_TRIGGER
          ? new Set(
              builtinAgentTools
                .map((tool) => tool.name)
                .filter((name) => !strategicBuiltins.some((tool) => tool.name === name)),
            )
          : disabledBuiltinTools,
      offeredFleetTools: offeredFleetTools(strategicBuiltins),
      followUpsOffered: followUpsOffered(strategicBuiltins, ownerStartedRun, run.trigger),
      backgroundHelpersAllowed: backgroundHelpersAllowed({
        trigger: run.trigger,
      }),
      userComputer,
    })
      .filter((instruction): instruction is string => Boolean(instruction))
      .join("\n\n"),
    history: access
      ? runtimeHistory?.filter((m) => !JSON.stringify(m).includes("本轮岗位核对"))
      : runtimeHistory,
    currentTurnImages,
    currentRunRequiresImageInput,
    currentTurnImageFileFallback: Boolean(
      currentTurnImages?.length &&
        currentTurnFiles.length &&
        !turnBlocks?.some((block) => block.kind === "image" && block.imageHandling === "confirm"),
    ),
    tools: access?.initial.ctx.scope.channel === "supervision" ? [] : tools,
    unavailableToolReasons,
    // The live array: secrets learned later in the run redact too.
    secrets: runSecrets,
    model: mainRunModel,
    computerModel,
    fallbackModels: fallbackModels.map((choice) => ({
      provider: choice.provider,
      id: choice.modelId,
      connectionId: modelRoleConnectionId(choice),
    })),
    resolveFallbackModel:
      checkpointModelResolver || fallbackModelKeys.size
        ? async (provider, modelId, connectionId) => {
            if (checkpointModelResolver?.has(provider, modelId, connectionId))
              return checkpointModelResolver(provider, modelId, connectionId);
            const key = fallbackKey(provider, modelId, connectionId);
            if (!fallbackModelKeys.has(key)) throw new Error("Backup model is not selected");
            return resolveConnectedModel(
              { userId: run.userId, spaceId: run.spaceId },
              provider,
              modelId,
              (values) => runSecrets.push(...values),
              true,
              fallbackModels.find(
                (candidate) =>
                  fallbackKey(
                    candidate.provider,
                    candidate.modelId,
                    modelRoleConnectionId(candidate),
                  ) === key,
              )?.thinkingLevel ?? null,
              connectionId,
            );
          }
        : undefined,
    onModelChange: async (provider, modelId, computerMode) => {
      const roleModel =
        [mainRunModel, computerModel].some(
          (model) => model?.provider === provider && model.id === modelId,
        ) || checkpointModelResolver?.hasModel(provider, modelId);
      if (!roleModel && !fallbackModelIds.has(fallbackKey(provider, modelId))) {
        throw new Error("Model is not selected");
      }
      // The run's model is what retries and pins rerun; computer mode is a detour from it.
      if (!computerMode) {
        const updated = await deps.prisma.run.updateMany({
          where: {
            id: runId,
            status: "running",
            leaseOwner: workerId,
            leaseFence: fence,
          },
          data: { modelProvider: provider, modelId },
        });
        if (updated.count !== 1) {
          throw new Error("Run lease was lost before the backup model could be used");
        }
      }
      activeModel["model.provider"] = provider;
      activeModel["model.id"] = modelId;
    },
    resumeFromCheckpoint: takeoverResume?.checkpoint,
    turnCheckpoint,
    yieldSignal: deps.stoppingSignal,
    onCheckpoint: async (capture, executionId) => {
      effects.pendingTurnCheckpoints.set(executionId, capture);
    },
    resumeToolResult: {
      historyMessageIds: resumeHistoryMessageIds,
      content: [{ type: "text", text: takeoverResume?.promptNote ?? taskPrompt }],
    },
    script,
    allowSilentEmpty: allowSilentEmptyRun,
    emptyResponseText,
    executeTool:
      access?.initial.ctx.scope.channel === "supervision" || scripted
        ? undefined
        : (name, args, executionId, route, observer) =>
            applyTool(ctx, name, args, executionId, route, observer),
    searchTools:
      access?.initial.ctx.scope.channel === "supervision" || scripted
        ? undefined
        : (request) => searchRunTools(ctx, request),
    resolveModel: scripted
      ? undefined
      : (provider, modelId) =>
          resolveConnectedModel(run, provider, modelId, (values) => runSecrets.push(...values)),
    onTranscript: (transcript) => {
      state.reply.transcript = transcript;
    },
    onToolCompleted: (completion) => {
      if (effects.restoredPending?.executionId === completion.executionId)
        effects.restoredPending = undefined;
      if (!completion.paused) effects.pendingTurnCheckpoints.delete(completion.executionId);
      const outcome = toolCompletionOutcome(completion);
      if (outcome) state.reply.toolOutcomes.set(completion.executionId, outcome);
      keepToolStepResult(state.reply, completion, runSecrets);
      noteToolLookup(ctx, completion);
      const audited = appendToolCompletionAudit(
        deps,
        {
          spaceId: run.spaceId,
          threadId: thread.id,
          botId: bot.id,
          runId,
        },
        completion,
        runSecrets,
      );
      state.toolResults.set(
        completion.executionId,
        toolResultFingerprint(completion.result, completion.error),
      );
      return audited;
    },
    claimSteering: (seenIds) =>
      claimRunSteering(
        deps,
        {
          threadId: thread.id,
          botId: bot.id,
          runId,
          leaseOwner: workerId,
          leaseFence: fence,
        },
        seenIds,
        context,
        pendingTurnFiles,
        {
          messageId: currentTurnMessage?.id,
          hasImages: Boolean(currentTurnImages?.length),
          resumeAnswerReplyContexts,
        },
      ),
  };
}
