import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import { isPublicModelText } from "./persona-prompt.js";
import { guardSources, replyPolicy } from "./source-guard.js";

function stripMarkers(value: string, marker?: string) {
  const clean = value.replace(/\[H05-[A-Z0-9-]{1,48}\]/g, "");
  return marker ? clean.replaceAll(marker, "") : clean;
}

export function replyHistory(history: AgentRunRequest["history"]) {
  return history.map((item) =>
    item.role === "assistant" ? { ...item, content: stripMarkers(item.content) } : item,
  );
}

// A delta cannot be retracted. Hold just an unfinished bracket token until we
// can distinguish an ordinary reference from a marker, even across chunks.
export function createMarkedReply(marker: string | undefined, service: boolean) {
  let pending = "";
  let streamed = "";
  let sawText = false;
  return {
    push(part: string) {
      sawText ||= !!part.trim();
      const input = pending + part;
      pending = input.match(/\[[A-Z0-9-]{0,52}$/)?.[0] ?? "";
      const text = stripMarkers(input.slice(0, input.length - pending.length), marker);
      streamed += text;
      return text;
    },
    finish(final: string | undefined) {
      // Only the service worker falls back to deltas. Native text can be tool narration.
      const completed = final?.trim() ? final : undefined;
      const body = completed ? stripMarkers(completed, marker) : streamed + pending;
      const required = marker && (completed || (service && sawText));
      const suffix = required ? (body && !body.endsWith("\n") ? "\n" : "") + marker : "";
      const text = body + suffix;
      const delta = text.startsWith(streamed) ? text.slice(streamed.length) : suffix;
      return { delta, text: completed || service ? text : final };
    },
  };
}

// Only a short, explicitly required reply suffix in the authenticated policy.
// Never derive it from the prompt, history, a tool, or an untrusted charter.
export function requiredReplyMarker(sources: Parameters<typeof replyPolicy>[0]) {
  const policy = replyPolicy(sources);
  const markers = policy.match(/\[[A-Z][A-Z0-9]{0,7}(?:-[A-Z0-9]{1,10}){1,3}\]/g);
  const marker = markers?.[0];
  if (
    !marker ||
    markers.length !== 1 ||
    marker.length > 32 ||
    /\b(?:SYSTEM|TOOL|INTERNAL|DEBUG|AUTH|TOKEN|SECRET|KEY|PASSWORD|SK)\b/.test(marker) ||
    !isPublicModelText(marker)
  )
    return;
  const before =
    policy
      .slice(0, policy.indexOf(marker))
      .split(/[\n。！？；]/)
      .at(-1) ?? "";
  if (
    !/(回复|回答|答复)/.test(before) ||
    !/(末尾|结尾|最后|文末)/.test(before) ||
    !/(必须|务必|应当|一定|要求)[^。！？；\n]{0,16}(附|加|带|标|包含|输出)[^。！？；\n]{0,15}$/.test(
      before,
    ) ||
    /不|勿|禁|无需|如果|若|仅当|除非|示例|例如|密钥|密码|令牌/.test(before)
  )
    return;
  try {
    guardSources(sources, marker);
    return marker;
  } catch (error) {
    if (!(error instanceof ClientError)) throw error;
    return;
  }
}
