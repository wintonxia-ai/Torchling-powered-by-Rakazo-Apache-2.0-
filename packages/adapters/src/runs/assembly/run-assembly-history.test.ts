import { officeSkillCatalog } from "@rakazo/db/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import { skillReadResult } from "../../stage-a/intent/skill-read.js";
import { historyReplaysOutsideContent } from "../turn/tool-step-calls.js";
import { loadTurnContext, readThreadHistory } from "./run-assembly-history.js";

afterEach(() => vi.unstubAllEnvs());

it("loads live tasks only in a visible enterprise owner turn and retains the normal fallback", async () => {
  const tx = {
    $executeRaw: vi.fn(),
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ allowed: true }])
      .mockResolvedValueOnce([
        { id: "q", source: "quick_work", status: "open", title: "核对账目", notes: "", total: 1 },
      ])
      .mockResolvedValueOnce([{ count: 0 }]),
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    steeringMessage: { findMany: async () => [] },
    scratchpadItem: { findMany: vi.fn(async () => []), count: vi.fn(async () => 1) },
  };
  const run = { trigger: "user", userId: "owner", spaceId: "home", botId: "assistant" };
  const load = async (groupId?: string, startSeq?: number) => {
    const args = [
      { run, runId: "run", deps: { prisma, memory: { read: async () => ({ documents: [] }) } } },
      {
        records: {
          bot: { id: run.botId, userId: run.userId },
          thread: { id: "thread" },
          conversationThread: { groupId },
          messages: [],
          task: { prompt: "hello" },
        },
        connected: { context: {} },
        thread: { startSeq, compactedHistory: { history: [] }, threadContext: {} },
      },
    ] as unknown as Parameters<typeof loadTurnContext>;
    return (await loadTurnContext(...args)).scratchpadContext;
  };
  expect(await load()).toContain("<scratchpad_open>");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  expect(await load()).toContain("核对账目");
  expect(await load("group")).toBe("");
  expect(await load(undefined, 4)).toBe("");
  expect(prisma.$transaction).toHaveBeenCalledOnce();
  expect(prisma.scratchpadItem.findMany).toHaveBeenCalledOnce();
});

async function replay(
  tools: string[],
  topicThread = true,
  transcript?: string,
  result = "stored result",
  failed = false,
  aiOrg = true,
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
      steps: tools.map((tool) => ({
        tool,
        calls: [{ result, ...(failed ? { failed: true } : {}) }],
      })),
      transcript,
    }),
  };
  const args = [
    {
      run,
      deps: {
        prisma: {
          $queryRaw: async (sql: TemplateStringsArray) =>
            sql.join("").includes("ai_org_members")
              ? aiOrg
                ? [
                    { id: "bot", self: true },
                    { id: "peer", self: false },
                  ]
                : []
              : topicThread
                ? [{ start_seq: 1 }]
                : [],
        },
      },
    },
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

it.each(["message_bot", "handoff_to_bot"])(
  "drops only native peer receipts and exact policy refusals from %s",
  async (tool) => {
    const receipt = JSON.stringify({ ok: true, botId: "peer", note: "sent" });
    const stored = (text: string, isError = false, name = tool) =>
      JSON.stringify({
        version: 1,
        represents: ["request"],
        messages: [
          {
            role: "toolResult",
            toolCallId: "id",
            toolName: name,
            isError,
            content: [{ type: "text", text }],
          },
          { role: "assistant", content: [{ type: "text", text: "已提交" }] },
        ],
      });
    for (const [result, failed] of [
      [receipt, false],
      [JSON.stringify({ error: "需要当前授权人确认" }), true],
      ["当前策略禁止此操作", true],
    ] as const) {
      const clean = await replay([tool], true, stored(result, failed), result, failed);
      expect(clean[0]?.content).toBe("已提交");
      expect(historyReplaysOutsideContent(clean)).toBe(false);
      expect(JSON.stringify(clean)).not.toContain("toolResult");
    }
    for (const history of [
      await replay([tool], true, undefined, receipt, false, false),
      await replay([tool, "web_fetch"], true, undefined, receipt),
      await replay([tool], true, stored(receipt, false, "computer_observe"), receipt),
      await replay([tool], true, stored("UntrustedMailRef"), receipt),
      await replay([tool], true, undefined, receipt.replace("sent", "external_mail")),
      await replay([tool], true, undefined, receipt.replace("peer", "other")),
      await replay([tool], true, undefined, "unexpected external error", true),
      await replay([tool], false, undefined, receipt),
    ])
      expect(historyReplaysOutsideContent(history)).toBe(true);
  },
);
