import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Context } from "@earendil-works/pi-ai";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { HistoryItem, StepRequest } from "@rakazo/contracts/stage-a";
import { businessHistoryText } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import { TOOL_IMAGES_LABEL, TOOL_IMAGES_TEXT } from "../../messaging/automated-messages.prompt.js";
import { normalizeMessages } from "../../runtime/chat-completions-compat.js";
import { CONVERSATION_START } from "../../runtime/context/history-replay.prompt.js";
import { speakerText } from "../../runtime/pi/pi-runtime-history.js";
import { buildStepRequest, checkModelData } from "../schedule/step-request.js";

const fragment = (body: string) => ({ body, source: "conversation", trust: "untrusted" }) as const;
export function conversation({
  history,
  prompt,
  sourceMessageId,
  promptSpeaker,
}: Pick<AgentRunRequest, "history" | "prompt" | "sourceMessageId" | "promptSpeaker">) {
  // Resolve identity before projecting history to text. An earlier identical turn is still history.
  const prior = history.filter(
    (x, i) =>
      x.role !== "system" &&
      x.content &&
      (x.role !== "assistant" || x.content.trim()) &&
      !(
        x.role === "user" &&
        (sourceMessageId
          ? x.id === sourceMessageId
          : i === history.length - 1 && !x.id && x.content === prompt)
      ),
  );
  const current = promptSpeaker ? speakerText(promptSpeaker, prompt) : prompt;
  return {
    history: prior.flatMap((x) => {
      const content = businessHistoryText(x.content);
      return content.trim() ? [{ role: x.role, fragments: [fragment(content)] }] : [];
    }),
    latest: [fragment(current)],
  };
}
export function encodeConversation(step: StepRequest) {
  return {
    history: step.layers[6].map((h) => ({
      role: h.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: h.fragments.map((f) => f.body).join("\n"),
    })),
    prompt: step.layers[7].map((f) => f.body).join("\n"),
    promptSpeaker: undefined,
  };
}
const mismatchCodes = [
  "content-shape",
  "part",
  "pending",
  "call-missing",
  "tool-denied",
  "call-duplicate",
  "result-id",
  "result-part",
  "tail-role",
  "system-position",
  "count",
  "role",
  "content",
  "reasoning",
  "fields",
] as const;
type Mismatch = (typeof mismatchCodes)[number];
class MismatchError extends Error {
  constructor(
    readonly code: Mismatch,
    readonly index: number,
    message: string,
  ) {
    super(message);
  }
}
export function logToolReplyMismatch(runId: string, message: string) {
  const match =
    /^出站历史与本轮输入不一致 \[([a-z-]+)@(\d{1,9})(?:\/\d+)?\] \[(\d{1,9})\/(\d{1,9})\]/u.exec(
      message,
    );
  const code = mismatchCodes.find((value) => value === match?.[1]);
  if (match && code)
    getLogger().warn("run.tool-reply.mismatch", {
      code,
      index: Number(match[2]),
      tailLength: Number(match[3]),
      round: Number(match[4]),
      runPrefix: runPrefix(runId),
    });
}
function runPrefix(runId: string) {
  return createHash("sha256").update(runId).digest("hex").slice(0, 9);
}
function invalid(code: Mismatch, index: number, count?: number): never {
  // Only fixed codes and numeric positions may reach diagnostics.
  throw new MismatchError(
    code,
    index,
    "出站历史与本轮输入不一致 [" +
      code +
      "@" +
      index +
      (count === undefined ? "" : "/" + count) +
      "]",
  );
}

type Row = Record<string, unknown>;
function text(value: unknown, index: number) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value) || !value.length) return invalid("content-shape", index);
  return value
    .map((part) => {
      if (
        !part ||
        !["text", "input_text", "output_text"].includes(part.type) ||
        typeof part.text !== "string" ||
        Object.keys(part).length !== 2
      )
        return invalid("part", index);
      return part.text;
    })
    .join("");
}

// Only Pi's in-memory turn (captured before provider serialization) can extend the
// authorized step. Never infer the expected tool transcript from the HTTP body.
function afterTools(
  step: StepRequest,
  tail: Context["messages"],
  expected: Row[],
  chat: boolean,
  sentTools?: readonly (readonly { name: string }[])[],
  acceptsImages = true,
) {
  let round = 0;
  if (!tail.length) return step;
  const [a, b, c, d, e, f, history, latest] = step.layers;
  const next: HistoryItem[] = [...history, { role: "user", currentTurn: true, fragments: latest }];
  const pending = new Map<string, string>();
  const result = (body: string) => [{ source: "tool", trust: "untrusted", body }] as const;
  const seen = new Set<string>();
  let toolImages: { type: "image_url"; image_url: { url: string } }[] = [];
  const flushToolImages = () => {
    if (!toolImages.length) return;
    if (chat) {
      expected.push({
        role: "user",
        content: [{ type: "text", text: TOOL_IMAGES_TEXT }, ...toolImages],
      });
    }
    toolImages = [];
  };
  for (const [index, message] of tail.entries()) {
    if (message.role !== "toolResult") flushToolImages();
    if (
      message.role === "system" &&
      sentTools &&
      message.content === "" &&
      !pending.size &&
      round > 0 &&
      Object.keys(message).every((k) =>
        ["role", "content", "timestamp", "toolsAdded", "toolsRemoved"].includes(k),
      )
    ) {
      // Pi records a local tool-set delta on a blank system message. It never
      // becomes text. Validate both sides against the two authorized sends.
      const before = sentTools[round - 1]!;
      const after = sentTools[round] ?? step.tools;
      const delta = (a: typeof before, b: typeof before) =>
        a
          .filter((x) => !b.some((y) => x.name === y.name))
          .map((t) => t.name)
          .sort();
      const added = delta(after, before),
        removed = delta(before, after);
      if (
        !(added.length + removed.length) ||
        !isDeepStrictEqual(added, (message.toolsAdded ?? []).map((t) => t.name).sort()) ||
        !isDeepStrictEqual(removed, (message.toolsRemoved ?? []).map((t) => t.name).sort())
      )
        invalid("tool-denied", index);
      continue;
    }
    if (message.role === "assistant") {
      if (pending.size) invalid("pending", index, pending.size);
      const calls = message.content.filter((p) => p.type === "toolCall");
      const content = message.content
        .filter((p) => p.type === "text")
        // Pi omits whitespace-only blocks, but preserves every byte of nonblank text.
        .filter((p) => !chat || p.text.trim().length > 0)
        .map((p) => p.text)
        .join("");
      if (!calls.length) invalid("call-missing", index);
      // A transition is authorized on the preceding request only. Recheck the
      // transcript against that exact dispatch, never a union of mode tools.
      const advertised = sentTools ? sentTools[round++] : step.tools;
      const tool_calls = calls.map((call) => {
        if (!advertised?.some((t) => t.name === call.name)) invalid("tool-denied", index);
        if (seen.has(call.id)) invalid("call-duplicate", index);
        seen.add(call.id);
        pending.set(call.id, call.name);
        const fn = { name: call.name, arguments: JSON.stringify(call.arguments) };
        next.push({
          role: "assistant",
          toolCallId: call.id,
          fragments: result(JSON.stringify({ content, ...fn })),
        });
        return { type: "function", id: call.id, function: fn };
      });
      expected.push({ role: "assistant", content: content || null, tool_calls });
    } else if (message.role === "toolResult") {
      if (
        pending.get(message.toolCallId) !== message.toolName ||
        !pending.delete(message.toolCallId)
      )
        invalid("result-id", index);
      const textParts: string[] = [];
      let hasImages = false;
      let previousWasImageOmitted = false;
      const omittedImageText = "(tool image omitted: model does not support images)";
      for (const part of message.content) {
        if (part.type === "text") {
          textParts.push(part.text);
          previousWasImageOmitted = part.text === omittedImageText;
        } else if (
          part.type === "image" &&
          typeof part.mimeType === "string" &&
          typeof part.data === "string"
        ) {
          if (acceptsImages) {
            hasImages = true;
            toolImages.push({
              type: "image_url",
              image_url: { url: `data:${part.mimeType};base64,${part.data}` },
            });
          } else if (!previousWasImageOmitted) {
            textParts.push(omittedImageText);
            previousWasImageOmitted = true;
          }
        } else {
          invalid("result-part", index);
        }
      }
      const joined = textParts.join("\n");
      const content =
        joined.trim().length > 0
          ? joined
          : hasImages
            ? "(see attached image)"
            : chat
              ? "(no tool output)"
              : joined;
      next.push({ role: "tool", toolCallId: message.toolCallId, fragments: result(content) });
      expected.push({ role: "tool", content, tool_call_id: message.toolCallId });
    } else invalid("tail-role", index);
  }
  flushToolImages();
  if (pending.size) invalid("pending", tail.length, pending.size);
  return buildStepRequest([a, b, c, d, e, f, next, []], step.tools);
}

function matchesToolImageMessage(message: Row, item: Row): boolean {
  if (isDeepStrictEqual(message, item)) return true;
  if (
    item.role !== "user" ||
    !Array.isArray(item.content) ||
    item.content.length < 2 ||
    !isDeepStrictEqual(item.content[0], { type: "text", text: TOOL_IMAGES_TEXT })
  ) {
    return false;
  }
  return isDeepStrictEqual(message, {
    ...item,
    content: [{ type: "text", text: TOOL_IMAGES_LABEL }, ...item.content.slice(1)],
  });
}

type Attempt = {
  api: string;
  tail: Context["messages"];
  emptyReasoning?: boolean;
  acceptsImages?: boolean;
  runId?: string;
  replay?: string[][];
  live?: string[][];
};
export function checkBody(
  body: string,
  step: StepRequest,
  attempt?: Attempt,
  sentTools?: readonly StepRequest["tools"][],
) {
  try {
    return verifyBody(body, step, attempt, sentTools);
  } catch (error) {
    if (error instanceof MismatchError && attempt?.runId) {
      const tailLength = attempt.tail.length,
        round = attempt.tail.filter((m) => m.role === "assistant").length;
      getLogger().warn("stage-a.outbound.mismatch", {
        code: error.code,
        index: error.index,
        tailLength,
        round,
        runPrefix: runPrefix(attempt.runId),
      });
      error.message += " [" + tailLength + "/" + round + "]";
    }
    throw error;
  }
}

function verifyBody(
  body: string,
  step: StepRequest,
  attempt?: Attempt,
  sentTools?: readonly StepRequest["tools"][],
) {
  const data = JSON.parse(body);
  checkModelData(data, null);
  const messages = data.messages ?? data.input;
  if (!Array.isArray(messages) || (data.messages && data.input)) throw Error("发送协议未获准");
  const chat = attempt?.api === "openai-completions";
  const visible = messages.filter((m: Row, i: number) => {
    if (m.role !== "system" && m.role !== "developer") return true;
    if (i !== 0) invalid("system-position", i);
    return false;
  });
  const { history, prompt } = encodeConversation(step);
  const rows: Row[] = [...history, { role: "user", content: prompt }];
  if (history[0]?.role === "assistant") rows.unshift({ role: "user", content: CONVERSATION_START });
  // An outside read can withdraw the last paid tool. Its historical delta
  // still needs the original dispatches even if this attempt has no paid binding.
  const namesOnly = (names: string[]) => names.map((name) => ({ name }));
  const projected = afterTools(
    step,
    attempt?.tail ?? [],
    rows,
    chat,
    attempt?.replay?.length
      ? [...attempt.replay.map(namesOnly), ...(sentTools ?? attempt.live?.map(namesOnly) ?? [])]
      : sentTools,
    attempt?.acceptsImages ?? true,
  );
  // Pi serializes required placeholders before the compatibility pass. They
  // prevent adjacent assistant messages from being merged as plain text.
  const serialized =
    chat && attempt?.emptyReasoning
      ? rows.map((row) => (row.role === "assistant" ? { ...row, reasoning_content: "" } : row))
      : rows;
  const expected = chat ? (normalizeMessages(serialized, {}) ?? serialized) : serialized;
  if (visible.length !== expected.length) invalid("count", visible.length, expected.length);
  for (const [i, item] of expected.entries()) {
    const message = visible[i];
    if (Array.isArray(item.content)) {
      if (item.role !== message.role || !matchesToolImageMessage(message, item))
        invalid("content", i);
      continue;
    }
    const content = message.content === null ? null : text(message.content, i);
    if (item.role !== message.role) invalid("role", i);
    if (item.content !== content) invalid("content", i);
    if (chat && !isDeepStrictEqual({ ...message, content }, item))
      invalid(message.reasoning_content !== item.reasoning_content ? "reasoning" : "fields", i);
  }
  const names = (data.tools ?? []).map(
    (item: { function?: { name: string }; name: string }) => item.function?.name ?? item.name,
  );
  if (names.length !== step.tools.length || step.tools.some((tool) => !names.includes(tool.name)))
    throw Error("未获准的工具");
  return projected;
}
