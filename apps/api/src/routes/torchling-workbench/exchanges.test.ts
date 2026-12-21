import { expect, it } from "vitest";
import { pairMessages } from "./exchanges.js";

const actor = (id: string) => ({ id, name: id, color: "", avatarSet: "organic", label: "负责人" });
const roster = new Map([
  ["home", actor("a")],
  ["peer", actor("b")],
]);
const sent = {
  id: "s",
  threadId: "home",
  botId: "a",
  role: "bot",
  createdAt: new Date(0),
  replyToMessageId: null,
  blocks: [
    { kind: "bot_message_sent", toBotId: "b", toBotName: "b", text: "查验", intent: "request" },
  ],
};
const answer = {
  ...sent,
  id: "r",
  botId: null,
  role: "user",
  createdAt: new Date(4000),
  replyToMessageId: "s",
  blocks: [
    {
      kind: "bot_message_received",
      fromBotId: "b",
      fromBotName: "b",
      text: "通过",
      intent: "result",
    },
  ],
};
it("requires the right sender, peer, thread and reply linkage", () => {
  const [exchange] = pairMessages([sent, answer], roster, [], "a", false);
  expect(exchange).toMatchObject({ state: "已回传", reply: "通过", elapsed: 4000 });
  expect(pairMessages([sent, answer], new Map([["home", actor("a")]]), [], "a", false)).toEqual([]);
  expect(pairMessages([sent, answer], roster, [], "other", false)).toEqual([]);
  for (const mismatch of [
    { threadId: "peer" },
    { replyToMessageId: "unrelated" },
    { role: "bot" },
  ]) {
    expect(
      pairMessages([sent, { ...answer, ...mismatch }], roster, [], "a", false)[0]?.reply,
    ).toBeNull();
  }
});
it("rejects stale receipts and uses same-organization visibility only on explicit request", () => {
  const receipt = {
    sent_message: "s",
    initiator: "a",
    executor: "b",
    role_name: "审核",
    result_message: "new",
    status: "failed",
  };
  expect(pairMessages([sent, answer], roster, [receipt], "other", true)[0]).toMatchObject({
    state: "执行失败",
    reply: null,
  });
});
it("does not turn an absent receipt into a successful return", () => {
  const [entry] = pairMessages([sent], roster, [], "a", false);
  expect(entry).toMatchObject({
    state: "等待回传",
    reply: null,
    receiptId: null,
    returnedAt: null,
  });
});
