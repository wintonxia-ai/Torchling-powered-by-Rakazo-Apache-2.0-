import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};

type MemoryDocRow = {
  id: string;
  scope: string;
  botId: string | null;
  path: string;
  content: string | null;
  revision: number;
  updatedAt: Date;
};

function harness(
  options: {
    findMany?: ReturnType<typeof vi.fn>;
    findFirst?: ReturnType<typeof vi.fn>;
    create?: ReturnType<typeof vi.fn>;
    revisionCreate?: ReturnType<typeof vi.fn>;
    session?: Actor | null;
    signal?: AbortSignal;
  } = {},
) {
  const memoryDocument = {
    findFirst: options.findFirst ?? vi.fn(async () => null),
    findMany: options.findMany ?? vi.fn(async () => []),
    create:
      options.create ??
      vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "doc-new",
        path: data.path,
        content: data.content,
        revision: 1,
        updatedAt: new Date("2026-12-14T00:00:00.000Z"),
      })),
  };
  const memoryRevision = {
    create: options.revisionCreate ?? vi.fn(async ({ data }: { data: unknown }) => data),
  };
  const locks = new Map<string, Promise<void>>();
  const lockKeys: string[] = [];
  const transaction = vi.fn(
    async (
      callback: (tx: {
        $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
        memoryDocument: typeof memoryDocument;
        memoryRevision: typeof memoryRevision;
      }) => unknown,
    ) => {
      let release: () => void = () => {};
      const tx = {
        $executeRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
          const key = String(values[0]);
          lockKeys.push(key);
          const previous = locks.get(key) ?? Promise.resolve();
          const next = deferred<void>();
          const tail = previous.then(() => next.promise);
          locks.set(key, tail);
          await previous;
          release = () => {
            next.resolve();
            if (locks.get(key) === tail) locks.delete(key);
          };
          return 1;
        }),
        memoryDocument,
        memoryRevision,
      };
      try {
        return await callback(tx);
      } finally {
        release();
      }
    },
  );
  const memory = { commit: vi.fn() };
  const deps = {
    prisma: {
      memoryDocument,
      memoryRevision,
      space: { findUnique: vi.fn(async () => null) },
      $transaction: transaction,
    },
    memory,
    env: { webOrigin: "https://example.test" },
  } as unknown as RouterDeps;
  const client = createRouterClient(createRouter(deps), {
    context: {
      actor: options.session === undefined ? actor : options.session,
      ...(options.signal ? { signal: options.signal } : {}),
    } as never,
  });
  return { client, memoryDocument, memoryRevision, transaction, lockKeys };
}

describe("knowledge document create", () => {
  it("creates a document and its single initial revision in one locked transaction", async () => {
    const { client, memoryDocument, memoryRevision, transaction, lockKeys } = harness();
    const created = await client.memory.create({
      scope: "user",
      path: "notes/架构说明.md",
      content: "# 架构\n\n内容",
    });
    expect(created).toMatchObject({
      id: "doc-new",
      scope: "user",
      botId: null,
      path: "notes/架构说明.md",
      content: "# 架构\n\n内容",
      revision: 1,
      updatedAt: "2026-12-14T00:00:00.000Z",
    });
    expect(transaction).toHaveBeenCalledOnce();
    expect(lockKeys).toEqual(["memory-create:space-1:user::notes/架构说明.md"]);
    expect(memoryDocument.findFirst).toHaveBeenCalledWith({
      where: {
        spaceId: "space-1",
        scope: "user",
        botId: null,
        path: "notes/架构说明.md",
      },
    });
    expect(memoryDocument.create).toHaveBeenCalledWith({
      data: {
        spaceId: "space-1",
        userId: "user-1",
        botId: null,
        scope: "user",
        path: "notes/架构说明.md",
        content: "# 架构\n\n内容",
      },
    });
    expect(memoryRevision.create).toHaveBeenCalledWith({
      data: { documentId: "doc-new", revision: 1, content: "# 架构\n\n内容" },
    });
  });

  it.each([
    ["unique index conflict", () => Object.assign(new Error("dup"), { code: "P2002" })],
    ["serializable retry exhaustion", () => Object.assign(new Error("retry"), { code: "P2034" })],
    [
      "driver serialization failure",
      () => Object.assign(new Error("serialize"), { cause: { originalCode: "40001" } }),
    ],
    [
      "nested driver serialization failure",
      () =>
        Object.assign(new Error("serialize"), {
          meta: { driverAdapterError: { cause: { originalCode: "40001" } } },
        }),
    ],
    ["transaction conflict client error", () => new ClientError("CONFLICT", "conflict")],
  ])("maps %s to 409 without creating", async (_label, failure) => {
    const create = vi.fn(async () => {
      throw failure();
    });
    const { client, memoryRevision } = harness({ create });
    await expect(
      client.memory.create({ scope: "user", path: "notes/重复.md", content: "second" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(create).toHaveBeenCalledOnce();
    expect(memoryRevision.create).not.toHaveBeenCalled();
  });

  it("rejects an existing document path without update or overwrite", async () => {
    const findFirst = vi.fn(async () => ({ id: "existing", revision: 1 }));
    const create = vi.fn();
    const { client, memoryRevision } = harness({ findFirst, create });
    await expect(
      client.memory.create({ scope: "user", path: "notes/重复.md", content: "second" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(create).not.toHaveBeenCalled();
    expect(memoryRevision.create).not.toHaveBeenCalled();
  });

  it("serializes two concurrent same-path creates: one wins and one gets 409 with no overwrite", async () => {
    const state: {
      stored: {
        id: string;
        path: string;
        content: string;
        revision: number;
        updatedAt: Date;
      } | null;
      revisions: unknown[];
      creates: number;
    } = { stored: null, revisions: [], creates: 0 };
    const findFirst = vi.fn(async () => state.stored);
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      state.creates += 1;
      state.stored = {
        id: "doc-race",
        path: String(data.path),
        content: String(data.content),
        revision: 1,
        updatedAt: new Date("2026-12-14T00:00:00.000Z"),
      };
      return state.stored;
    });
    const revisionCreate = vi.fn(async ({ data }: { data: unknown }) => {
      state.revisions.push(data);
      return data;
    });
    const { client, lockKeys } = harness({ findFirst, create, revisionCreate });
    const results = await Promise.allSettled([
      client.memory.create({ scope: "user", path: "notes/race.md", content: "first-writer" }),
      client.memory.create({ scope: "user", path: "notes/race.md", content: "second-writer" }),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ code: "CONFLICT" }),
    });
    expect(state.creates).toBe(1);
    expect(state.revisions).toHaveLength(1);
    expect(["first-writer", "second-writer"]).toContain(state.stored?.content);
    expect(state.stored?.revision).toBe(1);
    expect(lockKeys).toEqual([
      "memory-create:space-1:user::notes/race.md",
      "memory-create:space-1:user::notes/race.md",
    ]);
  });

  it("rejects path traversal, wrong extensions and oversized content before any write", async () => {
    const { client, memoryDocument, memoryRevision } = harness();
    for (const path of ["../secret.md", "/abs.md", "notes/../x.md", "notes/x.txt", "a//b.md"]) {
      await expect(
        client.memory.create({ scope: "user", path, content: "x" }),
      ).rejects.toBeTruthy();
    }
    await expect(
      client.memory.create({ scope: "user", path: "big.md", content: "x".repeat(200 * 1024 + 1) }),
    ).rejects.toBeTruthy();
    await expect(
      client.memory.create({ scope: "user", botId: "bot-1", path: "ok.md", content: "x" }),
    ).rejects.toBeTruthy();
    await expect(
      client.memory.create({ scope: "bot", path: "ok.md", content: "x" }),
    ).rejects.toBeTruthy();
    expect(memoryDocument.findFirst).not.toHaveBeenCalled();
    expect(memoryDocument.create).not.toHaveBeenCalled();
    expect(memoryRevision.create).not.toHaveBeenCalled();
  });

  it("requires a signed-in caller", async () => {
    const { client, memoryDocument, memoryRevision } = harness({ session: null });
    await expect(
      client.memory.create({ scope: "user", path: "notes/a.md", content: "x" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(memoryDocument.create).not.toHaveBeenCalled();
    expect(memoryRevision.create).not.toHaveBeenCalled();
  });
});

function makeDocs(count: number): Array<Omit<MemoryDocRow, "content">> {
  return Array.from({ length: count }, (_, index) => ({
    id: `doc-${String(index).padStart(3, "0")}`,
    scope: "user",
    botId: null,
    path: `notes/${String(index).padStart(3, "0")}.md`,
    revision: 1,
    updatedAt: new Date(Date.UTC(2026, 11, 14, 0, 0, count - index)),
  }));
}

function keysetFilter(rows: Array<Omit<MemoryDocRow, "content">>, args: Record<string, unknown>) {
  const where = args.where as {
    spaceId?: string;
    scope?: string;
    botId?: string;
    OR?: Array<{ updatedAt?: Date | { lt?: Date }; id?: { gt?: string } }>;
  };
  let filtered = rows.filter(
    (row) =>
      (!where.scope || row.scope === where.scope) && (!where.botId || row.botId === where.botId),
  );
  if (where.OR) {
    const lt = where.OR.find(
      (clause) => clause.updatedAt && typeof clause.updatedAt === "object",
    ) as { updatedAt: { lt: Date } } | undefined;
    const tie = where.OR.find((clause) => clause.updatedAt instanceof Date && clause.id) as
      | { updatedAt: Date; id: { gt: string } }
      | undefined;
    if (lt) {
      filtered = filtered.filter((row) => row.updatedAt < lt.updatedAt.lt);
    } else if (tie) {
      filtered = filtered.filter(
        (row) =>
          row.updatedAt < tie.updatedAt ||
          (row.updatedAt.getTime() === tie.updatedAt.getTime() && row.id > tie.id.gt),
      );
    }
  }
  return filtered.sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || (a.id < b.id ? -1 : 1),
  );
}

describe("knowledge search", () => {
  it("returns metadata and a bounded snippet without content, matching literally", async () => {
    const docs: MemoryDocRow[] = [
      {
        id: "doc-1",
        scope: "bot",
        botId: "bot-1",
        path: "notes/plan.md",
        content: "这里是 100% 需要检索的关键内容，后面还有更多文字用于摘要。",
        revision: 2,
        updatedAt: new Date("2026-12-14T00:00:00.000Z"),
      },
      {
        id: "doc-2",
        scope: "bot",
        botId: "bot-1",
        path: "notes/other.md",
        content: "这里是 1000 需要检索的旁证。",
        revision: 1,
        updatedAt: new Date("2026-12-13T00:00:00.000Z"),
      },
      {
        id: "doc-3",
        scope: "bot",
        botId: "bot-1",
        path: "notes/legacy-plain.md",
        content: "历史明文行 100% 可读",
        revision: 1,
        updatedAt: new Date("2026-12-12T00:00:00.000Z"),
      },
    ];
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      const take = (args.take as number | undefined) ?? 20;
      return keysetFilter(makeDocs(0), args)
        .slice(0, take)
        .map((row) => ({ ...row, content: "" })).length
        ? []
        : keysetFilter(
            docs.map(({ content: _content, ...meta }) => meta),
            args,
          )
            .slice(0, take)
            .map((meta) => ({ ...meta, content: docs.find((doc) => doc.id === meta.id)!.content }));
    });
    const { client } = harness({ findMany });
    const found = await client.memory.search({ query: "100%", scope: "bot", botId: "bot-1" });
    expect(found.items.map((item) => item.id)).toEqual(["doc-1", "doc-3"]);
    expect(found.nextCursor).toBeNull();
    for (const item of found.items) {
      expect(item).not.toHaveProperty("content");
      expect(Object.keys(item).sort()).toEqual([
        "botId",
        "id",
        "path",
        "revision",
        "scope",
        "snippet",
        "updatedAt",
      ]);
      expect(item.snippet.length).toBeLessThanOrEqual(320);
      expect(item.snippet).toContain("100%");
    }
    expect(found.items[0]).toMatchObject({
      id: "doc-1",
      path: "notes/plan.md",
      scope: "bot",
      botId: "bot-1",
      revision: 2,
      updatedAt: "2026-12-14T00:00:00.000Z",
    });
    expect(found.items.some((item) => item.id === "doc-2")).toBe(false);
    const paths = await client.memory.search({
      query: "notes/OTHER",
      scope: "bot",
      botId: "bot-1",
    });
    expect(paths.items.map((item) => item.id)).toEqual(["doc-2"]);
  });

  it("pages 256 full-size matching documents with bounded batches and lightweight responses", async () => {
    const metas = makeDocs(256);
    const needle = "NEEDLE-WAVE2C";
    const fullContent = `${needle} ${"x".repeat(200 * 1024 - needle.length - 1)}`;
    const calls: Record<string, unknown>[] = [];
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      calls.push(args);
      const take = (args.take as number | undefined) ?? 1000;
      expect(take).toBeLessThanOrEqual(20);
      const page = keysetFilter(metas, args).slice(0, take);
      return page.map((meta) => ({ ...meta, content: fullContent }));
    });
    const { client } = harness({ findMany });
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    let largestResponse = 0;
    do {
      const result = await client.memory.search({
        query: needle,
        scope: "user",
        ...(cursor ? { cursor } : {}),
      });
      const serialized = JSON.stringify(result);
      largestResponse = Math.max(largestResponse, Buffer.byteLength(serialized, "utf8"));
      expect(result.items.length).toBeLessThanOrEqual(20);
      for (const item of result.items) {
        expect(item).not.toHaveProperty("content");
        expect(item.snippet).toContain(needle);
        expect(item.snippet.length).toBeLessThanOrEqual(320);
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      cursor = result.nextCursor ?? undefined;
      pages += 1;
    } while (cursor && pages < 30);
    expect(seen.size).toBe(256);
    expect(pages).toBe(13);
    expect(largestResponse).toBeLessThan(64 * 1024);
    expect(calls).toHaveLength(13);
  });

  it("keeps nextCursor when a short tail batch fills the default page mid-batch (23 docs, first miss)", async () => {
    const metas = makeDocs(23);
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      const take = (args.take as number | undefined) ?? 1000;
      return keysetFilter(metas, args)
        .slice(0, take)
        .map((meta) => ({
          ...meta,
          content: meta.id === "doc-000" ? "no match here" : "HITMARK needle",
        }));
    });
    const { client } = harness({ findMany });
    const seen: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const result = await client.memory.search({
        query: "hitmark",
        scope: "user",
        ...(cursor ? { cursor } : {}),
      });
      pageSizes.push(result.items.length);
      for (const item of result.items) {
        expect(item).not.toHaveProperty("content");
        seen.push(item.id);
      }
      cursor = result.nextCursor ?? undefined;
      pages += 1;
      expect(pages).toBeLessThan(10);
    } while (cursor);
    expect(pageSizes).toEqual([20, 2]);
    expect(pages).toBe(2);
    expect(seen).toHaveLength(22);
    expect(new Set(seen).size).toBe(22);
    expect(seen).toEqual(metas.slice(1).map((meta) => meta.id));
    expect(seen).not.toContain("doc-000");
  });

  it("returns all three matching documents in two pages at limit 2", async () => {
    const metas = makeDocs(3);
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      const take = (args.take as number | undefined) ?? 1000;
      return keysetFilter(metas, args)
        .slice(0, take)
        .map((meta) => ({ ...meta, content: "HITMARK needle" }));
    });
    const { client } = harness({ findMany });
    const seen: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const result = await client.memory.search({
        query: "hitmark",
        scope: "user",
        limit: 2,
        ...(cursor ? { cursor } : {}),
      });
      pageSizes.push(result.items.length);
      seen.push(...result.items.map((item) => item.id));
      cursor = result.nextCursor ?? undefined;
      pages += 1;
      expect(pages).toBeLessThan(10);
    } while (cursor);
    expect(pageSizes).toEqual([2, 1]);
    expect(pages).toBe(2);
    expect(seen).toEqual(metas.map((meta) => meta.id));
    expect(new Set(seen).size).toBe(3);
  });

  it("returns all 55 matching documents in two pages at limit 50", async () => {
    const metas = makeDocs(55);
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      const take = (args.take as number | undefined) ?? 1000;
      return keysetFilter(metas, args)
        .slice(0, take)
        .map((meta) => ({ ...meta, content: "HITMARK needle" }));
    });
    const { client } = harness({ findMany });
    const seen: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const result = await client.memory.search({
        query: "hitmark",
        scope: "user",
        limit: 50,
        ...(cursor ? { cursor } : {}),
      });
      pageSizes.push(result.items.length);
      seen.push(...result.items.map((item) => item.id));
      cursor = result.nextCursor ?? undefined;
      pages += 1;
      expect(pages).toBeLessThan(10);
    } while (cursor);
    expect(pageSizes).toEqual([50, 5]);
    expect(pages).toBe(2);
    expect(seen).toEqual(metas.map((meta) => meta.id));
    expect(new Set(seen).size).toBe(55);
  });

  it("bounds a request scan to 100 documents and lets nextCursor continue to the end", async () => {
    const metas = makeDocs(256);
    const calls: Record<string, unknown>[] = [];
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      calls.push(args);
      const take = (args.take as number | undefined) ?? 1000;
      return keysetFilter(metas, args)
        .slice(0, take)
        .map((meta) => ({ ...meta, content: "no matching term" }));
    });
    const { client } = harness({ findMany });
    let cursor: string | undefined;
    let pages = 0;
    do {
      const before = calls.length;
      const result = await client.memory.search({
        query: "absent-term",
        scope: "user",
        ...(cursor ? { cursor } : {}),
      });
      expect(result.items).toEqual([]);
      const callsForPage = calls.length - before;
      expect(callsForPage).toBeLessThanOrEqual(5);
      cursor = result.nextCursor ?? undefined;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(calls).toHaveLength(13);
  });

  it("honors an explicit limit and rejects malformed cursors before scanning", async () => {
    const metas = makeDocs(60);
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      const take = (args.take as number | undefined) ?? 1000;
      return keysetFilter(metas, args)
        .slice(0, take)
        .map((meta) => ({ ...meta, content: "HIT" }));
    });
    const { client } = harness({ findMany });
    const page = await client.memory.search({ query: "hit", scope: "user", limit: 50 });
    expect(page.items).toHaveLength(50);
    expect(page.nextCursor).not.toBeNull();
    await expect(
      client.memory.search({ query: "hit", scope: "user", cursor: "not-json" }),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST", code: "INVALID_CURSOR" });
    await expect(
      client.memory.search({ query: "hit", scope: "user", limit: 51 }),
    ).rejects.toBeTruthy();
  });

  it("skips a corrupt encrypted row without failing the search or leaking ciphertext", async () => {
    const metaRows = [
      {
        id: "doc-bad",
        scope: "user",
        botId: null,
        path: "notes/bad.md",
        revision: 1,
        updatedAt: new Date("2026-12-14T02:00:00.000Z"),
      },
      {
        id: "doc-good",
        scope: "user",
        botId: null,
        path: "notes/good.md",
        revision: 1,
        updatedAt: new Date("2026-12-14T01:00:00.000Z"),
      },
    ];
    const corruptCiphertext = "rkz1:key-1:AAAA-corrupt-ciphertext-must-never-leak";
    const findMany = vi.fn(async (args: { select?: Record<string, boolean> }) => {
      if (args.select) return metaRows;
      throw new Error("Encrypted content could not be decrypted");
    });
    const findFirst = vi.fn(async ({ where }: { where: { id: string } }) => {
      if (where.id === "doc-bad") throw new Error("Encrypted content could not be decrypted");
      return { content: "good plaintext NEEDLE" };
    });
    const { client } = harness({ findMany, findFirst });
    const result = await client.memory.search({ query: "needle", scope: "user" });
    expect(result.items.map((item) => item.id)).toEqual(["doc-good"]);
    expect(result.items[0]?.snippet).toContain("NEEDLE");
    expect(JSON.stringify(result)).not.toContain("rkz1:");
    expect(JSON.stringify(result)).not.toContain(corruptCiphertext);
    expect(JSON.stringify(result)).not.toContain("doc-bad");
  });

  it("returns an empty page when every row fails decryption", async () => {
    const findMany = vi.fn(async (args: { select?: Record<string, boolean> }) => {
      if (args.select) {
        return [
          {
            id: "doc-bad",
            scope: "user",
            botId: null,
            path: "notes/bad.md",
            revision: 1,
            updatedAt: new Date("2026-12-14T01:00:00.000Z"),
          },
        ];
      }
      throw new Error("bad ciphertext");
    });
    const findFirst = vi.fn(async () => {
      throw new Error("bad ciphertext");
    });
    const { client } = harness({ findMany, findFirst });
    await expect(client.memory.search({ query: "needle", scope: "user" })).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it("stops scanning when the request signal is aborted", async () => {
    const controller = new AbortController();
    const findMany = vi.fn(async (args: Record<string, unknown>) => {
      controller.abort();
      const take = (args.take as number | undefined) ?? 1000;
      return makeDocs(20)
        .slice(0, take)
        .map((meta) => ({ ...meta, content: "nothing" }));
    });
    const { client } = harness({ findMany, signal: controller.signal });
    await expect(client.memory.search({ query: "hit", scope: "user" })).rejects.toBeTruthy();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("returns an empty result and requires a nonblank query", async () => {
    const findMany = vi.fn(async () => []);
    const { client } = harness({ findMany });
    await expect(client.memory.search({ query: "不存在", scope: "user" })).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    await expect(client.memory.search({ query: "   " })).rejects.toBeTruthy();
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
