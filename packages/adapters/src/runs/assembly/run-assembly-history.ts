import {
  botMessageAllowsSilence,
  isBotDispatchReceipt,
  isBotDispatchTool,
  userTurnMessageForRun,
} from "@rakazo/core";
import {
  companyWorkspaceOrg,
  isPartialReplyClientNonce,
  loadCurrentRunImageMessages,
  storedMessageBlocks,
} from "@rakazo/db";
import { creatorGuide, enterpriseNormDesignerGuide, officeSkillCatalog } from "@rakazo/db/stage-a";
import { loadAgentMemoryContext } from "../../memory/memory-context.js";
import { latestEndedDate } from "../../memory/memory-expiry.js";
import { reportRecallFailure } from "../../memory/memory-failures.js";
import { PARTIAL_REPLY_NOTE } from "../../messaging/automated-messages.prompt.js";
import { aiOrgRoutingPeers } from "../../models/torchling-router/routing-peers.js";
import {
  historyWindowSize,
  selectCompactedHistory,
} from "../../runtime/context/history-compaction.js";
import {
  formatRecalledMemory,
  MAX_RECALLED_MEMORIES,
} from "../../runtime/context/history-compaction.prompt.js";
import {
  historySpeaker,
  loadSpacePeople,
  loadThreadSpeakers,
  neutralizeSpeakerLabels,
} from "../../runtime/context/history-speakers.js";
import { loadAgentScratchpadContext } from "../../runtime/context/scratchpad-context.js";
import { loadAgentTaskLiveContext } from "../../runtime/context/task-live-context.js";
import { sanitizeSensitiveText } from "../../runtime/pi/pi-runtime-errors.js";
import { mapTurnTranscript, readTurnTranscript } from "../../runtime/pi/pi-runtime-transcript.js";
import { skillReadResult } from "../../stage-a/intent/skill-read.js";
import { loadAgentTicketContext } from "../../tasks/ticket-context.js";
import { hasUntrustedMailRef } from "../../tools/meta-creation-guard.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import { loadCurrentTurnImages } from "../turn/run-turn-images.js";
import {
  messageToAgentHistorySegments,
  messageToAgentHistoryText,
  messageTranscript,
} from "./reply-context.js";
import type { ConnectedRun, RunRecords } from "./run-assembly-records.js";
import { threadContextForRun } from "./run-instructions.prompt.js";
import { DELEGATED_EMPTY_NOTICE, runAllowsSilentEmpty } from "./run-replies.prompt.js";

const receiptTools = new Set([
  "generate_image",
  "generate_video",
  "enter_computer_mode",
  "leave_computer_mode",
]);

// Only complete, byte-identical built-in guides qualify. A skill name, version or
// successful read alone cannot establish that a stored result contains no outside text.
const guideResults = new Set(
  [creatorGuide, enterpriseNormDesignerGuide, ...officeSkillCatalog].flatMap(
    ({ skill, name, version, body }) => {
      const receipt = JSON.stringify(
        skillReadResult({ name, ref: { id: skill, digest: version } }, body),
      );
      // Storage redacts the "sk-" in task-breakdown. Derive both forms from trusted text only.
      return [receipt, sanitizeSensitiveText(receipt)];
    },
  ),
);

function dispatchReceipt(
  tool: string,
  text: string | undefined,
  failed: boolean | undefined,
  peers: ReadonlySet<string>,
) {
  if (!text || !peers.size) return false;
  // Old policy refusals contain no peer output. Never exempt arbitrary tool errors.
  for (const error of ["需要当前授权人确认", "当前策略禁止此操作"]) {
    if (text === error || text === JSON.stringify({ error })) return true;
  }
  if (failed) return false;
  try {
    const receipt: unknown = JSON.parse(text);
    return !hasUntrustedMailRef(receipt) && isBotDispatchReceipt(tool, receipt, peers);
  } catch {
    return false;
  }
}

// Native topics send business text, never these earlier receipts. Remove them
// before replay and taint detection together. Mixed turns and screenshots stay guarded.
function topicReceiptOnly(
  segments: ReturnType<typeof messageToAgentHistorySegments>,
  transcript: string | undefined,
  privateTopic: boolean,
  peers: ReadonlySet<string>,
) {
  if (hasUntrustedMailRef([segments, transcript])) return false;
  const steps = segments?.flatMap((part) => ("steps" in part ? part.steps : []));
  if (steps?.some((step) => step.tool && isBotDispatchTool(step.tool))) {
    const calls = steps.flatMap(({ tool, calls }) => (calls ?? []).map((call) => ({ tool, call })));
    if (
      !steps.every((step) => step.tool && isBotDispatchTool(step.tool) && step.calls?.length) ||
      !calls.every(
        ({ tool, call }) =>
          tool && !call.image && dispatchReceipt(tool, call.result, call.failed, peers),
      )
    )
      return false;
    if (!transcript) return true;
    const messages = readTurnTranscript(transcript)?.messages;
    const results = messages?.filter((m) => m.role === "toolResult");
    return (
      results?.length === calls.length &&
      results.every(
        (m, i) =>
          m.toolName === calls[i]?.tool &&
          m.content.length === 1 &&
          m.content[0]?.type === "text" &&
          dispatchReceipt(m.toolName, m.content[0].text, m.isError, peers),
      )
    );
  }
  if (privateTopic && steps?.length && steps.every((step) => step.tool === "skill_read")) {
    if (
      !steps.every(
        (step) =>
          step.calls?.length &&
          step.calls.every(
            (call) => !call.image && !call.failed && !!call.result && guideResults.has(call.result),
          ),
      )
    )
      return false;
    if (!transcript) return true;
    const results = readTurnTranscript(transcript)?.messages.filter((m) => m.role === "toolResult");
    return (
      results?.length === steps.reduce((n, step) => n + (step.calls?.length ?? 0), 0) &&
      results.every(
        (m) =>
          m.toolName === "skill_read" &&
          !m.isError &&
          m.content.length === 1 &&
          m.content[0]?.type === "text" &&
          guideResults.has(m.content[0].text),
      )
    );
  }
  if (
    !steps?.length ||
    !steps.every(
      (step) =>
        step.tool &&
        receiptTools.has(step.tool) &&
        step.calls?.length &&
        step.calls.every((call) => !call.image && !call.failed),
    )
  )
    return false;
  if (!transcript) return true;
  return (
    readTurnTranscript(transcript)?.messages.every(
      (m) =>
        m.role !== "toolResult" ||
        (receiptTools.has(m.toolName) &&
          !m.isError &&
          m.content.every((part) => part.type === "text")),
    ) === true
  );
}

export async function readThreadHistory(hold: RunHold, parts: { records: RunRecords }) {
  const { deps, run } = hold;
  const {
    bot,
    historyReach,
    messages: raw,
    nonOwnerChatRun,
    replaysToolHistory,
    thread,
  } = parts.records;
  const org = companyWorkspaceOrg();
  const boundary =
    org &&
    thread.botId === run.botId &&
    thread.userId === run.userId &&
    !thread.externalConversationId &&
    !thread.groupId &&
    !thread.helperBotId
      ? (
          await deps.prisma.$queryRaw<
            { start_seq: number }[]
          >`SELECT start_seq FROM torchling_governance.thread_boundary(${org},${run.spaceId},${run.userId},${thread.id},${run.botId})`
        )[0]
      : undefined;
  const startSeq = boundary?.start_seq ?? 0;
  const messages = raw.filter((m) => m.seq >= startSeq);
  // Group threads and spaces several people share: who wrote each message, so the model can
  // tell the bots and the people apart. A personal space's direct chat stays plain turns.
  const people = await loadSpacePeople(
    deps.prisma,
    thread.space?.memberships.length ?? 0,
    run.userId,
    messages,
  );
  const speakers = await loadThreadSpeakers(
    deps.prisma,
    thread,
    { spaceId: run.spaceId, bot },
    messages,
    people,
  );
  const peers = new Set<string>();
  if (
    org &&
    parts.records.topicThread &&
    replaysToolHistory &&
    !speakers &&
    !run.delegatedFromRunId &&
    messages.some(
      (m) =>
        m.role === "bot" &&
        m.botId === run.botId &&
        typeof m.toolHistory === "string" &&
        /"message_bot"|"handoff_to_bot"/.test(m.toolHistory),
    )
  ) {
    const seats = await aiOrgRoutingPeers(deps.prisma, org, run);
    if (seats.some((seat) => seat.self)) {
      for (const seat of seats) if (!seat.self) peers.add(seat.id);
    }
  }
  const threadContext = threadContextForRun(
    run.trigger,
    {
      messages: [...messages].reverse().map((m) => {
        const speaker = historySpeaker(speakers, m);
        // In a group, turns from several speakers are joined, so no line may pose as a label.
        const neutral = (value: string) => (speakers ? neutralizeSpeakerLabels(value) : value);
        const text = neutral(messageToAgentHistoryText(m, !!org));
        const partial = isPartialReplyClientNonce(m.clientNonce);
        // Runs for someone other than the owner replay replies as everyone saw them.
        const segments =
          m.role === "user" || m.role === "system" || speaker || !replaysToolHistory
            ? undefined
            : messageToAgentHistorySegments(m)?.map((segment) =>
                "text" in segment
                  ? { text: neutral(segment.text) }
                  : {
                      steps: segment.steps.map((step) => ({
                        ...step,
                        ...(step.note ? { note: neutral(step.note) } : {}),
                        ...(step.calls
                          ? {
                              calls: step.calls.map((call) =>
                                call.result ? { ...call, result: neutral(call.result) } : call,
                              ),
                            }
                          : {}),
                      })),
                    },
              );
        // The turn exactly as this bot's model was sent it, so the next request extends it. In a
        // group, what tools returned and the bot wrote may not pose as a speaker either.
        const stored =
          m.role === "bot" && !speaker && replaysToolHistory && !partial
            ? messageTranscript(m)
            : undefined;
        const transcript =
          stored && speakers
            ? mapTurnTranscript(stored, (value, kind) =>
                kind === "result" || kind === "reply" ? neutral(value) : value,
              )
            : stored;
        const textOnly =
          parts.records.topicThread &&
          !speakers &&
          !run.delegatedFromRunId &&
          m.role === "bot" &&
          m.botId === run.botId &&
          topicReceiptOnly(segments, transcript, !!boundary, peers);
        return {
          id: m.id,
          createdAt: m.createdAt?.toISOString(),
          seq: m.seq,
          role: (m.role === "user" ? "user" : m.role === "system" ? "system" : "assistant") as
            | "user"
            | "assistant"
            | "system",
          ...(speaker ? { speaker } : {}),
          waiting: m.steeringMessages.length > 0,
          content: partial ? `${text}\n\n${PARTIAL_REPLY_NOTE}` : text,
          ...(segments && !textOnly
            ? { segments: partial ? [...segments, { text: PARTIAL_REPLY_NOTE }] : segments }
            : {}),
          ...(transcript && !textOnly ? { transcript } : {}),
        };
      }),
      summary:
        startSeq && (thread.historyCompactedUpToSeq ?? -1) < startSeq
          ? null
          : thread.historyCompactionSummary,
      historyCompactedUpToSeq: thread.historyCompactedUpToSeq,
    },
    nonOwnerChatRun,
    run.sourceMessageId,
    historyReach,
  );
  const compactedHistory = selectCompactedHistory({
    messages: threadContext.messages,
    excludedSeqs: parts.records.excludedSeqs,
    summary: threadContext.summary,
    historyCompactedUpToSeq: threadContext.historyCompactedUpToSeq,
  });
  return { people, speakers, threadContext, compactedHistory, startSeq };
}

export type ThreadHistory = Awaited<ReturnType<typeof readThreadHistory>>;

export async function loadTurnContext(
  hold: RunHold,
  parts: { records: RunRecords; connected: ConnectedRun; thread: ThreadHistory },
) {
  const { deps, run, runId } = hold;
  const {
    bot,
    messages,
    messagingChannelRun,
    nonOwnerChatRun,
    ownerComputerRoutine,
    peerMessage,
    task,
    thread,
  } = parts.records;
  // Memory, the scratchpad and tickets hold text other runs and members wrote, which a routine
  // with its owner's computer never reads.
  const savedContextHidden = nonOwnerChatRun || ownerComputerRoutine || !!parts.thread.startSeq;
  const org = companyWorkspaceOrg();
  const { conversationThread } = parts.records;
  const hiddenTasks =
    savedContextHidden ||
    (org &&
      (bot.userId !== run.userId ||
        bot.id !== run.botId ||
        conversationThread.groupId ||
        conversationThread.externalConversationId ||
        peerMessage));
  const { context, discoveredPromise, memoryScope, semanticMemory } = parts.connected;
  const { compactedHistory, threadContext } = parts.thread;
  let history = compactedHistory.history.map(
    ({ id, role, content, createdAt, speaker, segments, transcript }) => ({
      id,
      createdAt,
      role,
      content,
      ...(speaker ? { speaker } : {}),
      ...(segments ? { segments } : {}),
      ...(transcript ? { transcript } : {}),
    }),
  );
  // Images and timestamps must obey the same validated cursor as the text replay.
  // A missing, non-excluded sequence makes the whole summary unusable.
  const replayAfter = compactedHistory.usedLocalSummary
    ? threadContext.historyCompactedUpToSeq
    : null;
  const historyMessages = messages
    .filter(
      (message) =>
        message.seq >= (parts.thread.startSeq ?? 0) &&
        message.steeringMessages.length === 0 &&
        (replayAfter == null || message.seq > replayAfter || message.id === run.sourceMessageId),
    )
    .map((message) => ({
      id: message.id,
      role: message.role,
      runId: message.runId,
      createdAt: message.createdAt,
      blocks: storedMessageBlocks(message),
    }));
  const currentTurnMessage = userTurnMessageForRun(
    run.trigger,
    runId,
    historyMessages,
    run.sourceMessageId,
  );
  const turnBlocks = currentTurnMessage?.blocks;
  // A run owns its source message and steering bound to it, including waiting-input
  // replies. message.runId alone is display linkage: a send during background work
  // points at that run but waits for its continuation. Read independently of history.
  const currentRunImageMessages = await loadCurrentRunImageMessages(deps.prisma, {
    id: runId,
    threadId: thread.id,
    botId: run.botId,
    trigger: run.trigger,
    sourceMessageId: run.sourceMessageId,
  });
  // The content extension decrypts imageHandling after filtering on plain kind.
  const confirmedRunImages = currentRunImageMessages.flatMap((message) =>
    storedMessageBlocks(message).filter(
      (block) => block.kind === "image" && block.imageHandling === "confirm",
    ),
  );
  const currentRunRequiresImageInput = confirmedRunImages.length > 0;
  // The send decided whether the message named this member; one it named nobody for
  // reached every member, and each may end its turn without a reply.
  const groupReplyOptional =
    Boolean(parts.records.conversationThread.groupId) &&
    run.trigger === "user" &&
    run.groupReplyOptional;
  const allowSilentPeerMessage = botMessageAllowsSilence(
    peerMessage?.intent,
    peerMessage?.repliesToRequest,
  );
  const allowSilentEmptyRun =
    allowSilentPeerMessage ||
    messagingChannelRun ||
    runAllowsSilentEmpty(run.trigger) ||
    (Boolean(parts.records.conversationThread.groupId) && run.trigger === "follow_up");
  const emptyResponseText = peerMessage
    ? peerMessage.intent === "result" ||
      peerMessage.intent === "status" ||
      peerMessage.intent === "question" ||
      peerMessage.repliesToRequest
      ? `Update from ${peerMessage.fromBotName}: ${peerMessage.text}`
      : DELEGATED_EMPTY_NOTICE
    : undefined;
  const capabilities = semanticMemory?.describe().capabilities;
  const recallsEachRun = capabilities?.recallEachRun === true;
  const compacted = thread.historyCompactedUpToSeq != null;
  const recallPromise =
    !savedContextHidden &&
    !parts.records.hasExclusions &&
    threadContext.includeSemanticRecall &&
    !ownerComputerRoutine &&
    semanticMemory &&
    memoryScope &&
    capabilities?.recallOnRequestOnly !== true &&
    (compacted || recallsEachRun)
      ? semanticMemory.recall(
          {
            query: task.prompt,
            includeExternal: false,
            scope: memoryScope,
            botId: bot.id,
            ...(compacted ? { historyGeneration: thread.historyCompactionGeneration } : {}),
            limit: MAX_RECALLED_MEMORIES,
          },
          context,
        )
      : Promise.resolve(null);
  const [discovered, currentTurnImages, memoryContext, scratchpadContext, ticketContext, recalled] =
    await Promise.all([
      discoveredPromise,
      loadCurrentTurnImages(deps, turnBlocks, context),
      savedContextHidden
        ? Promise.resolve("")
        : loadAgentMemoryContext(deps.memory, bot.id, context, {
            today: latestEndedDate(deps.now?.() ?? new Date()),
            localEmbedding:
              !parts.records.hasExclusions &&
              threadContext.includeSemanticRecall &&
              !peerMessage &&
              (run.trigger === "user" || run.trigger === "follow_up")
                ? deps.localEmbedding
                : undefined,
          }),
      hiddenTasks
        ? Promise.resolve("")
        : org
          ? loadAgentTaskLiveContext(deps, {
              spaceId: run.spaceId,
              botId: bot.id,
              userId: run.userId,
            })
          : loadAgentScratchpadContext(deps, {
              spaceId: run.spaceId,
              botId: bot.id,
            }),
      savedContextHidden
        ? Promise.resolve(undefined)
        : loadAgentTicketContext(deps, {
            spaceId: run.spaceId,
            text: task.prompt,
          }),
      recallPromise,
    ]);
  const semanticMemoryEnabled = Boolean(semanticMemory) && !savedContextHidden;
  let recalledMemory = "";
  let recallSucceeded = false;
  if (recalled) {
    if (recalled.ok) {
      const stored = recalled.value.filter((memory) => !memory.external);
      recallSucceeded = stored.length > 0;
      // Provider extraction and recall return derived knowledge, even when the original
      // conversation was this bot's own. Storage cannot promote it to owner authority.
      recalledMemory = stored.length ? formatRecalledMemory(stored) : "";
    } else {
      reportRecallFailure(recalled);
    }
  }
  if (!compactedHistory.usedLocalSummary) {
    history = history.slice(
      -historyWindowSize({
        semanticMemoryEnabled: semanticMemoryEnabled && !thread.historyCompactionSummary,
        compacted,
        recallSucceeded,
      }),
    );
  }
  return {
    history,
    historyMessages,
    firstReplaySeq: Math.max(parts.thread.startSeq ?? 0, (replayAfter ?? -1) + 1),
    currentTurnMessage,
    turnBlocks,
    currentRunRequiresImageInput,
    groupReplyOptional,
    allowSilentEmptyRun,
    emptyResponseText,
    discovered,
    currentTurnImages,
    memoryContext,
    scratchpadContext,
    ticketContext,
    semanticMemoryEnabled,
    recalledMemory,
    loadsSavedContext: Boolean(
      memoryContext || scratchpadContext || ticketContext || recalledMemory,
    ),
  };
}

export type TurnContext = Awaited<ReturnType<typeof loadTurnContext>>;
