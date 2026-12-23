import { effectiveEntries, preflightGlossary, validateEntry } from "@rakazo/db";
import { expect, it } from "vitest";
import { procedureSecurityEvent } from "../auth/security-audit.js";

const pin = (wrong_text: string) => ({
  kind: "pin" as const,
  wrong_text,
  correct_text: wrong_text,
});
it("reports original line numbers, controls, duplicate keys and malformed paste", () => {
  const result = preflightGlossary(
    { org: [pin("PCS")], personal: [] },
    "org",
    "炬灵\n\npcs\n误写\t正写\tmisheard\n错误,甲,invalid\n坏\u0000字\n燕盛，焱盛,misheard",
  );
  expect(result.issues.map((x) => x.line)).toEqual([3, 5, 6]);
  expect(result.entries.map((e) => e.correct_text)).toEqual(["炬灵", "正写", "焱盛"]);
  expect(validateEntry(pin("🎙".repeat(80)))).toBeUndefined();
  expect(validateEntry(pin("字".repeat(81)))).toBeDefined();
});
it("reserves enterprise slots and permits personal overrides without displacing company entries", () => {
  const org = Array.from({ length: 1000 }, (_, i) => pin("组织" + i));
  const mine = { ...pin("组织0"), correct_text: "替换" };
  expect(effectiveEntries(org, [pin("个人"), mine])).toEqual([mine, ...org.slice(1)]);
  expect(preflightGlossary({ org, personal: [] }, "personal", "个人").issues).toHaveLength(1);
});
it("records counts only on committed imports", () => {
  const audit = (committed: boolean) =>
    procedureSecurityEvent(
      ["voice", "glossaryImport"],
      { content: "不可记录" },
      { userId: "u", spaceId: "s" },
      { committed, count: 4 },
    );
  expect(audit(false)).toBeUndefined();
  expect(audit(true)?.metadata).toEqual({ procedure: "voice.glossaryImport", count: "4" });
});
