import type { ThreadMessage } from "@rakazo/contracts";

type Evidence = { runId: string; callId: string; skillId: string; digest: string };
const header =
  /(?:^|\r?\n)[ \t]*(?:\[[ \t]*(?:tool calls this reply made|工具调用回执|技能读取回执)[ \t]*\]|(?:tool calls this reply made|工具调用回执|技能读取回执)[ \t]*[:：])[ \t]*(?:\r?\n|$)/iu;
const entry =
  /(?:^|\n)\s*[-*•]\s*(?:Skill read|skill_read)\s*\((?:succeeded|passed|ok|成功|已验证)\)/iu;
const assertion =
  /技能读取\s*[（(]?\s*(?:已验证|已通过|验证成功|成功)\s*[）)]?|已通过\s*skill[ _]read\s*(?:验证|读取|核验)|已(?:完成|成功)调用\s*skill[ _]read/iu;
const success =
  /(?:运行号|调用号|callId|runId)\s*[:：\s]+([a-z0-9_-]{3,})[\s\S]{0,160}?(?:skill-read-succeeded|skill_read\s*[（(]?\s*(?:成功|succeeded|已验证))|(?:skill-read-succeeded)[\s\S]{0,160}?(?:运行号|调用号|callId|runId)\s*[:：\s]+([a-z0-9_-]{3,})/iu;
const fields =
  /(运行号|调用号|callId|runId|技能编号|skillId|SHA-256)\s*[:：\s]+([a-z0-9_-]+(?::[a-z0-9_-]+)*)/giu;

// A digest is only meaningful for the call it accompanies. Never combine evidence
// from different reads, even when the same revision was used more than once.
function suspicious(text: string, reads: readonly Evidence[]) {
  const claim = assertion.test(text);
  const statedSuccess = success.test(text);
  const tokens = [...text.matchAll(fields)];
  const hasDigest = tokens.some(
    (m) => m[1]?.toLowerCase() === "sha-256" && /^[a-f0-9]{12,64}$/i.test(m[2] ?? ""),
  );
  if (!claim && !statedSuccess && !hasDigest) return false;
  let run: string | undefined,
    call: string | undefined,
    skill: string | undefined,
    digest: string | undefined;
  let matched = false;
  function valid() {
    if (!call && !run) return true;
    if (!call || (!digest && !statedSuccess)) return false;
    if (claim && !digest) return false;
    matched = true;
    return reads.some(
      (r) =>
        r.callId === call &&
        (!run || r.runId === run) &&
        (!skill || r.skillId === skill) &&
        (!digest || r.digest.startsWith(digest)),
    );
  }
  for (const [, name, value] of tokens) {
    if (!name || !value) continue;
    const key = name.toLowerCase();
    if (key === "sha-256") {
      if (!/^[a-f0-9]{12,64}$/i.test(value)) continue;
      if (digest && (call || run) && value.toLowerCase() !== digest) return true;
      digest = value.toLowerCase();
      continue;
    }
    const isRun = key === "runid" || key === "运行号";
    const isCall = key === "callid" || key === "调用号";
    if ((isCall && call) || (isRun && run) || (call && digest && isRun)) {
      if (!valid()) return true;
      call = undefined;
      digest = undefined;
      skill = undefined;
      if (isRun) run = undefined;
    }
    if (isRun) run = value;
    else if (isCall) call = value;
    else {
      if (skill && skill !== value) return true;
      skill = value;
    }
  }
  return !valid() || ((claim || statedSuccess) && !matched);
}

export function detectSpoofedSkillReceipt(
  blocks: ThreadMessage["blocks"],
  verifiedReads: readonly Evidence[],
) {
  const parts = blocks.flatMap((b) => (b.kind === "text" ? [b.text] : []));
  // Block boundaries separate fields, but only source line breaks delimit headings.
  const joined = parts.join("");
  if (header.test(joined) || entry.test(joined)) return true;
  const text = parts.join("\n");
  if (suspicious(text, verifiedReads)) return true;
  if (parts.length < 2) return false;
  // Avoid joining a complete call ID to the SHA label of the next field.
  const fieldsIntact = parts
    .map((part, index) => {
      const previous = parts[index - 1] ?? "";
      return /(?:运行号|调用号|callId|runId|技能编号|skillId|SHA-256)\s*[:：\s]+[a-z0-9_:-]+\s*$/iu.test(
        previous,
      ) && /^(?:运行号|调用号|callId|runId|技能编号|skillId|SHA-256)\s*[:：\s]/iu.test(part)
        ? "\n" + part
        : part;
    })
    .join("");
  return suspicious(fieldsIntact, verifiedReads);
}
