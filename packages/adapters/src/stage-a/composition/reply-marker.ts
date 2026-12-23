import { ClientError } from "@rakazo/core";
import { isPublicModelText } from "./persona-prompt.js";
import { cloudPolicy, guardSources } from "./source-guard.js";

// Only a short, explicitly required reply suffix in the authenticated policy.
// Never derive it from the prompt, history, a tool, or an untrusted charter.
export function requiredReplyMarker(sources: Parameters<typeof cloudPolicy>[0]) {
  const policy = cloudPolicy(sources);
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
    !/(必须|务必|应当|一定)[^。！？；\n]{0,16}(附|加|带|标|包含)[^。！？；\n]{0,15}$/.test(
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
