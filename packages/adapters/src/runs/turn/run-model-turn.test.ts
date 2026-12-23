import { expect, it, vi } from "vitest";
import { mountRouter } from "../../stage-a/intent/dispatch.js";
import { runModelTurn } from "./run-model-turn.js";

// Drive the same lazy iterator the worker consumes. Keep lease maintenance and
// run finalization out of a test that stops at the first authorization check.
vi.mock("./run-turn.js", () => ({
  consumeRunEvents: (_ctx: unknown, events: AsyncIterable<unknown>) =>
    events[Symbol.asyncIterator]().next(),
}));
vi.mock("../lifecycle/run-fail.js", () => ({
  handoffEndedTurn: () => false,
  failRun: (_ctx: unknown, error: Error) => {
    throw error;
  },
}));

const resolve = vi.fn(async () => {
  throw new Error("authorization denied");
});
mountRouter({ resolve } as unknown as Parameters<typeof mountRouter>[0]);

it.each([
  ["created", null],
  ["follow_up", null],
  ["user", "message"],
  ["user", null],
] as const)(
  "checks enterprise authorization before invoking the runtime for %s / %s",
  async (trigger, sourceMessageId) => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const run = {
      id: "run",
      userId: "user",
      botId: "bot",
      spaceId: "home",
      threadId: "thread",
      taskId: "task",
      trigger,
      sourceMessageId,
    };
    const runtime = { run: vi.fn() };
    const hold = {
      run,
      runId: run.id,
      takeover: {},
      secrets: [],
      deps: { runtime, prisma: { run: { updateMany: vi.fn() } } },
    };
    const turn = {
      saved: {},
      connected: { context: { signal: new AbortController().signal } },
      model: { resolved: {} },
      fallbacks: { fallbackModels: [], fallbackModelKeys: new Set() },
      records: {
        task: { prompt: "task" },
        bot: { id: run.botId, name: "Bot" },
        thread: { id: run.threadId },
        conversationThread: {},
      },
      thread: {},
      turnContext: {},
      computer: {},
      capabilities: { mainRunModel: {}, disabledBuiltinTools: new Set() },
      tools: { strategicBuiltins: [], tools: [] },
      computerInstructions: {},
      prompt: { prompt: "task", runtimeHistory: [] },
      ctx: { source: {}, state: { effects: {} }, runtimeAbortController: new AbortController() },
    };
    await expect(runModelTurn({} as never, hold as never, turn as never)).rejects.toThrow(
      "authorization denied",
    );
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        messageRef: sourceMessageId ?? run.taskId,
        allowHandoff: !!sourceMessageId,
      }),
      run.id,
      run.threadId,
      expect.any(AbortSignal),
      expect.anything(),
    );
    expect(runtime.run).not.toHaveBeenCalled();
  },
);
