import { expect, it } from "vitest";
import { meetingRate, yuan } from "./currency.js";
import { control, creation, entry, escalate, template, trigger } from "./index.js";
import { topicKey, uniqueEvidence } from "./logic.js";

const participants = ["a", "b"].map((participantId) => ({
  participantId,
  participantKind: "bot",
  role: "expert",
}));
const base = {
  title: "融资评估",
  templateKind: "expert_panel",
  maxCostMicros: 100,
  sourceThreadId: "thread",
  sourceMessageId: "msg",
  decisionOwnerUserId: "human",
  participants,
};
it("A01 defaults to advice without any work id", () => {
  expect(creation.parse(base)).toMatchObject({
    advisoryOnly: true,
    maxRounds: 2,
    allowNestedMeeting: false,
  });
  expect(creation.safeParse({ ...base, advisoryOnly: false }).success).toBe(false);
});
it("A02 normalizes full width, spaces and case for reconsideration", () => {
  expect(topicKey(" ＡＩ　 方案 ")).toBe(topicKey("ai 方案"));
});
it("A03 admits exactly three templates and requires a reachable threshold before voting", () => {
  expect(template.options).toEqual(["expert_panel", "red_blue_review", "blind_vote"]);
  const ballot = {
    ...base,
    templateKind: "blind_vote",
    participants: participants.map((p) => ({ ...p, role: "voter" })),
  };
  expect(creation.safeParse(ballot).success).toBe(false);
  expect(creation.safeParse({ ...ballot, voteThreshold: 2 }).success).toBe(true);
  expect(creation.safeParse({ ...ballot, voteThreshold: 3 }).success).toBe(false);
});
it("A04 rejects a reviewer who produced the work and duplicated bot seats", () => {
  expect(creation.safeParse({ ...base, producerBotId: "a" }).success).toBe(false);
  expect(
    creation.safeParse({ ...base, participants: [participants[0], participants[0]] }).success,
  ).toBe(false);
});
it("A05 accepts a human intervention but rejects author impersonation", () => {
  const q = { roundNo: 1, entryKind: "human_intervention", bodyText: "核对报价" };
  expect(entry.parse(q).bodyText).toBe("核对报价");
  expect(entry.safeParse({ ...q, authorId: "a" }).success).toBe(false);
});
it("A06 never infers approval from a recommendation", () => {
  const q = {
    question: "是否通过",
    context: "核实",
    targetUserId: "u",
    expectedVersion: 2,
    options: [
      { label: "批准", summary: "采用" },
      { label: "驳回", summary: "退回" },
    ],
    recommendedIndex: 1,
  };
  expect(escalate.parse(q).recommendedIndex).toBe(1);
  expect(escalate.safeParse({ ...q, recommendedIndex: 2 }).success).toBe(false);
});
it("A07 refuses unbounded rounds and spending", () => {
  for (const q of [
    { maxRounds: 0 },
    { maxRounds: 4 },
    { maxCostMicros: 0 },
    { maxCostMicros: undefined },
  ])
    expect(creation.safeParse({ ...base, ...q }).success).toBe(false);
});
it("A08 deduplicates by source digest and version as well as normalized excerpt", () => {
  const ref = {
    sourceKind: "doc",
    sourceId: "a",
    version: "1",
    excerptSha256: "A".repeat(64),
    label: "引用",
    snippet: "摘录",
    sourceSha256: "b".repeat(64),
  };
  const changed = { ...ref, version: "2" };
  expect(
    uniqueEvidence([
      ref,
      { ...ref, excerptSha256: ref.excerptSha256.toLowerCase() },
      { ...ref, sourceId: "b" },
      changed,
    ]),
  ).toEqual([ref, changed]);
});
it("A09 retries minutes against a versioned meeting", () => {
  expect(control.parse({ action: "retry_minutes", expectedVersion: 4 }).expectedVersion).toBe(4);
  expect(control.safeParse({ action: "retry_minutes" }).success).toBe(false);
});
it("A10 isolates meeting turns and forbids recursive launches", () => {
  expect(trigger).toBe("ai_meeting");
  expect(creation.safeParse({ ...base, allowNestedMeeting: true }).success).toBe(false);
});

it("floors a versioned yuan cap and refuses mixed or stale units", () => {
  const cash = {
    ...base,
    maxCostMicros: undefined,
    maxCostFen: 500,
    rateVersion: meetingRate.version,
  };
  const { maxCostMicros } = creation.parse(cash);
  expect(maxCostMicros).toBe(694444);
  expect(yuan(maxCostMicros, meetingRate)).toBe("¥4.9999968");
  expect(creation.safeParse({ ...cash, rateVersion: "expired" }).success).toBe(false);
  expect(creation.safeParse({ ...cash, maxCostMicros: 5000000 }).success).toBe(false);
});
