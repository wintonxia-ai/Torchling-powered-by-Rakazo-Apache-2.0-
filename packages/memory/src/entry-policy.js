// Pure entry rules shared by the tool's preview and the transactional Markdown writer.
// The initial Markdown heading and explicit pins survive automatic eviction.
export function isPinnedEntry(line) {
  return /^\s*(?:#{1,6}\s|(?:[-*+]\s+)?(?:📌|\[(?:pin(?:ned)?|core|置顶|核心)\]|(?:pin(?:ned)?|core|置顶|核心)\s*[:：]|<!--\s*pin(?:ned)?\s*-->))/iu.test(
    line,
  );
}

const CREDENTIALS = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/i,
  /\bbearer\s+[\w~+./=-]{4,}/i,
  /\b(?:sk-(?:proj-|ant-)?[\w-]{10,}|(?:sk|rk)_(?:live|test)_[\w-]{8,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|xox[baprs]-[\w-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,})\b/,
  /(?:api[ _-]?key|(?:access|refresh|auth)[ _-]?token|client[ _-]?secret|private[ _-]?key|secret[ _-]?key|pass(?:word|wd)|pwd|token|密码|口令|密钥|秘钥|令牌|税号|纳税人识别号)["']?\s*(?:[:=：]|为|是|\bis\b)\s*["']?[^\s"'，,;；]+/iu,
  /\bapi[ _-]?key\s+[\w-]{10,}/i,
  /(?:密码|口令|密钥|秘钥|令牌|税号)\s+[\w!@#$%^&*+./=-]{4,}/u,
  /\b(?:https?|postgres(?:ql)?|mysql|redis):\/\/[^\s/:]+:[^\s@]+@/i,
];

export function containsMemoryCredential(text) {
  const normalized = text.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/gu, "");
  return CREDENTIALS.some((pattern) => pattern.test(normalized));
}

export function partitionMemory(content, maxBytes) {
  let bytes = Buffer.byteLength(content);
  if (bytes <= maxBytes) return { active: content, archived: "" };
  const active = [];
  const archived = [];
  // Line order is insertion order. Preserve each retained line's original bytes.
  for (const line of content.split(/(?<=\n)/)) {
    if (bytes > maxBytes && !isPinnedEntry(line)) {
      bytes -= Buffer.byteLength(line);
      archived.push(line);
    } else active.push(line);
  }
  // Pins alone can exceed the cap. It is softer than the no-eviction guarantee.
  return { active: active.join(""), archived: archived.join("") };
}

export { rankMemoryPassages } from "./tokenizer-bm25.ts";
