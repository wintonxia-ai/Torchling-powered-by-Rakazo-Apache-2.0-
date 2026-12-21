import type { AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import * as adapters from "@rakazo/adapters";
import type { Pool, PrismaClient } from "@rakazo/db";
import * as db from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { relayEngineering } from "./delegation-returns.js";
import { runDraftWorker } from "./project-draft-worker.js";
import { runSkillCases } from "./skill-case-runner.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof db>()),
  startPrivateWorkflow: { intent: { checkEntry: vi.fn(async () => ({ status: "pass" })) } },
}));

it("interrupts an idle delegation wait without starting another transaction or reporting an error", async () => {
  vi.useFakeTimers();
  const stop = new AbortController();
  const transaction = vi.fn().mockResolvedValue(false);
  const log = vi.fn();
  const running = relayEngineering(
    { $transaction: transaction } as unknown as PrismaClient,
    "org",
    stop.signal,
    log,
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(1);
  stop.abort(new Error("shutdown"));
  await running;
  expect(transaction).toHaveBeenCalledOnce();
  expect(log).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("passes a failed draft claim to the error handler and lets shutdown interrupt backoff", async () => {
  vi.useFakeTimers();
  const failure = new Error("claim failed");
  const pool = { connect: vi.fn().mockRejectedValue(failure) };
  const stop = new AbortController();
  const onError = vi.fn();
  const running = runDraftWorker(pool as unknown as Pool, stop.signal, onError);
  await vi.advanceTimersByTimeAsync(0);
  expect(onError).toHaveBeenCalledWith(failure);
  expect(vi.getTimerCount()).toBe(1);
  stop.abort();
  await running;
  expect(pool.connect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("surfaces a failure of the worker's error handler", async () => {
  const failure = new Error("handler failed");
  const transaction = vi.fn().mockRejectedValue(new Error("transaction failed"));
  const running = relayEngineering(
    { $transaction: transaction } as unknown as PrismaClient,
    "org",
    new AbortController().signal,
    () => {
      throw failure;
    },
  );
  await expect(running).rejects.toBe(failure);
});

it("marks a timed-out skill case failed even if the runtime returns a late answer", async () => {
  const worker = new AbortController();
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  vi.spyOn(db, "companyWorkspaceOrg").mockReturnValue("org");
  vi.spyOn(db, "companyChatModel").mockResolvedValue({
    id: "fixture",
    provider: "test",
    modelId: "model",
  } as never);
  vi.spyOn(adapters, "resolveOrganizationModelKey").mockResolvedValue({} as never);
  const job = {
    id: "case",
    bot: "bot",
    space: "space",
    uid: "user",
    native_skill: "skill",
    practice_input: "example",
  };
  const complete = vi.fn(async (..._values: unknown[]) => worker.abort());
  const prisma = {
    $transaction: vi.fn().mockResolvedValue([job]),
    $queryRaw: vi.fn().mockResolvedValue([{ content: "instructions" }]),
    $executeRaw: complete,
  } as unknown as PrismaClient;
  const run = vi.fn<AgentRuntime["run"]>(async function* () {
    deadline.abort(new DOMException("deadline", "TimeoutError"));
    yield { type: "done" as const, text: "late" };
  });
  vi.spyOn(adapters, "runTorchlingTurn").mockImplementation(
    (deps, _scope, request, _text, context) => deps.runtime.run(request, context),
  );
  const runtime = {
    run,
    describe: () => ({ capabilities: { scripted: false } }),
  } as unknown as AgentRuntime;
  await runSkillCases(
    runtime,
    { prisma, secretStore: {} as SecretStore, mcpAllowPrivateEndpoint: false },
    worker.signal,
    vi.fn(),
  );
  expect(timeout).toHaveBeenCalledWith(90000);
  expect(run.mock.calls[0]?.[1]?.signal?.reason).toBe(deadline.signal.reason);
  expect(complete).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    "failed",
    expect.not.stringContaining("late"),
    "test/model",
    null,
    job.id,
  );
});
