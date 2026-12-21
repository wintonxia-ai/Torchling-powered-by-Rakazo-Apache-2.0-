import type { StageATx } from "@rakazo/contracts/stage-a";
import { createFailClosedStageAPorts, ExecutionContextSchema } from "@rakazo/contracts/stage-a";
import type { Prisma } from "@rakazo/db";
import { createDb } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { gateToolCall } from "../../runs/tools/run-tool-gate.js";
import { refusalCode } from "../../runs/turn/tool-refusal.js";
import { checkAction } from "./check-action.js";
import { withAuthorizedTurn } from "./dispatch-guard.js";
import { action, body, entry, facts, limit, scope, signal, step, subject, tx } from "./fixture.js";
import { PositionCache, systemSlot } from "./position.prompt.js";

async function exercise(
  mode: "fresh" | "intended" | "approved",
  change: string,
  db?: ReturnType<typeof createDb>,
) {
  const position = await new PositionCache().resolve(
    scope,
    [entry("A")],
    { required: true },
    "zh",
    limit,
    async (r) => body(r.id),
  );
  const { actorMode, ...base } = subject;
  const actor = { ...base, actorMode, position };
  const effect = action("tool");
  const live = facts(effect);
  const permission = checkAction(actor, effect, live);
  expect(permission.allowed).toBe(true);
  const ctx = ExecutionContextSchema.parse({ ...base, position, permission });
  const wire = { ctx, step: step(ctx), system: systemSlot(ctx, step(ctx)) };
  const name = "browser_act",
    executionId = effect.operationId;
  const args = { actions: [{ kind: "click", ref: db ? change : "e1" }] };
  let status: string = mode === "fresh" ? "intended" : mode;
  const order: string[] = [];
  const execute = vi.fn(() => ({ ok: true }));
  const handle = Object.freeze({}) as StageATx;
  const record = {
    id: "e",
    runId: ctx.trace.runId,
    spaceId: scope.spaceId,
    kind: name,
    status,
    request: args,
  };
  const externalEffect = {
    findUnique: async () => (mode === "fresh" ? null : record),
    findMany: async () => [],
    create: async () => record,
    updateMany: async ({
      where,
      data,
    }: {
      where: { status: string };
      data: { status: string };
    }) => {
      expect(where.status).toBe(status);
      if (data.status === "executing") order.push("claim");
      status = data.status;
      return { count: 1 };
    },
  };
  const client = { externalEffect };
  let boundClient: Prisma.TransactionClient | undefined;
  if (db) await db.pool.query("INSERT INTO public.a1_tool_access VALUES ($1,true)", [change]);
  const revoke = () => {
    if (change === "tool") live.grants = [];
    if (change === "data") live.object.allowed = false;
    if (change === "disabled") live.enabled = false;
    if (change === "ban") live.prohibited = true;
    if (change === "revoked") live.appointments = [];
  };
  const prisma = {
    externalEffect: db?.prisma.externalEffect ?? externalEffect,
    $transaction: async (
      work: (c: typeof client | Prisma.TransactionClient) => Promise<unknown>,
      options: unknown,
    ) => {
      expect(options).toEqual({ isolationLevel: "Serializable" });
      expect(order).toEqual(["tool"]);
      order.push("begin");
      if (db) {
        // A second connection commits the withdrawal after initial review and before BEGIN.
        if (change !== "none")
          await db.pool.query("UPDATE public.a1_tool_access SET enabled=false WHERE name=$1", [
            change,
          ]);
        const result = await db.prisma.$transaction(
          async (connection) => {
            boundClient = connection;
            const claim = vi.spyOn(connection.externalEffect, "updateMany");
            try {
              const value = await work(connection);
              for (const _ of claim.mock.calls) order.push("claim");
              return value;
            } finally {
              claim.mockRestore();
            }
          },
          { isolationLevel: "Serializable" },
        );
        order.push("end");
        return result;
      }
      revoke();
      const result = await work(client);
      order.push("end");
      return result;
    },
  };
  const run = {
    deps: { prisma, events: { append: async () => {} } },
    run: { id: ctx.trace.runId, userId: scope.userId, spaceId: scope.spaceId, trigger: "user" },
    runId: ctx.trace.runId,
    bot: { id: scope.botId, name: "Helper" },
    thread: { id: scope.threadId },
    context: { signal },
    source: { ownerStartedRun: true },
    tools: { connector: new Map(), connectedPlugins: [] },
    state: {
      tainted: false,
      effects: { consumedIds: new Set(), counts: new Map(), occurrences: [] },
    },
    trust: {
      loadApprovalRules: async () => [],
      loadAutoReviewPreference: async () => ({ enabled: false, skipApprovals: true }),
    },
  };
  const outcome = await withAuthorizedTurn(
    {
      ports: {
        ...createFailClosedStageAPorts(),
        checkAction: async (_c, e, t) => {
          expect(t).toBe(order.length ? handle : tx);
          order.push(t === tx ? "tool" : "commit");
          if (db) {
            const reader = t === tx ? db.prisma : boundClient;
            if (!reader) throw Error("unbound");
            const [grant] = await reader.$queryRaw<
              { enabled: boolean }[]
            >`SELECT enabled FROM public.a1_tool_access WHERE name=${change} FOR SHARE`;
            if (!grant?.enabled) revoke();
          }
          if (t === handle && change === "rejected")
            return { code: "FORBIDDEN", reason: "revoked", nextAction: "stop", safeToRetry: false };
          if (t === handle && change === "expired")
            return { ...permission, validUntil: "2020-01-01T00:00:00.000Z" };
          return checkAction(actor, e, live);
        },
      },
      initial: wire,
      decode: async () => wire,
      signal,
      bindClaimTransaction:
        change === "unbound"
          ? undefined
          : (c) => {
              expect(c).toBe(boundClient ?? client);
              return handle;
            },
      classify: async (_phase, _name, _args, _id, bound) => ({
        ctx,
        effect:
          bound && change === "changed" ? { ...effect, contentDigest: "c".repeat(64) } : effect,
        tx: change === "swapped" ? tx : (bound ?? tx),
      }),
    },
    () =>
      gateToolCall(
        run as never,
        {
          name,
          args,
          executionId,
          connectorCall: { tool: name, args, executionId, route: undefined },
          effectRequest: args,
          resolvedTool: undefined,
          catalogRemapped: false,
          nextApprovedTool: undefined,
          approvedEffectKey: undefined,
          replayEffectToolName: name,
          fleetSummary: undefined,
          heldForApproval: true,
          settingsChange: false,
          ignoresAllowRules: false,
          purchase: undefined,
          cardUse: undefined,
          loginUse: undefined,
        },
        undefined,
      ),
  );
  if ("call" in outcome) await outcome.call.finish(execute());
  else expect(refusalCode(outcome.result)).toBe("approval_denied");
  const allowed = change === "none";
  expect(execute).toHaveBeenCalledTimes(allowed ? 1 : 0);
  expect(order.filter((x) => x === "claim")).toHaveLength(allowed ? 1 : 0);
  if (db) {
    const q = await db.pool.query(
      "SELECT status FROM public.external_effects WHERE request=$1::jsonb",
      [JSON.stringify(args)],
    );
    expect(q.rowCount).toBe(1);
    status = q.rows[0].status;
  }
  expect(status).not.toBe("executing");
  expect(status).toBe(allowed ? "completed" : record.status);
  const checked = change !== "unbound" && change !== "swapped";
  expect(order).toEqual([
    "tool",
    "begin",
    ...(checked ? ["commit"] : []),
    ...(allowed ? ["claim"] : []),
    "end",
  ]);
}
for (const mode of ["fresh", "intended", "approved"] as const) {
  it.each([
    "tool",
    "data",
    "disabled",
    "ban",
    "revoked",
    "unbound",
    "swapped",
    "changed",
    "rejected",
    "expired",
    "none",
  ])(`gateToolCall ${mode} rechecks before claim (%s)`, async (change) => exercise(mode, change));
}

it.runIf(process.env.A1_TEST_PORT)(
  "rechecks PG grants before executing and persists zero denied claims",
  async () => {
    const port = Number(process.env.A1_TEST_PORT);
    if (
      !Number.isInteger(port) ||
      port < 49152 ||
      port > 65535 ||
      [55434, 56134, 54134, 53134].includes(port)
    )
      throw Error("isolated port required");
    const db = createDb(`postgresql://rakazo_app@127.0.0.1:${port}/a1`, { encryptContent: false });
    try {
      for (const change of ["tool", "data", "disabled", "ban", "revoked", "none"])
        await exercise("fresh", change, db);
      const counts = await db.pool.query(
        "SELECT status,count(*)::int AS n FROM public.external_effects GROUP BY status ORDER BY status",
      );
      expect(counts.rows).toEqual([
        { status: "completed", n: 1 },
        { status: "intended", n: 5 },
      ]);
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
);
