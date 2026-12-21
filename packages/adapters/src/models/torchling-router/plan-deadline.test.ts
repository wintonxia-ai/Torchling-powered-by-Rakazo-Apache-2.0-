import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import { classifyTurn } from "./plan.js";

const request: AgentRunRequest = {
  botId: "bot",
  threadId: "thread",
  runId: "run",
  model: { provider: "test", id: "model" },
  prompt: "task",
  instructions: "",
  history: [],
  tools: [],
};

function classify(run: AgentRuntime["run"], signal: AbortSignal) {
  return classifyTurn(
    { run },
    request.model,
    "",
    request.prompt,
    { roles: [], skills: [], tools: [] },
    request,
    signal,
  );
}

it("does not start a classifier after cancellation", async () => {
  const run = vi.fn<AgentRuntime["run"]>();
  const reason = new Error("shutdown");
  await expect(classify(run, AbortSignal.abort(reason))).rejects.toBe(reason);
  expect(run).not.toHaveBeenCalled();
});

it("preserves the parent cancellation reason when the runtime ends without a final event", async () => {
  const parent = new AbortController();
  const reason = new Error("cancelled by caller");
  const run: AgentRuntime["run"] = async function* (_request, context) {
    yield { type: "text", text: "partial" };
    parent.abort(reason);
    expect(context?.signal?.reason).toBe(reason);
  };
  await expect(classify(run, parent.signal)).rejects.toBe(reason);
});

it("rejects late output at the classifier deadline without aborting the parent or repairing the answer", async () => {
  const parent = new AbortController();
  const deadline = new AbortController();
  const timeout = new DOMException("classification deadline", "TimeoutError");
  const clock = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  const ready = deferred<AbortSignal>();
  const finish = deferred();
  const run = vi.fn<AgentRuntime["run"]>(async function* (_request, context) {
    ready.resolve(context!.signal!);
    await finish.promise;
    yield { type: "done" as const, text: "invalid" };
  });
  const outcome = classify(run, parent.signal);
  const signal = await ready.promise;
  expect(clock).toHaveBeenCalledWith(30000);
  deadline.abort(timeout);
  expect(signal.reason).toBe(timeout);
  finish.resolve();
  await expect(outcome).rejects.toBe(timeout);
  expect(run).toHaveBeenCalledOnce();
  expect(parent.signal.aborted).toBe(false);
});
