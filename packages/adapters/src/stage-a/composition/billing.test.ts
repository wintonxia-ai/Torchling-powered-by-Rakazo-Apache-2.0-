import type { ExecutionContext, Ref } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import { expect, it } from "vitest";
import { reference } from "../intent/digest.js";
import type { State } from "./billing.js";
import { account, combineUsage } from "./billing.js";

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
function fixture(records: unknown[], holds: unknown[] = []) {
  const make = (role: string) =>
    ({
      connect: async () => ({
        release() {},
        query: async (text: string) => {
          if (text.includes("current_user")) return { rows: [{ role, zone: "UTC" }] };
          if (text.includes("from public.usage_records")) return { rows: records };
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
  return { service, state };
}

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
