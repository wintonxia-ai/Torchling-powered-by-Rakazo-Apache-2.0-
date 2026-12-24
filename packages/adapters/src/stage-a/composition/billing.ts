import type {
  ExecutionContext,
  Operation,
  Ref,
  Resources,
  StageATx,
  UsageReceipt,
} from "@rakazo/contracts/stage-a";
import { ResourcesSchema, UsageReceiptSchema } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import type { BillingTx } from "@rakazo/db/stage-a";
import { append } from "@rakazo/db/stage-a";
import { z } from "zod";
import { digest, reference } from "../intent/digest.js";
import type { PhaseOneServices } from "./mount.js";
import type { Runtime } from "./tenant.js";
import { transaction } from "./tenant.js";

const rates = z.object({
  org: z.string(),
  billing: z.object({
    bounds: ResourcesSchema,
    caps: z.object({
      root: ResourcesSchema,
      orgDay: ResourcesSchema,
      orgMonth: ResourcesSchema,
      payerDay: ResourcesSchema,
      payerMonth: ResourcesSchema,
    }),
    timeZone: z.string(),
    warningPercent: z.number().positive().max(100),
    models: z.array(
      z.object({
        model: z.string(),
        provider: z.string(),
        freeOnAbort: z.boolean().default(false),
        microsPerToken: z.number().int().nonnegative(),
      }),
    ),
  }),
});
export type State = {
  ctx: ExecutionContext;
  provider: string;
  targets?: { provider: string; model: string }[];
  verify: () => Promise<boolean>;
  start: number;
  usage?: UsageReceipt;
  sent?: number;
  ambiguous?: boolean;
};
export const handle = () => Object.freeze({}) as StageATx;
export function account(r: Runtime, pool: Pool | undefined) {
  const contexts = new WeakMap<StageATx, State>();
  function config() {
    const p = rates.parse(r.policies);
    if (p.org !== r.org || p.billing.bounds.currency !== "USD") throw Error("未配置匹配的计费策略");
    return p.billing;
  }
  function bind(state: State) {
    const tx = handle();
    contexts.set(tx, state);
    return tx;
  }
  async function usage(state: State, elapsedMs: number) {
    const { ctx } = state,
      { scope: s, trace: t } = ctx;
    state.ambiguous = true;
    const row = await transaction(
      r.pool,
      s,
      async (db) =>
        (
          await db.query(
            `select id,provider,model,("usageSource"='pi-normalized' and num_nonnulls("inputTokens","outputTokens","cacheReadTokens","cacheWriteTokens","cacheWrite1hTokens","reasoningTokens","totalTokens","costUsd")=0) as placeholder,"cacheReadTokens" as cache,"costUsd" as cost,
 coalesce("totalTokens","inputTokens"+"outputTokens"+coalesce("cacheReadTokens",0)+coalesce("cacheWriteTokens",0)) as tokens
 from public.usage_records where "spaceId"=$1 and "userId"=$2 and "botId"=$3 and "runId"=$4 and ((model=$5 and provider=$6) OR $9::boolean)
 -- Desktop turns span providers. Separately billed media jobs share the run, not a Pi dispatch.
 and ("usageSource"='media-receipt' and "operationKind" in ('image','video') and "callId" like 'media:%') is not true
 and "createdAt">=to_timestamp($7::double precision/1000) order by "createdAt",id limit $8`,
            [
              s.spaceId,
              s.userId,
              s.botId,
              t.runId,
              ctx.selectedModel?.id,
              state.provider,
              state.start,
              (state.sent ?? 0) + 1,
              Boolean(state.targets),
            ],
          )
        ).rows,
    );
    // Pi may emit a local placeholder on cancellation. Even that placeholder
    // requires the signed, zero-rate no-charge-on-abort contract below.
    state.ambiguous = row.length > 1 || (row.length === 1 && row[0].placeholder !== true);
    const rate = config().models.find(
      (x) => x.model === ctx.selectedModel?.id && x.provider === state.provider,
    );
    // A tool round trip emits a usage row per HTTP dispatch. Match the entire
    // ordered set on both finish and settlement, never accept a partial receipt.
    const targets = state.targets;
    if (
      targets &&
      (row.length !== targets.length ||
        row.some(
          (usage, i) =>
            usage.model !== targets[i]?.model || usage.provider !== targets[i]?.provider,
        ))
    )
      return null;
    const aggregate = combineUsage(
      row,
      state.sent ?? 0,
      targets
        ? targets.map(
            (t) =>
              config().models.find((x) => x.provider === t.provider && x.model === t.model)
                ?.microsPerToken,
          )
        : rate?.microsPerToken,
    );
    if (!aggregate) return null;
    const actual = {
      tokens: aggregate.tokens,
      costMicros: String(aggregate.micros),
      currency: "USD",
      steps: row.length,
      calls: row.length,
      elapsedMs,
      slots: 0,
    };
    const receipt = UsageReceiptSchema.parse({
      v: 1,
      operationId: t.inferenceId,
      rootId: ctx.rootId,
      receiptRef: reference(aggregate.id, "1", actual),
      status: "confirmed",
      usage: actual,
    });
    return { receipt, cache: row.length === 1 ? (row[0].cache as number | null) : null };
  }
  const billing: PhaseOneServices["billing"] = async (tx, work) => {
    const state = contexts.get(tx);
    contexts.delete(tx);
    if (!pool || !state) throw Error("缺少独立计费身份");
    const { ctx, verify } = state,
      { scope: s } = ctx,
      p = config();
    return transaction(
      pool,
      s,
      async (db) => {
        const bound: BillingTx = {
          client: db,
          org: s.orgId,
          space: s.spaceId,
          payer: s.userId,
          run: ctx.trace.runId,
          now: Date.now,
          authorize: async (op, phase) =>
            op.actor === s.userId &&
            op.orgId === s.orgId &&
            op.operationId === ctx.trace.inferenceId &&
            op.rootId === ctx.rootId &&
            (phase === "settle" || (await verify())),
          limits: async () => ({
            ...p,
            rate: reference("billing", "1", p),
            stopped: false,
            deadline: state.start + p.bounds.elapsedMs + 3000,
          }),
          actual: async (root, day, month, payer) => {
            const rows = (
              await db.query(
                "select bounds,root_id,day_key,month_key,payer_id from torchling_governance.a_cost_hold where org=$1 and state='settled' and (month_key=$2 or root_id=$3)",
                [s.orgId, month, root],
              )
            ).rows;
            // The billing principal cannot read another tenant's usage rows. Charge
            // the full upper bound for prior operations until reconciliation.
            const sum = (filter: (row: (typeof rows)[number]) => boolean) => {
              const result = {
                tokens: 0,
                costMicros: "0",
                currency: p.bounds.currency,
                steps: 0,
                calls: 0,
                elapsedMs: 0,
                slots: 0,
              };
              for (const row of rows.filter(filter)) {
                const value = ResourcesSchema.parse(row.bounds);
                if (value.currency !== result.currency) throw Error("计费币种变更");
                for (const field of ["tokens", "steps", "calls", "elapsedMs"] as const)
                  result[field] += value[field];
                result.costMicros = String(BigInt(result.costMicros) + BigInt(value.costMicros));
              }
              return result;
            };
            return {
              root: sum((x) => x.root_id === root),
              orgDay: sum((x) => x.day_key === day),
              orgMonth: sum((x) => x.month_key === month),
              payerDay: sum((x) => x.day_key === day && x.payer_id === payer),
              payerMonth: sum((x) => x.month_key === month && x.payer_id === payer),
            };
          },
          verify: async (receipt) => {
            const latest = await usage(state, receipt.usage.elapsedMs ?? 0);
            return (
              !!latest &&
              digest(receipt) === digest(latest.receipt) &&
              digest(receipt) === digest(state.usage)
            );
          },
          alert: async (root, events) => {
            await transaction(r.pool, s, (db) =>
              append(
                db,
                s,
                root,
                ctx.trace.inferenceId,
                "budget",
                reference("budget", "1", events),
              ),
            );
          },
        };
        return work(bound);
      },
      true,
    );
  };
  function estimate(state: State) {
    const { ctx } = state;
    const operation: Operation = {
      orgId: r.org,
      actor: ctx.scope.userId,
      operationId: ctx.trace.inferenceId,
      rootId: ctx.rootId,
      action: "inference",
      digest: digest([ctx.scope, ctx.trace, ctx.selectedModel, ctx.authEpoch]),
    };
    const bounds: Resources = config().bounds;
    return { operation, tx: bind(state), bounds };
  }
  async function finish(state: State, hold: Ref) {
    if (!hold.digest) throw Error("缺少预留");
    const result = await usage(state, Date.now() - state.start);
    if (!result) return null;
    state.usage = result.receipt;
    return { ...result, tx: bind(state), signal: AbortSignal.timeout(10000) };
  }
  async function close(state: State, aborted: boolean) {
    if (!pool) return;
    const { ctx } = state,
      { scope: s, trace: t } = ctx;
    const free =
      aborted &&
      state.sent === 1 &&
      state.ambiguous === false &&
      config().models.some(
        (x) =>
          x.model === ctx.selectedModel?.id &&
          x.provider === state.provider &&
          x.microsPerToken === 0 &&
          x.freeOnAbort,
      );
    // Absence of a receipt never proves a dispatched call was free. Only an explicit
    // no-charge abort contract or a pre-dispatch exit can release the reservation.
    const zero = !state.sent || free;
    const reason = !state.sent ? "no-dispatch" : free ? "unbilled-abort" : "awaiting-receipt";
    await transaction(
      pool,
      s,
      async (db) => {
        await db.query(
          "update torchling_governance.a_cost_hold set state=$6,receipt_digest=$7 where org=$1 and space_id=$2 and actor=$3 and run_id=$4 and operation_id=$5 and action='inference' and state='held' and settled_usage_id is null",
          [
            s.orgId,
            s.spaceId,
            s.userId,
            t.runId,
            t.inferenceId,
            zero ? "released" : "reconciling",
            digest([t.inferenceId, reason, state.sent ?? 0]),
          ],
        );
      },
      true,
    );
  }
  return { billing, estimate, finish, config, close };
}

type Measured = { id: string; placeholder: boolean; tokens: number | null; cost: number | null };
export function combineUsage(
  rows: Measured[],
  sent: number,
  rate?: number | (number | undefined)[],
) {
  if (!sent || rows.length !== sent || new Set(rows.map((x) => x.id)).size !== sent) return null;
  let tokens = 0,
    micros = 0;
  for (const [i, r] of rows.entries()) {
    const price = Array.isArray(rate) ? rate[i] : rate;
    if (r.placeholder || r.tokens === null || !Number.isSafeInteger(r.tokens) || r.tokens < 0)
      return null;
    const charge =
      r.cost !== null ? Math.ceil(r.cost * 1e6) : price === undefined ? null : r.tokens * price;
    if (charge === null || !Number.isSafeInteger(charge) || charge < 0) return null;
    tokens += r.tokens;
    micros += charge;
  }
  if (!Number.isSafeInteger(tokens) || !Number.isSafeInteger(micros)) return null;
  const id =
    rows.length === 1
      ? rows[0]!.id
      : "usage-" + digest(rows.map(({ id, cost, tokens }) => [id, cost, tokens]));
  return { tokens, micros, id };
}
