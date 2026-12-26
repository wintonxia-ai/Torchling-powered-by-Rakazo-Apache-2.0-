import { Agent } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Context, Message, Model } from "@earendil-works/pi-ai";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import type { AgentSteeringMessage, AgentUsage } from "@rakazo/adapter-kit";
import { MODEL_IMAGE_INPUT_ERROR } from "@rakazo/core";
import {
  isTerminatingReplyResult,
  terminatingReplyText,
} from "../../../approvals/approval-effect.js";
import { deliverFinishedShells } from "../../../computers/sandbox/shell-command-stream.js";
import { withAutomatedLabels } from "../../../messaging/automated-messages.js";
import { withCloudflareAuth } from "../../../models/endpoints/cloudflare-ai-gateway.js";
import {
  CUT_REPLY_CONTINUATION_PROMPT,
  cutReplyAtLimitPrompt,
  SILENT_ALLOWED_TOOL_CONTINUATION_PROMPT,
  SILENT_TOOL_CONTINUATION_PROMPT,
} from "../../../runs/assembly/continuation.prompt.js";
import {
  midTaskMessageFromPrompt,
  midTaskMessagePrompt,
} from "../../../runs/assembly/run-replies.prompt.js";
import { runToolCallIds, uniqueToolCallIdStream } from "../../../runs/turn/tool-call-ids.js";
import type { ComputerModeCheckpoint } from "../../../runs/turn/turn-checkpoint.js";
import {
  serializeTurnCheckpoint,
  withoutSavedMeetingResult,
} from "../../../runs/turn/turn-checkpoint.js";
import { checkpointTools, currentAccess } from "../../../stage-a/access/dispatch-guard.js";
import { beginDispatch } from "../../../stage-a/composition/usage-evidence.js";
import { createRuntimeContextPolicy } from "../../context/runtime-context.js";
import type { RejectedProviderRequest } from "../../provider-request-shape.js";
import { withoutThinkingFrom } from "../../thinking-signatures.js";
import { estimatePiImageTokens } from "../pi-image-context.js";
import {
  buildTurnCheckpoint,
  isTurnEndingAfterToolBatch,
  serializeCapturedTurnCheckpoint,
  shouldRecordFinishedToolCall,
} from "../pi-runtime-checkpoint.js";
import { assistantText, messageHasToolCall, providerFailureText } from "../pi-runtime-errors.js";
import type { FallbackStreamState } from "../pi-runtime-fallback.js";
import {
  continuationRepeat,
  fallbackAwareModelStream,
  MAX_CONTINUATION_MARKER,
  MAX_CONTINUATION_OVERLAP,
  MAX_SELF_RECOVERIES_PER_RUN,
} from "../pi-runtime-fallback.js";
import { toPiImages, withLeadingUser } from "../pi-runtime-history.js";
import type { RuntimeModelTarget } from "../pi-runtime-models.js";
import { resizeRuntimeTarget, sameModelTarget, thinkingLevelFor } from "../pi-runtime-models.js";
import type { PiSessionHandle } from "../pi-session.js";
import { conversationSessionId, reliableModelStream } from "../stream/pi-runtime-stream.js";
import { withPiThinkingActivity } from "../stream/pi-thinking-activity.js";
import {
  COMPUTER_MODE_TOOLS,
  computerSelection,
  computerTransitionTool,
} from "../tools/pi-runtime-computer-mode.js";
import type { agentToolDefinitions, ToolHost, toAgentTools } from "../tools/pi-runtime-tools.js";
import { describeToolActivity, redactAskUserDetailInMessage } from "../tools/pi-runtime-tools.js";
import { observedPiStream } from "../usage/pi-usage.js";
import type { StageAPiHooks } from "./hooks.js";
import { checkOutboundSystem, withdrawTool } from "./hooks.js";

const MAX_REJECTED_REQUESTS = 5;
// Some OpenAI-compatible models return EOS immediately after a tool result
// instead of taking another assistant turn. A bounded internal follow-up keeps
// that provider quirk from making a long task look complete after one step.
const MAX_SILENT_TOOL_CONTINUATIONS = 3;

interface PiTurnSetup {
  host: ToolHost;
  initialModelTarget: RuntimeModelTarget;
  computer?: RuntimeModelTarget;
  modeState: { mode: ComputerModeCheckpoint["mode"] };
  history: Message[];
  allTools: ReturnType<typeof toAgentTools>;
  toolsByAgentName: ReturnType<typeof agentToolDefinitions>;
  seenSteeringIds: string[];
  representedHistoryIds: Set<string>;
  turnMessageIds: Set<string>;
  steeringText: (item: AgentSteeringMessage) => string;
  hasCurrentImages: boolean;
  thinkingLevel: ReturnType<typeof thinkingLevelFor>;
  systemPrompt: string;
  piSession?: PiSessionHandle;
  setThinking: (active: boolean) => void;
  stopThinking: () => void;
  handBack: (checkpoint: string) => Promise<boolean>;
  onYield: () => void;
  stageA?: StageAPiHooks;
}

// Keep mutable stream state per turn. Preparing a target and creating the agent
// straddle the existing resumed computer-mode notification, with no extra await.
export function preparePiTurn(setup: PiTurnSetup) {
  const {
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
    thinkingLevel,
    systemPrompt,
    piSession,
    setThinking,
    stopThinking,
    handBack,
    onYield,
    stageA,
  } = setup;
  const { request, signal, queue, context } = host;
  const { apiKey } = initialModelTarget;
  const toolDefs = request.tools;
  let { hasCurrentImages } = setup;
  let tools = allTools;
  let handBackFailed = false;
  let streamed = "";
  let toolCalls = 0;
  // Where the current computer-mode span began; a resumed span is not known, so it is all.
  let computerFrom = 0;
  // The last finished span, whose reasoning is not the main model's, even on the same model id.
  let computerSpan: [number, number] | undefined;
  let mainTarget = initialModelTarget;
  let computerMode: ComputerModeCheckpoint | undefined = computer
    ? {
        version: 1,
        mode: modeState.mode,
        main: computerSelection(request.model),
        computer: computerSelection(computer.config),
      }
    : undefined;
  let contextPolicy = createRuntimeContextPolicy(request, context, {
    credentialScope: apiKey,
    imageTokens: estimatePiImageTokens,
  });
  const contextPolicyFor = (target: RuntimeModelTarget) =>
    createRuntimeContextPolicy({ ...request, model: target.config }, context, {
      credentialScope: target.credentials?.accessToken ?? target.apiKey,
      imageTokens: estimatePiImageTokens,
    });
  let sentContext: { context: Context; sourceLength: number } | undefined;
  let policyDenied = false;
  let outboundFailure: Error | undefined;
  let previousTools: Set<string> | undefined;
  const prepareContext = (ctx: Context, m: Model<Api>) => {
    const prepared = contextPolicy.prepareContext(ctx, m);
    // The checkpoint keeps what the policy chose; the opening turn is added to each call.
    sentContext = { context: prepared, sourceLength: ctx.messages.length };
    const outbound = withLeadingUser(prepared);
    if (stageA?.beforeOutbound)
      try {
        checkOutboundSystem(
          stageA,
          request.runId,
          m.id,
          m.provider,
          getCurrentSystemPrompt(outbound.messages) || outbound.systemPrompt,
          signal,
        );
        // A mode transition changes the NEXT tool set. Pi can synthesize a
        // result for an unknown desktop call without invoking executeTool.
        // Stop that batch before reserving another model call. The final
        // serialized transcript is still checked against every dispatch.
        const last = outbound.messages.findLast(
          (message) => message.role === "assistant" || message.role === "user",
        );
        if (previousTools && last?.role === "assistant") {
          for (const call of last.content) {
            if (
              call.type === "toolCall" &&
              (COMPUTER_MODE_TOOLS.has(call.name) ||
                call.name === "enter_computer_mode" ||
                call.name === "leave_computer_mode") &&
              !previousTools.has(call.name)
            ) {
              outboundFailure = Error("本轮未授权该电脑工具，请核对托管云电脑状态和当前模式。");
              throw outboundFailure;
            }
          }
        }
        previousTools = new Set(tools.map((tool) => tool.name));
      } catch (error) {
        policyDenied = true;
        throw error;
      }
    // Stage A authorizes tool calls and results, never the model's private reasoning.
    // Project only the send copy: Pi omits unsigned reasoning fields (or generates its
    // declared empty placeholder when requiresReasoningContentOnAssistantMessages is set).
    // Leave redacted/signed/opaque blocks alone so an unsupported wire format still fails closed.
    if (stageA?.beforeOutbound && m.api === "openai-completions") {
      const from = outbound.messages.findLastIndex((message) => message.role === "user");
      return {
        ...outbound,
        messages: outbound.messages.map((message, index) => {
          if (
            from < 0 ||
            index <= from ||
            message.role !== "assistant" ||
            message.provider !== m.provider ||
            message.model !== m.id ||
            message.api !== m.api ||
            !message.content.some((p) => p.type === "toolCall")
          )
            return message;
          const content = message.content.filter(
            (p) =>
              p.type !== "thinking" ||
              p.redacted ||
              (p.thinkingSignature !== undefined &&
                p.thinkingSignature !== "reasoning_content" &&
                p.thinkingSignature !== "reasoning" &&
                p.thinkingSignature !== "reasoning_text"),
          );
          return content.length === message.content.length ? message : { ...message, content };
        }),
      };
    }
    return outbound;
  };
  const usageHooks = {
    prepareContext,
    imageTokens: estimatePiImageTokens,
    recordUsage: request.onUsage,
    onUsage: (usage: AgentUsage) => {
      contextPolicy.onUsage(usage);
      const decision = contextPolicy.getDecision();
      if (decision)
        host.onContextDecision?.({
          ...decision,
          runId: request.runId,
          usage,
        });
    },
  };
  // The idle watchdog may clone a terminal message, preserving its content array. Each
  // failure records whether the provider had accepted that request before it failed.
  const providerFailures = new WeakMap<AssistantMessage["content"], boolean>();
  const rejectedRequests: RejectedProviderRequest[] = [];
  const hasBackups = Boolean(request.fallbackModels?.length);
  let agent: Agent;
  let activeStreamTarget = host.activeModel;
  // A tool result that ended the turn carries the reply the user must still see.
  let terminatedReply: string | undefined;
  // Whether ending now would leave the user nothing: no text shown, no tools run, and the run
  // may not stay silent. Such a run answers with the empty-response text, so an empty model
  // reply is repeated first.
  const wouldEndEmpty = () => !request.allowSilentEmpty && toolCalls === 0 && !streamed.trim();
  let fallbackState: FallbackStreamState = {
    request,
    policyDenied: () => policyDenied,
    getActive: () => activeStreamTarget,
    signal,
    isProviderFailure: (message) => providerFailures.has(message.content),
    attempted: new Set<string>(),
    nextIndex: 0,
    backupOutcomes: new Map(),
    selfRecoveries: 0,
    cutReplies: new WeakMap(),
    retriesEmptyReply: wouldEndEmpty,
    stream: (target, ctx, options) => {
      let accepted = false;
      if (hasCurrentImages && !target.model.input.includes("image")) {
        throw new Error(MODEL_IMAGE_INPUT_ERROR);
      }
      const access = stageA?.beforeOutbound && currentAccess(request.runId);
      const call = access && beginDispatch(access.initial.ctx, request.onUsage);
      return withPiThinkingActivity(
        reliableModelStream(
          target.models,
          target.model,
          ctx,
          withCloudflareAuth(target.config, options),
          target.config.maxTokens,
          () => target.credentials?.accessToken ?? target.apiKey,
          (preparedOptions) =>
            observedPiStream(
              target.models,
              target.model,
              ctx,
              preparedOptions,
              (event) => queue.push(event),
              target.config.callObserver ?? host.modelCallObserver,
              {
                operationKind: request.usageOperationKind ?? "answer",
                userId: context?.userId,
                runId: request.runId,
                billing: target.config.billing,
              },
              {
                ...usageHooks,
                prepareContext,
                recordUsage:
                  call && request.onUsage
                    ? (event) => {
                        if (call.callId) call.duplicate = true;
                        call.callId = event.callId;
                        return request.onUsage!(event);
                      }
                    : request.onUsage,
                onProviderError: (message) => {
                  if (call) call.error = message.stopReason === "error";
                  providerFailures.set(message.content, accepted);
                },
                onRejectedRequest: (rejection, model) => {
                  accepted = !rejection;
                  if (rejection) {
                    if (rejectedRequests.push(rejection) > MAX_REJECTED_REQUESTS)
                      rejectedRequests.shift();
                    return;
                  }
                  // That model recovered; another model's rejection still explains a failure.
                  for (let index = rejectedRequests.length - 1; index >= 0; index -= 1) {
                    const entry = rejectedRequests[index];
                    if (entry?.provider === model.provider && entry.model === model.id)
                      rejectedRequests.splice(index, 1);
                  }
                },
              },
            ),
          target.config.cacheCapabilities?.retentionMode,
          request.onProviderDispatch
            ? {
                run: request.runId,
                provider: target.model.provider,
                model: target.model.id,
                captureVisibleOutput: request.captureVisibleOutput,
                observe: request.onProviderDispatch,
              }
            : undefined,
          (failure) => {
            policyDenied = true;
            outboundFailure = failure;
          },
          call,
        ),
        setThinking,
      );
    },
    onContextLimit: (contextWindow) => {
      const target = resizeRuntimeTarget(activeStreamTarget, contextWindow);
      activeStreamTarget = target;
      host.activeModel = target;
      host.model = target.model;
      agent.state.model = target.model;
      contextPolicy = contextPolicyFor(target);
    },
    // A throwaway policy, so judging a backup leaves the active policy's sent transcript
    // alone. Cache use is recorded only on usage, which a throwaway never sees. The opening
    // turn is added as on each call, so the backup is judged on what it would be sent.
    prepareForTarget: (target, ctx) => ({
      ...ctx,
      ...withLeadingUser(contextPolicyFor(target).prepareContext(ctx, target.model)),
    }),
    onSwitch: async (target) => {
      await request.onModelChange?.(target.config.provider, target.config.id);
      activeStreamTarget = target;
      contextPolicy = contextPolicyFor(target);
      host.activeModel = target;
      // A backup keeps its own effort.
      const nextThinkingLevel = thinkingLevelFor(
        target.model,
        target.config.thinkingLevel ??
          (sameModelTarget(target.config, request.model) ? request.model.thinkingLevel : undefined),
      );
      agent.state.model = target.model;
      agent.state.thinkingLevel = nextThinkingLevel;
      host.models = target.models;
      host.model = target.model;
      host.apiKey = target.credentials?.accessToken ?? target.apiKey;
    },
  };
  const mainFallbackState = fallbackState;
  const computerFallbackState: FallbackStreamState | undefined = computer
    ? {
        ...fallbackState,
        request: { ...request, model: computer.config, fallbackModels: [] },
        attempted: new Set(),
        backupOutcomes: new Map(),
      }
    : undefined;
  const setTarget = (target: RuntimeModelTarget) => {
    // Keep message origin metadata: Pi's per-provider serializers translate foreign
    // reasoning signatures and tool/result IDs together, including after resume.
    activeStreamTarget = target;
    host.activeModel = target;
    host.models = target.models;
    host.model = target.model;
    host.apiKey = target.credentials?.accessToken ?? target.apiKey;
    contextPolicy = contextPolicyFor(target);
    if (agent) {
      agent.state.model = target.model;
      agent.state.thinkingLevel = thinkingLevelFor(target.model, target.config.thinkingLevel);
    }
  };
  const modeTools = () => {
    if (!computer) return allTools;
    const transition = computerTransitionTool(
      modeState.mode,
      async () => {
        const next = modeState.mode === "main" ? computer : mainTarget;
        await request.onModelChange?.(next.config.provider, next.config.id, next === computer);
        signal.throwIfAborted();
        if (modeState.mode === "main") {
          mainTarget = {
            ...activeStreamTarget,
            config: {
              ...activeStreamTarget.config,
              thinkingLevel: agent.state.thinkingLevel,
            },
          };
          modeState.mode = "computer";
          computerFrom = agent.state.messages.length;
          fallbackState = computerFallbackState!;
          setTarget(computer);
        } else {
          modeState.mode = "main";
          computerSpan = [computerFrom, agent.state.messages.length];
          fallbackState = mainFallbackState;
          setTarget(mainTarget);
        }
        computerMode = {
          version: 1,
          mode: modeState.mode,
          main: computerSelection(mainTarget.config),
          computer: computerSelection(computer.config),
        };
        if (modeState.mode === "computer")
          fallbackState.messagesBeforeSwitch = agent.state.messages.length;
        tools = modeTools();
        agent.state.tools = tools;
      },
      signal,
    );
    if (allTools.some((tool) => ["enter_computer_mode", "leave_computer_mode"].includes(tool.name)))
      throw new Error("Computer mode tool name collision");
    return [
      ...allTools.filter(
        (tool) => modeState.mode === "computer" || !COMPUTER_MODE_TOOLS.has(tool.label),
      ),
      transition,
    ];
  };
  tools = modeTools();
  if (computer) {
    fallbackState = modeState.mode === "computer" ? computerFallbackState! : mainFallbackState;
    setTarget(activeStreamTarget);
  }
  return function startAgent() {
    const toolCallIds = runToolCallIds(history as Message[], host.providerToolCallIds);
    agent = new Agent({
      sessionId: conversationSessionId(request.threadId, request.botId),
      steeringMode: "all",
      streamFn: (_m, ctx, options) =>
        uniqueToolCallIdStream(
          fallbackAwareModelStream(
            fallbackState,
            ctx,
            withAutomatedLabels({ ...options, fetch: host.modelFetch ?? options?.fetch }),
          ),
          toolCallIds,
        ),
      getApiKey:
        hasBackups || computer
          ? async () => activeStreamTarget.credentials?.accessToken ?? activeStreamTarget.apiKey
          : async () => apiKey,
      finishTurn: async (turn, turnSignal) => {
        let finishedShells: string | undefined;
        await deliverFinishedShells(
          (text) => {
            finishedShells = text;
          },
          host.pendingShells,
          turn,
          turnSignal,
        );
        // Between steps a stopping process hands the turn back, so the next process resumes
        // here instead of repeating a step cut off at the drain limit. A running shell's
        // output would only reach this process, so the turn keeps going until it is read.
        // The hand-back is only a shortcut: when it fails, the turn goes on here as before.
        if (
          request.yieldSignal?.aborted &&
          !handBackFailed &&
          turn.toolResults.length > 0 &&
          !turnSignal?.aborted &&
          !host.pausePending &&
          !terminatedReply &&
          !joinCutReply &&
          host.pendingShells.length === 0
        ) {
          const checkpoint = turnCheckpointAt("");
          if (finishedShells)
            checkpoint.messages.push({
              role: "user",
              content: finishedShells,
              timestamp: Date.now(),
            });
          if (await handBack(serializeTurnCheckpoint(checkpoint))) {
            onYield();
            return { action: "end" };
          }
          handBackFailed = true;
        }
        // An external abort still lets the run fail; internal stops end the loop cleanly.
        if (
          !signal.aborted &&
          isTurnEndingAfterToolBatch({
            pausePending: host.pausePending,
            terminatedReply,
            toolCallBudgetExceeded: host.toolCallBudget.exceeded,
          })
        ) {
          return { action: "end" };
        }
        // Steered, so the output reaches the next model request like a tool result. A
        // follow-up waits until the model stops and then costs one model turn each.
        if (finishedShells)
          agent.steer({ role: "user", content: finishedShells, timestamp: Date.now() });
      },
      prepareNextTurnWithContext: async (turn, turnSignal) => {
        const withdraw = (
          request as typeof request & { [withdrawTool]?: (name: string) => boolean }
        )[withdrawTool];
        if (stageA?.beforeOutbound && withdraw) {
          tools = tools.filter((t) => !withdraw(t.name));
          agent.state.tools = tools;
        }
        const update =
          computer || withdraw
            ? {
                context: {
                  ...turn.context,
                  tools,
                  messages:
                    modeState.mode === "main" && computerSpan
                      ? withoutThinkingFrom(turn.context.messages, ...computerSpan)
                      : turn.context.messages,
                },
                model: activeStreamTarget.model,
                thinkingLevel: thinkingLevelFor(
                  activeStreamTarget.model,
                  activeStreamTarget.config.thinkingLevel,
                ),
              }
            : undefined;
        if (!request.claimSteering) return update;
        if (
          turnSignal?.aborted ||
          isTurnEndingAfterToolBatch({
            pausePending: host.pausePending,
            terminatedReply,
            toolCallBudgetExceeded: host.toolCallBudget.exceeded,
          })
        )
          return update;
        const steering = await request.claimSteering([...seenSteeringIds]);
        if (steering.length === 0) return update;
        seenSteeringIds.push(...steering.map((item) => item.id));
        for (const item of steering) {
          representedHistoryIds.add(item.messageId);
          turnMessageIds.add(item.messageId);
        }
        if (steering.some((item) => item.images?.length && !item.imageFileFallback))
          hasCurrentImages = true;
        const messages = steering.map((item): Message => {
          const images = toPiImages(item.images);
          const text =
            item.origin === "user"
              ? midTaskMessagePrompt(
                  steeringText(item),
                  toolDefs.some((tool) => tool.name === "message_user"),
                )
              : midTaskMessageFromPrompt(steeringText(item), item.origin);
          return {
            role: "user",
            content: images.length ? [{ type: "text", text }, ...images] : text,
            timestamp: Date.now(),
          };
        });
        // Ordered with the turn's other events, so the run can treat it as a turn boundary.
        queue.push({
          type: "steered",
          fromRunUser: steering.some((item) => item.origin === "user"),
        });
        // Returned rather than steered: Pi polls its steering queue once per turn before
        // this hook runs, and skips the poll after it when that one found a message, such
        // as a finished shell's output. Returned messages always go into the next request.
        return { ...update, messages };
      },
      initialState: {
        systemPrompt,
        model: activeStreamTarget.model,
        thinkingLevel: computer
          ? thinkingLevelFor(activeStreamTarget.model, activeStreamTarget.config.thinkingLevel)
          : thinkingLevel,
        tools,
        messages: history,
      },
    });

    let restoringCalls = false;
    // Pi publishes parallel results into state only after the entire batch.
    // Retain completed siblings separately so a pause can include them now.
    const finishedCalls = new Map<string, Message>();
    const turnCheckpointAt = (pendingToolCallId: string) =>
      buildTurnCheckpoint({
        sentContext,
        stateMessages: agent.state.messages,
        restoringCalls,
        tools,
        pendingToolCallId,
        toolCallCount: host.toolCallBudget.count,
        computerMode,
        mainModelConfig: modeState.mode === "main" ? activeStreamTarget.config : mainTarget.config,
        provider: activeStreamTarget.model.provider,
        modelId: activeStreamTarget.model.id,
        systemPrompt,
        representedHistoryIds,
        foundConnectorTools: host.foundConnectorTools,
      });
    host.captureCheckpoint = async (toolCallId, executionId) => {
      if (!request.onCheckpoint) return;
      const checkpoint = turnCheckpointAt(toolCallId);
      if (stageA?.beforeOutbound) checkpoint.sentToolNames = checkpointTools(request.runId);
      await request.onCheckpoint(
        () => serializeCapturedTurnCheckpoint(checkpoint, toolCallId, finishedCalls),
        executionId,
      );
    };

    const onAbort = () => {
      agent.abort();
    };
    host.abortTurn = onAbort;
    if (signal.aborted) {
      queue.push({ type: "done", text: "stopped" });
      return;
    }
    signal.addEventListener("abort", onAbort);

    let currentMessageStreamed = "";

    let toolActivityShowing = false;
    const runningToolSteps = new Map<string, string>();
    let silentToolContinuations = 0;
    // A reply cut off by a dropped connection continues in the same bubble: no turn break,
    // and a continuation that starts by repeating the end of the cut text loses that repeat.
    let joinCutReply: { tail: string; held: string; requested: boolean } | undefined;
    let limitContinuation: { tail: string; start: number } | undefined;
    let outputCutFailed = false;
    // What the last join dropped from the start of a continuation, which the completed
    // message still holds.
    let joinDropped = "";
    const releaseJoin = () => {
      if (!joinCutReply) return;
      const { tail, held, requested } = joinCutReply;
      joinCutReply = undefined;
      joinDropped = held.slice(0, continuationRepeat(tail, held, requested));
      const text = held.slice(joinDropped.length);
      if (!text) return;
      streamed += text;
      queue.push({ type: "text", text });
    };
    let toolWorkPendingFinal = false;
    // Text streamed before this point is tool-turn narration. Only text after
    // it counts as the final reply, including when the completed message omits it.
    let streamedBeforePendingFinal = 0;
    agent.subscribe(async (event, turnSignal) => {
      if (event.type === "tool_execution_end" && isTerminatingReplyResult(event.result)) {
        terminatedReply = terminatingReplyText(event.result) ?? terminatedReply;
      }
      if (event.type === "tool_execution_end" && shouldRecordFinishedToolCall(event, turnSignal)) {
        finishedCalls.set(event.toolCallId, {
          role: "toolResult",
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          content: event.result.content,
          details: event.result.details,
          isError: event.isError,
          timestamp: Date.now(),
        });
      }
      if (event.type === "tool_execution_end" && runningToolSteps.has(event.toolCallId)) {
        const shown = [...runningToolSteps.keys()].at(-1) === event.toolCallId;
        runningToolSteps.delete(event.toolCallId);
        if (shown && toolActivityShowing) {
          const next = [...runningToolSteps.values()].at(-1) ?? "";
          toolActivityShowing = Boolean(next);
          queue.push({ type: "progress", text: next, activity: true });
        }
      }
      if (event.type === "message_end") {
        stopThinking();
        // Before any copy is kept: the recording below, and the checkpoint and provider
        // payloads that reuse this same message object.
        redactAskUserDetailInMessage(event.message, request.secrets);
        await piSession?.appendMessage(withoutSavedMeetingResult(event.message));
      }
      if (event.type === "tool_execution_start") {
        stopThinking();
        finishedCalls.delete(event.toolCallId);
        // Pi 1.6+ still emits start/end for trailing calls after abort so it can record
        // "Operation aborted"; skip activity and counting for calls that will not execute.
        if (turnSignal?.aborted || host.toolCallBudget.exceeded) return;
        toolCalls += 1;
        const step = describeToolActivity(event.toolName, event.args, (name) =>
          toolsByAgentName.get(name),
        );
        runningToolSteps.delete(event.toolCallId);
        runningToolSteps.set(event.toolCallId, step);
        // Live activity feedback: without this the thread shows a bare
        // "working…" for the whole tool call with nothing actionable.
        toolActivityShowing = true;
        queue.push({ type: "progress", text: step, activity: true });
      }
      if (event.type === "message_start" && event.message.role === "assistant") {
        host.modelResponses = (host.modelResponses ?? 0) + 1;
        currentMessageStreamed = "";
        // A later assistant turn supersedes a terminating result's carried reply,
        // except the empty aborted message of a turn the result itself ended.
        if (event.message.stopReason !== "aborted") terminatedReply = undefined;
        if (!joinCutReply) joinDropped = "";
        // A later message (after a finished shell or steering, not only a tool call)
        // must not run its text straight on from the previous one.
        if (streamed && !joinCutReply) queue.push({ type: "turn" });
      }
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        const delta = event.assistantMessageEvent.delta;
        if (delta) {
          if (toolActivityShowing) {
            // Real text replaces the activity line instead of appending to it.
            toolActivityShowing = false;
            queue.push({ type: "progress", text: "", activity: true });
          }
          currentMessageStreamed += delta;
          if (joinCutReply) {
            joinCutReply.held += delta;
            const decidable =
              Math.min(joinCutReply.tail.length, MAX_CONTINUATION_OVERLAP) +
              MAX_CONTINUATION_MARKER;
            if (joinCutReply.held.length > decidable) releaseJoin();
          } else {
            streamed += delta;
            queue.push({ type: "text", text: delta });
          }
        }
      }
      if (event.type === "turn_end") {
        const messageText = event.message.role === "assistant" ? assistantText(event.message) : "";
        const hasToolCalls = messageHasToolCall(event.message);
        const hasToolResults = event.toolResults.length > 0;

        // Text in a turn that also contains a tool call is narration, not a final
        // response. Keep the run alive until a later text-only turn answers the user.
        if (hasToolCalls && hasToolResults && !host.pausePending) {
          toolWorkPendingFinal = true;
          silentToolContinuations = 0;
          streamedBeforePendingFinal = streamed.length;
        } else if (toolWorkPendingFinal && !hasToolCalls && !hasToolResults) {
          const streamedFinal = streamed.slice(streamedBeforePendingFinal).trim();
          if (messageText.trim() || streamedFinal) {
            toolWorkPendingFinal = false;
            silentToolContinuations = 0;
            // A provider can put the answer only on the completed message after
            // narration already filled `streamed`, so message_end will not emit it.
            if (messageText.trim() && !streamedFinal) {
              streamed += messageText;
              queue.push({ type: "text", text: messageText });
            }
          } else if (
            // A provider failure is not an empty success. Do not schedule
            // another model turn that would hide the error.
            !providerFailureText(event.message) &&
            !host.pausePending &&
            silentToolContinuations < MAX_SILENT_TOOL_CONTINUATIONS
          ) {
            silentToolContinuations += 1;
            agent.followUp({
              role: "user",
              content: request.allowSilentEmpty
                ? SILENT_ALLOWED_TOOL_CONTINUATION_PROMPT
                : SILENT_TOOL_CONTINUATION_PROMPT,
              timestamp: Date.now(),
            });
          }
        }
      }
      if (event.type === "message_end" && event.message.role === "assistant") {
        const text = assistantText(event.message);
        // The completed text can hold more of a continuation than arrived as deltas, so its
        // repeat of the cut reply is judged on all of it.
        if (
          joinCutReply &&
          !messageHasToolCall(event.message) &&
          text.startsWith(joinCutReply.held)
        ) {
          joinCutReply.held = text;
          currentMessageStreamed = text;
        }
        releaseJoin();
        const streamedThisMessage = currentMessageStreamed;
        currentMessageStreamed = "";
        const continued = streamedThisMessage.length > 0 && text.startsWith(streamedThisMessage);
        const textToEmit = continued ? text.slice(streamedThisMessage.length) : text;
        const sincePendingFinal = streamed.slice(streamedBeforePendingFinal);
        const alreadyEmitted =
          !continued && (streamedThisMessage.includes(text) || sincePendingFinal.endsWith(text));
        if (textToEmit && !messageHasToolCall(event.message) && !alreadyEmitted) {
          streamed += textToEmit;
          queue.push({ type: "text", text: textToEmit });
        } else if (text && !streamed) {
          streamed = text;
          queue.push({ type: "text", text });
        }
        let cutBy = fallbackState.cutReplies?.get(event.message.content);
        let tail = text;
        // A normal stop only finishes the cut reply if the join added new text.
        if (
          limitContinuation &&
          !messageHasToolCall(event.message) &&
          event.message.stopReason === "stop" &&
          !streamed.slice(limitContinuation.start).trim() &&
          !cutBy
        ) {
          if (fallbackState.selfRecoveries >= MAX_SELF_RECOVERIES_PER_RUN) {
            outputCutFailed = true;
          } else {
            fallbackState.selfRecoveries += 1;
            cutBy = "limit";
            tail = limitContinuation.tail;
          }
        }
        limitContinuation = undefined;
        if (cutBy) {
          limitContinuation = cutBy === "limit" ? { tail, start: streamed.length } : undefined;
          joinCutReply = { tail, held: "", requested: cutBy === "limit" };
          agent.followUp({
            role: "user",
            content:
              cutBy === "limit" ? cutReplyAtLimitPrompt(tail) : CUT_REPLY_CONTINUATION_PROMPT,
            timestamp: Date.now(),
          });
        }
      }
    });

    return {
      agent,
      toolCallIds,
      providerFailures,
      rejectedRequests,
      onAbort,
      releaseJoin,
      wouldEndEmpty,
      get tools() {
        return tools;
      },
      get outboundFailure() {
        return outboundFailure;
      },
      get fallbackState() {
        return fallbackState;
      },
      get activeStreamTarget() {
        return activeStreamTarget;
      },
      get sentContext() {
        return sentContext;
      },
      get streamed() {
        return streamed;
      },
      set streamed(value: string) {
        streamed = value;
      },
      get streamedBeforePendingFinal() {
        return streamedBeforePendingFinal;
      },
      get outputCutFailed() {
        return outputCutFailed;
      },
      get joinDropped() {
        return joinDropped;
      },
      get terminatedReply() {
        return terminatedReply;
      },
      set terminatedReply(value: string | undefined) {
        terminatedReply = value;
      },
      get toolWorkPendingFinal() {
        return toolWorkPendingFinal;
      },
      set toolWorkPendingFinal(value: boolean) {
        toolWorkPendingFinal = value;
      },
      set restoringCalls(value: boolean) {
        restoringCalls = value;
      },
      countTool() {
        toolCalls += 1;
      },
    };
  };
}
