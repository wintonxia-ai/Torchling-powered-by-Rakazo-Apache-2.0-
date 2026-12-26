import { officeSkillCatalog } from "@rakazo/db/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import { skillReadResult } from "../../stage-a/intent/skill-read.js";
import { historyReplaysOutsideContent } from "../turn/tool-step-calls.js";
import { readThreadHistory } from "./run-assembly-history.js";

afterEach(() => vi.unstubAllEnvs());

async function replay(
  tools: string[],
  topicThread = true,
  transcript?: string,
  result = "stored result",
) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "company");
  const run = { trigger: "user", botId: "bot", userId: "owner", spaceId: "home" };
  const message = {
    id: "previous",
    role: "bot",
    botId: run.botId,
    seq: 1,
    steeringMessages: [],
    blocks: [
      { kind: "steps", steps: tools.map((label) => ({ label, count: 1 })) },
      { kind: "text", text: "已提交" },
    ],
    toolHistory: JSON.stringify({
      steps: tools.map((tool) => ({ tool, calls: [{ result }] })),
      transcript,
    }),
  };
  const args = [
    { run, deps: { prisma: { $queryRaw: async () => (topicThread ? [{ start_seq: 1 }] : []) } } },
    {
      records: {
        bot: { id: run.botId },
        thread: { id: "thread", ...run },
        topicThread,
        replaysToolHistory: true,
        messages: [message],
      },
    },
  ] as unknown as Parameters<typeof readThreadHistory>;
  return (await readThreadHistory(...args)).compactedHistory.history;
}

it("recognizes complete official skill receipts only in a private topic", async () => {
  for (const { skill, name, version, body } of officeSkillCatalog) {
    const receipt = JSON.stringify(
      skillReadResult({ name, ref: { id: skill, digest: version } }, body),
    );
    const history = await replay(["skill_read"], true, undefined, receipt);
    expect(historyReplaysOutsideContent(history), skill).toBe(false);
    expect(history[0]?.content).toBe("已提交");
    const outside = await replay(["skill_read"], false, undefined, receipt);
    expect(historyReplaysOutsideContent(outside), skill).toBe(true);
  }
});

it("keeps a private topic's reply without replaying an old video job into the next turn", async () => {
  const history = await replay(["generate_video"]);
  expect(history[0]?.content).toBe("已提交");
  expect(JSON.stringify(history)).not.toContain("stored result");
  expect(historyReplaysOutsideContent(history)).toBe(false);
  expect(historyReplaysOutsideContent(await replay(["generate_video"], false))).toBe(true);
});

it("keeps outside results tainted even beside a media receipt or inside a transcript", async () => {
  const mixed = await replay(["generate_image", "computer_observe"]);
  expect(historyReplaysOutsideContent(mixed)).toBe(true);
  const transcript = JSON.stringify({
    version: 1,
    represents: ["request"],
    messages: [
      {
        role: "toolResult",
        toolCallId: "outside",
        toolName: "web_fetch",
        content: [{ type: "text", text: "outside result" }],
      },
      { role: "assistant", content: [{ type: "text", text: "已提交" }] },
    ],
  });
  const stored = await replay(["generate_image"], true, transcript);
  expect(historyReplaysOutsideContent(stored)).toBe(true);
});
