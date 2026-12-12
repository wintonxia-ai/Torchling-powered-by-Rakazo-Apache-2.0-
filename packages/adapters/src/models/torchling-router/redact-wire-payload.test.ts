import { describe, expect, it } from "vitest";
import { redactWirePayload } from "./redact-wire-payload.js";

describe("redacted provider payload", () => {
  it("preserves protocol fields and ordered messages while protecting private sources", () => {
    const text = "处理事项，密码：sample-credential";
    const json = {
      messages: [
        { role: "user", content: text },
        { role: "tool", content: text },
      ],
      stream: true,
      tools: [{ type: "function", function: { name: "list_tasks" } }],
      metadata: { note: text },
      api_key: "test-key",
    };
    const safe = redactWirePayload(json, new Set([text]));
    expect(safe).toEqual({
      ...json,
      messages: [
        { role: "user", content: "处理事项，密码：[已隐藏]" },
        { role: "tool", content: "[已隐藏]" },
      ],
      metadata: "[已隐藏]",
      api_key: "[已隐藏]",
    });
    expect(json.messages[0]?.content).toBe(text);
  });
  it("withholds unverified memory, tool arguments and attachments even with a matching value", () => {
    const secret = "synthetic source";
    const safe = redactWirePayload(
      {
        input: [
          {
            content: [
              { type: "input_text", text: secret },
              { type: "input_image", image_url: "data:image/png;base64,blob" },
            ],
          },
        ],
        arguments: secret,
      },
      new Set(),
    );
    expect(JSON.stringify(safe)).not.toContain(secret);
    expect(JSON.stringify(safe)).not.toContain("base64");
  });
});
