import * as z from "zod";
import { Id, MemoryScope } from "../ids.js";

/** The heading seeded when a bot is created, before it has learned anything. */
export function initialBotMemory(name: string): string {
  return `# ${name}\n\n`;
}

export function isEmptyBotMemory(doc: Pick<MemoryDocument, "path" | "content">): boolean {
  if (!doc.content.trim()) return true;
  if (doc.path !== MEMORY_INDEX_PATH) return false;
  // Match the seed's complete shape, including its trailing blank line. The bot
  // may have been renamed since creation, so its current name is not a baseline.
  const heading = doc.content.split("\n")[0] ?? "";
  return heading.startsWith("# ") && doc.content === initialBotMemory(heading.slice(2));
}

export const MemoryScopeSchema = z.enum(["isolated", "shared"]);

export const MemoryDocumentSchema = z.object({
  id: Id,
  scope: MemoryScope,
  botId: Id.nullable(),
  path: z.string(),
  content: z.string(),
  revision: z.number().int(),
  updatedAt: z.string(),
});
export type MemoryDocument = z.infer<typeof MemoryDocumentSchema>;

/** Upper bound for a manually created or imported Markdown knowledge document. */
export const MEMORY_DOCUMENT_MAX_BYTES = 200 * 1024;

/** A safe relative Markdown path: no absolute paths, no traversal segments, <= 120 + .md. */
export const MemoryDocumentPathSchema = z
  .string()
  .max(124)
  .regex(/^[a-zA-Z0-9_\u4e00-\u9fa5./-]{1,120}\.md$/u, "Must be a relative Markdown path")
  .refine(
    (value) =>
      value
        .split("/")
        .every((segment) => segment.length > 0 && segment !== "." && segment !== ".."),
    "Path must not contain empty or traversal segments",
  );

export const CreateMemoryDocumentInput = z
  .object({
    scope: MemoryScope,
    botId: Id.optional(),
    path: MemoryDocumentPathSchema,
    content: z
      .string()
      .max(MEMORY_DOCUMENT_MAX_BYTES)
      .refine(
        (value) => new TextEncoder().encode(value).length <= MEMORY_DOCUMENT_MAX_BYTES,
        "Document exceeds the 200 KB limit",
      ),
  })
  .superRefine((value, ctx) => {
    if (value.scope === "bot" && !value.botId) {
      ctx.addIssue({
        code: "custom",
        message: "botId is required for bot memory documents",
        path: ["botId"],
      });
    }
    if (value.scope === "user" && value.botId) {
      ctx.addIssue({
        code: "custom",
        message: "Shared memory documents have no botId",
        path: ["botId"],
      });
    }
  });
export type CreateMemoryDocumentInput = z.infer<typeof CreateMemoryDocumentInput>;

export const MEMORY_SEARCH_DEFAULT_LIMIT = 20;
export const MEMORY_SEARCH_MAX_LIMIT = 50;
export const MEMORY_SEARCH_SNIPPET_MAX = 320;

export const SearchMemoryInput = z.object({
  query: z.string().trim().min(1).max(200),
  scope: MemoryScope.optional(),
  botId: Id.optional(),
  /** Page size; defaults to 20 and is capped at 50. */
  limit: z.number().int().min(1).max(MEMORY_SEARCH_MAX_LIMIT).optional(),
  /** Opaque cursor returned as nextCursor by the previous page. */
  cursor: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
export type SearchMemoryInput = z.infer<typeof SearchMemoryInput>;

/** Search hits carry metadata and a bounded snippet, never the whole document body. */
export const MemorySearchResultSchema = z.strictObject({
  id: Id,
  scope: MemoryScope,
  botId: Id.nullable(),
  path: z.string(),
  revision: z.number().int(),
  updatedAt: z.string(),
  snippet: z.string().max(MEMORY_SEARCH_SNIPPET_MAX),
});
export type MemorySearchResult = z.infer<typeof MemorySearchResultSchema>;

export const MemorySearchOutputSchema = z.strictObject({
  items: z.array(MemorySearchResultSchema),
  nextCursor: z.string().nullable(),
});
export type MemorySearchOutput = z.infer<typeof MemorySearchOutputSchema>;

/** Which of a bot's memory documents reach the prompt, and what did not fit. */
export const MemoryPromptDocumentUseSchema = z.object({
  scope: MemoryScope,
  path: z.string(),
  revision: z.number().int(),
  totalBytes: z.number().int().nonnegative(),
  includedBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type MemoryPromptDocumentUse = z.infer<typeof MemoryPromptDocumentUseSchema>;

export const MemoryPromptBudgetSchema = z.object({
  limitBytes: z.number().int().positive(),
  usedBytes: z.number().int().nonnegative(),
  documents: z.array(MemoryPromptDocumentUseSchema),
  omitted: z.array(MemoryPromptDocumentUseSchema),
});
export type MemoryPromptBudget = z.infer<typeof MemoryPromptBudgetSchema>;

/** Every bot and Space keeps its MEMORY.md index; other memory documents can be deleted. */
export const MEMORY_INDEX_PATH = "MEMORY.md";
/** Where memory entries go once their end date passes; people read it, bots never see it. */
export const MEMORY_ARCHIVE_PATH = "ARCHIVE.md";
export function isDeletableMemoryDocument(path: string): boolean {
  return path !== MEMORY_INDEX_PATH;
}
