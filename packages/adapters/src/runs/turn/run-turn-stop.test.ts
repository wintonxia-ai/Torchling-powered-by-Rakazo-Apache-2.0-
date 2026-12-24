import type { AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { runLeaseTopic } from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryRealtimeFanout } from "../../notifications/realtime.js";
import type { RunContext } from "../assembly/run-context.js";
import { completeRun } from "../lifecycle/run-complete.js";
import { failRun } from "../lifecycle/run-fail.js";
import { createReplyState } from "../lifecycle/run-progress.js";
import { consumeRunEvents } from "./run-turn.js";

const requeued = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../lifecycle/run-lifecycle.js", async (actual) => ({
  ...(await actual<typeof import("../lifecycle/run-lifecycle.js")>()),
  requeueComputerRun: requeued,
}));

/** The database signals the run's lease topic on every change, as its trigger does. */
class SignalledRealtime extends InMemoryRealtimeFanout {
  override describe() {
    return { ...super.describe(), capabilities: { distributed: true, push: true } };
  }
}

// Stop marks the run cancelled in the database, possibly from another server.
async function context(row: { status: string }, signalled = true) {
  const realtime = signalled ? new SignalledRealtime() : undefined;
  const findUnique = vi.fn(async () => ({
    ...row,
    leaseOwner: "worker-1",
    leaseFence: 1,
    checkpoint: null as string | null,
  }));
  const deps = {
    prisma: {
      message: { findMany: async () => [] },
      run: { updateMany: async () => ({ count: 1 }), findUnique },
      thread: {
        findUniqueOrThrow: async () => ({
          nextMessageSeq: 0,
          historyCompactedUpToSeq: null,
        }),
      },
    },
    events: { append: vi.fn(), finalizeRun: vi.fn() },
    realtime,
  };
  const run = {
    id: "run-1",
    botId: "bot-1",
    spaceId: "space-1",
    userId: "user-1",
    threadId: "thread-1",
    taskId: "task-1",
    trigger: "message",
  };
  const reply = await createReplyState(deps as never, run as never, []);
  const ctx = {
    deps,
    run,
    runId: run.id,
    workerId: "worker-1",
    fence: 1,
    bot: { id: run.botId },
    thread: { id: run.threadId },
    attempt: { id: "attempt-1" },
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
    computer: {
      lazy: { throwIfFailed: () => {} },
      checkpoint: { flush: vi.fn(async () => {}) },
    },
    tools: { approvedReplays: { assertDrained: () => {} } },
    source: {},
    secrets: [],
    scripted: true,
  } as unknown as RunContext;
  const signal = () => realtime?.publish(runLeaseTopic(run.id), "");
  return { ctx, findUnique, signal, events: deps.events };
}

/** A call that streams nothing until it finishes, or until the run's signal aborts it. */
function quietCall(ctx: RunContext, ms: number) {
  return new Promise<"finished" | "aborted">((resolve) => {
    const timer = setTimeout(() => resolve("finished"), ms);
    ctx.abortController.signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve("aborted");
    });
  });
}

describe("consumeRunEvents and Stop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("aborts a quiet model call as soon as Stop is signalled", async () => {
    const row = { status: "running" };
    const { ctx, signal } = await context(row);
    let outcome: string | undefined;
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      row.status = "cancelled";
      void signal();
      outcome = await quietCall(ctx, 60_000);
      yield { type: "text", text: "late reply" };
      yield { type: "done", text: "late reply" };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toBe("aborted");
    await expect(consumed).resolves.toBe(true);
    expect(ctx.state.reply.assembled).toBe("");
  });

  it("aborts a long tool and takes no tool call after Stop", async () => {
    const row = { status: "running" };
    const { ctx, signal } = await context(row);
    const appended = ctx.deps.events.append as ReturnType<typeof vi.fn>;
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      // The runtime runs a tool between events; nothing streams while it works.
      yield { type: "text", text: "Checking." };
      row.status = "cancelled";
      void signal();
      await quietCall(ctx, 60_000);
      yield {
        type: "tool",
        name: "next_tool",
        args: {},
        executionId: "call-2",
      };
      yield { type: "done", text: "" };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.abortController.signal.aborted).toBe(true);
    await expect(consumed).resolves.toBe(true);
    expect(JSON.stringify(appended.mock.calls)).not.toContain("next_tool");
  });

  it("reads the run once on start and then only when signalled", async () => {
    const { ctx, findUnique, signal } = await context({ status: "running" });
    let outcome: string | undefined;
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      outcome = await quietCall(ctx, 120_000);
      yield { type: "text", text: "Done." };
      yield { type: "done", text: "Done." };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(findUnique).toHaveBeenCalledOnce();
    await signal();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(consumed).resolves.toBe(false);
    expect(outcome).toBe("finished");
    expect(ctx.abortController.signal.aborted).toBe(false);
    expect(findUnique).toHaveBeenCalledTimes(2);
    await signal();
    await vi.advanceTimersByTimeAsync(0);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it("reads again after a read in flight when another change is signalled", async () => {
    const row = { status: "running" };
    const { ctx, findUnique, signal } = await context(row);
    const read = deferred();
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      await vi.advanceTimersByTimeAsync(0);
      findUnique.mockImplementationOnce(async () => {
        await read.promise;
        return { status: "running", leaseOwner: "worker-1", leaseFence: 1, checkpoint: null };
      });
      await signal();
      row.status = "cancelled";
      await signal();
      read.resolve();
      await quietCall(ctx, 60_000);
      yield { type: "done", text: "late" };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(0);
    await expect(consumed).resolves.toBe(true);
    expect(ctx.abortController.signal.aborted).toBe(true);
    expect(findUnique).toHaveBeenCalledTimes(3);
  });

  it("looks at the run once a second when nothing signals changes", async () => {
    const row = { status: "running" };
    const { ctx } = await context(row, false);
    let outcome: string | undefined;
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      row.status = "cancelled";
      outcome = await quietCall(ctx, 60_000);
      yield { type: "done", text: "late" };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(outcome).toBe("aborted");
    await expect(consumed).resolves.toBe(true);
  });

  it("stops checking when the runtime fails", async () => {
    const { ctx, findUnique, signal } = await context({ status: "running" });
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      await quietCall(ctx, 1_500);
      throw new Error("model failed");
    }
    const consumed = consumeRunEvents(ctx, runtime());
    const settled = expect(consumed).rejects.toThrow("model failed");
    await vi.advanceTimersByTimeAsync(1_500);
    await settled;
    const reads = findUnique.mock.calls.length;
    await signal();
    await vi.advanceTimersByTimeAsync(0);
    expect(findUnique.mock.calls.length).toBe(reads);
  });

  it("ignores a lease read that resolves after the run ended", async () => {
    const { ctx, findUnique, signal } = await context({ status: "running" });
    let finishRead: (() => void) | undefined;
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      await quietCall(ctx, 1_500);
      // This read is in flight; it answers only after the run has finished.
      findUnique.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = () =>
              resolve({
                status: "cancelled",
                leaseOwner: "worker-1",
                leaseFence: 1,
                checkpoint: null,
              });
          }),
      );
      await signal();
      expect(finishRead).toBeDefined();
      yield { type: "done", text: "Done." };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(consumed).resolves.toBe(false);
    // The final screen release runs on this signal after the turn; a late read must not cancel it.
    finishRead?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.abortController.signal.aborted).toBe(false);
  });

  it("ignores a late lease read that finds a released takeover hold", async () => {
    const { ctx, findUnique, signal } = await context({ status: "running" });
    (ctx.computer as { heldForTakeover?: boolean }).heldForTakeover = true;
    requeued.mockClear();
    let finishRead: (() => void) | undefined;
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      await quietCall(ctx, 1_500);
      findUnique.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = () =>
              resolve({
                status: "running",
                leaseOwner: "worker-1",
                leaseFence: 1,
                checkpoint: "takeover",
              });
          }),
      );
      await signal();
      expect(finishRead).toBeDefined();
      yield { type: "done", text: "Done." };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(consumed).resolves.toBe(false);
    finishRead?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(requeued).not.toHaveBeenCalled();
    expect(ctx.state.lease.valid).toBe(true);
    expect(ctx.abortController.signal.aborted).toBe(false);
  });

  it("does not abort when a takeover requeue finishes after the turn ended", async () => {
    const { ctx, findUnique, signal } = await context({ status: "running" });
    (ctx.computer as { heldForTakeover?: boolean }).heldForTakeover = true;
    const requeue = deferred();
    const heldRequeue = vi.fn(() => requeue.promise);
    requeued.mockImplementationOnce(heldRequeue);
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "thinking", active: true };
      await quietCall(ctx, 1_500);
      // The read answers while the turn is live; the requeue it starts outlives the turn.
      findUnique.mockResolvedValueOnce({
        status: "running",
        leaseOwner: "worker-1",
        leaseFence: 1,
        checkpoint: "takeover",
      });
      await signal();
      await quietCall(ctx, 1_000);
      expect(heldRequeue).toHaveBeenCalled();
      yield { type: "done", text: "Done." };
    }
    const consumed = consumeRunEvents(ctx, runtime());
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(consumed).resolves.toBe(false);
    requeue.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.abortController.signal.aborted).toBe(false);
  });
});

describe("native cloud reply boundary", () => {
  async function chat() {
    const { ctx, events } = await context({ status: "running" }, false);
    ctx.scripted = false;
    ctx.replyMode = "chat";
    ctx.run.trigger = "user";
    Object.assign(ctx, { memory: {}, settleRunningHelpers: async () => {} });
    return { ctx, ...events };
  }

  it("checks each live frame, stored block and replay transcript across split model events", async () => {
    const { ctx, append, finalizeRun } = await chat();
    const intro = "储能报价 1,280万元，31.4%，500kW/1MWh，2026-12-24。\n";
    const key = "sk-proj-AAAA1111BBBB2222CCCC3333DDDD4444";
    const marker = "[H05-LIVE-20261224]";
    const raw = `${intro}${key}\n13800000000${marker}`;
    const safe = `${intro}[redacted:credential]\n[redacted:identity]${marker}`;
    ctx.state.reply.transcript = JSON.stringify({
      version: 1,
      represents: ["prompt"],
      messages: [
        { role: "user", content: "报价" },
        { role: "assistant", content: [{ type: "text", text: raw }] },
      ],
    });
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "text", text: `${intro}sk-pro` };
      expect(append).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: { text: intro, streaming: true, shown: true },
        }),
      );
      yield { type: "progress", text: "核对中", activity: true };
      yield { type: "text", text: `${key.slice(6)}\n13800` };
      yield { type: "text", text: `000000${marker}` };
      yield { type: "done", text: raw };
    }
    await consumeRunEvents(ctx, runtime());
    await completeRun(ctx);
    const frames = append.mock.calls.map(([event]) => event.payload).filter((p) => p.streaming);
    expect(frames.length).toBeGreaterThan(1);
    for (const frame of frames)
      expect(frame.text ?? frame.delta).not.toMatch(/sk-pro|j-AAAA|4444|13800|000000/);
    expect(frames.map((p) => p.text ?? p.delta).join("")).toBe(safe);
    const saved = finalizeRun.mock.calls[0]![0];
    expect(saved.blocks).toEqual([{ kind: "text", text: safe }]);
    expect(JSON.parse(saved.transcript).messages.at(-1).content[0].text).toBe(safe);
  });

  it("omits an optional replay when the provider splits a value between text parts", async () => {
    const { ctx, finalizeRun } = await chat();
    ctx.state.reply.transcript = JSON.stringify({
      version: 1,
      represents: ["prompt"],
      messages: [
        { role: "user", content: "报价" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "13800" },
            { type: "text", text: "000000" },
          ],
        },
      ],
    });
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "done", text: "13800000000" };
    }
    await consumeRunEvents(ctx, runtime());
    await completeRun(ctx);
    const saved = finalizeRun.mock.calls[0]![0];
    expect(saved.transcript).toBeUndefined();
    expect(saved.blocks).toEqual([{ kind: "text", text: "[redacted:identity]" }]);
  });

  it("checks a number completed only by the final event before flushing its prefix", async () => {
    const { ctx, append, finalizeRun } = await chat();
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "text", text: "13800" };
      yield { type: "done", text: "13800000000[H05-LIVE-20261224]" };
    }
    await consumeRunEvents(ctx, runtime());
    await completeRun(ctx);
    const text = "[redacted:identity][H05-LIVE-20261224]";
    expect(append.mock.calls[0]![0].payload.text).toBe(text);
    expect(finalizeRun.mock.calls[0]![0].blocks).toEqual([{ kind: "text", text }]);
  });

  it("rechecks a completion supplied without any model deltas", async () => {
    const { ctx, finalizeRun } = await chat();
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "done", text: "sk-proj-test\n13800000000[H05-LIVE-20261224]" };
    }
    await consumeRunEvents(ctx, runtime());
    await completeRun(ctx);
    expect(finalizeRun.mock.calls[0]![0].blocks).toEqual([
      {
        kind: "text",
        text: "[redacted:credential]\n[redacted:identity][H05-LIVE-20261224]",
      },
    ]);
  });

  it("drops the pending tail on a late completion after cancellation", async () => {
    const { ctx, append } = await chat();
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "text", text: "13800" };
      ctx.abortController.abort();
      yield { type: "done", text: "13800" };
    }
    expect(await consumeRunEvents(ctx, runtime())).toBe(true);
    expect(append).not.toHaveBeenCalled();
    expect(ctx.state.reply.assembled).toBe("");
  });

  it("discards an undecided tail even when a failure saves partial progress", async () => {
    const { ctx, append, finalizeRun } = await chat();
    const failure = Error("interrupted");
    async function* runtime(): AsyncIterable<AgentRuntimeEvent> {
      yield { type: "text", text: "已核对。\n13800" };
      throw failure;
    }
    await expect(consumeRunEvents(ctx, runtime())).rejects.toBe(failure);
    await failRun(ctx, failure, {
      ownCredential: false,
      active: { "model.provider": "fixture", "model.id": "test" },
    });
    expect(JSON.stringify(append.mock.calls)).not.toContain("13800");
    expect(finalizeRun.mock.calls[0]![0].partialReply).toEqual([
      { kind: "text", text: "已核对。" },
    ]);
  });
});
