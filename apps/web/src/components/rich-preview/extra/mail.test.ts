import { expect, it } from "vitest";
import { parseEml } from "./eml.worker";
import { inspectMsgContainer, parseMsg } from "./msg.worker";

const plain = `From: a@example.test
To: b@example.test
Subject: hello
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

body text
`;

it("reads EML metadata and plain text without following links", () => {
  const mail = parseEml(new TextEncoder().encode(plain));
  expect(mail.from).toContain("a@example.test");
  expect(mail.text).toContain("body text");
  expect(mail.htmlOnly).toBe(false);
  expect(mail.note).toMatch(/不会访问远程图片或外链/);
});

it("degrades HTML-only EML and lists attachment names only", () => {
  const html = `From: a@example.test
Subject: html
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=xyz

--xyz
Content-Type: text/html

<img src="https://example.invalid/x.png">
--xyz
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="note.txt"

AAAA
--xyz--
`;
  const mail = parseEml(new TextEncoder().encode(html));
  expect(mail.htmlOnly).toBe(true);
  expect(mail.text).toBe("");
  expect(mail.attachments).toContain("note.txt");
  expect(mail.note).toMatch(/HTML/);
});

it("rejects oversized or header-invalid mail and non-MSG containers", () => {
  expect(() => parseEml(new Uint8Array(8 * 1024 * 1024 + 1))).toThrow(/8 MiB/);
  expect(() => parseEml(new TextEncoder().encode("no headers"))).toThrow();
  expect(() => inspectMsgContainer(new TextEncoder().encode("not-msg"))).toThrow();
  expect(() => parseMsg(new Uint8Array(16))).toThrow();
});
