import type { ThreadMessage } from "@rakazo/contracts";
import { REPLY_QUOTE_MAX_LENGTH } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  appendQuotedDraft,
  formatQuotedPrompt,
  quoteDraftForSelection,
  sanitizeQuoteText,
} from "./quote-selection.js";

const message = (id: string) => ({ id, blocks: [{ kind: "text", text: "body" }] }) as ThreadMessage;
const content = (messageId: string) => ({ dataset: { quoteMessageId: messageId } });
const unquotableContent = () => ({ dataset: {} });

const messageById = new Map([
  ["message-1", message("message-1")],
  ["progress:run-1", message("progress:run-1")],
  ["pending:nonce-1", message("pending:nonce-1")],
]);

describe("quoteDraftForSelection", () => {
  it("resolves a selection inside one text region to that message", () => {
    const region = content("message-1");
    expect(
      quoteDraftForSelection(
        { startContent: region, endContent: region, text: "  some span  " },
        messageById,
      ),
    ).toEqual({ message: message("message-1"), text: "some span" });
  });

  it("offers no quote of a send that is not stored yet", () => {
    const region = content("pending:nonce-1");
    expect(
      quoteDraftForSelection(
        { startContent: region, endContent: region, text: "span" },
        messageById,
      ),
    ).toBeNull();
  });

  it("rejects selections spanning two text regions", () => {
    expect(
      quoteDraftForSelection(
        {
          startContent: content("message-1"),
          endContent: content("progress:run-1"),
          text: "span",
        },
        messageById,
      ),
    ).toBeNull();
  });

  it("rejects selections spanning two regions that share a message id", () => {
    expect(
      quoteDraftForSelection(
        {
          startContent: content("message-1"),
          endContent: content("message-1"),
          text: "span",
        },
        messageById,
      ),
    ).toBeNull();
  });

  it("rejects selections outside any message row", () => {
    expect(
      quoteDraftForSelection({ startContent: null, endContent: null, text: "span" }, messageById),
    ).toBeNull();
  });

  it("rejects regions that don't opt into quoting (message chrome and structured cards)", () => {
    const region = unquotableContent();
    expect(
      quoteDraftForSelection(
        { startContent: region, endContent: region, text: "span" },
        messageById,
      ),
    ).toBeNull();
  });

  it("rejects regions whose message is not loaded", () => {
    const region = content("unknown");
    expect(
      quoteDraftForSelection(
        { startContent: region, endContent: region, text: "span" },
        messageById,
      ),
    ).toBeNull();
  });

  it("rejects whitespace-only selections", () => {
    const region = content("message-1");
    expect(
      quoteDraftForSelection(
        { startContent: region, endContent: region, text: "   \n " },
        messageById,
      ),
    ).toBeNull();
  });

  it("caps the excerpt at the quote limit instead of failing the send", () => {
    const region = content("message-1");
    const draft = quoteDraftForSelection(
      {
        startContent: region,
        endContent: region,
        text: "a".repeat(REPLY_QUOTE_MAX_LENGTH + 500),
      },
      messageById,
    );
    expect(draft?.text).toHaveLength(REPLY_QUOTE_MAX_LENGTH);
  });

  it("does not split a surrogate pair at the quote limit", () => {
    const region = content("message-1");
    const draft = quoteDraftForSelection(
      {
        startContent: region,
        endContent: region,
        text: `${"a".repeat(REPLY_QUOTE_MAX_LENGTH - 1)}😀`,
      },
      messageById,
    );
    expect(draft?.text).toBe("a".repeat(REPLY_QUOTE_MAX_LENGTH - 1));
  });

  it("strips invisible control and bidi characters while keeping safe plain text", () => {
    expect(sanitizeQuoteText("  \u200Bhello\u0000\u202E world\r\nline2\uFEFF  ")).toBe(
      "hello world\nline2",
    );
    expect(sanitizeQuoteText("\u200B\u0007\u202E   ")).toBe("");
    expect(formatQuotedPrompt("第一行\n第二行", "请补充")).toBe("> 第一行\n> 第二行\n\n请补充");
  });

  it("YI-EXP-CTROLL-CROSS appends sanitized plain-text quote without overwriting existing draft", () => {
    expect(appendQuotedDraft("已有草稿内容", "  邮件要点\r\n第二行\u200B  ")).toBe(
      "已有草稿内容\n\n> 邮件要点\n> 第二行",
    );
    expect(appendQuotedDraft("已有草稿\n", "补充引用")).toBe("已有草稿\n\n> 补充引用");
    expect(appendQuotedDraft("", "  <script>alert(1)</script>  ")).toBe(
      "> <script>alert(1)</script>\n\n",
    );
    expect(appendQuotedDraft("原草稿", "   \u200B\u202E  ")).toBe("原草稿");
    const longExisting = "x".repeat(11_998);
    expect(appendQuotedDraft(longExisting, "超长引用", 12_000)).toBe(longExisting);
  });
});
