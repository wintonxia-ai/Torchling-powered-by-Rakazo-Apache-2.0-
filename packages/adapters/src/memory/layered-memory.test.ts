import { createHash } from "node:crypto";
import type { AdapterContext, MemoryStore } from "@rakazo/adapter-kit";
import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import { MEMORY_ARCHIVE_PATH, MEMORY_INDEX_PATH } from "@rakazo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { memoryTools } from "../runs/tools/run-tools-memory.js";
import { estimateTextTokens } from "../runtime/context/context-selection.js";
import {
  buildLayeredMemoryPrompt,
  loadAgentMemoryContext,
  loadLayeredAgentMemoryContext,
  readAgentMemory,
} from "./memory-context.js";
import { buildAgentMemoryPrompt } from "./memory-context.prompt.js";

const ctx: AdapterContext = {
  traceId: "trace",
  operationId: "op",
  runId: "run",
  spaceId: "space",
  botId: "bot",
  userId: "user",
  signal: new AbortController().signal,
};
const hash = (text: string) => createHash("sha256").update(Buffer.from(text)).digest("hex");
type Doc = { id: string; path: string; content: string; revision: number; updatedAt: Date };
function doc(path: string, content: string, revision = 1): Doc {
  return { path, id: path, content, revision, updatedAt: new Date("2026-01-01") };
}

// Run the real remember handler and Markdown adapter. Only the database is in memory.
async function harness(content: string) {
  const { MarkdownMemoryStore } = await vi.importActual<{
    MarkdownMemoryStore: new (prisma: unknown) => MemoryStore;
  }>("../../../memory/src/index.js");
  const db = new Map<string, Doc>([[MEMORY_INDEX_PATH, doc(MEMORY_INDEX_PATH, content)]]);
  const task = vi.fn(async () => ({ task: { prompt: "冲红" } }));
  const revisions = vi.fn(async (_request: unknown) => ({}));
  const writes = vi.fn(async (work: (tx: unknown) => Promise<unknown>) => {
    const staged = new Map(db);
    const result = await work({
      memoryDocument: {
        findFirst: async ({ where }: { where: { path: string } }) => staged.get(where.path),
        create: async ({ data }: { data: Doc }) => {
          const row = doc(data.path, data.content);
          staged.set(row.path, row);
          return row;
        },
        update: async ({ where, data }: { where: { id: string }; data: Doc }) => {
          const row = doc(where.id, data.content, data.revision);
          staged.set(where.id, row);
          return row;
        },
      },
      memoryRevision: { create: revisions },
    });
    for (const [key, value] of staged) db.set(key, value);
    return result;
  });
  const prisma = {
    run: { findFirst: task },
    user: { findUnique: async () => ({ timezone: "UTC" }) },
    $transaction: writes,
    memoryDocument: {
      findMany: async ({ where }: { where: { scope: string; path?: string } }) =>
        [...db.values()].filter(
          (row) => where.scope === "bot" && (!where.path || row.path === where.path),
        ),
    },
  };
  const store = new MarkdownMemoryStore(prisma);
  const run = {
    context: ctx,
    bot: { id: "bot" },
    thread: { id: "thread" },
    runId: "run",
    run: { userId: "user" },
    deps: { memory: store, prisma, now: () => new Date("2026-03-01") },
  } as unknown as RunContext;
  const remember = (fact: string) =>
    memoryTools.remember!(run, {
      args: { operations: [{ action: "add", content: fact }] },
      finish: (result: unknown) => result,
    } as unknown as ToolCall);
  return { store, db, task, writes, revisions, remember };
}

describe("durable memory in a run", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the actual prefix stable across five remember calls while reducing injected tokens", async () => {
    vi.stubEnv("RAKAZO_BOT_MEMORY_MAX_KB", "32");
    const entries = Array.from({ length: 100 }, (_, i) =>
      i < 6
        ? `冲红凭证交由财务第${i}组复核`
        : `采购订单第${i}批需要按照公司验收规范记录送货时间，质量负责人签收后复核入库。`,
    );
    const { store, remember, task } = await harness(
      ["# Memory", "[PIN] 统一使用中文", ...entries].join("\n"),
    );
    const original = await loadLayeredAgentMemoryContext(store, "bot", ctx);
    expect(task).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "run",
          spaceId: "space",
          userId: "user",
          botId: "bot",
        }),
      }),
    );
    expect(original.recalledTopicBlock?.match(/冲红/g)).toHaveLength(5);
    expect(original.recalledTopicBlock!.length).toBeLessThanOrEqual(1200);
    expect(original.frozenHeadBlock).toContain("统一使用中文");
    expect(original.frozenHeadBlock).not.toContain("revision");
    const frozen = hash(original.frozenHeadBlock);
    let snapshot = original.entryHashes;
    let maxRatio = 0;
    for (let i = 1; i <= 5; i++) {
      const fact = `本轮新增第${i}条发货约定`;
      expect(await remember(fact)).toEqual({ ok: true });
      const layers = await loadLayeredAgentMemoryContext(store, "bot", ctx, {
        previousEntryHashes: snapshot,
      });
      snapshot = layers.entryHashes;
      const legacy = await loadAgentMemoryContext(store, "bot", ctx, { today: "2026-03-01" });
      expect(layers.frozenRevisionHash).toEqual(frozen);
      expect(hash(legacy!.slice(0, original.frozenHeadBlock.length))).toEqual(frozen);
      expect(layers.tailDeltaBlock).toContain(fact);
      expect(layers.tailDeltaBlock?.match(/发货约定/g)).toHaveLength(1);
      expect(legacy).toContain(fact);
      expect(legacy).toContain("冲红");
      const full = buildAgentMemoryPrompt(await readAgentMemory(store, "bot", ctx)).text!;
      const ratio = estimateTextTokens(legacy!) / estimateTextTokens(full);
      maxRatio = Math.max(maxRatio, ratio);
    }
    expect(maxRatio).toBeLessThan(0.4);
    process.stdout.write(
      `${JSON.stringify({ frozen, rounds: 5, maxEstimatedTokenRatio: maxRatio })}\n`,
    );
  });

  it("charges escaped characters and scope labels to the 1200-character cap", () => {
    const content = Array.from({ length: 8 }, (_, i) => `ERP ${i} ${"&".repeat(160)}`).join("\n");
    const result = buildLayeredMemoryPrompt(
      [{ scope: "bot", path: "operations.md", revision: 1, content }],
      { query: "ERP" },
    );
    expect(result.recalledTopicBlock).toContain("&amp;");
    expect(result.recalledTopicBlock!.length).toBeLessThanOrEqual(1200);
    expect(result.recalledTopicBlock).toMatch(/<\/memory_recall>$/);
    expect(Buffer.byteLength(result.text!)).toBeLessThanOrEqual(8192);
  });

  it("tracks replacements and escapes the three layers within the final byte budget", () => {
    const entry = {
      scope: "bot" as const,
      path: MEMORY_INDEX_PATH,
      content: "[PIN] <head>\nold text\n",
      revision: 1,
    };
    const first = buildLayeredMemoryPrompt([entry]);
    const next = {
      ...entry,
      content: `[PIN] <head>\nnew <data>\n${"test </durable_memory> & ".repeat(200)}`,
      revision: 2,
    };
    const updated = buildLayeredMemoryPrompt(
      [next, { ...entry, path: MEMORY_ARCHIVE_PATH, content: "test archived" }],
      { previousEntryHashes: first.entryHashes, query: "test", maxBytes: 1100 },
    );
    expect(updated.frozenRevisionHash).toBe(first.frozenRevisionHash);
    expect(updated.frozenHeadBlock).toContain("&lt;head&gt;");
    expect(updated.tailDeltaBlock).toContain("new &lt;data&gt;");
    expect(updated.recalledTopicBlock).toContain("&lt;/durable_memory&gt;");
    expect(updated.text?.match(/<\/durable_memory>/g)).toHaveLength(1);
    expect(updated.text).not.toContain("archived");
    expect(Buffer.byteLength(updated.text!)).toBeLessThanOrEqual(1100);
    expect(
      buildLayeredMemoryPrompt([{ ...entry, content: "[PIN] changed" }]).frozenRevisionHash,
    ).not.toBe(first.frozenRevisionHash);
  });

  it("archives oldest unpinned entries and both revisions atomically, then blocks credentials", async () => {
    vi.stubEnv("RAKAZO_BOT_MEMORY_MAX_KB", "1");
    const old = "旧".repeat(180);
    const kept = "保".repeat(145);
    const pin = "[PIN] 保持中文";
    const { store, db, remember, writes, revisions } = await harness(`${old}\n${pin}\n${kept}\n`);
    db.set(MEMORY_ARCHIVE_PATH, doc(MEMORY_ARCHIVE_PATH, "prior", 5));
    const latest = "本周新的仓库交接约定";
    expect(await remember(latest)).toEqual({ ok: true });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(db.get(MEMORY_ARCHIVE_PATH)).toMatchObject({ content: `prior\n${old}\n`, revision: 6 });
    expect(db.get(MEMORY_INDEX_PATH)).toMatchObject({
      content: `${pin}\n${kept}\n${latest} (saved 2026-03-01)\n`,
      revision: 2,
    });
    expect(revisions).toHaveBeenCalledTimes(2);
    for (const row of db.values())
      expect(revisions).toHaveBeenCalledWith({
        data: {
          documentId: row.id,
          revision: row.revision,
          content: row.content,
          sourceRunId: "run",
          sourceThreadId: "thread",
        },
      });
    expect(await remember("密码：示例")).toMatchObject({
      error: expect.stringContaining("Credentials"),
    });
    await expect(
      store.commit({ scope: "user", path: "x.md", content: "API_KEY=example" }, ctx),
    ).rejects.toThrow("Credentials");
    expect(writes).toHaveBeenCalledTimes(1);
    await expect(
      store.commit(
        {
          scope: "bot",
          botId: "bot",
          path: MEMORY_INDEX_PATH,
          sourceRunId: "run",
          content: "x".repeat(2000),
          expectedRevision: 1,
        },
        ctx,
      ),
    ).rejects.toBeInstanceOf(MemoryRevisionConflictError);
    expect(revisions).toHaveBeenCalledTimes(2);
  });

  it("saves an oversized first fact directly into a new archive and rolls back if the active save fails", async () => {
    vi.stubEnv("RAKAZO_BOT_MEMORY_MAX_KB", "1");
    const { db, remember, revisions } = await harness("[PIN] 中文\n");
    const huge = "甲".repeat(500);
    revisions.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("write interrupted"));
    await expect(remember(huge)).rejects.toThrow("write interrupted");
    expect(db.has(MEMORY_ARCHIVE_PATH)).toBe(false);
    expect(await remember(huge)).toEqual({ ok: true });
    expect(db.get(MEMORY_ARCHIVE_PATH)?.content).toContain(huge);
    expect(db.get(MEMORY_INDEX_PATH)?.content).toBe("[PIN] 中文\n");
  });
});
