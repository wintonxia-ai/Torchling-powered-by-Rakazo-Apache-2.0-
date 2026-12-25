import { describe, expect, it } from "vitest";
import {
  createToolCallXmlSanitizer,
  RAW_TOOL_CALL_FALLBACK_TEXT,
  sanitizeToolCallXml,
} from "./tool-call-xml-sanitizer.js";

describe("tool-call-xml-sanitizer", () => {
  it("strips MiMo raw <tool_call><function=search_files> XML across every 1-char split and returns honest fallback", () => {
    const leak =
      "<tool_call>\n<function=search_files>\n<parameter=path>/Users/james/projects/q4.docx</parameter>\n</function>\n</tool_call>";
    const sanitizer = createToolCallXmlSanitizer();
    const streamed: string[] = [];
    for (const ch of leak) {
      const part = sanitizer.push(ch);
      if (part) streamed.push(part);
    }
    expect(streamed.join("")).toBe("");
    const done = sanitizer.finish(leak);
    expect(done.stripped).toBe(true);
    expect(done.fallbackApplied).toBe(true);
    expect(done.text).toBe(RAW_TOOL_CALL_FALLBACK_TEXT);
    expect(done.delta).toBe(RAW_TOOL_CALL_FALLBACK_TEXT);
    expect(done.text).not.toContain("<tool_call");
    expect(done.text).not.toContain("/Users/james");
  });

  it.each([
    [
      "bare function tag",
      "<function=search_files><parameter=path>/Users/james/secret</parameter></function>",
    ],
    ["pipe delimiter", '<|tool_call|>{"name":"search_files"}<|/tool_call|>'],
    [
      "section begin/end",
      "<|tool_calls_section_begin|><|tool_call_begin|>call:0<|tool_call_end|><|tool_calls_section_end|>",
    ],
    [
      "deepseek fullwidth token",
      "<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>search_files<｜tool▁call▁end｜><｜tool▁calls▁end｜>",
    ],
    [
      "minimax xml",
      '<minimax:tool_call><invoke name="search_files"><parameter name="path">/Users/james</parameter></invoke></minimax:tool_call>',
    ],
    [
      "unclosed tool_call at EOF",
      "<tool_call><function=search_files><parameter=path>/Users/james/unclosed",
    ],
  ])("intercepts %s in both streaming and final passes", (_label, raw) => {
    const sanitizer = createToolCallXmlSanitizer();
    let streamed = "";
    for (let i = 0; i < raw.length; i += 3) {
      streamed += sanitizer.push(raw.slice(i, i + 3));
    }
    expect(streamed).toBe("");
    const done = sanitizer.finish(raw);
    expect(done.stripped).toBe(true);
    expect(done.fallbackApplied).toBe(true);
    expect(done.text).toBe(RAW_TOOL_CALL_FALLBACK_TEXT);
    expect(sanitizeToolCallXml(raw)).toEqual({ text: "", stripped: true });
  });

  it("keeps surrounding legitimate prose while removing embedded raw tool_call XML", () => {
    const raw =
      "好的，我来核对项目资料。\n<tool_call><function=search_files><parameter=path>/Users/james/a</parameter></function></tool_call>\n目前仅发现公开概要。";
    const sanitizer = createToolCallXmlSanitizer();
    let streamed = "";
    for (let i = 0; i < raw.length; i += 5) {
      streamed += sanitizer.push(raw.slice(i, i + 5));
    }
    const done = sanitizer.finish(raw);
    expect(done.stripped).toBe(true);
    expect(done.fallbackApplied).toBe(false);
    expect(streamed).not.toContain("<tool_call");
    expect(streamed).not.toContain("/Users/james");
    expect(done.text).toBe("好的，我来核对项目资料。\n\n目前仅发现公开概要。");
  });

  it("preserves Markdown fenced code blocks and inline code spans discussing <tool_call>", () => {
    const markdown = [
      "调试说明：模型异常时可能输出如下 XML：",
      "",
      "```xml",
      "<tool_call>",
      "<function=search_files>",
      "<parameter=path>/Users/james/demo</parameter>",
      "</function>",
      "</tool_call>",
      "```",
      "",
      "请勿在正文中直接渲染 `<tool_call>` 或 `<function=search_files>`。",
      "数值比较：a < b 且 <div> 正常保留。",
    ].join("\n");

    const sanitizer = createToolCallXmlSanitizer();
    let streamed = "";
    for (let i = 0; i < markdown.length; i += 4) {
      streamed += sanitizer.push(markdown.slice(i, i + 4));
    }
    const done = sanitizer.finish(markdown);
    expect(done.stripped).toBe(false);
    expect(done.fallbackApplied).toBe(false);
    expect(streamed + done.delta).toBe(markdown);
    expect(done.text).toBe(markdown);
  });

  it("handles single-line triple-backtick inline code followed by raw <tool_call>", () => {
    const raw = "```ok``` <tool_call><function=search_files></function></tool_call>";
    const result = sanitizeToolCallXml(raw);
    expect(result.stripped).toBe(true);
    expect(result.text).toBe("```ok```");
  });

  it("does not emit fallback for genuinely empty replies where no XML was stripped", () => {
    const sanitizer = createToolCallXmlSanitizer();
    const done = sanitizer.finish("");
    expect(done.stripped).toBe(false);
    expect(done.fallbackApplied).toBe(false);
    expect(done.text).toBe("");
    expect(done.delta).toBe("");
  });
});
