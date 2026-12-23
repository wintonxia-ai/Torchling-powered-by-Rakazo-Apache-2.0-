import { isDeepStrictEqual } from "node:util";
import type { Context } from "@earendil-works/pi-ai";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { HistoryItem, StepRequest } from "@rakazo/contracts/stage-a";
import { businessHistoryText } from "@rakazo/core";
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
function invalid(): never {
  throw Error("出站历史与本轮输入不一致");
}

type Row = Record<string, unknown>;
function text(value: unknown) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value) || !value.length) return invalid();
  return value
    .map((part) => {
      if (
        !part ||
        !["text", "input_text", "output_text"].includes(part.type) ||
        typeof part.text !== "string" ||
        Object.keys(part).length !== 2
      )
        return invalid();
      return part.text;
    })
    .join("");
}

// Only Pi's in-memory turn (captured before provider serialization) can extend the
// authorized step. Never infer the expected tool transcript from the HTTP body.
function afterTools(step: StepRequest, tail: Context["messages"], expected: Row[]) {
  if (!tail.length) return step;
  const [a, b, c, d, e, f, history, latest] = step.layers;
  const next: HistoryItem[] = [...history, { role: "user", currentTurn: true, fragments: latest }];
  const pending = new Map<string, string>();
  const result = (body: string) => [{ source: "tool", trust: "untrusted", body }] as const;
  for (const message of tail) {
    if (message.role === "assistant") {
      if (pending.size) invalid();
      const calls = message.content.filter((p) => p.type === "toolCall");
      const content = message.content
        .filter((p) => p.type === "text")
        .map((p) => p.text)
        .join("");
      if (!calls.length) invalid();
      const tool_calls = calls.map((call) => {
        if (!step.tools.some((t) => t.name === call.name)) invalid();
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
        invalid();
      const content = message.content
        .map((part) => (part.type === "text" ? part.text : invalid()))
        .join("\n");
      next.push({ role: "tool", toolCallId: message.toolCallId, fragments: result(content) });
      expected.push({ role: "tool", content, tool_call_id: message.toolCallId });
    } else invalid();
  }
  return buildStepRequest([a, b, c, d, e, f, next, []], step.tools);
}

export function checkBody(
  body: string,
  step: StepRequest,
  attempt?: { api: string; tail: Context["messages"]; emptyReasoning?: boolean },
) {
  const data = JSON.parse(body);
  checkModelData(data, null);
  const messages = data.messages ?? data.input;
  if (!Array.isArray(messages) || (data.messages && data.input)) throw Error("发送协议未获准");
  const chat = attempt?.api === "openai-completions";
  const visible = messages.filter((m: Row, i: number) => {
    if (m.role !== "system" && m.role !== "developer") return true;
    if (i !== 0) invalid();
    return false;
  });
  const { history, prompt } = encodeConversation(step);
  const rows: Row[] = [...history, { role: "user", content: prompt }];
  if (history[0]?.role === "assistant") rows.unshift({ role: "user", content: CONVERSATION_START });
  const projected = afterTools(step, attempt?.tail ?? [], rows);
  const expected = chat ? (normalizeMessages(rows, {}) ?? rows) : rows;
  if (visible.length !== expected.length) invalid();
  for (const [i, item] of expected.entries()) {
    const message = visible[i];
    const content = message.content === null ? null : text(message.content);
    if (item.role !== message.role || item.content !== content) invalid();
    // Some reasoning-capable Chat Completions models require Pi to serialize
    // an empty assistant field. Derive it from the trusted model, never the body.
    const serialized =
      chat && attempt?.emptyReasoning && item.role === "assistant"
        ? { ...item, reasoning_content: "" }
        : item;
    if (chat && !isDeepStrictEqual({ ...message, content }, serialized)) invalid();
  }
  const names = (data.tools ?? []).map(
    (item: { function?: { name: string }; name: string }) => item.function?.name ?? item.name,
  );
  if (names.length !== step.tools.length || step.tools.some((tool) => !names.includes(tool.name)))
    throw Error("未获准的工具");
  return projected;
}
