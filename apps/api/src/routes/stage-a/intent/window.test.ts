import { runTorchlingTurn, topicWindow } from "@rakazo/adapters";
import type { Ref } from "@rakazo/contracts/stage-a";
import { StepLayersSchema } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { contextStatus, measuredUsage, usage } from "../../governance/composer-context.js";

const model: Ref = { id: "test", rev: "1", digest: "a".repeat(64) };
const version = { model, revision: "1", cursor: "4", authEpoch: "2" };
const signal = new AbortController().signal;
const external = runTorchlingTurn.intent.external;
const history = ["first", "second"].flatMap((id) => [
  { role: "user", fragments: [external("mail", id)] },
  { role: "assistant", fragments: [external("tool", id + " done")] },
]);
const layers = StepLayersSchema.parse([
  "system",
  "identity",
  null,
  { goal: "test", constraints: [], procedure: "", evidence: [] },
  [],
  [],
  history,
  [external("file", "latest")],
]);
function engine(tokens: number, threshold?: number) {
  const commit = vi.fn(async () => true);
  const fitInput = runTorchlingTurn.intent.windowPort(async () => ({
    total: 12000,
    recent: 1,
    version,
    threshold,
    current: async () => version,
    allowed: () => true,
    measure: (l) => ({
      tokens: l[6].length === 4 ? tokens : 3000,
      steps: 0,
      elapsedMs: 0,
      calls: 0,
      slots: 0,
      currency: "CNY",
      costMicros: "0",
    }),
    summarize: async () => "brief",
    commit,
  }));
  return { commit, fit: () => fitInput(model, layers, 2000, signal) };
}

it.each([
  [0.7, 6900, false],
  [0.7, 7000, true],
  [0.8, 7000, false],
  [0.8, 7999, false],
  [0.8, 8000, true],
] as const)(
  "uses one threshold %s for GET and fitWindow at %s",
  async (threshold, tokens, compress) => {
    await topicWindow.withWindowPolicy({ threshold }, async () => {
      const selected = { id: "test", provider: "scripted", contextWindow: 12000, maxTokens: 2000 };
      const sample = {
        model: selected.id,
        provider: selected.provider,
        at: "2026-12-17T00:00:00Z",
        promptTokens: tokens,
        totalTokens: tokens + 50,
      };
      const estimate = usage(10000, "字".repeat(tokens), "", [], null);
      const measured = measuredUsage(usage(10000, "", "", [], null), sample, selected);
      const cmd = vi.fn(async () => ({
        excluded: [],
        turns: [],
        at: null,
        summary: null,
        through: null,
        usage: sample,
      }));
      const infer = vi.fn(async () => "");
      const status = await contextStatus(
        {} as Parameters<typeof contextStatus>[0],
        {
          bot: { findFirstOrThrow: async () => ({ instructions: "role" }) },
        } as unknown as Parameters<typeof contextStatus>[1],
        { resolveModel: async () => selected } as unknown as Parameters<typeof contextStatus>[2],
        {
          channel: "service",
          home: "h",
          org: "o",
          sid: "s",
          conversation: "c",
          scope: { userId: "u", spaceId: "s", botId: "b" },
        },
        cmd,
        false,
        infer,
      );
      const expected = {
        threshold,
        maxTokens: 10000,
        usedTokens: tokens,
        remainingTokens: 10000 - tokens,
        compress,
      };
      expect(estimate).toMatchObject({ ...expected, estimated: true });
      expect(measured).toMatchObject({ ...expected, usageSource: "model_usage" });
      expect(status).toMatchObject({
        ...expected,
        totalWindow: 12000,
        outputReserve: 2000,
        usageSource: "model_usage",
      });
      expect(infer).not.toHaveBeenCalled();
      expect(cmd).toHaveBeenCalledOnce();
      const runtime = engine(tokens);
      await runtime.fit();
      expect(runtime.commit).toHaveBeenCalledTimes(compress ? 1 : 0);
      if (process.env.A2_RECEIPTS === "1")
        process.stdout.write(
          "A2_WINDOW " +
            JSON.stringify({
              ...expected,
              actualEstimate: estimate.compress,
              actualMeasured: measured.compress,
              actualGet: "compress" in status ? status.compress : null,
              commits: runtime.commit.mock.calls.length,
            }) +
            "\n",
        );
    });
  },
);
it("isolates concurrent policy snapshots, refuses stale plan overrides and invalid thresholds", async () => {
  const results = await Promise.all(
    [0.7, 0.8].map((threshold) =>
      topicWindow.withWindowPolicy({ threshold }, async () => {
        const runtime = engine(7000);
        await runtime.fit();
        expect(usage(10000, "字".repeat(7000), "", [], null).threshold).toEqual(threshold);
        await expect(engine(7000, 0.6).fit()).rejects.toThrow();
        return runtime.commit.mock.calls.length;
      }),
    ),
  );
  expect(results).toEqual([1, 0]);
  expect(() => topicWindow.withWindowPolicy({ threshold: 0 }, () => true)).toThrow();
});
