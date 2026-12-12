const hidden = "[已隐藏]";
const sensitive =
  /authorization|cookie|password|passphrase|secret|api.?key|credential|access.?token|refresh.?token|private.?key|signature/i;
const restricted =
  /^(arguments|result|output|image_url|file_data|data|url|audio|thinking|signature|metadata|reasoning_content)$/i;
const publicStrings = new Set([
  "role",
  "type",
  "model",
  "name",
  "id",
  "tool_call_id",
  "tool_choice",
  "reasoning_effort",
  "service_tier",
  "finish_reason",
]);
function scrub(value: string) {
  return value
    .replace(
      /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/gi,
      hidden,
    )
    .replace(
      /(?:bearer|basic)\s+[\w.+/=-]+|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]+/gi,
      hidden,
    )
    .replace(
      /((?:password|api[_-]?key|secret|access[_-]?token|密码|密钥)\s*[:=：]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      "$1" + hidden,
    )
    .replace(/https?:\/\/[^\s)]+[?@][^\s)]*/gi, hidden);
}
/** Preserve native JSON ordering and nesting. Only expose message text with a known, owned source. */
export function redactWirePayload(json: unknown, visibleTexts: ReadonlySet<string>, roleFragments: readonly string[] = []) {
  function visit(value: unknown, field: string, depth: number, blocked = false, system = false): unknown {
    if (depth > 40 || sensitive.test(field) || restricted.test(field)) return hidden;
    if (Array.isArray(value)) return value.map((v) => visit(v, field, depth + 1, blocked, system));
    if (value && typeof value === "object") {
      const entry = value as Record<string, unknown>;
      const protectedContent =
        blocked ||
        entry.role === "tool" ||
        entry.role === "function" ||
        entry.type === "tool_result";
      return Object.fromEntries(
        Object.entries(entry).map(([k, v]) => [k, visit(v, k, depth + 1, protectedContent, system || (depth === 0 && ["instructions","system","systemInstruction"].includes(k)) || (["system","developer"].includes(String(entry.role)) && k === "content"))]),
      );
    }
    if (typeof value !== "string") return blocked ? hidden : value;
    if (publicStrings.has(field) && /^[\w.:/-]{1,160}$/.test(value)) return scrub(value);
    if (blocked) return hidden;
    if (visibleTexts.has(value)) return scrub(value);
    if (system && ["instructions","system","content","text"].includes(field)) {
      const cleaned = scrub(value);
      for (const fragment of roleFragments) {
        const excerpt = scrub(fragment);
        const start = cleaned.indexOf(excerpt);
        if (excerpt && value.includes(fragment) && start >= 0) {
          return (start ? hidden + "\n" : "") + excerpt +
            (start + excerpt.length < cleaned.length ? "\n" + hidden : "");
        }
      }
    }
    return hidden;
  }
  return visit(json, "", 0);
}
