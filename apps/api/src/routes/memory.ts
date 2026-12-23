import { ORPCError } from "@orpc/server";
import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import {
  buildAgentMemoryPrompt,
  isScratchpadStatus,
  latestEndedDate,
  listScratchpadItems,
  mapScratchpadItem,
  memoryProviderDescriptors,
  readAgentMemory,
} from "@rakazo/adapters";
import {
  isDeletableMemoryDocument,
  MEMORY_DOCUMENT_MAX_BYTES,
  MEMORY_SEARCH_DEFAULT_LIMIT,
  MEMORY_SEARCH_MAX_LIMIT,
  MEMORY_SEARCH_SNIPPET_MAX,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { companyPolicyOrg, IsolationError, Prisma } from "@rakazo/db";
import { memoryHealth } from "../calls/enterprise-local-services.js";
import {
  disconnectMemoryProvider,
  persistMemoryProviderConfig,
  readMemoryProviderConfig,
  updateMemoryProviderConfig,
  updateMemoryProviderDefaultScope,
} from "../integrations/memory-provider-config.js";
import type { RouterContext } from "./context.js";

function memoryDocumentDto(doc: {
  id: string;
  scope: string;
  botId: string | null;
  path: string;
  content: string;
  revision: number;
  updatedAt: Date;
}) {
  return {
    id: doc.id,
    scope: doc.scope as "bot" | "user",
    botId: doc.botId,
    path: doc.path,
    content: doc.content,
    revision: doc.revision,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

const MEMORY_SEARCH_BATCH_SIZE = 20;
const MEMORY_SEARCH_MAX_SCAN = 100;

type SearchableMemoryDoc = {
  id: string;
  scope: string;
  botId: string | null;
  path: string;
  content: string | null;
  revision: number;
  updatedAt: Date;
};

function memorySnippet(content: string, needle: string): string {
  const index = content.toLowerCase().indexOf(needle);
  const raw =
    index < 0
      ? content.slice(0, 140)
      : content.slice(Math.max(0, index - 40), index + needle.length + 80);
  return raw.slice(0, MEMORY_SEARCH_SNIPPET_MAX);
}

function encodeSearchCursor(doc: { updatedAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ u: doc.updatedAt.toISOString(), i: doc.id }),
    "utf8",
  ).toString("base64url");
}

function decodeSearchCursor(raw: string): { updatedAt: Date; id: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw new ClientError("BAD_REQUEST", "检索游标无效", "INVALID_CURSOR");
  }
  const cursor = parsed as { u?: unknown; i?: unknown } | null;
  if (
    !cursor ||
    typeof cursor.u !== "string" ||
    typeof cursor.i !== "string" ||
    Number.isNaN(Date.parse(cursor.u))
  ) {
    throw new ClientError("BAD_REQUEST", "检索游标无效", "INVALID_CURSOR");
  }
  return { updatedAt: new Date(cursor.u), id: cursor.i };
}

function isCreateConflict(error: unknown): boolean {
  if (error instanceof MemoryRevisionConflictError) return true;
  if (error instanceof ClientError && error.kind === "CONFLICT") return true;
  if (!error || typeof error !== "object") return false;
  const record = error as {
    code?: unknown;
    cause?: { originalCode?: unknown };
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  };
  if (record.code === "P2002" || record.code === "P2034") return true;
  const driverCode =
    record.meta?.driverAdapterError?.cause?.originalCode ?? record.cause?.originalCode;
  return driverCode === "40001" || driverCode === "40P01" || driverCode === "23505";
}

export function memoryRoutes(ctx: RouterContext) {
  const { deps, repos, taughtSkills, agentSkills, authed } = ctx;
  return {
    memory: {
      list: authed.memory.list.handler(async ({ context, input }) => {
        const docs = await deps.prisma.memoryDocument.findMany({
          where: {
            spaceId: context.actor.spaceId,
            ...(input.botId ? { botId: input.botId } : {}),
            ...(input.scope ? { scope: input.scope } : {}),
          },
        });
        return docs.map((doc) => memoryDocumentDto(doc));
      }),
      budget: authed.memory.budget.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        // Read through the store a run uses, so the numbers match what the bot receives.
        const documents = await readAgentMemory(
          deps.memory,
          input.botId,
          {
            operationId: "mem",
            traceId: "mem",
            spaceId: context.actor.spaceId,
            userId: context.actor.userId,
            botId: input.botId,
            signal: context.signal ?? new AbortController().signal,
          },
          latestEndedDate(new Date()),
        );
        return buildAgentMemoryPrompt(documents).plan;
      }),
      update: authed.memory.update.handler(async ({ context, input }) => {
        const doc = await deps.prisma.memoryDocument.findFirst({
          where: {
            id: input.documentId,
            spaceId: context.actor.spaceId,
            ...(input.botId ? { botId: input.botId, scope: "bot" } : {}),
          },
        });
        if (!doc) throw new IsolationError();
        const updated = await deps.memory
          .commit(
            {
              scope: doc.scope as "bot" | "user",
              botId: doc.botId ?? undefined,
              path: doc.path,
              content: input.content,
              expectedRevision: input.expectedRevision,
            },
            {
              operationId: "mem",
              traceId: "mem",
              spaceId: context.actor.spaceId,
              userId: context.actor.userId,
              signal: new AbortController().signal,
            },
          )
          .catch((error: unknown) => {
            if (error instanceof MemoryRevisionConflictError) {
              throw new ClientError("CONFLICT", error.message);
            }
            throw error;
          });
        return {
          id: updated.id,
          scope: doc.scope as "bot" | "user",
          botId: doc.botId,
          path: updated.path,
          content: updated.content,
          revision: updated.revision,
          updatedAt: new Date().toISOString(),
        };
      }),
      remove: authed.memory.remove.handler(async ({ context, input }) => {
        const doc = await deps.prisma.memoryDocument.findFirst({
          where: {
            id: input.documentId,
            spaceId: context.actor.spaceId,
            ...(input.botId ? { botId: input.botId, scope: "bot" } : {}),
          },
        });
        if (!doc) throw new IsolationError();
        if (!isDeletableMemoryDocument(doc.path)) {
          throw new ORPCError("BAD_REQUEST", {
            message: `${doc.path} cannot be deleted; edit its content instead.`,
          });
        }
        await deps.memory.remove(
          {
            id: doc.id,
            scope: doc.scope as "bot" | "user",
            botId: doc.botId ?? undefined,
            path: doc.path,
          },
          {
            operationId: "mem",
            traceId: "mem",
            spaceId: context.actor.spaceId,
            userId: context.actor.userId,
            signal: new AbortController().signal,
          },
        );
        return { ok: true as const };
      }),
      create: authed.memory.create.handler(async ({ context, input }) => {
        if (new TextEncoder().encode(input.content).length > MEMORY_DOCUMENT_MAX_BYTES) {
          throw new ClientError("BAD_REQUEST", "Document exceeds the 200 KB limit");
        }
        if (input.scope === "bot") {
          if (!input.botId) {
            throw new ORPCError("BAD_REQUEST", {
              message: "botId is required for bot memory documents.",
            });
          }
          await repos.getBot(context.actor, input.botId);
        } else if (input.botId) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Shared memory documents have no botId.",
          });
        }
        const botId = input.scope === "bot" ? input.botId : undefined;
        let created: {
          id: string;
          path: string;
          content: string;
          revision: number;
          updatedAt: Date;
        };
        try {
          // Create-only in one transaction: a database advisory lock per
          // (space, scope, botId, path) serializes same-name concurrent creates
          // across processes, then the existence check and insert happen on the
          // same connection. There is no update/upsert path here, so the loser
          // always gets a conflict and the first content/revision is preserved.
          const lockKey = [
            "memory-create",
            context.actor.spaceId,
            input.scope,
            botId ?? "",
            input.path,
          ].join(":");
          created = await deps.prisma.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
              const existing = await tx.memoryDocument.findFirst({
                where: {
                  spaceId: context.actor.spaceId,
                  scope: input.scope,
                  botId: botId ?? null,
                  path: input.path,
                },
              });
              if (existing) throw new MemoryRevisionConflictError();
              const doc = await tx.memoryDocument.create({
                data: {
                  spaceId: context.actor.spaceId,
                  userId: context.actor.userId,
                  botId: botId ?? null,
                  scope: input.scope,
                  path: input.path,
                  content: input.content,
                },
              });
              await tx.memoryRevision.create({
                data: {
                  documentId: doc.id,
                  revision: doc.revision,
                  content: input.content,
                },
              });
              return {
                id: doc.id,
                path: doc.path,
                content: doc.content,
                revision: doc.revision,
                updatedAt: doc.updatedAt,
              };
            },
            {
              isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
              maxWait: 10_000,
              timeout: 15_000,
            },
          );
        } catch (error) {
          if (isCreateConflict(error)) {
            throw new ClientError("CONFLICT", "同名知识文档已存在，请更换路径。", "CONFLICT");
          }
          throw error;
        }
        return {
          id: created.id,
          scope: input.scope,
          botId: botId ?? null,
          path: created.path,
          content: created.content,
          revision: created.revision,
          updatedAt: created.updatedAt.toISOString(),
        };
      }),
      search: authed.memory.search.handler(async ({ context, input }) => {
        const needle = input.query.trim().toLowerCase();
        const limit = Math.max(
          1,
          Math.min(input.limit ?? MEMORY_SEARCH_DEFAULT_LIMIT, MEMORY_SEARCH_MAX_LIMIT),
        );
        let cursor = input.cursor ? decodeSearchCursor(input.cursor) : null;
        const items: Array<{
          id: string;
          scope: "bot" | "user";
          botId: string | null;
          path: string;
          revision: number;
          updatedAt: string;
          snippet: string;
        }> = [];
        let scanned = 0;
        let exhausted = false;
        const orderBy = [{ updatedAt: "desc" as const }, { id: "asc" as const }];
        while (items.length < limit && scanned < MEMORY_SEARCH_MAX_SCAN) {
          context.signal?.throwIfAborted();
          const where = {
            spaceId: context.actor.spaceId,
            ...(input.scope ? { scope: input.scope } : {}),
            ...(input.botId ? { botId: input.botId } : {}),
            ...(cursor
              ? {
                  OR: [
                    { updatedAt: { lt: cursor.updatedAt } },
                    { updatedAt: cursor.updatedAt, id: { gt: cursor.id } },
                  ],
                }
              : {}),
          };
          let batch: SearchableMemoryDoc[];
          try {
            const rows = await deps.prisma.memoryDocument.findMany({
              where,
              orderBy,
              take: MEMORY_SEARCH_BATCH_SIZE,
            });
            batch = rows.map((row) => ({
              id: row.id,
              scope: row.scope,
              botId: row.botId,
              path: row.path,
              content: row.content,
              revision: row.revision,
              updatedAt: row.updatedAt,
            }));
          } catch (error) {
            if (context.signal?.aborted) throw error;
            // A corrupt/unreadable row must not fail the whole search. Read the
            // page metadata without decrypting content, then decrypt one row at
            // a time; unreadable rows are skipped (never echoed or logged) while
            // the cursor still advances so scanning can finish.
            const metadata = await deps.prisma.memoryDocument.findMany({
              where,
              orderBy,
              take: MEMORY_SEARCH_BATCH_SIZE,
              select: {
                id: true,
                scope: true,
                botId: true,
                path: true,
                revision: true,
                updatedAt: true,
              },
            });
            batch = [];
            for (const meta of metadata) {
              context.signal?.throwIfAborted();
              try {
                const full = await deps.prisma.memoryDocument.findFirst({
                  where: { id: meta.id, spaceId: context.actor.spaceId },
                  select: { content: true },
                });
                batch.push({
                  id: meta.id,
                  scope: meta.scope,
                  botId: meta.botId,
                  path: meta.path,
                  revision: meta.revision,
                  updatedAt: meta.updatedAt,
                  content: full?.content ?? null,
                });
              } catch (inner) {
                if (context.signal?.aborted) throw inner;
                batch.push({
                  id: meta.id,
                  scope: meta.scope,
                  botId: meta.botId,
                  path: meta.path,
                  revision: meta.revision,
                  updatedAt: meta.updatedAt,
                  content: null,
                });
              }
            }
          }
          if (batch.length === 0) {
            exhausted = true;
            break;
          }
          let stoppedEarly = false;
          for (let index = 0; index < batch.length; index += 1) {
            const doc = batch[index]!;
            scanned += 1;
            cursor = { updatedAt: doc.updatedAt, id: doc.id };
            if (doc.content === null) continue;
            const pathMatch = doc.path.toLowerCase().includes(needle);
            const contentMatch = doc.content.toLowerCase().includes(needle);
            if (!pathMatch && !contentMatch) continue;
            items.push({
              id: doc.id,
              scope: doc.scope as "bot" | "user",
              botId: doc.botId,
              path: doc.path,
              revision: doc.revision,
              updatedAt: doc.updatedAt.toISOString(),
              snippet: memorySnippet(doc.content, needle),
            });
            if (items.length >= limit) {
              stoppedEarly = index < batch.length - 1;
              break;
            }
          }
          // Only a short batch whose every row was processed proves the table
          // is exhausted. If the page filled mid-batch, or the batch was full,
          // keep the cursor of the last processed row so the rest is reachable.
          if (!stoppedEarly && batch.length < MEMORY_SEARCH_BATCH_SIZE) {
            exhausted = true;
            break;
          }
          if (items.length >= limit) break;
        }
        return {
          items,
          nextCursor: !exhausted && cursor ? encodeSearchCursor(cursor) : null,
        };
      }),
      exportMarkdown: authed.memory.exportMarkdown.handler(async ({ context, input }) => {
        const docs = await deps.prisma.memoryDocument.findMany({
          where: {
            spaceId: context.actor.spaceId,
            ...(input.botId ? { botId: input.botId } : {}),
          },
        });
        return docs.map((d) => `# ${d.path}\n\n${d.content}`).join("\n\n");
      }),
      enterpriseStatus: authed.memory.enterpriseStatus.handler(({ context }) =>
        memoryHealth(deps.prisma, context.actor),
      ),
      providerConfig: authed.memory.providerConfig.handler(({ context, input }) =>
        readMemoryProviderConfig(deps, context.actor, input?.scope),
      ),
      providers: authed.memory.providers.handler(async ({ context }) => {
        await companyPolicyOrg(deps.prisma, context.actor, true);
        return memoryProviderDescriptors();
      }),
      connectProvider: authed.memory.connectProvider.handler(async ({ context, input }) =>
        persistMemoryProviderConfig(deps, context.actor, input),
      ),
      updateProvider: authed.memory.updateProvider.handler(async ({ context, input }) =>
        updateMemoryProviderConfig(deps, context.actor, input),
      ),
      setDefaultScope: authed.memory.setDefaultScope.handler(async ({ context, input }) =>
        updateMemoryProviderDefaultScope(deps, context.actor, input),
      ),
      disconnectProvider: authed.memory.disconnectProvider.handler(async ({ context, input }) =>
        disconnectMemoryProvider(deps, context.actor, input?.scope),
      ),
    },
    scratchpad: {
      list: authed.scratchpad.list.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        return listScratchpadItems(
          { prisma: deps.prisma },
          {
            spaceId: context.actor.spaceId,
            botId: input.botId,
            status: input.status,
            includeDone: input.includeDone ?? false,
          },
        );
      }),
      create: authed.scratchpad.create.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        const row = await deps.prisma.scratchpadItem.create({
          data: {
            spaceId: context.actor.spaceId,
            botId: input.botId,
            userId: context.actor.userId,
            title: input.title.trim(),
            status: input.status,
            notes: input.notes.trim(),
          },
        });
        return mapScratchpadItem(row);
      }),
      update: authed.scratchpad.update.handler(async ({ context, input }) => {
        const existing = await deps.prisma.scratchpadItem.findFirst({
          where: {
            id: input.itemId,
            spaceId: context.actor.spaceId,
          },
        });
        if (!existing) throw new IsolationError();
        if (input.status !== undefined && !isScratchpadStatus(input.status)) {
          throw new ORPCError("BAD_REQUEST", { message: "Invalid scratchpad status." });
        }
        const row = await deps.prisma.scratchpadItem.update({
          where: { id: existing.id },
          data: {
            ...(input.title !== undefined ? { title: input.title.trim() } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
          },
        });
        return mapScratchpadItem(row);
      }),
      remove: authed.scratchpad.remove.handler(async ({ context, input }) => {
        const existing = await deps.prisma.scratchpadItem.findFirst({
          where: {
            id: input.itemId,
            spaceId: context.actor.spaceId,
          },
        });
        if (!existing) throw new IsolationError();
        await deps.prisma.scratchpadItem.delete({ where: { id: existing.id } });
        return { ok: true as const };
      }),
    },
    skills: {
      list: authed.skills.list.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        return taughtSkills.list(context.actor, input.botId);
      }),
      get: authed.skills.get.handler(async ({ context, input }) =>
        taughtSkills.get(context.actor, input.skillId),
      ),
      start: authed.skills.start.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        return taughtSkills.start(context.actor, input.botId, input.goal);
      }),
      appendEvent: authed.skills.appendEvent.handler(async ({ context, input }) =>
        taughtSkills.appendEvent(context.actor, input.skillId, input.event),
      ),
      snapshot: authed.skills.snapshot.handler(async ({ context, input }) =>
        taughtSkills.snapshot(context.actor, input.skillId),
      ),
      stop: authed.skills.stop.handler(async ({ context, input }) =>
        taughtSkills.stop(context.actor, input.skillId),
      ),
      updateDraft: authed.skills.updateDraft.handler(async ({ context, input }) =>
        taughtSkills.updateDraft(context.actor, input.skillId, {
          name: input.name,
          playbook: input.playbook,
        }),
      ),
      save: authed.skills.save.handler(async ({ context, input }) =>
        taughtSkills.save(context.actor, input.skillId, input.name),
      ),
      testRun: authed.skills.testRun.handler(async ({ context, input }) =>
        taughtSkills.testRun(context.actor, input.skillId, input.prompt),
      ),
      remove: authed.skills.remove.handler(async ({ context, input }) =>
        taughtSkills.remove(context.actor, input.skillId),
      ),
    },
    agentSkills: {
      list: authed.agentSkills.list.handler(async ({ context }) =>
        agentSkills.list(context.actor, context.catalogOrg),
      ),
      get: authed.agentSkills.get.handler(
        async ({ context, input }) =>
          context.catalogSkill ??
          agentSkills.get(context.actor, input, undefined, context.diagnostic),
      ),
      create: authed.agentSkills.create.handler(async ({ context, input }) =>
        agentSkills.create(context.actor, input),
      ),
      update: authed.agentSkills.update.handler(async ({ context, input }) =>
        agentSkills.update(context.actor, input),
      ),
      remove: authed.agentSkills.remove.handler(async ({ context, input }) =>
        agentSkills.remove(context.actor, input.skillId),
      ),
    },
  };
}
