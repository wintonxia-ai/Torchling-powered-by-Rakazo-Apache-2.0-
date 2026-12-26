import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { JsonValue, Message } from "@earendil-works/pi-ai";
import { validateToolArguments } from "@earendil-works/pi-ai";
import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  AgentSteeringMessage,
  AgentUsage,
  ModelCallObserver,
} from "@rakazo/adapter-kit";
import { ModelAccountError, ModelOutputError, TransientModelError } from "@rakazo/adapter-kit";
import {
  MISSING_TOOL_FINAL_RESPONSE_ERROR,
  MODEL_OUTPUT_CUT_ERROR,
  modelFallbackFailure,
} from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import {
  isInternalTermination,
  isTerminatingReplyResult,
  isToolPauseResult,
  terminatingReplyText,
  uncertainEffectResult,
} from "../../approvals/approval-effect.js";
import { midTaskMessageFromPrompt } from "../../runs/assembly/run-replies.prompt.js";
import { runToolCallIds } from "../../runs/turn/tool-call-ids.js";
import type { ComputerModeCheckpoint } from "../../runs/turn/turn-checkpoint.js";
import {
  restoreTurnCheckpoint,
  unresolvedTurnCheckpointCalls,
  withoutSavedMeetingResult,
} from "../../runs/turn/turn-checkpoint.js";
import { currentAccess, restoreAuthorizedTail } from "../../stage-a/access/dispatch-guard.js";
import { recordReplayAnswer, recordReplayPause } from "../../stage-a/composition/usage-evidence.js";
import { neutralizeSpeakerLabels } from "../context/history-speakers.js";
import type { RuntimeContextDecision } from "../context/runtime-context.js";
import { attachRejectedRequests, rejectedRequestsOf } from "../provider-request-shape.js";
import { fallbackSystemPrompt } from "../runtime.prompt.js";
import { withModelServerCheck } from "./models/pi-model-server-check.js";
import { ANSWERED_ON_RESUME } from "./pi-runtime-checkpoint.js";
import {
  assistantText,
  messageHasToolCall,
  modelFailure,
  providerFailureText,
  sanitizeError,
  sanitizeProviderError,
} from "./pi-runtime-errors.js";
import {
  isHistoryReply,
  speakerText,
  toHistory,
  toPiImages,
  withoutSteeringMessages,
} from "./pi-runtime-history.js";
import type { RuntimeModelTarget } from "./pi-runtime-models.js";
import {
  cardOutputCeiling,
  modelForCompletion,
  modelTargetKey,
  resolveRuntimeModel,
  sameModelTarget,
  thinkingLevelFor,
} from "./pi-runtime-models.js";
import { captureTurnTranscript } from "./pi-runtime-transcript.js";
import type { PiSessionHandle, PiSessionRecorder } from "./pi-session.js";
import { PiJsonlSessionRecorder } from "./pi-session.js";
import type { StageAPiHooks } from "./stage-a-bridge/hooks.js";
import { resumedSystemPrompt } from "./stage-a-bridge/hooks.js";
import { preparePiTurn } from "./stage-a-bridge/pi-turn.js";
import { computerTarget, restoreComputerModels } from "./tools/pi-runtime-computer-mode.js";
import type { ToolCallBudget, ToolHost } from "./tools/pi-runtime-tools.js";
import {
  agentToolDefinitions,
  createQueue,
  maxToolCallsPerTurn,
  releaseToolCallBudget,
  toAgentTools,
  toolCallBudgetExceededMessage,
  toolCallBudgetFor,
} from "./tools/pi-runtime-tools.js";
import { withPiTelemetry } from "./usage/pi-telemetry.js";

const running = new Map<string, { controller: AbortController; work: Promise<void> }>();

// Shown as a failed-run error, not an assistant message. Asking the user to
// continue stores that sentence as the reply, and the next "continue" runs
// tools and misses a final answer again.
export { MISSING_TOOL_FINAL_RESPONSE_ERROR } from "@rakazo/core";

export interface PiAgentRuntimeOptions {
  stageA?: StageAPiHooks;
  /** Directory where Pi JSONL sessions are written. Omit to disable recording. */
  sessionRoot?: string;
  /** Explicit transport for tests and synthetic wire diagnostics. */
  modelFetch?: typeof globalThis.fetch;
  modelCallObserver?: ModelCallObserver;
  /** Sanitized per-call selection telemetry; never includes prompt or credentials. */
  onContextDecision?: (
    decision: RuntimeContextDecision & {
      runId: string;
      agentId?: string;
      usage: AgentUsage;
    },
  ) => void;
}

export class PiAgentRuntime implements AgentRuntime {
  private readonly stageA?: StageAPiHooks;
  private readonly sessionRecorder?: PiSessionRecorder;
  private readonly modelFetch?: typeof globalThis.fetch;
  private readonly modelCallObserver?: ModelCallObserver;
  private readonly onContextDecision?: PiAgentRuntimeOptions["onContextDecision"];

  constructor(options: PiAgentRuntimeOptions = {}) {
    // A mistyped cap fails when the worker or API starts, not on the first tool call.
    maxToolCallsPerTurn();
    this.stageA = options.stageA;
    this.modelFetch = options.modelFetch;
    this.modelCallObserver = options.modelCallObserver;
    this.onContextDecision = options.onContextDecision;
    this.sessionRecorder = options.sessionRoot
      ? new PiJsonlSessionRecorder(options.sessionRoot)
      : undefined;
  }

  /** Clone this runtime without Stage-A outer-turn hooks or session recording (for read-only sub-calls like vision bridge). */
  withoutStageA(): PiAgentRuntime {
    if (!this.stageA && !this.sessionRecorder) return this;
    return new PiAgentRuntime({
      modelFetch: this.modelFetch,
      modelCallObserver: this.modelCallObserver,
    });
  }

  describe() {
    return {
      id: "pi",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        streaming: true,
        compaction: true,
        tools: true,
        scripted: false,
      },
    };
  }

  async abort(runId: string): Promise<void> {
    const active = running.get(runId);
    active?.controller.abort();
    await active?.work;
  }

  run(
    request: AgentRunRequest,
    context?: Partial<AdapterContext>,
  ): AsyncIterableIterator<AgentRuntimeEvent> {
    const controller = new AbortController();
    const events = this.runEvents(request, controller, context);
    return {
      [Symbol.asyncIterator]() {
        return this;
      },
      next: () => events.next(),
      return: () => {
        // An async generator queues return() behind a pending next(). Abort
        // immediately so a quiet model request can settle that pending read.
        controller.abort();
        return events.return();
      },
      throw: (error) => {
        controller.abort();
        return events.throw(error);
      },
    };
  }

  private async *runEvents(
    request: AgentRunRequest,
    controller: AbortController,
    context?: Partial<AdapterContext>,
  ): AsyncGenerator<AgentRuntimeEvent, void> {
    const signal = context?.signal
      ? AbortSignal.any([controller.signal, context.signal])
      : controller.signal;
    const queue = createQueue();
    let thinking = false;
    const setThinking = (active: boolean) => {
      const next = active && !signal.aborted;
      if (thinking === next) return;
      thinking = next;
      queue.push({ type: "thinking", active: next });
    };
    const stopThinking = () => setThinking(false);
    signal.addEventListener("abort", stopThinking, { once: true });

    const work = withPiTelemetry(request, async (span) => {
      let trackedBudget: ToolCallBudget | undefined;
      let yielded = false;

      // Ends the turn only once the run's executor has saved it and handed the run back.
      const handBack = (checkpoint: string) =>
        new Promise<boolean>((resolve) => {
          if (signal.aborted) return resolve(false);
          const stop = () => resolve(false);
          signal.addEventListener("abort", stop, { once: true });
          queue.push({
            type: "yielded",
            checkpoint,
            answer: (handedBack) => {
              signal.removeEventListener("abort", stop);
              resolve(handedBack);
            },
          });
        });
      let resumeHost: ToolHost | undefined;
      try {
        const saved = request.turnCheckpoint
          ? restoreTurnCheckpoint(request.turnCheckpoint, request.model)
          : undefined;
        const savedMode = saved?.computerMode;
        // An executor that resolved the pinned models already passes them in.
        if (savedMode && !request.computerModel) {
          const pinned = await restoreComputerModels(request, savedMode);
          request = { ...request, model: pinned.main, computerModel: pinned.computer };
        }
        const selectedModel = resolveRuntimeModel(request.model);
        if (!selectedModel.model) {
          queue.push({
            type: "text",
            text: `Unknown model ${selectedModel.provider}/${selectedModel.modelId}`,
          });
          queue.push({ type: "done" });
          return;
        }
        const { models, model, apiKey } = selectedModel;
        const toolDefs = request.tools;
        const completionModel = modelForCompletion(model, request.model.maxTokens);
        trackedBudget = toolCallBudgetFor(
          request.runId,
          typeof saved?.toolCallCount === "number" ? saved.toolCallCount : 0,
        );
        const initialModelTarget: RuntimeModelTarget = {
          config: request.model,
          models,
          model: completionModel,
          cardMaxTokens: cardOutputCeiling(model),
          apiKey,
          credentials: selectedModel.credentials,
        };
        const computer = request.computerModel ? computerTarget(request.computerModel) : undefined;
        const modeState: { mode: ComputerModeCheckpoint["mode"] } = {
          mode: savedMode?.mode ?? "main",
        };
        const host: ToolHost = {
          queue,
          context,
          modelFetch: this.modelFetch,
          onContextDecision: this.onContextDecision,
          modelCallObserver: this.modelCallObserver,
          request,
          activeModel: modeState.mode === "computer" ? computer! : initialModelTarget,
          computerModeAllowed: computer ? () => modeState.mode === "computer" : undefined,
          models,
          model: completionModel,
          apiKey,
          toolCallBudget: trackedBudget,
          toolCallSeq: { value: 0 },
          providerToolCallIds: new Map(),
          abortTurn: () => undefined,
          signal,
          pausePending: false,
          pendingShells: [],
          modelResponses: 0,
        };
        resumeHost = host;
        // Stage A checks the exact tool list even on turns without paid tools.
        const exact = !!this.stageA?.beforeOutbound;
        const allTools = toAgentTools(toolDefs, host, exact);
        const toolsByAgentName = agentToolDefinitions(toolDefs, exact);
        // Replayed calls to tools the model no longer has say so in their results.
        const offeredToolNames = new Set(allTools.map((tool) => tool.name));
        // Tools the run can call but does not list are reached through use_tool, and replay so.
        const deferredToolNames = new Set(
          [...toolsByAgentName.keys()].filter((name) => !offeredToolNames.has(name)),
        );
        const seenSteeringIds: string[] = [];
        const initialSteering = request.claimSteering ? await request.claimSteering([]) : [];
        const hasCurrentImages = Boolean(
          request.currentRunRequiresImageInput ||
            (request.currentTurnImages?.length && !request.currentTurnImageFileFallback) ||
            initialSteering.some((item) => item.images?.length && !item.imageFileFallback),
        );
        seenSteeringIds.push(...initialSteering.map((item) => item.id));
        // The history messages this turn's transcript stands for: its prompt and its steering.
        // A steering continuation's source is also one of its steering messages.
        const turnMessageIds = new Set([
          ...(request.sourceMessageId ? [request.sourceMessageId] : []),
          ...initialSteering.map((item) => item.messageId),
        ]);
        // A computer-mode checkpoint was written by the computer model; keep its thinking.
        const restored = request.turnCheckpoint
          ? restoreTurnCheckpoint(
              request.turnCheckpoint,
              modeState.mode === "computer" && computer ? computer.model : model,
            )
          : undefined;
        if (restored?.foundConnectorTools)
          host.foundConnectorTools = new Map(restored.foundConnectorTools);
        // The current fitted step owns the history and live prompt (including
        // time and approval context). Only its verified tool tail survives a pause.
        const tail =
          restored && this.stageA?.refreshSession && this.stageA.beforeOutbound
            ? restoreAuthorizedTail(request.runId, restored)
            : undefined;
        const history = tail
          ? [
              ...toHistory(
                request.history,
                undefined,
                request.sourceMessageId,
                offeredToolNames,
                deferredToolNames,
              ),
              { role: "user" as const, content: request.prompt, timestamp: Date.now() },
              ...tail,
            ]
          : ((restored && this.stageA?.refreshSession
              ? restored.messages.filter((message) => message.role !== "system")
              : restored?.messages) ??
            toHistory(
              withoutSteeringMessages(request.history, initialSteering),
              // A guarded turn already removed its source by identity before fitting the window.
              this.stageA?.beforeOutbound ? undefined : request.prompt,
              request.sourceMessageId,
              offeredToolNames,
              deferredToolNames,
            ));
        const representedHistoryIds = new Set(
          restored
            ? (restored.historyMessageIds ??
                history.flatMap((message) => {
                  const id = (message as Message & { rakazoMessageId?: string }).rakazoMessageId;
                  return id ? [id] : [];
                }))
            : [
                ...request.history.flatMap((message) => (message.id ? [message.id] : [])),
                ...(request.sourceMessageId ? [request.sourceMessageId] : []),
                ...initialSteering.map((item) => item.messageId),
              ],
        );
        // In a group the person's mid-run messages carry the same label as their history and
        // prompt; the raw text stays what ids and content are matched on.
        const steeringText = (item: AgentSteeringMessage) =>
          !request.promptSpeaker
            ? item.text
            : item.origin === "user"
              ? speakerText(request.promptSpeaker, item.text)
              : neutralizeSpeakerLabels(item.text);
        const promptWithSteering = (
          text: (item: AgentSteeringMessage) => string,
          prompt = request.prompt,
        ) =>
          initialSteering.length
            ? `${prompt}\n\nAdditional user context:\n${initialSteering.map(text).join("\n")}`
            : prompt;
        const initialPrompt = promptWithSteering((item) => item.text);
        const systemPrompt =
          (restored && this.stageA?.refreshSession
            ? resumedSystemPrompt(
                this.stageA,
                request.runId,
                request.instructions ?? "",
                restored.systemPrompt,
                signal,
              )
            : restored?.systemPrompt) ??
          (request.instructions ||
            fallbackSystemPrompt(toolDefs.some((tool) => tool.name === "computer_observe")));
        const thinkingLevel = thinkingLevelFor(model, request.model.thinkingLevel);
        let piSession: PiSessionHandle | undefined;
        // Never write an unscoped transcript. Production requests carry userId;
        // callers without an authenticated context simply skip optional recording.
        if (this.sessionRecorder && context?.userId) {
          try {
            piSession = await this.sessionRecorder.start({
              runId: request.runId,
              threadId: request.threadId,
              botId: request.botId,
              userId: context.userId,
              traceId: context?.traceId,
              // A resumed computer-mode turn starts on the computer model.
              provider: host.activeModel.model.provider,
              model: host.activeModel.model.id,
              thinkingLevel: thinkingLevelFor(
                host.activeModel.model,
                host.activeModel.config.thinkingLevel,
              ),
              systemPrompt,
              initialMessages: history.map(withoutSavedMeetingResult),
            });
          } catch (error) {
            getLogger().warn("Pi session recording could not start", {
              runId: request.runId,
              error,
            });
          }
        }

        const startAgent = preparePiTurn({
          host,
          initialModelTarget,
          computer,
          modeState,
          history,
          allTools,
          toolsByAgentName,
          seenSteeringIds,
          representedHistoryIds,
          turnMessageIds,
          steeringText,
          hasCurrentImages,
          thinkingLevel,
          systemPrompt,
          piSession,
          setThinking,
          stopThinking,
          handBack,
          onYield: () => {
            yielded = true;
          },
          stageA: this.stageA,
        });
        if (computer && savedMode)
          await request.onModelChange?.(
            host.activeModel.config.provider,
            host.activeModel.config.id,
            modeState.mode === "computer",
          );
        const turn = startAgent();
        if (!turn) return;
        const {
          agent,
          toolCallIds,
          onAbort,
          releaseJoin,
          wouldEndEmpty,
          providerFailures,
          rejectedRequests,
        } = turn;

        // No "working…" progress push here: the shell already renders its own
        // placeholder while a run is active, and emitting one here shows two.
        const images = toPiImages([
          ...(request.currentTurnImages ?? []),
          ...initialSteering.flatMap((item) => item.images ?? []),
        ]);
        try {
          if (restored) {
            // Complete unresolved calls before another model choice. The executor
            // still enforces canonical approved arguments, routes and idempotency.
            // A terminating result ends the resumed turn like the live one.
            let replayTerminated = false;
            const unresolved = new Set(unresolvedTurnCheckpointCalls(history as Message[]));
            if (restored.executionMode !== "sequential") {
              for (const message of [...history]) {
                if (message.role !== "assistant") continue;
                for (const call of message.content) {
                  if (
                    call.type !== "toolCall" ||
                    !unresolved.has(call) ||
                    call.id === restored.pendingToolCallId
                  )
                    continue;
                  agent.state.messages.push({
                    role: "toolResult",
                    toolCallId: call.id,
                    toolName: call.name,
                    content: [
                      {
                        type: "text",
                        text: JSON.stringify(uncertainEffectResult(call.name, call.arguments)),
                      },
                    ],
                    isError: true,
                    timestamp: Date.now(),
                  });
                  unresolved.delete(call);
                }
              }
            }
            turn.restoringCalls = true;
            for (const message of [...history]) {
              if (message.role !== "assistant") continue;
              for (const call of message.content) {
                if (call.type !== "toolCall" || !unresolved.has(call)) continue;
                const tool = turn.tools.find((candidate) => candidate.name === call.name);
                if (!tool) throw new Error("Pending checkpoint tool is no longer available");
                const interaction =
                  call.id === restored.pendingToolCallId && ANSWERED_ON_RESUME.has(call.name);
                let result: AgentToolResult<JsonValue | undefined>;
                try {
                  signal.throwIfAborted();
                  const args = validateToolArguments(tool, {
                    ...call,
                    arguments: (tool.prepareArguments?.(call.arguments) ??
                      call.arguments) as typeof call.arguments,
                  });
                  result = interaction
                    ? {
                        ...request.resumeToolResult,
                        content: request.resumeToolResult?.content ?? [
                          { type: "text", text: initialPrompt },
                        ],
                        details: undefined,
                      }
                    : await tool.execute(call.id, args, signal);
                } catch (error) {
                  signal.throwIfAborted();
                  result = {
                    content: [
                      {
                        type: "text",
                        text: sanitizeError(error instanceof Error ? error.message : String(error)),
                      },
                    ],
                    details: {},
                    isError: true,
                  };
                }
                agent.state.messages.push({
                  role: "toolResult",
                  toolCallId: call.id,
                  toolName: call.name,
                  content: result.content,
                  details: result.details,
                  isError: result.isError ?? false,
                  timestamp: Date.now(),
                });
                unresolved.delete(call);
                turn.countTool();
                await piSession?.appendMessage(
                  withoutSavedMeetingResult(agent.state.messages.at(-1)!),
                );
                if (host.pausePending || isTerminatingReplyResult(result)) {
                  if (
                    tail &&
                    restored.executionMode === "sequential" &&
                    call.id !== restored.pendingToolCallId &&
                    host.pausePending &&
                    isInternalTermination(result) &&
                    isToolPauseResult(result) &&
                    !signal.aborted
                  ) {
                    const access = currentAccess(request.runId);
                    if (access) recordReplayPause(access.initial.ctx, request.onUsage);
                  }
                  if (!host.pausePending) {
                    // Replay must not run more calls or another model turn after the
                    // result that already ended this turn; its reply is the final one.
                    turn.terminatedReply = terminatingReplyText(result) ?? turn.terminatedReply;
                    replayTerminated = true;
                  }
                  break;
                }
              }
              if (host.pausePending || replayTerminated) break;
            }
            turn.restoringCalls = false;
            for (const id of request.resumeToolResult?.historyMessageIds ?? [])
              representedHistoryIds.add(id);
            if (!host.pausePending && !replayTerminated) {
              const addedHistory = tail
                ? []
                : withoutSteeringMessages(request.history, initialSteering).filter(
                    (message) => message.id && !representedHistoryIds.has(message.id),
                  );
              const replayed = toHistory(
                addedHistory,
                "",
                undefined,
                offeredToolNames,
                deferredToolNames,
              );
              for (const id of runToolCallIds(replayed as Message[]).used) toolCallIds.used.add(id);
              agent.state.messages.push(...replayed);
              for (const message of addedHistory)
                if (message.id) representedHistoryIds.add(message.id);
              for (const item of initialSteering) {
                // Messages this run took up mid-turn stay its steering until it ends, and the
                // saved turn may already hold them.
                if (representedHistoryIds.has(item.messageId)) continue;
                representedHistoryIds.add(item.messageId);
                const images = toPiImages(item.images);
                agent.state.messages.push({
                  role: "user",
                  content: images.length
                    ? [{ type: "text", text: steeringText(item) }, ...images]
                    : steeringText(item),
                  timestamp: Date.now(),
                });
              }
              // A run cannot continue from an assistant message. What trails here is this
              // bot's own earlier reply, which the restored transcript already carries; a
              // continue from its tool results would extend that old reply.
              for (let last = agent.state.messages.at(-1); isHistoryReply(last); ) {
                agent.state.messages.pop();
                last = agent.state.messages.at(-1);
              }
              turn.toolWorkPendingFinal = true;
              await agent.continue();
            }
          } else {
            // Only the person's messages go under their label; anyone else's is framed by origin.
            await agent.prompt(
              promptWithSteering(
                (item) =>
                  item.origin === "user"
                    ? steeringText(item)
                    : midTaskMessageFromPrompt(steeringText(item), item.origin),
                request.promptSpeaker
                  ? speakerText(request.promptSpeaker, request.prompt)
                  : request.prompt,
              ),
              images?.length ? images : undefined,
            );
          }
        } finally {
          try {
            await agent.waitForIdle();
          } finally {
            signal.removeEventListener("abort", onAbort);
          }
        }
        // A continuation that failed or stopped early still hands over what it wrote.
        releaseJoin();
        if (turn.outboundFailure) throw turn.outboundFailure;
        if (yielded) return;

        // Budget abort stops the agent underneath the model, which leaves
        // errorMessage set. Treat that as a soft stop so the turn still ends
        // with a durable assistant message instead of a failed run.
        const budgetExceeded = host.toolCallBudget.exceeded;
        const terminalMessage = agent.state.messages.at(-1);
        // pi-agent-core records provider failures as an empty assistant message and
        // still resolves the run; state.errorMessage misses length stops and failures
        // that never landed on state.
        const providerFailure =
          !budgetExceeded && terminalMessage ? providerFailureText(terminalMessage) : undefined;
        const error = turn.outputCutFailed
          ? MODEL_OUTPUT_CUT_ERROR
          : agent.state.errorMessage || providerFailure;
        // A turn ended at a terminating tool result leaves the abort's message on the
        // agent; the reply that result carries is the answer, not a failure.
        const endedAtToolResult =
          Boolean(turn.terminatedReply) && !host.pausePending && !signal.aborted;
        if (
          error &&
          !budgetExceeded &&
          !endedAtToolResult &&
          (!host.pausePending || signal.aborted)
        ) {
          let message = sanitizeProviderError(turn.activeStreamTarget.model.provider, error);
          const failedAfterAccepting =
            terminalMessage?.role === "assistant" &&
            providerFailures.get(terminalMessage.content) === true;
          if (
            !signal.aborted &&
            terminalMessage?.role === "assistant" &&
            terminalMessage.stopReason !== "aborted" &&
            turn.fallbackState.primaryFailure &&
            turn.fallbackState.nextIndex >= (request.fallbackModels?.length ?? 0) &&
            turn.fallbackState.backupOutcomes.size > 0 &&
            (request.fallbackModels ?? []).every(
              (choice) =>
                sameModelTarget(choice, request.model) ||
                turn.fallbackState.backupOutcomes.has(modelTargetKey(choice)),
            )
          ) {
            message = modelFallbackFailure(turn.fallbackState.primaryFailure, [
              ...turn.fallbackState.backupOutcomes.values(),
            ]);
          } else if (!failedAfterAccepting) {
            message = await withModelServerCheck(message, turn.activeStreamTarget.config, signal);
          }
          const failure = modelFailure(error, message, {
            provider: turn.activeStreamTarget.config.provider,
            primaryProvider: turn.fallbackState.request.model.provider,
            failedAfterAccepting,
          });
          // Only a rejection nothing explains needs its request's shape to be reproduced.
          throw failure.constructor === Error
            ? attachRejectedRequests(failure, rejectedRequests)
            : failure;
        }
        // Only an assistant message can hold the answer a provider left off the deltas;
        // a trailing tool result is tool output, not the model's reply.
        if (
          !budgetExceeded &&
          terminalMessage?.role === "assistant" &&
          !messageHasToolCall(terminalMessage)
        ) {
          const completedText = assistantText(terminalMessage);
          const terminalText =
            turn.joinDropped && completedText.startsWith(turn.joinDropped)
              ? completedText.slice(turn.joinDropped.length)
              : completedText;
          const sincePendingFinal = turn.streamed.slice(turn.streamedBeforePendingFinal);
          if (terminalText.trim() && !sincePendingFinal.includes(terminalText)) {
            const missing =
              sincePendingFinal && terminalText.startsWith(sincePendingFinal)
                ? terminalText.slice(sincePendingFinal.length)
                : terminalText;
            if (missing) {
              queue.push({ type: "text", text: missing });
              turn.streamed += missing;
              turn.toolWorkPendingFinal = false;
            }
          }
        }
        if (budgetExceeded) {
          const budgetMessage = toolCallBudgetExceededMessage(host.toolCallBudget.limit);
          if (turn.streamed.trim()) {
            const suffix = `\n\n${budgetMessage}`;
            queue.push({ type: "text", text: suffix });
            turn.streamed += suffix;
          } else {
            queue.push({ type: "text", text: budgetMessage });
            turn.streamed = budgetMessage;
          }
        } else if (turn.terminatedReply && !host.pausePending) {
          // The turn ended at a terminating tool result; its reply is the final answer.
          if (turn.streamed.trim()) {
            const suffix = `\n\n${turn.terminatedReply}`;
            queue.push({ type: "text", text: suffix });
            turn.streamed += suffix;
          } else {
            queue.push({ type: "text", text: turn.terminatedReply });
            turn.streamed = turn.terminatedReply;
          }
        } else if (!host.pausePending && turn.toolWorkPendingFinal) {
          if (request.allowSilentEmpty) {
            // Scheduled/FYI runs may finish after tools with no user-visible text.
            turn.streamed = "";
          } else {
            throw new ModelOutputError(MISSING_TOOL_FINAL_RESPONSE_ERROR);
          }
        } else if (!turn.streamed.trim() && !host.pausePending) {
          turn.streamed = "";
          const lastMessage = agent.state.messages.at(-1);
          const fallback = lastMessage?.role === "assistant" ? assistantText(lastMessage) : "";
          if (fallback.trim()) {
            queue.push({ type: "text", text: fallback });
            turn.streamed = fallback;
          } else if (turn.toolWorkPendingFinal && !request.allowSilentEmpty) {
            throw new ModelOutputError(MISSING_TOOL_FINAL_RESPONSE_ERROR);
          } else if (wouldEndEmpty()) {
            turn.streamed = request.emptyResponseText?.trim() || "No response. Try again.";
            queue.push({ type: "text", text: turn.streamed });
          }
        }
        // A turn that started fresh and ended in the model's own reply is kept as it was sent.
        // Only a turn with its person's message in history can stand in for it there.
        if (
          request.onTranscript &&
          request.sourceMessageId &&
          !restored &&
          !budgetExceeded &&
          !turn.terminatedReply
        ) {
          const transcript = host.pausePending
            ? undefined
            : captureTurnTranscript(
                turn.sentContext?.context.messages,
                terminalMessage,
                [...turnMessageIds],
                request.sourceMessageId,
              );
          if (transcript) request.onTranscript(transcript);
        }
        // Only the restored, checked tail and a fresh terminal assistant answer can attest delivery.
        if (
          tail &&
          !host.pausePending &&
          !budgetExceeded &&
          !turn.terminatedReply &&
          !signal.aborted &&
          terminalMessage?.role === "assistant" &&
          terminalMessage.stopReason === "stop" &&
          !messageHasToolCall(terminalMessage) &&
          assistantText(terminalMessage).trim()
        ) {
          const access = currentAccess(request.runId);
          if (access) recordReplayAnswer(access.initial.ctx);
        }
        queue.push(turn.streamed.trim() ? { type: "done", text: turn.streamed } : { type: "done" });
      } catch (error) {
        span?.setStatus({ status: "error" });
        const message = sanitizeError(error instanceof Error ? error.message : String(error));
        queue.fail(
          error instanceof TransientModelError
            ? new TransientModelError(message)
            : error instanceof ModelAccountError
              ? new ModelAccountError(message)
              : error instanceof ModelOutputError
                ? new ModelOutputError(message)
                : attachRejectedRequests(new Error(message), rejectedRequestsOf(error) ?? []),
        );
      } finally {
        stopThinking();
        signal.removeEventListener("abort", stopThinking);
        queue.close();
        if (trackedBudget) {
          const keepForResume =
            (signal.aborted || Boolean(resumeHost?.pausePending) || yielded) &&
            !trackedBudget.exceeded;
          releaseToolCallBudget(request.runId, keepForResume);
        }
      }
    });
    const active = { controller, work };
    running.set(request.runId, active);

    try {
      yield* queue.iterate();
    } finally {
      controller.abort();
      await work;
      if (running.get(request.runId) === active) running.delete(request.runId);
    }
  }
}
