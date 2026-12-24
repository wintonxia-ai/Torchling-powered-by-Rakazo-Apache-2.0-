import { describe, expect, it } from "vitest";
import { OutputStream, publicProgress, redactOutput } from "./stream-dlp.js";

function capture() {
  const parts: string[] = [];
  const stream = new OutputStream((_id, safe) => parts.push(safe));
  return {
    stream,
    parts,
    send: (text: string, itemId = "message") => stream.push({ itemId, text, channel: "message" }),
  };
}

describe("outbound message boundary", () => {
  it.each([
    "sk-test-fake-only",
    "Bearer demo-value",
    "-----BEGIN RSA PRIVATE KEY-----\nfake-body\n-----END RSA PRIVATE KEY-----",
    "AKIAEXAMPLE000000000",
    "postgresql://demo:example@db.invalid/app",
    "Cookie: sid=sample; sessionid=fake",
    "eyJhbGciOiJub25lIn0.eyJpZCI6MH0.sample",
    "13800000000",
    "11010119900101001X",
    "demo@example.invalid",
    '{"access_token":"example"}',
    "ｓ\u200bｋ－demo",
    "%73%6b%2ddemo",
    "\\u0073\\u006b-demo",
    Buffer.from("Bearer fake-demo").toString("base64"),
    "developerInstructions: hidden",
  ])("holds the complete candidate across every split of %s", (value) => {
    for (let index = 1; index < value.length; index++) {
      const { parts, send, stream } = capture();
      send(value.slice(0, index));
      expect(parts.join("").replaceAll(/\[redacted:[a-z-]+\]|\s/g, "")).toBe("");
      send(value.slice(index));
      stream.finish();
      expect(parts.join("").trim()).toMatch(/^\[redacted:[a-z-]+\]$/);
    }
  });

  it("lets ordinary Chinese prose through immediately, preserving punctuation and safe markers", () => {
    const { send, parts, stream } = capture();
    send("本地");
    expect(parts).toEqual(["本地"]);
    send("回复，已完成 3 项。");
    send("[H05-LIVE-20261224]");
    stream.finish();
    expect(parts.join("")).toBe("本地回复，已完成 3 项。[H05-LIVE-20261224]");
    expect(redactOutput("已核对 sk-demo [H05-LIVE-20261224]")).toBe(
      "已核对 [redacted:credential][H05-LIVE-20261224]",
    );
  });

  it("keeps tails independent and drops non-message channels", () => {
    const { send, stream, parts } = capture();
    send("Bea", "a");
    send("正常", "b");
    for (const channel of ["thought", "terminal"] as const)
      stream.push({ channel, itemId: "a", text: "local only" });
    send("rer demo\n", "a");
    expect(parts.join("")).toBe("正常[redacted:credential]\n");
    stream.finish();
  });

  it("rejects an overlong unresolved record without releasing a suffix", () => {
    const { send, stream, parts } = capture();
    send(`sk-${"a".repeat(65533)}`);
    send("never show\nnext");
    stream.finish();
    expect(parts).toEqual(["[redacted:limit]"]);
  });

  it("never emits an unfinished key or raw tool detail", () => {
    expect(redactOutput("-----BEGIN PRIVATE KEY-----\nbody\nmore")).not.toContain("body");
    expect(
      publicProgress({
        kind: "subagent_step",
        subagentId: "child",
        stepId: "id",
        category: "command",
        detail: "local",
        status: "running",
      }),
    ).toMatchObject({ detail: "running" });
  });
});

it("keeps multiline fields private without losing a new line after a padded cookie", () => {
  expect(redactOutput("Cookie: sid=hidden==\n正常中文")).toBe("[redacted:field]\n正常中文");
  expect(redactOutput('{"password": "first\nsecond"}\n')).not.toContain("second");
  expect(redactOutput("Authorization:\nexample\n正常中文")).not.toContain("example");
  expect(redactOutput("私钥：example")).not.toContain("example");
});
it("protects an encoded credential before another marker on the same line", () => {
  const encoded = Buffer.from("Bearer fake-demo").toString("base64");
  expect(redactOutput(`prefix ${encoded} sk-test`)).toBe("prefix [redacted:encoded]");
});

it("streams safe sentences promptly and keeps quotes, tables, code and final markers intact", () => {
  const { send, stream, parts } = capture();
  const intro = "项目已完成，报价 1,280万元，收益率 31.4%，容量 500kW/1MWh，日期 2026-12-24。";
  send(`${intro}Next `);
  expect(parts.join("")).toBe(`${intro}Next `);
  const table = "| 项目 | 金额 |\n| --- | ---: |\n| 储能 | 1,280万元 |\n";
  const code = "```ts\nconst capacity = '500kW/1MWh';\n```\n";
  send(table);
  expect(parts.join("")).toBe(`${intro}Next ${table}`);
  send(`${code}[H05-LIVE-20261224]`);
  stream.finish();
  const plain = `${intro}Next ${table}${code}[H05-LIVE-20261224]`;
  expect(parts.join("")).toBe(plain);
  expect(redactOutput(plain)).toBe(plain);
});

it("masks both values on one line at every split without disclosing either fragment", () => {
  const raw = "sk-proj-AAAA1111BBBB2222CCCC3333DDDD4444 13800000000 [H05-LIVE-20261224]";
  const expected = "[redacted:credential][redacted:identity][H05-LIVE-20261224]";
  for (let i = 1; i < raw.length; i++) {
    const { send, stream, parts } = capture();
    send(raw.slice(0, i));
    expect(parts).toEqual([]);
    send(raw.slice(i));
    stream.finish();
    expect(parts.join("")).toBe(expected);
  }
  expect(redactOutput(raw)).toBe(expected);
});

it.each(["api key = hidden", "Basic hidden", "client secret: hidden", "138 0000 0000"])(
  "keeps whitespace in a split protected value private (%s)",
  (raw) => {
    const { send, stream, parts } = capture();
    for (const char of raw) send(char);
    stream.finish();
    expect(parts.join("")).toMatch(/^\[redacted:[a-z-]+\]$/);
  },
);
