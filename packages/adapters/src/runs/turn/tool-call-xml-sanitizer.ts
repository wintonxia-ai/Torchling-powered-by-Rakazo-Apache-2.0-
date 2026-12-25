export const RAW_TOOL_CALL_FALLBACK_TEXT =
  "当前会话未能直接读取或检索对应微盘文件，请使用 `@文档` 直接引用目标文件、上传附件，或稍后重试。";

type BlockRule = {
  /** Exact opening prefix (case-insensitive) used to detect candidate prefixes while streaming. */
  openPrefix: string;
  /** Matches the opening tag at index 0. */
  openMatch: RegExp;
  /** Matches the closing tag anywhere in the remaining buffer. */
  closeMatch: RegExp;
  /** Minimum closing tag length held back while searching inside an active block. */
  closeTail: number;
};

const BLOCK_RULES: readonly BlockRule[] = [
  {
    openPrefix: "<tool_call",
    openMatch: /^<tool_call(?:\s[^>]*)?>/i,
    closeMatch: /<\/tool_call\s*>/i,
    closeTail: 16,
  },
  {
    openPrefix: "<tool_calls",
    openMatch: /^<tool_calls(?:\s[^>]*)?>/i,
    closeMatch: /<\/tool_calls\s*>/i,
    closeTail: 17,
  },
  {
    openPrefix: "<function_call",
    openMatch: /^<function_call(?:\s[^>]*)?>/i,
    closeMatch: /<\/function_call\s*>/i,
    closeTail: 20,
  },
  {
    openPrefix: "<minimax:tool_call",
    openMatch: /^<minimax:tool_call(?:\s[^>]*)?>/i,
    closeMatch: /<\/minimax:tool_call\s*>/i,
    closeTail: 24,
  },
  {
    openPrefix: "<invoke",
    openMatch: /^<invoke(?:\s+[^>]*)?>/i,
    closeMatch: /<\/invoke\s*>/i,
    closeTail: 13,
  },
  {
    openPrefix: "<function=",
    openMatch: /^<function=[A-Za-z0-9_.:-]+(?:\s[^>]*)?>/i,
    closeMatch: /<\/function\s*>/i,
    closeTail: 15,
  },
  {
    openPrefix: "<parameter=",
    openMatch: /^<parameter=[A-Za-z0-9_.:-]+(?:\s[^>]*)?>/i,
    closeMatch: /<\/parameter\s*>/i,
    closeTail: 16,
  },
  {
    openPrefix: "<|tool_calls_section_begin|>",
    openMatch: /^<\|tool_calls_section_begin\|>/i,
    closeMatch: /<\|tool_calls_section_end\|>/i,
    closeTail: 30,
  },
  {
    openPrefix: "<|tool_call_begin|>",
    openMatch: /^<\|tool_call_begin\|>/i,
    closeMatch: /<\|tool_call_end\|>/i,
    closeTail: 20,
  },
  {
    openPrefix: "<|tool_call|>",
    openMatch: /^<\|tool_call\|>/i,
    closeMatch: /<\|\/tool_call\|>/i,
    closeTail: 18,
  },
  {
    openPrefix: "<｜tool▁calls▁begin｜>",
    openMatch: /^<｜tool▁calls▁begin｜>/i,
    closeMatch: /<｜tool▁calls▁end｜>/i,
    closeTail: 24,
  },
  {
    openPrefix: "<｜tool▁call▁begin｜>",
    openMatch: /^<｜tool▁call▁begin｜>/i,
    closeMatch: /<｜tool▁call▁end｜>/i,
    closeTail: 23,
  },
];

const STRAY_CLOSING_PREFIXES = [
  "</tool_call",
  "</tool_calls",
  "</function_call",
  "</minimax:tool_call",
  "</invoke",
  "</function",
  "</parameter",
  "<|/tool_call|>",
  "<|tool_call_end|>",
  "<|tool_calls_section_end|>",
  "<｜tool▁call▁end｜>",
  "<｜tool▁calls▁end｜>",
] as const;

const STRAY_CLOSING_MATCH =
  /^(?:<\/(?:tool_calls?|function_call|minimax:tool_call|invoke|function|parameter)\s*>|<\|(?:\/tool_call|tool_call_end|tool_calls_section_end)\|>|<｜tool▁calls?▁end｜>)/i;

const ALL_PREFIXES: readonly string[] = [
  ...BLOCK_RULES.map((r) => r.openPrefix),
  ...STRAY_CLOSING_PREFIXES,
];

const MAX_TAG_HEADER_LEN = 256;

function couldBeTagPrefix(slice: string): boolean {
  if (!slice.startsWith("<")) return false;
  if (slice.length > MAX_TAG_HEADER_LEN) return false;
  const lower = slice.toLowerCase();
  for (const prefix of ALL_PREFIXES) {
    if (prefix.startsWith(lower)) return true;
    if (lower.startsWith(prefix)) {
      // Opening tag already matched prefix; wait until closing '>' unless disallowed newline appears
      if (prefix.endsWith(">")) return false;
      const nextChar = lower[prefix.length];
      if (prefix.endsWith("=")) {
        // <function=name...> or <parameter=name...>
        return !slice.includes(">") && !slice.includes("\n");
      }
      if (prefix.startsWith("</")) {
        // </tool_call >
        return (
          (nextChar === undefined || nextChar === ">" || nextChar === " " || nextChar === "\t") &&
          !slice.includes(">")
        );
      }
      // <tool_call ...> / <invoke ...>
      if (
        nextChar === undefined ||
        nextChar === ">" ||
        nextChar === " " ||
        nextChar === "\t" ||
        nextChar === "\r" ||
        nextChar === "\n"
      ) {
        return !slice.includes(">");
      }
    }
  }
  return false;
}

function matchBlockOpen(slice: string): { rule: BlockRule; length: number } | undefined {
  for (const rule of BLOCK_RULES) {
    const m = rule.openMatch.exec(slice);
    if (m) return { rule, length: m[0].length };
  }
  return undefined;
}

function normalizeStrippedText(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export interface ToolCallXmlSanitizeResult {
  text: string;
  stripped: boolean;
}

export interface ToolCallXmlFinishResult {
  delta: string;
  text: string | undefined;
  stripped: boolean;
  fallbackApplied: boolean;
}

export interface ToolCallXmlSanitizer {
  push(chunk: string): string;
  flush(): string;
  finish(finalText?: string, opts?: { allowFallback?: boolean }): ToolCallXmlFinishResult;
  wasStripped(): boolean;
}

/**
 * Streaming + final sanitizer that strips raw `<tool_call>...</tool_call>`,
 * `<function=...>...</function>`, `<|tool_call|>`, and similar raw XML/sentinel
 * tool invocations outside Markdown fenced code blocks and inline code spans.
 */
export function createToolCallXmlSanitizer(): ToolCallXmlSanitizer {
  let pending = "";
  let emitted = "";
  let stripped = false;
  let atLineStart = true;
  let fence: { char: "`" | "~"; len: number } | null = null;
  let inlineCodeLen = 0;
  let activeBlock: BlockRule | null = null;

  function process(final: boolean): string {
    let out = "";
    let i = 0;

    while (i < pending.length) {
      // 1. Inside an active raw tool-call XML block: suppress until closing tag.
      if (activeBlock) {
        const rest = pending.slice(i);
        const closed = activeBlock.closeMatch.exec(rest);
        if (closed) {
          i += closed.index + closed[0].length;
          activeBlock = null;
          stripped = true;
          continue;
        }
        if (final) {
          i = pending.length;
          activeBlock = null;
          stripped = true;
          break;
        }
        // Keep only enough tail to detect a closing tag split across chunks.
        const keep = Math.min(rest.length, activeBlock.closeTail);
        i = pending.length - keep;
        break;
      }

      // 2. Inside a Markdown fenced code block: emit verbatim until closing fence line.
      if (fence) {
        const nl = pending.indexOf("\n", i);
        if (nl < 0) {
          if (!final) {
            if (atLineStart) {
              // Wait until line finishes if it could be a closing fence.
              const line = pending.slice(i);
              if (/^ {0,3}[`~]*[ \t]*\r?$/.test(line)) break;
              atLineStart = false;
            }
            out += pending.slice(i);
            i = pending.length;
            break;
          }
          const line = pending.slice(i);
          out += line;
          i = pending.length;
          break;
        }
        const line = pending.slice(i, nl + 1);
        if (atLineStart) {
          const trimmed = line.replace(/\r?\n$/, "");
          const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(trimmed);
          if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) {
            fence = null;
          }
        }
        out += line;
        i = nl + 1;
        atLineStart = true;
        continue;
      }

      // 3. Inside an inline code span: emit verbatim until matching backtick run or paragraph break.
      if (inlineCodeLen > 0) {
        const ch = pending[i]!;
        if (ch === "`") {
          let end = i;
          while (end < pending.length && pending[end] === "`") end++;
          if (end === pending.length && !final) break;
          const runLen = end - i;
          out += pending.slice(i, end);
          i = end;
          atLineStart = false;
          if (runLen === inlineCodeLen) inlineCodeLen = 0;
          continue;
        }
        if (ch === "\n") {
          // Reset unclosed inline code on blank line so a stray backtick never disables sanitization.
          if (i + 1 === pending.length && !final) break;
          if (pending[i + 1] === "\n" || (pending[i + 1] === "\r" && pending[i + 2] === "\n")) {
            inlineCodeLen = 0;
          }
          out += ch;
          i++;
          atLineStart = true;
          continue;
        }
        out += ch;
        i++;
        atLineStart = false;
        continue;
      }

      // 4. At start of a line outside code: check for fenced code block opening.
      if (atLineStart) {
        const rest = pending.slice(i);
        if (!final && /^ {0,3}(?:`{1,2}|~{1,2})?$/.test(rest) && rest.length > 0) {
          // Could become a fence on the next chunk.
          break;
        }
        const fenceOpen = /^ {0,3}(`{3,}|~{3,})/.exec(rest);
        if (fenceOpen) {
          const marker = fenceOpen[1]!;
          const nl = rest.indexOf("\n");
          const info =
            nl < 0 ? rest.slice(fenceOpen[0].length) : rest.slice(fenceOpen[0].length, nl);
          // Per CommonMark, backtick fence info strings cannot contain backticks.
          if (marker[0] !== "`" || !info.includes("`")) {
            if (nl < 0) {
              if (!final) break;
              out += rest;
              i = pending.length;
              break;
            }
            fence = { char: marker[0] as "`" | "~", len: marker.length };
            out += rest.slice(0, nl + 1);
            i += nl + 1;
            atLineStart = true;
            continue;
          }
        }
      }

      // 5. Normal prose outside code: check for inline code, raw tool-call tag, or plain text.
      const ch = pending[i]!;
      if (ch === "`") {
        let end = i;
        while (end < pending.length && pending[end] === "`") end++;
        if (end === pending.length && !final) break;
        inlineCodeLen = end - i;
        out += pending.slice(i, end);
        i = end;
        atLineStart = false;
        continue;
      }

      if (ch === "<") {
        const rest = pending.slice(i);
        const opened = matchBlockOpen(rest);
        if (opened) {
          activeBlock = opened.rule;
          stripped = true;
          i += opened.length;
          continue;
        }
        const stray = STRAY_CLOSING_MATCH.exec(rest);
        if (stray) {
          stripped = true;
          i += stray[0].length;
          continue;
        }
        if (!final && couldBeTagPrefix(rest)) {
          break;
        }
        out += ch;
        i++;
        atLineStart = false;
        continue;
      }

      // Fast-path: scan ahead to the next interesting character ('<', '`', '\n').
      let next = i + 1;
      while (
        next < pending.length &&
        pending[next] !== "<" &&
        pending[next] !== "`" &&
        pending[next] !== "\n"
      ) {
        next++;
      }
      if (ch === "\n") {
        out += "\n";
        i++;
        atLineStart = true;
      } else {
        out += pending.slice(i, next);
        i = next;
        atLineStart = false;
      }
    }

    pending = pending.slice(i);
    emitted += out;
    return out;
  }

  return {
    push(chunk: string) {
      if (!chunk) return "";
      pending += chunk;
      return process(false);
    },
    flush() {
      if (!pending && !activeBlock) return "";
      return process(true);
    },
    finish(finalText?: string, opts?: { allowFallback?: boolean }) {
      const flushed = process(true);
      const allowFallback = opts?.allowFallback !== false;
      const finalSanitized = finalText !== undefined ? sanitizeToolCallXml(finalText) : undefined;
      const didStrip = stripped || (finalSanitized?.stripped ?? false);
      const rawResolved = finalSanitized ? finalSanitized.text : emitted;
      const resolved = didStrip ? normalizeStrippedText(rawResolved) : rawResolved;
      if (didStrip && !resolved.trim()) {
        if (allowFallback) {
          const fallback = RAW_TOOL_CALL_FALLBACK_TEXT;
          const delta = emitted.trim() ? "" : fallback;
          emitted += delta;
          return {
            delta: flushed + delta,
            text: fallback,
            stripped: true,
            fallbackApplied: true,
          };
        }
        return {
          delta: flushed,
          text: "",
          stripped: true,
          fallbackApplied: false,
        };
      }
      if (finalText === undefined) {
        return {
          delta: flushed,
          text: emitted || undefined,
          stripped: didStrip,
          fallbackApplied: false,
        };
      }
      return {
        delta: flushed,
        text: resolved,
        stripped: didStrip,
        fallbackApplied: false,
      };
    },
    wasStripped() {
      return stripped;
    },
  };
}

/** Stateless final sanitizer for persisted messages or complete assistant text. */
export function sanitizeToolCallXml(raw: string): ToolCallXmlSanitizeResult {
  if (!raw?.includes("<")) return { text: raw, stripped: false };
  const sanitizer = createToolCallXmlSanitizer();
  const out = sanitizer.push(raw) + sanitizer.flush();
  const didStrip = sanitizer.wasStripped();
  return {
    text: didStrip ? normalizeStrippedText(out) : out,
    stripped: didStrip,
  };
}
