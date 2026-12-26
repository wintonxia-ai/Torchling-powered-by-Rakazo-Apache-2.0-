import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntimeEvent,
  JobPublisher,
  SemanticMemoryProvider,
} from "@rakazo/adapter-kit";
import {
  destroyBot,
  LocalAgentHomeStore,
  messageBot,
  PostgresRealtimeFanout,
  releaseComputerExecutionLease,
  returnBotMessageOutcome,
  ScriptedAgentRuntime,
  waitForRunComputerLease,
} from "@rakazo/adapters";
import { ONCE_ROUTINE_CRON } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import {
  asSystem,
  computerLeaseTopic,
  createPool,
  createThreadEvents,
  runAsSystem,
  runAsTenant,
  storedMessageBlocks,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { discardBotIntroRun } from "../discard-bot-intro.js";
import type { AppHandles } from "./authorization.test-support.js";
import { botInput, rpc, signup } from "./authorization.test-support.js";

const url = process.env.DATABASE_URL;
describe.runIf(process.env.VERIFY_DATABASE === "1" && url)(
  "parallel chats of a single bot (PostgreSQL)",
  () => {
    let handles: AppHandles;
    let db: AppHandles["prisma"];
    let cookie: string;
    let actor: { spaceId: string; userId: string };
    let dataDir: string;
    const blocked = new Map<string, string>();
    const turns = new Map<string, AgentRunRequest>();
    const release = deferred();
    class ParallelRuntime extends ScriptedAgentRuntime {
      override async *run(
        request: AgentRunRequest,
        context?: Partial<AdapterContext>,
      ): AsyncIterable<AgentRuntimeEvent> {
        const label = blocked.get(request.threadId);
        if (!label || request.usageOperationKind === "setup") {
          yield* super.run(request, context);
          return;
        }
        turns.set(request.runId, request);
        await release.promise;
        context?.signal?.throwIfAborted();
        yield { type: "done", text: `${label} reply` };
      }
    }
    beforeAll(async () => {
      dataDir = await mkdtemp(join(tmpdir(), "parallel-chats-"));
      const { createApp } = await import("@rakazo/api/app");
      handles = await createApp({
        databaseUrl: url!,
        dataDir,
        sandboxProvider: "fake",
        agentRuntime: "scripted",
        runtime: new ParallelRuntime(),
        wakeupDriver: "memory",
        defaultProvider: "scripted",
        defaultModel: "scripted",
        signupsEnabled: "true",
      });
      db = asSystem(handles.prisma);
      cookie = await signup(handles.app, `chats-${randomUUID()}@example.test`, "Chat owner");
      const { spaceId, userId } = await rpc<typeof actor>(handles.app, cookie, "me");
      actor = { spaceId, userId };
    });
    afterAll(async () => {
      release.resolve();
      await handles?.stop();
      if (dataDir) await rm(dataDir, { recursive: true, force: true });
    });
    async function chats(name: string) {
      const { id: botId } = await rpc<{ id: string }>(
        handles.app,
        cookie,
        "bots/create",
        botInput(name),
      );
      await discardBotIntroRun(handles, cookie, botId);
      const bot = await db.bot.findUniqueOrThrow({ where: { id: botId } });
      const home = await db.thread.findFirstOrThrow({ where: { botId, isHome: true } });
      const topic = await rpc<{ id: string }>(handles.app, cookie, "threads/create", { botId });
      return { bot, home, topic };
    }
    async function running(botId: string, threadId: string) {
      const target = { ...actor, botId, threadId, status: "running" };
      const task = await db.task.create({ data: { ...target, prompt: "work" } });
      return db.run.create({
        data: {
          ...target,
          taskId: task.id,
          trigger: "user",
          leaseOwner: "owner",
          leaseFence: 1,
          leaseExpiresAt: new Date(Date.now() + 300_000),
        },
      });
    }

    it("has two model turns open before either finishes and stops just the Home turn", async () => {
      const { bot, home, topic } = await chats("Parallel");
      blocked.set(home.id, "home-only");
      blocked.set(topic.id, "topic-only");
      const send = (text: string, threadId?: string) =>
        rpc<{ runId: string }>(handles.app, cookie, "threads/send", {
          botId: bot.id,
          text,
          threadId,
        });
      const [a, b] = await Promise.all([send("home-only"), send("topic-only", topic.id)]);
      const status = async (id: string) =>
        (await db.run.findUniqueOrThrow({ where: { id } })).status;
      try {
        await vi.waitFor(
          () => {
            expect(turns.get(a.runId)?.threadId).toBe(home.id);
            expect(turns.get(b.runId)?.threadId).toBe(topic.id);
          },
          { timeout: 10000 },
        );
        expect(turns.get(b.runId)?.history.map((m) => m.content)).not.toContain("home-only");
        expect(turns.get(a.runId)?.history.map((m) => m.content)).not.toContain("topic-only");
        expect(
          await db.computerExecutionLease.count({
            where: { botId: bot.id, expiresAt: { gt: new Date() } },
          }),
        ).toBe(0);
        await rpc(handles.app, cookie, "threads/stop", { botId: bot.id });
        expect(await status(a.runId)).toBe("cancelled");
        expect(await status(b.runId)).toBe("running");
      } finally {
        blocked.clear();
        release.resolve();
      }
      await vi.waitFor(async () => expect(await status(b.runId)).toBe("completed"), {
        timeout: 10000,
      });
      expect(await status(a.runId)).toBe("cancelled");
      const reply = await db.message.findFirstOrThrow({
        where: { threadId: topic.id, runId: b.runId, role: "bot" },
      });
      expect(storedMessageBlocks(reply)).toContainEqual(
        expect.objectContaining({ text: "topic-only reply" }),
      );
    });

    it("hands the same screen to the waiting topic on the committed release signal", async () => {
      const { bot, home, topic } = await chats("Screen");
      const a = await running(bot.id, home.id);
      const b = await running(bot.id, topic.id);
      const input = { computerId: bot.computerId!, botId: bot.id, workerId: "owner", runFence: 1 };
      const pool = createPool(url!);
      const fanout = new PostgresRealtimeFanout({ connectionString: url!, publisher: pool });
      const stop = new AbortController();
      const topicName = computerLeaseTopic(input.computerId);
      const signal = vi.fn();
      try {
        await fanout.subscribe(topicName, signal);
        await vi.waitFor(
          async () => {
            await fanout.publish(topicName, "ready");
            expect(signal).toHaveBeenCalledWith("ready");
          },
          { timeout: 5000 },
        );
        const first = await waitForRunComputerLease(
          db,
          { ...input, runId: a.id },
          stop.signal,
          fanout,
        );
        expect(first?.runId).toBe(a.id);
        let acquired = false;
        const waiting = waitForRunComputerLease(
          db,
          { ...input, runId: b.id },
          stop.signal,
          fanout,
        ).then((lease) => {
          acquired = true;
          return lease;
        });
        await vi.waitFor(
          async () =>
            expect(
              (await db.run.findUniqueOrThrow({ where: { id: b.id } })).computerUseStartedAt,
            ).not.toBeNull(),
          { timeout: 5000 },
        );
        expect(acquired).toBe(false);
        expect(
          await db.computerExecutionLease.findFirst({ where: { botId: bot.id } }),
        ).toMatchObject({ runId: a.id });
        signal.mockClear();
        await releaseComputerExecutionLease(db, first, fanout);
        await vi.waitFor(() => expect(signal).toHaveBeenCalledWith(""), { timeout: 5000 });
        const second = await waiting;
        expect(second?.runId).toBe(b.id);
        expect(second!.fence).toBeGreaterThan(first!.fence);
        await releaseComputerExecutionLease(db, first, fanout);
        expect(
          await db.computerExecutionLease.count({
            where: { runId: b.id, expiresAt: { gt: new Date() } },
          }),
        ).toBe(1);
        await releaseComputerExecutionLease(db, second, fanout);
      } finally {
        stop.abort();
        await fanout.close();
        await pool.end();
        await db.run.updateMany({
          where: { id: { in: [a.id, b.id] } },
          data: { status: "completed" },
        });
      }
    });

    it("sends a new request to the peer's Home and returns exactly once to the requesting topic", async () => {
      const caller = await chats("Caller");
      const peer = await chats("Peer");
      const request = await running(caller.bot.id, caller.topic.id);
      const jobs: JobPublisher = {
        enqueue: vi.fn(),
        enqueueIn: vi.fn(),
        enqueueManyIn: vi.fn(),
        cancelIn: vi.fn(),
        cancel: vi.fn(),
        close: vi.fn(),
      };
      const deps = { prisma: db, events: createThreadEvents(db), jobs };
      const sent = await messageBot(deps, request, caller.bot, {
        bot_id: peer.bot.id,
        message: "Check the plan",
        intent: "request",
      });
      expect(sent.ok).toBe(true);
      const child = await db.run.findFirstOrThrow({
        where: { botId: peer.bot.id, trigger: "bot_message" },
      });
      expect(child.threadId).toBe(peer.home.id);
      await db.run.updateMany({
        where: { id: { in: [child.id, request.id] } },
        data: { status: "completed" },
      });
      const deliver = () => returnBotMessageOutcome(deps, child, peer.bot, "Reviewed");
      expect(await deliver()).toBe(true);
      expect(await deliver()).toBe(true);
      const replies = await db.run.findMany({
        where: { botId: caller.bot.id, trigger: "bot_message" },
        include: { task: true, sourceMessage: true },
      });
      expect(replies).toHaveLength(1);
      const reply = replies[0]!;
      const outbound = await db.message.findFirstOrThrow({
        where: { runId: request.id, threadId: caller.topic.id, role: "bot" },
      });
      expect(reply).toMatchObject({
        threadId: caller.topic.id,
        task: { threadId: caller.topic.id },
        sourceMessage: { threadId: caller.topic.id, replyToMessageId: outbound.id },
      });
      expect(storedMessageBlocks(reply.sourceMessage!)).toContainEqual(
        expect.objectContaining({
          kind: "bot_message_received",
          intent: "result",
          text: "Reviewed",
        }),
      );
      expect(
        await db.message.count({
          where: {
            threadId: { in: [caller.home.id, peer.topic.id] },
            replyToMessageId: outbound.id,
          },
        }),
      ).toBe(0);
    });

    it("falls back to Home for a scheduled routine whose topic was archived", async () => {
      const { bot, home, topic } = await chats("Schedules");
      await rpc(handles.app, cookie, "threads/archive", { botId: bot.id, threadId: topic.id });
      const nextRunAt = new Date();
      const routine = await db.routine.create({
        data: {
          ...actor,
          botId: bot.id,
          threadId: topic.id,
          name: "Schedule",
          prompt: "routine",
          crons: [ONCE_ROUTINE_CRON],
          active: true,
          nextRunAt,
        },
      });
      await runAsSystem("scheduled test tick", () =>
        handles.executor.wakeRoutine(routine.id, nextRunAt.toISOString()),
      );
      expect(await db.run.findFirstOrThrow({ where: { routineId: routine.id } })).toMatchObject({
        threadId: home.id,
      });
    });

    it("purges each Home, live and archived topic namespace before losing track of their generations", async () => {
      const { bot, home, topic } = await chats("History");
      // A member's private topic is invisible to the deleting tenant but cascades too.
      const other = await db.thread.create({
        data: {
          ...actor,
          userId: randomUUID(),
          botId: bot.id,
          isHome: false,
          historyCompactionGeneration: 6,
        },
      });
      expect(
        await runAsTenant(actor, () =>
          handles.prisma.thread.findUnique({ where: { id: other.id } }),
        ),
      ).toBeNull();
      const archived = await db.thread.create({
        data: {
          ...actor,
          botId: bot.id,
          isHome: false,
          archivedAt: new Date(),
          historyCompactionGeneration: 9,
        },
      });
      await db.thread.update({ where: { id: topic.id }, data: { historyCompactionGeneration: 4 } });
      const purgeHistory = vi.fn<SemanticMemoryProvider["purgeHistory"]>(async () => ({
        ok: true,
        value: undefined,
      }));
      const provider = { purgeHistory } as unknown as SemanticMemoryProvider;
      await runAsTenant(actor, () =>
        destroyBot(
          {
            prisma: handles.prisma,
            home: new LocalAgentHomeStore(dataDir),
            sandbox: handles.sandbox,
            jobs: handles.jobs,
            dataDir,
            memoryProviders: { resolve: async () => ({ provider, defaultScope: "isolated" }) },
          },
          bot,
          {
            ...actor,
            operationId: "delete",
            traceId: "delete",
            signal: new AbortController().signal,
          },
          { deleteMemories: true },
        ),
      );
      expect(await db.thread.count({ where: { botId: bot.id } })).toBe(0);
      expect(purgeHistory).toHaveBeenCalledTimes(4);
      for (const [threadId, generations] of [
        [home.id, [0, 0]],
        [topic.id, [3, 4]],
        [other.id, [5, 6]],
        [archived.id, [8, 9]],
      ]) {
        expect(purgeHistory).toHaveBeenCalledWith(
          { botId: bot.id, threadId, generations },
          expect.anything(),
        );
      }
    });
  },
);
