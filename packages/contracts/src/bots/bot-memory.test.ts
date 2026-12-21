import { describe, expect, it } from "vitest";
import {
  CreateMemoryDocumentInput,
  initialBotMemory,
  isEmptyBotMemory,
  MEMORY_SEARCH_DEFAULT_LIMIT,
  MEMORY_SEARCH_MAX_LIMIT,
  MEMORY_SEARCH_SNIPPET_MAX,
  MemoryDocumentPathSchema,
  MemorySearchOutputSchema,
  MemorySearchResultSchema,
  SearchMemoryInput,
} from "./bot-memory.js";

describe("empty bot memory", () => {
  it.each(["", " \n\t", initialBotMemory("Fixture"), initialBotMemory("Original name")])(
    "hides an empty or untouched index: %j",
    (content) => {
      expect(isEmptyBotMemory({ path: "MEMORY.md", content })).toBe(true);
    },
  );
  it.each([
    { path: "MEMORY.md", content: `${initialBotMemory("Fixture")}A remembered fact.\n` },
    { path: "MEMORY.md", content: "# A deliberate heading" },
    { path: "notes.md", content: initialBotMemory("Fixture") },
  ])("preserves authored content: %j", (doc) => {
    expect(isEmptyBotMemory(doc)).toBe(false);
  });
});

describe("knowledge document contracts", () => {
  it("accepts safe relative markdown paths including Chinese characters", () => {
    for (const path of ["notes/plan.md", "架构/说明-v1.md", "项目/a_b.md", "MEMORY.md"]) {
      expect(MemoryDocumentPathSchema.parse(path)).toBe(path);
    }
  });

  it("rejects traversal, absolute paths and non-markdown names", () => {
    for (const path of [
      "../escape.md",
      "notes/../escape.md",
      "/abs.md",
      "notes//x.md",
      "notes/x.txt",
      "notes/x.md/",
      `${"a".repeat(121)}.md`,
    ]) {
      expect(() => MemoryDocumentPathSchema.parse(path)).toThrow();
    }
  });

  it("requires the bot id for bot memory and forbids it for shared memory", () => {
    expect(
      CreateMemoryDocumentInput.parse({ scope: "bot", botId: "b1", path: "a.md", content: "x" }),
    ).toMatchObject({ scope: "bot", botId: "b1" });
    expect(
      CreateMemoryDocumentInput.parse({ scope: "user", path: "a.md", content: "x" }),
    ).toMatchObject({ scope: "user" });
    expect(() =>
      CreateMemoryDocumentInput.parse({ scope: "bot", path: "a.md", content: "x" }),
    ).toThrow();
    expect(() =>
      CreateMemoryDocumentInput.parse({ scope: "user", botId: "b1", path: "a.md", content: "x" }),
    ).toThrow();
    expect(() =>
      CreateMemoryDocumentInput.parse({
        scope: "user",
        path: "big.md",
        content: "x".repeat(200 * 1024 + 1),
      }),
    ).toThrow();
  });

  it("normalizes search queries, bounds pagination and rejects blank ones", () => {
    expect(SearchMemoryInput.parse({ query: "  架构  " })).toEqual({ query: "架构" });
    expect(
      SearchMemoryInput.parse({
        query: "架构",
        limit: MEMORY_SEARCH_MAX_LIMIT,
        cursor: "abc_-123",
      }),
    ).toMatchObject({ limit: MEMORY_SEARCH_MAX_LIMIT, cursor: "abc_-123" });
    expect(() => SearchMemoryInput.parse({ query: "   " })).toThrow();
    expect(() => SearchMemoryInput.parse({ query: "x", limit: 0 })).toThrow();
    expect(() =>
      SearchMemoryInput.parse({ query: "x", limit: MEMORY_SEARCH_MAX_LIMIT + 1 }),
    ).toThrow();
    expect(() => SearchMemoryInput.parse({ query: "x", cursor: "bad cursor!" })).toThrow();
  });

  it("search results are strict metadata plus a bounded snippet, never content", () => {
    const hit = {
      id: "doc-1",
      scope: "user",
      botId: null,
      path: "notes/plan.md",
      revision: 2,
      updatedAt: "2026-12-14T00:00:00.000Z",
      snippet: "bounded snippet",
    };
    expect(MemorySearchResultSchema.parse(hit)).toEqual(hit);
    expect(() => MemorySearchResultSchema.parse({ ...hit, content: "x".repeat(1000) })).toThrow();
    expect(() =>
      MemorySearchResultSchema.parse({
        ...hit,
        snippet: "x".repeat(MEMORY_SEARCH_SNIPPET_MAX + 1),
      }),
    ).toThrow();
    expect(MemorySearchOutputSchema.parse({ items: [hit], nextCursor: "cursor-1" })).toMatchObject({
      nextCursor: "cursor-1",
    });
    expect(MEMORY_SEARCH_DEFAULT_LIMIT).toBeLessThanOrEqual(MEMORY_SEARCH_MAX_LIMIT);
  });
});
