import type { ExecutionContext, Ref } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { reference } from "../intent/digest.js";
import type { State } from "./billing.js";
import { account, combineUsage } from "./billing.js";
import { beginDispatch, recordReplayPause, usageWriter } from "./usage-evidence.js";

const bounds = {
  tokens: 2000000,
  currency: "USD",
  costMicros: "50000000",
  calls: 256,
  steps: 256,
  slots: 8,
  elapsedMs: 1800000,
};
const daily = {
  ...bounds,
  tokens: 40000000,
  costMicros: "1000000000",
  calls: 5120,
  steps: 5120,
  slots: 160,
  elapsedMs: 36000000,
};
const policies = {
  org: "org",
  billing: {
    bounds,
    caps: { root: daily, payerDay: daily, payerMonth: daily, orgDay: daily, orgMonth: daily },
    warningPercent: 80,
    timeZone: "Asia/Shanghai",
    models: [{ provider: "main", model: "chat", microsPerToken: 1 }],
  },
};
const ctx = {
  scope: {
    orgId: "org",
    spaceId: "project",
    userId: "user",
    botId: "bot",
    threadId: "thread",
    channel: "service",
  },
  trace: { runId: "run", inferenceId: "op" },
  rootId: "root",
  selectedModel: { id: "chat" },
} as ExecutionContext;
function fixture(records: unknown[], holds: unknown[] = [], pendingRows = 0) {
  const updates = vi.fn((_args?: unknown[]) => ({ rows: [], rowCount: pendingRows }));
  const make = (role: string) =>
    ({
      connect: async () => ({
        release() {},
        query: async (text: string, args?: unknown[]) => {
          if (text.startsWith("update torchling_governance.a_cost_hold")) return updates(args);
          if (text.includes("current_user")) return { rows: [{ role, zone: "UTC" }] };
          if (text.includes("from public.usage_records"))
            return { rows: typeof args?.[7] === "number" ? records.slice(0, args[7]) : records };
          if (text.includes("from torchling_governance.a_cost_hold")) return { rows: holds };
          if (
            !/^(begin|commit|rollback|SELECT set_config|SELECT pg_advisory|SELECT .*a_cost_hold|INSERT INTO torchling_governance.a_cost_hold)/.test(
              text,
            )
          )
            throw Error(text);
          return { rows: [] };
        },
      }),
    }) as unknown as Pool;
  const service = account(
    {
      pool: make("rakazo_app"),
      org: "org",
      key: "test",
      signal: new AbortController().signal,
      policies,
    },
    make("rakazo_stage_a_billing"),
  );
  const state: State = { ctx, start: Date.now(), provider: "main", verify: async () => true };
  return { service, state, updates };
}

it.each([0, 1, 2])(
  "requires exactly one durable hold before acknowledging reconciliation (%i rows)",
  async (rows) => {
    const { service, state, updates } = fixture([], [], rows);
    state.sent = 1;
    expect(await service.finish(state, hold)).toBeNull();
    expect(await service.close(state, false)).toBe(rows === 1);
    expect(updates.mock.calls[0]?.[0]?.slice(0, 6)).toEqual([
      "org",
      "project",
      "user",
      "run",
      "op",
      "reconciling",
    ]);
    if (rows === 1) {
      await service.close(state, true);
      expect(updates).toHaveBeenCalledOnce();
    }
  },
);

it("leaves room for a first message after twenty settled calls and keeps unverifiable bounds", async () => {
  const holds: unknown[] = [];
  const records = Array.from({ length: 9 }, (_, i) => ({
    id: "receipt" + String(i),
    provider: "main",
    model: "chat",
    tokens: 2000,
    cost: null,
    elapsed: 4100,
    run: "earlier" + String(i),
  }));
  const { service, state } = fixture(records, holds);
  const day = "2026-01-02",
    month = "2026-01";
  const old = {
    payer_id: "user",
    actor: "user",
    root_id: "earlier",
    run_id: "earlier",
    operation_id: "old",
    action: "inference",
    bounds,
    day_key: day,
    month_key: month,
    space_id: "home",
    receipt_digest: "a".repeat(64),
    tariff: reference("billing", "1", service.config()).digest,
  };
  for (let i = 0; i < 20; i++)
    holds.push({ ...old, run_id: "earlier" + String(i), settled_usage_id: "receipt" + String(i) });
  const actual = await service.billing(service.estimate(state).tx, (tx) =>
    tx.actual("root", day, month, "user"),
  );
  expect(actual.payerDay).toEqual({
    tokens: 11 * bounds.tokens + 18000,
    costMicros: String(11 * 50000000 + 18000),
    currency: "USD",
    steps: 11 * 256 + 9,
    calls: 11 * 256 + 9,
    elapsedMs: 11 * 1800000 + 36900,
    slots: 0,
  });
  expect(actual.root.tokens).toBe(0);
  const next = service.estimate(state);
  await service.billing(next.tx, async (tx) => {
    const scoped = { ...tx, now: () => Date.parse("2026-01-02T01:00:00Z"), alert: async () => {} };
    const reserve = () =>
      startPrivateWorkflow.intent
        .billingPorts(() => scoped)
        .reserve("root", next.operation, next.bounds, next.tx, new AbortController().signal);
    await expect(reserve()).resolves.toHaveProperty("digest");
    records.length = 0;
    await expect(reserve()).resolves.toMatchObject({ code: "COST_STOP" });
  });
});
const first = {
  id: "first",
  provider: "main",
  model: "chat",
  tokens: 2906,
  cost: null,
  placeholder: false,
};
const second = {
  id: "second",
  provider: "desktop",
  model: "vision",
  tokens: 3543,
  cost: null,
  placeholder: false,
  cny: 0.001746,
};
it("finishes a two-model desktop turn with verified native currency pricing and rechecks settlement", async () => {
  const rows = [first, second];
  const { service, state } = fixture(rows);
  state.sent = 2;
  state.targets = rows.map(({ model, provider }) => ({ model, provider }));
  const hold: Ref = { id: "hold", digest: "b".repeat(64), rev: "1" };
  const result = await service.finish(state, hold);
  expect(result?.receipt.usage).toMatchObject({
    tokens: 6449,
    costMicros: "3163",
    steps: 2,
    calls: 2,
  });
  if (!result) throw Error("missing receipt");
  await service.billing(result.tx, async (tx) => {
    const op = service.estimate(state).operation;
    expect(await tx.verify(result.receipt, op)).toBe(true);
    rows.reverse();
    expect(await tx.verify(result.receipt, op)).toBe(false);
  });
});
it("keeps missing, fractional or invalid native currency prices pending", () => {
  for (const cny of [undefined, 0, -1, 0.0000001, NaN, Infinity]) {
    expect(combineUsage([first, { ...second, cny }], 2, [1, undefined])).toBeNull();
  }
});

const hold: Ref = { id: "hold", rev: "1", digest: "a".repeat(64) };
it("settles a verified pause between two sequential approvals without billing another model call", async () => {
  const rows: unknown[] = [];
  const { service, state } = fixture(rows);
  state.ctx = { ...ctx, trace: { ...ctx.trace, inferenceId: "resume-between-approvals" } };
  state.sent = 0;
  expect(await service.finish(state, hold)).toBeNull();
  const writer = usageWriter(
    { usageRecord: { findMany: async () => rows } } as never,
    async () => {},
  );
  recordReplayPause(state.ctx, writer);
  const exit = await service.finish(state, hold);
  expect(exit?.receipt.usage).toMatchObject({ calls: 0, steps: 0, tokens: 0, costMicros: "0" });
  if (!exit) throw Error("missing receipt");
  const op = service.estimate(state).operation;
  await service.billing(exit.tx, async (tx) => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              actor: op.actor,
              action: op.action,
              operation_id: op.operationId,
              operation_digest: op.digest,
              root_id: op.rootId,
              payer_id: tx.payer,
              reservation_digest: hold.digest,
              state: "held",
              bounds,
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rowCount: 1 }),
    };
    const billing = startPrivateWorkflow.intent.billingPorts(() => ({ ...tx, client }));
    const reserved = { ...hold, id: `hold-${hold.digest}` };
    expect(await billing.settle(reserved, exit.receipt, exit.tx, exit.signal)).toEqual(
      exit.receipt.receiptRef,
    );
    rows.push(first);
    expect(await tx.verify(exit.receipt, op)).toBe(false);
  });
});
it("never clears a replay pause against an attempted dispatch or a missing usage writer", async () => {
  const { service, state } = fixture([]);
  state.ctx = { ...ctx };
  recordReplayPause(state.ctx);
  expect(await service.finish(state, hold)).toBeNull();
  const writer = usageWriter(
    { usageRecord: { findMany: async () => [] } } as never,
    async () => {},
  );
  recordReplayPause(state.ctx, writer);
  beginDispatch(state.ctx, writer).transports++;
  expect(await service.finish(state, hold)).toBeNull();
  expect(state.ambiguous).toBe(true);
});
function resumedMimo(localCount: number) {
  const provider = "xiaomi",
    model = "mimo-v2.6-flash";
  const records = Array.from({ length: 3 + localCount }, (_, i) => {
    const local = i < localCount;
    return {
      id: "row" + i,
      provider,
      model,
      callId: "call" + i,
      placeholder: local,
      tokens: local ? null : 15,
      cost: local ? null : 0.00001,
      usageSource: local ? "pi-normalized" : "provider-reported-via-pi",
      providerRequestId: local ? null : "req" + i,
      costSource: local ? null : "provider-reported",
      inputTokens: local ? null : 10,
      outputTokens: local ? null : 5,
      totalTokens: local ? null : 15,
      pricingSnapshot: {} as Record<string, number>,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      reasoningTokens: null,
      cacheWrite1hTokens: null as number | null,
    };
  });
  const { state, service } = fixture(records);
  state.ctx = {
    ...ctx,
    selectedModel: { ...ctx.selectedModel!, id: model },
    trace: { ...ctx.trace, inferenceId: "resume-2" },
  };
  state.provider = provider;
  state.sent = 3;
  const read = vi.fn(async () => records);
  const writer = usageWriter({ usageRecord: { findMany: read } } as never, async () => {});
  const calls = records.map((row, i) => {
    const call = beginDispatch(state.ctx, writer);
    call.callId = row.callId;
    call.transports = i < localCount ? 0 : 1;
    call.error = i < localCount;
    return call;
  });
  return { state, service, records, calls, read };
}
it.each([1, 2])(
  "settles three MiMo sends after %i local SDK errors and verifies exactly the same receipts",
  async (count) => {
    const { service, state, records, read } = resumedMimo(count);
    const exit = await service.finish(state, hold);
    expect(exit?.receipt.usage).toMatchObject({ steps: 3, calls: 3, tokens: 45, costMicros: "30" });
    if (!exit) throw Error("missing receipt");
    const operation = service.estimate(state).operation;
    await service.billing(exit.tx, async (tx) => {
      expect(await tx.verify(exit.receipt, operation)).toBe(true);
      expect(read).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            spaceId: "project",
            userId: "user",
            botId: "bot",
            runId: "run",
            createdAt: { gte: new Date(state.start) },
            callId: { in: records.map((r) => r.callId) },
          },
        }),
      );
      records[0]!.pricingSnapshot.costCny = 1;
      expect(await tx.verify(exit.receipt, operation)).toBe(false);
    });
  },
);
it.each([
  "sent",
  "missing",
  "billed",
  "token",
  "provider",
  "duplicate",
  "unknown",
  "no-error",
  "extra",
])("keeps ambiguous MiMo usage pending (%s)", async (kind) => {
  const { service, state, records, calls } = resumedMimo(2);
  const first = records[0]!,
    attempted = calls[0]!;
  if (kind === "sent") attempted.transports = 1;
  if (kind === "missing") records.pop();
  if (kind === "billed") first.cost = 0.1;
  if (kind === "token") first.cacheWrite1hTokens = 1;
  if (kind === "provider") first.providerRequestId = "upstream";
  if (kind === "duplicate") records[2]!.id = records[3]!.id;
  if (kind === "unknown") attempted.callId = undefined;
  if (kind === "no-error") attempted.error = false;
  if (kind === "extra") records.push({ ...records[3]!, id: "extra" });
  expect(await service.finish(state, hold)).toBeNull();
  expect(state.ambiguous).toBe(true);
});
