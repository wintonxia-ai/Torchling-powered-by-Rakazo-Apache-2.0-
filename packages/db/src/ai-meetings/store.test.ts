import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { Detail } from "../../../contracts/src/ai-meetings/types.js";
import { meetingTrigger } from "./runtime.js";
import { clean, summarize } from "./store.js";

const source = readFileSync(
  new URL("../../../adapters/src/memory/conversation-memory.ts", import.meta.url),
  "utf8",
);
it("A10 keeps meeting triggers out of the deployed conversation retention allowlist", () => {
  const block = source.match(/CONVERSATION_MEMORY_TRIGGERS[^[]*\[([^\]]+)\]/)?.[1];
  expect(block).toContain('"user"');
  expect(block).not.toContain(meetingTrigger);
  expect(() => clean({ snippet: "password=example-test-data" })).toThrow("CREDENTIAL_BLOCKED");
});
it("A03 never counts an unpublished vote", () => {
  const d = {
    entries: [{ author_kind: "bot", body_text: "赞成", visibility: "sealed" }],
    meeting: { template_kind: "blind_vote", vote_threshold: 1 },
    participants: [],
    evidenceSummary: [],
  } as unknown as Detail;
  expect(summarize(d, "owner").summary).toContain("赞成 0 票");
});
it("A04 keeps a missing challenger and missing evidence in the minutes", () => {
  const d = {
    entries: [],
    meeting: { template_kind: "red_blue_review" },
    participants: [{ participant_kind: "bot", role: "challenger", status: "absent", name: "蓝方" }],
    evidenceSummary: [],
  } as unknown as Detail;
  expect(summarize(d, "owner").gaps).toEqual(["蓝方 未提交", "反证不足，需补充可核验的来源"]);
});
