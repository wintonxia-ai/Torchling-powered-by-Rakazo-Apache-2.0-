import { randomUUID } from "node:crypto";
import type { AgentRuntimeEvent } from "@rakazo/adapter-kit";
import {
  createDb,
  createThreadEvents,
  createThreadMessage,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { expect } from "vitest";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { completeRun } from "../../runs/lifecycle/run-complete.js";
import { createReplyState } from "../../runs/lifecycle/run-progress.js";
import { consumeRunEvents } from "../../runs/turn/run-turn.js";

// Feed the actual post-approval Pi reply through the normal reply writer, lease and finalizer.
export async function verifyResumedReply(kind: string, events: AgentRuntimeEvent[]) {
  const db = createDb(process.env.DATABASE_URL!);
  const { prisma } = db;
  try {
    await runAsSystem("resumed reply fixture", async () => {
      const { spaceId, userId, botId } = await provisionMessagingIdentity(prisma, {
        provider: "test",
        address: "resume-" + randomUUID(),
      });
      try {
        const thread = await prisma.thread.findFirstOrThrow({ where: { botId } });
        const threadId = thread.id;
        const source = await createThreadMessage(prisma, {
          threadId,
          role: "user",
          authorUserId: userId,
          blocks: [{ kind: "text", text: "check" }],
        });
        const work = { spaceId, userId, botId, threadId };
        const task = await prisma.task.create({
          data: { ...work, status: "running", prompt: "check" },
        });
        const run = await prisma.run.create({
          data: {
            ...work,
            taskId: task.id,
            trigger: "user",
            status: "running",
            sourceMessageId: source.id,
            leaseOwner: "test-worker",
            leaseFence: 2,
            leaseExpiresAt: new Date(Date.now() + 60000),
          },
        });
        const runId = run.id;
        await prisma.message.update({ where: { id: source.id }, data: { runId } });
        const attempt = await prisma.attempt.create({
          data: { runId, fence: 2, status: "running" },
        });
        const status = kind === "web_fetch" ? "completed" : "denied";
        await prisma.externalEffect.create({
          data: { runId, spaceId, kind, status, request: {}, idempotencyKey: randomUUID() },
        });
        const deps = {
          prisma,
          events: createThreadEvents(prisma),
          jobs: { enqueue: async () => {} },
        };
        const reply = await createReplyState(deps as never, run, []);
        const ctx = {
          deps,
          run,
          runId,
          thread,
          bot: { id: botId },
          attempt,
          workerId: "test-worker",
          fence: 2,
          state: {
            reply,
            approval: { pausePending: false },
            lease: { valid: true, lastCheckAt: 0 },
            computerUse: {},
            toolCallStreak: {},
            toolResults: new Map(),
            overLimitActionCalls: 0,
          },
          abortController: new AbortController(),
          computer: { lazy: { throwIfFailed() {} }, checkpoint: { flush: async () => {} } },
          tools: { approvedReplays: { assertDrained() {} } },
          source: {},
          secrets: [],
          scripted: false,
          replyMode: "chat",
          memory: {},
          settleRunningHelpers: async () => {},
          stopHeartbeatAfterCompletion() {},
        } as unknown as RunContext;
        async function* answer() {
          for (const event of events)
            if (event.type === "text" || event.type === "done") yield event;
        }
        expect(await consumeRunEvents(ctx, answer())).toBe(false);
        await completeRun(ctx);
        expect(await prisma.run.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
          status: "completed",
          error: null,
        });
        expect(await prisma.event.count({ where: { runId, type: "run.failed" } })).toBe(0);
        expect(await prisma.event.count({ where: { runId, type: "run.completed" } })).toBe(1);
        expect(
          await prisma.externalEffect.findMany({ where: { runId }, select: { status: true } }),
        ).toEqual([{ status }]);
        expect(await prisma.message.count({ where: { runId, role: "bot" } })).toBe(1);
      } finally {
        await prisma.messagingIdentity.deleteMany({ where: { userId } });
        await prisma.organization.deleteMany({ where: { id: spaceId } });
        await prisma.user.deleteMany({ where: { id: userId } });
      }
    });
  } finally {
    await prisma.$disconnect();
    await db.pool.end();
  }
}
