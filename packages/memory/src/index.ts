import type {
  AdapterContext,
  MemoryCommitRequest,
  MemoryExportRequest,
  MemoryReadRequest,
  MemoryRemoveRequest,
  MemoryRevision,
  MemorySearchRequest,
  MemorySearchResult,
  MemorySnapshot,
  MemoryStore,
  PortableFile,
} from "@rakazo/adapter-kit";
import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { Prisma, withTransactionRetry } from "@rakazo/db";
import { containsMemoryCredential, partitionMemory } from "./entry-policy.js";
import { rankMemoryPassages } from "./tokenizer-bm25.js";

export { rankMemoryPassages, tokenizeMemory } from "./tokenizer-bm25.js";

// This package has no runtime dependency on contracts or core. Keep the persisted Markdown
// path and the worker's botMemoryMaxBytes setting in sync (covered by the tool integration test).
const MEMORY_ARCHIVE_PATH = "ARCHIVE.md";
function memoryLimit() {
  const kb = Number(process.env.RAKAZO_BOT_MEMORY_MAX_KB);
  return (Number.isSafeInteger(kb) && kb > 0 ? kb : 4) * 1024;
}

/** Memory is the Space's: every member's runs read and write the same documents. */
export class MarkdownMemoryStore implements MemoryStore {
  constructor(private readonly prisma: PrismaClient) {}

  /** Optional capability for callers that only have the run context, not the user prompt. */
  async memoryQuery(botId: string, context: AdapterContext): Promise<string | undefined> {
    if (!context.runId || (context.botId && context.botId !== botId)) return;
    const run = await this.prisma.run.findFirst({
      where: {
        id: context.runId,
        spaceId: context.spaceId,
        userId: context.userId,
        botId,
        trigger: { in: ["user", "follow_up"] },
      },
      select: { task: { select: { prompt: true } } },
    });
    return run?.task.prompt;
  }

  describe() {
    return {
      id: "markdown",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { search: true, revisions: true, markdownPortable: true },
    };
  }

  async read(request: MemoryReadRequest, context: AdapterContext): Promise<MemorySnapshot> {
    const documents = await this.prisma.memoryDocument.findMany({
      where: {
        spaceId: context.spaceId,
        scope: request.scope,
        ...(request.botId ? { botId: request.botId } : {}),
        ...(request.path ? { path: request.path } : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { path: "asc" }],
    });
    return {
      documents: documents.map((doc) => ({
        id: doc.id,
        path: doc.path,
        content: doc.content,
        revision: doc.revision,
        updatedAt: doc.updatedAt.toISOString(),
      })),
    };
  }

  async search(
    request: MemorySearchRequest,
    context: AdapterContext,
  ): Promise<MemorySearchResult[]> {
    const query = request.query.trim();
    if (!query) return [];
    const documents = await this.prisma.memoryDocument.findMany({
      orderBy: [{ path: "asc" }, { id: "asc" }],
      where: {
        spaceId: context.spaceId,
        ...(request.scope === "all" ? {} : { scope: request.scope }),
        ...(request.botId ? { botId: request.botId } : {}),
      },
    });
    const passages = documents.flatMap((doc) =>
      doc.content
        .split(/\r?\n/)
        .filter((text) => text.trim())
        .map((text) => ({ text, path: doc.path, doc })),
    );
    const hits = rankMemoryPassages(passages, query);
    const results = hits.map(({ passage, score, snippet }) => ({
      path: passage.path,
      score,
      snippet,
    }));
    // An explicit path lookup still reaches an empty document. Don't repeat a path per line.
    const matched = new Set(hits.map((hit) => hit.passage.doc));
    const needle = query.toLowerCase();
    for (const doc of documents) {
      if (!matched.has(doc) && doc.path.toLowerCase().includes(needle)) {
        results.push({
          path: doc.path,
          snippet: doc.content.slice(0, 140),
          score: needle.length / (doc.path.length + 1),
        });
      }
    }
    return results.sort((a, b) => b.score - a.score);
  }

  async commit(request: MemoryCommitRequest, context: AdapterContext): Promise<MemoryRevision> {
    if (containsMemoryCredential(request.content))
      throw new Error("Credentials cannot be saved in memory.");
    const owner = { spaceId: context.spaceId, scope: request.scope, botId: request.botId ?? null };
    // Manual edits/imports keep their own limits. Never recursively archive the archive.
    const { active, archived } =
      request.sourceRunId && request.path !== MEMORY_ARCHIVE_PATH
        ? partitionMemory(request.content, memoryLimit())
        : { active: request.content, archived: "" };
    return withTransactionRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const find = (path: string) => tx.memoryDocument.findFirst({ where: { ...owner, path } });
          const existing = await find(request.path);
          if (
            request.expectedRevision !== undefined &&
            request.expectedRevision !== (existing?.revision ?? 0)
          )
            throw new MemoryRevisionConflictError();

          const save = async (path: string, content: string, previous: typeof existing) => {
            const doc = previous
              ? await tx.memoryDocument.update({
                  where: { id: previous.id },
                  data: { content, revision: previous.revision + 1 },
                })
              : await tx.memoryDocument.create({
                  data: { ...owner, userId: context.userId, path, content },
                });
            await tx.memoryRevision.create({
              data: {
                documentId: doc.id,
                revision: doc.revision,
                content,
                sourceRunId: request.sourceRunId,
                sourceThreadId: request.sourceThreadId,
              },
            });
            return { id: doc.id, path: doc.path, revision: doc.revision, content: doc.content };
          };
          // Both rows and their histories move together. Retries recompute the archive tail.
          if (archived) {
            const archive = await find(MEMORY_ARCHIVE_PATH);
            const previous = archive?.content ?? "";
            const separator = previous && !previous.endsWith("\n") ? "\n" : "";
            const combined = previous + separator + archived;
            if (containsMemoryCredential(combined))
              throw new Error("Credentials cannot be saved in memory.");
            await save(MEMORY_ARCHIVE_PATH, combined, archive);
          }
          return save(request.path, active, existing);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async remove(
    request: MemoryRemoveRequest,
    context: AdapterContext,
  ): Promise<{ removed: boolean }> {
    // Revisions cascade with the document row.
    const { count } = await this.prisma.memoryDocument.deleteMany({
      where: {
        ...(request.id ? { id: request.id } : {}),
        spaceId: context.spaceId,
        scope: request.scope,
        botId: request.botId ?? null,
        path: request.path,
      },
    });
    return { removed: count > 0 };
  }

  async *exportMarkdown(
    request: MemoryExportRequest,
    context: AdapterContext,
  ): AsyncIterable<PortableFile> {
    const snapshot = await this.read(
      { scope: request.scope === "all" ? "user" : request.scope, botId: request.botId },
      context,
    );
    for (const doc of snapshot.documents) {
      yield { path: doc.path, content: new TextEncoder().encode(doc.content) };
    }
  }

  async importMarkdown(
    files: AsyncIterable<PortableFile>,
    context: AdapterContext,
  ): Promise<MemoryRevision> {
    let last: MemoryRevision | undefined;
    for await (const file of files) {
      last = await this.commit(
        {
          scope: "user",
          path: file.path,
          content: new TextDecoder().decode(file.content),
        },
        context,
      );
    }
    if (!last) throw new Error("No memory files to import");
    return last;
  }
}
