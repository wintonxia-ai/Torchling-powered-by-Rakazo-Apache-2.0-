import type { ReadonlyRegistration } from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import type { Lookup } from "./delivery.js";
import { RuntimeReplies } from "./replies.js";

const frame = {
  v: 1 as const,
  runId: "run",
  deviceId: "dev",
  connectionId: "conn",
  commandId: "command",
  fence: "1",
};
const input = {
  scope: { spaceId: "space" },
  dispatch: {
    ...frame,
    lease: { fence: "1", expiresAt: new Date(Date.now() + 60000).toISOString() },
  },
} as unknown as ReadonlyRegistration;

function listener() {
  const replies = new RuntimeReplies((() => ({
    peer: { connectionId: frame.connectionId },
  })) as unknown as Lookup);
  const sent: unknown[] = [];
  const run = (fn: () => Promise<boolean>) =>
    replies.listen(
      input,
      fn,
      async (change) => sent.push(change),
      async () => true,
    );
  const send = (text: string, itemId = "item") =>
    replies.update({ ...frame, kind: "reply_delta", itemId, text });
  return { replies, run, send, sent };
}

it.each([
  ["sk-te", "st-only"],
  ["Bea", "rer fake-token"],
  ["-----BEGIN OPEN", "SSH PRIVATE KEY-----\nsecret\n-----END OPENSSH PRIVATE KEY-----"],
  ["ｓ\u200d", "ｋ－demo"],
  ["api_ke", 'y="demo"'],
])("checks progress before publication and rechecks final blocks for %s", async (a, b) => {
  const { replies, run, send, sent } = listener();
  const blocks = await run(async () => {
    send(a);
    await Promise.resolve();
    expect(sent).toEqual([]);
    send(b);
    send("\n正常中文业务 [H05-LIVE-20261224]");
    replies.finish("run", true);
    return true;
  });
  for (const entries of [blocks, sent]) {
    const data = JSON.stringify(entries);
    expect(data).toContain("[redacted:");
    expect(data).toContain("正常中文业务 [H05-LIVE-20261224]");
    expect(data).not.toContain(a);
    expect(data).not.toContain(b);
  }
});

it("filters progress before serialization, then keeps only safe data for replay", async () => {
  const { replies, run, send, sent } = listener();
  const blocks = await run(async () => {
    const child = { ...frame, subagentId: "child" };
    replies.update({
      ...child,
      kind: "subagent_spawn",
      name: "child",
      task: "Cookie: hidden",
      canCancel: false,
    });
    replies.update({
      ...child,
      kind: "subagent_step",
      stepId: "step",
      category: "运行命令",
      detail: "hidden",
      status: "completed",
    });
    replies.update({
      ...child,
      kind: "subagent_state",
      status: "completed",
      summary: "password=hidden",
      error: "hidden",
      canCancel: false,
    });
    send("本地回复");
    replies.finish("run", true);
    return true;
  });
  for (const values of [sent, blocks]) {
    expect(JSON.stringify(values)).not.toContain("hidden");
    expect(JSON.stringify(values)).toContain("[redacted:field]");
  }
});

it("discards an aborted tail before a later listener uses the same run id", async () => {
  const { replies, run, send, sent } = listener();
  await expect(
    run(async () => {
      send("sk-");
      replies.finish("run", false);
      return true;
    }),
  ).rejects.toThrow("local execution failed");
  expect(sent).toEqual([]);
  const result = await run(async () => {
    send("正常");
    replies.finish("run", true);
    return true;
  });
  expect(result).toEqual([{ kind: "text", text: "正常" }]);
});
