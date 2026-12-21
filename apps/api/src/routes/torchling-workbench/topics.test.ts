import type { Pool, PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { topics } from "./topics.js";

async function read(options: {
  save?: boolean;
  manual?: boolean;
  concurrent?: boolean;
  excluded?: boolean;
  purged?: boolean;
  overflow?: boolean;
  archive?: { topic: string; entries: string[]; reference: string | null }[];
}) {
  const prompts = options.overflow
    ? Array.from({ length: 101 }, (_, i) => `第${i}轮`)
    : ["交接", "样本", "评审", "下一步"];
  const rows = prompts.flatMap((t, i) =>
    ["user", "bot"].map((role, k) => ({
      id: t + k,
      seq: i * 2 + k + 1,
      createdAt: new Date(i * 2 + k),
      role,
      blocks: [{ kind: "text", text: t + (k ? "核对".repeat(85) + "。最终代号青禾七三" : "提问") }],
    })),
  );
  const updateMany = vi.fn().mockResolvedValue({ count: options.save ? 1 : 0 });
  const db = {
    thread: {
      findFirst: async () =>
        options.concurrent && updateMany.mock.calls.length
          ? updateMany.mock.calls[0]?.[0].data
          : {
              historyCompactionGeneration: 12,
              nextMessageSeq: 9,
              historyCompactedUpToSeq: options.manual ? 2 : null,
              historyCompactionSummary: options.manual ? "主动摘要" : null,
            },
      updateMany,
    },
    message: { findMany: async () => rows.reverse() },
  } as unknown as PrismaClient;
  const pool = {
    query: async (q: string) => ({
      rows: q.includes("own_workbench_topic_archive")
        ? (options.archive ?? [])
        : q.includes("workbench_manual")
          ? [{ mark: options.manual ? "2" : null }]
          : options.purged
            ? [
                {
                  topic: "交接0",
                  entries: ["交接0", "交接1"],
                  excluded: true,
                  purged: true,
                  revision: 2,
                },
              ]
            : options.excluded
              ? [{ topic: "交接0", excluded: true, revision: 1 }]
              : [],
    }),
  } as unknown as Pool;
  const result = await topics(
    pool,
    db,
    { org: "org", userId: "u", spaceId: "s", botId: "b" },
    "sid",
    "thread",
    "t",
  );
  if (!result?.topics || !("archivedMessageIds" in result)) throw Error("missing thread context");
  return { result: { ...result, topics: result.topics }, updateMany };
}
it("hides only the archived pair without moving the cursor or rewriting the summary", async () => {
  const baseline = await read({ save: true });
  const { result, updateMany } = await read({
    save: true,
    archive: [
      { topic: "交接0", entries: ["交接0", "交接1"], reference: null },
      { topic: "样本0", entries: ["样本0", "样本1"], reference: "最终代号青禾七三" },
      { topic: "评审0", entries: ["评审0", "other"], reference: null },
    ],
  });
  expect(result.topics.map((t) => t.id)).toEqual(["下一步0", "评审0", "样本0"]);
  expect(result.archivedMessageIds).toEqual(["交接0", "交接1"]);
  expect(baseline.result.archivedMessageIds).toEqual([]);
  expect(result.rolling).toBeNull();
  expect(updateMany.mock.calls).toEqual(baseline.updateMany.mock.calls);
  expect(result.topics[2]?.points[1]).toContain("〔演练标记已归档〕");
  expect(result.topics.slice(0, 2)).toEqual(baseline.result.topics.slice(0, 2));
});
it("keeps older archived attachments out of paged history without hiding reference-only files", async () => {
  const { result } = await read({
    overflow: true,
    archive: [
      { topic: "第0轮0", entries: ["第0轮0", "第0轮1"], reference: null },
      { topic: "第1轮0", entries: ["第1轮0", "第1轮1"], reference: "青禾" },
    ],
  });
  expect(result.archivedMessageIds).toEqual(["第0轮0", "第0轮1"]);
});
it("reads a short conversation without writing a summary", async () => {
  const { result, updateMany } = await read({ save: true });
  expect(updateMany).not.toHaveBeenCalled();
  expect(result.rolling).toBeNull();
  expect(result.topics.every((t) => t.state === "active")).toBe(true);
});
it("losing the generation race never badges a speculative summary", async () => {
  const { result } = await read({ save: false });
  expect(result).toMatchObject({ rolling: null });
  expect(result.topics.every((t) => t.state === "active")).toBe(true);
});
it("restores only after excluding the ledger prefix from the new summary", async () => {
  const { result, updateMany } = await read({ save: true, excluded: true });
  expect(result.archivedMessageIds).toEqual([]);
  expect(updateMany).not.toHaveBeenCalled();
  expect(result.topics.map((t) => t.state)).toEqual(["active", "active", "active", "excluded"]);
});
it("respects a manually compacted prefix without a second badge or update", async () => {
  const { result, updateMany } = await read({ manual: true });
  expect(result.topics.map((t) => t.state)).toEqual(["active", "active", "active", "manual"]);
  expect(updateMany).not.toHaveBeenCalled();
});
it("never attempts to compete with a second reader", async () => {
  const { result } = await read({ concurrent: true });
  expect(result.rolling).toBeNull();
});

it("omits both purged messages from cards, the summary and stored file references", async () => {
  const { result, updateMany } = await read({ save: true, purged: true });
  expect(result.archivedMessageIds).toEqual(["交接0", "交接1"]);
  expect(result.topics).toHaveLength(3);
  expect(JSON.stringify(result.topics)).not.toContain("交接0");
  expect(updateMany).not.toHaveBeenCalled();
});
