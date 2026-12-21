import "../stage-a/intent/review.test-support.js";
import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { Pool, PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { bindRun, botProof } from "./bot-delivery.js";
import { changeOrder } from "./changes.js";
import {
  authorizeTorchlingWorkRun,
  mountTorchlingWork,
  submitTorchlingBotDelivery,
} from "./index.js";
import type { Context, Order, Tx } from "./model.js";
import { hash } from "./model.js";

const org = "org-a";
const origin = "https://example.test";
const path = "/api/torchling/work";
const space = { id: "space-a", name: "Workspace" };
const me = { id: "user-a", name: "Member" };
const reviewer = { id: "reviewer-a", name: "Reviewer" };
const other = { id: "user-b", name: "Other" };
const bot = { id: "bot-a", name: "Lead" };
const workId = randomUUID();
const deliveryId = randomUUID();
const ticketId = randomUUID();
const runId = "run-a";
const artifactId = "artifact-a";
const taskId = "task-a";
const actor: Actor = {
  userId: me.id,
  spaceId: space.id,
  email: "member@example.test",
  isDeploymentOwner: false,
};

/** A consumed binding, as work_run_bindings/tickets/grants join in the trigger. */
type Binding = {
  ticket_id: string;
  run_id: string;
  task_id: string;
  work_id: string;
  org: string;
  space_id: string;
  bot_id: string;
  creator_id: string;
  revision: number;
  confirmed_at: number;
  bound_at: number;
};

const now = Date.parse("2026-12-14T00:00:00Z");
const binding: Binding = {
  ticket_id: ticketId,
  run_id: runId,
  task_id: taskId,
  work_id: workId,
  org,
  space_id: space.id,
  bot_id: bot.id,
  creator_id: me.id,
  revision: 1,
  confirmed_at: now - 60_000,
  bound_at: now,
};

function enable() {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "1");
}

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: workId,
    creator_id: me.id,
    creator_name: me.name,
    reviewer_id: reviewer.id,
    reviewer_name: reviewer.name,
    title: "Report",
    objective: "Review",
    scope: "Scope",
    deliverable: "Summary",
    criteria: "Accurate",
    lead_bot_id: bot.id,
    lead_bot_name: bot.name,
    thread_id: null,
    message_id: null,
    state: "pending_review",
    revision: 2,
    criteria_version: 1,
    current_delivery_id: deliveryId,
    created_at: new Date(0),
    updated_at: new Date(0),
    ...overrides,
  };
}

type Scope = { workBinding?: string };
type Respond = (sql: string, params: unknown[], scope: Scope) => unknown[] | number;

function transaction(respond: Respond) {
  const scope: Scope = {};
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const proof = /^SET LOCAL app\.work_binding = '([^']*)'$/.exec(sql);
    if (proof) {
      scope.workBinding = proof[1];
      return { rows: [], rowCount: 0 };
    }
    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.startsWith("SET LOCAL"))
      return { rows: [], rowCount: 0 };
    const answer = respond(sql, params, scope);
    return typeof answer === "number"
      ? { rows: [], rowCount: answer }
      : { rows: answer, rowCount: answer.length };
  });
  const release = vi.fn();
  return { tx: { query, release } as unknown as Tx, query, release, scope };
}

function context(user: { id: string; name: string }, tx: Tx): Context {
  return { org, spaceId: space.id, userId: user.id, ring: undefined, me: user, space, tx };
}

function unexpected(sql: string): never {
  throw new Error(`Unexpected query ${sql}`);
}

/** The trigger's refusal, raised as the database raises it. */
function refuse(): never {
  throw Object.assign(new Error("Missing current work binding"), { code: "42501" });
}

/**
 * Models torchling_governance.require_work_binding() from
 * yansheng/governance/torchling-work-binding.sql:104-127. It refuses with the
 * trigger's 42501 when the transaction proof, ticket, run, task, tenant, bot,
 * batch revision, delegator or either time window does not match, so a fake
 * store cannot accept an unproven Bot write.
 */
function triggerDelivery(
  params: unknown[],
  scope: Scope,
  current: Binding | null,
  accepted: unknown[][],
  order: { revision: number; grantRevision: number; task: string; bot: string },
  at: number,
): number {
  const requestId = params[9] as string;
  const isBot = params[15] === true;
  if (!isBot) {
    if (accepted.some((row) => row[4] === params[4])) return 0;
    accepted.push(params);
    return 1;
  }
  if (!current) refuse();
  const withinFiveMinutes =
    current.bound_at >= current.confirmed_at && current.bound_at < current.confirmed_at + 300_000;
  const withinHour = at < current.bound_at + 3_600_000;
  if (
    current.org !== params[1] ||
    current.space_id !== params[2] ||
    current.work_id !== params[3] ||
    current.bot_id !== params[6] ||
    current.bot_id !== order.bot ||
    current.creator_id !== params[16] ||
    current.run_id !== params[18] ||
    current.task_id !== order.task ||
    current.revision !== order.revision ||
    current.revision !== order.grantRevision ||
    scope.workBinding !== requestId ||
    current.ticket_id !== requestId ||
    !withinFiveMinutes ||
    !withinHour
  )
    refuse();
  if (
    accepted.some((row) => row[4] === params[4]) ||
    accepted.some((row) => row[18] === params[18])
  )
    return 0;
  accepted.push(params);
  return 1;
}

const botSubmission = {
  workId,
  runId,
  expectedRevision: 1,
  artifactId,
  requestId: ticketId,
  previousDeliveryId: null,
  criteriaVersion: 1,
};

const reviewInput = {
  requestId: randomUUID(),
  expectedRevision: 2,
  deliveryId,
  criteriaVersion: 1,
  decision: "approve" as const,
  reason: null,
};

const batch = {
  batch_no: 1,
  criteria_version: 1,
  summary: "Report",
  version: "v3",
  evidence: `SHA-256 ${"f".repeat(64)}`,
  manifest_hash: hash("Report", "v3", `SHA-256 ${"f".repeat(64)}`),
  decision: null,
  failed: false,
  conflict: false,
};

function writes(query: ReturnType<typeof transaction>["query"]) {
  return query.mock.calls.map(([sql]) => sql).filter((sql) => /^(INSERT|UPDATE)/.test(sql));
}

const botChoices = [{ ...bot, authority: "project", ai_org_id: null, leader_revision: null }];
const artifact = { name: "Report", version: 3, hash: "f".repeat(64) };

describe("controlled Bot delivery master switch", () => {
  it("refuses both trusted entries before connecting when the switch is off", async () => {
    enable();
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", undefined);
    const connect = vi.fn();
    const query = vi.fn();
    const pool = { connect, query } as unknown as Pool;
    await expect(
      runAsTenant(actor, () =>
        authorizeTorchlingWorkRun(pool, {} as PrismaClient, { workId, runId, expectedRevision: 1 }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      runAsTenant(actor, () => submitTorchlingBotDelivery(pool, {} as PrismaClient, botSubmission)),
    ).rejects.toMatchObject({ status: 403 });
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
  it("refuses both triggers before any query when the switch is off", async () => {
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", undefined);
    for (const call of [
      (ctx: Context) => bindRun(ctx, { workId, runId, expectedRevision: 1 }),
      (ctx: Context) =>
        botProof(
          ctx,
          order({ state: "open", revision: 1, current_delivery_id: null }),
          botSubmission,
        ),
    ]) {
      const { tx, query } = transaction(unexpected);
      await expect(call(context(me, tx))).rejects.toMatchObject({ status: 403 });
      expect(query).not.toHaveBeenCalled();
    }
  });
});

type FlowOptions = {
  binding?: Binding | null;
  /** The live grant/authorization revision the artifact query must match. */
  grantRevision?: number;
  /** The order revision the fake store starts at. */
  startRevision?: number;
  /** Bumps the order after the first read, as a committed concurrent change. */
  advanceOrder?: number;
  orderTask?: string;
  now?: number;
};

function submitFlow(options: FlowOptions = {}) {
  const deliveries: unknown[][] = [];
  const events: unknown[][] = [];
  const updates: unknown[][] = [];
  const active = options.binding === undefined ? binding : options.binding;
  const grantRevision = options.grantRevision ?? binding.revision;
  const orderTask = options.orderTask ?? taskId;
  const at = options.now ?? now;
  let revision = options.startRevision ?? binding.revision;
  let state: Order["state"] = "open";
  let current: string | null = null;
  const responder: Respond = (sql, params, scope) => {
    if (sql.includes("SELECT * FROM torchling_governance.work_orders")) {
      const snapshot = order({ state, revision, current_delivery_id: current });
      if (options.advanceOrder !== undefined) revision = options.advanceOrder;
      return [snapshot];
    }
    if (sql.includes("work_people(")) return params[2] === reviewer.id ? [reviewer] : [me];
    if (sql.includes("work_bot_choices")) return botChoices;
    if (sql.includes("FROM torchling_governance.work_assignments"))
      return [{ task_id: orderTask, status: "completed", group_id: null }];
    if (sql.includes("public.artifacts")) {
      // bot-delivery.ts: the grant revision, tenant, run, task, bot and artifact
      // all pin the authorization; a changed revision returns no artifact (403).
      const [o, sp, w, b, u, run, task, grantRev, art, group] = params;
      if (
        o !== org ||
        sp !== space.id ||
        w !== workId ||
        b !== bot.id ||
        u !== me.id ||
        run !== runId ||
        task !== orderTask ||
        grantRev !== grantRevision ||
        art !== artifactId ||
        group !== null
      )
        return [];
      return [artifact];
    }
    if (sql.includes("FROM torchling_governance.work_events"))
      return events
        .filter((event) => event[4] === params[3])
        .map((event) => ({
          actor_id: event[6],
          actor_is_bot: event[15],
          command_hash: event[5],
          revision: event[3],
          state: event[9],
          action: event[8],
          deliveryId: event[10],
        }));
    if (sql.startsWith("INSERT INTO torchling_governance.work_deliveries"))
      return triggerDelivery(
        params,
        scope,
        active,
        deliveries,
        { revision, grantRevision, task: orderTask, bot: bot.id },
        at,
      );
    if (sql.startsWith("UPDATE torchling_governance.work_orders")) {
      if (revision !== params[3] || state !== params[8]) return 0;
      revision = (params[3] as number) + 1;
      state = params[4] as Order["state"];
      current = params[5] as string;
      updates.push(params);
      return 1;
    }
    if (sql.startsWith("INSERT INTO torchling_governance.work_events")) {
      if (events.some((event) => event[3] === params[3])) return 0;
      events.push(params);
      return 1;
    }
    return unexpected(sql);
  };
  return { responder, deliveries, events, updates };
}

/** Calls the trusted server entry, which owns the transaction and error mapping. */
function trusted(flow: ReturnType<typeof submitFlow>) {
  const { tx, query, scope } = transaction(flow.responder);
  const pool = { connect: async () => tx } as unknown as Pool;
  return {
    tx,
    query,
    scope,
    submit: (data = botSubmission) =>
      runAsTenant(actor, () => submitTorchlingBotDelivery(pool, {} as PrismaClient, data)),
  };
}

describe("trusted Bot attribution", () => {
  it("sets the binding proof and records the Bot as submitter with the human as delegated_by", async () => {
    enable();
    const flow = submitFlow();
    const { submit, query, scope } = trusted(flow);
    await expect(submit()).resolves.toMatchObject({
      state: "pending_review",
      action: "submit",
      replayed: false,
    });
    expect(scope.workBinding).toBe(ticketId);
    const saved = flow.deliveries[0]!;
    expect(saved.slice(4, 8)).toEqual([1, null, bot.id, bot.name]);
    expect(saved[9]).toBe(ticketId);
    expect(saved.slice(15)).toEqual([true, me.id, me.name, runId, artifactId]);
    expect(saved[6]).not.toBe(saved[16]);
    const event = query.mock.calls.find(([sql]) =>
      sql.startsWith("INSERT INTO torchling_governance.work_events"),
    )?.[1] as unknown[];
    expect(event.slice(6, 9)).toEqual([bot.id, bot.name, "submit"]);
    expect(event[15]).toBe(true);
  });
  it("refuses a Bot batch when the request id is not the current binding ticket", async () => {
    enable();
    const flow = submitFlow();
    const { submit } = trusted(flow);
    await expect(submit({ ...botSubmission, requestId: randomUUID() })).rejects.toMatchObject({
      status: 409,
    });
    expect(flow.deliveries).toHaveLength(0);
    expect(flow.events).toHaveLength(0);
    expect(flow.updates).toHaveLength(0);
  });
  it("refuses a Bot batch when the run has no current binding", async () => {
    enable();
    const flow = submitFlow({ binding: null });
    const { submit } = trusted(flow);
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(flow.deliveries).toHaveLength(0);
    expect(flow.events).toHaveLength(0);
    expect(flow.updates).toHaveLength(0);
  });
  it("maps the binding trigger refusal to a 409 instead of a server error", async () => {
    enable();
    const flow = submitFlow();
    const { tx, query } = transaction((sql, params, scope) => {
      if (sql.startsWith("INSERT INTO torchling_governance.work_deliveries"))
        throw Object.assign(new Error("Missing current work binding"), { code: "42501" });
      return flow.responder(sql, params, scope);
    });
    const pool = { connect: async () => tx } as unknown as Pool;
    await expect(
      runAsTenant(actor, () => submitTorchlingBotDelivery(pool, {} as PrismaClient, botSubmission)),
    ).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.map(([sql]) => sql)).toContain("ROLLBACK");
    expect(flow.deliveries).toHaveLength(0);
  });
});

describe("authorization version", () => {
  it("returns 403 before reading a receipt when the authorization revision moved from 1 to 2", async () => {
    enable();
    const flow = submitFlow({ grantRevision: 2, startRevision: 2 });
    const { submit, query } = trusted(flow);
    await expect(submit()).rejects.toMatchObject({ status: 403 });
    expect(query.mock.calls.some(([sql]) => sql.includes("work_events"))).toBe(false);
    expect(writes(query)).toHaveLength(0);
  });
  it("returns 409 when the same authorization revision carries a different criteria version", async () => {
    enable();
    const flow = submitFlow();
    const { submit } = trusted(flow);
    await expect(submit({ ...botSubmission, criteriaVersion: 2 })).rejects.toMatchObject({
      status: 409,
    });
    expect(flow.deliveries).toHaveLength(0);
    expect(flow.events).toHaveLength(0);
  });
  it("returns 409 when a concurrent change advances the order before the Bot insert", async () => {
    enable();
    const flow = submitFlow({ advanceOrder: 2 });
    const { submit, query } = trusted(flow);
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.map(([sql]) => sql)).toContain("ROLLBACK");
    expect(flow.deliveries).toHaveLength(0);
    expect(flow.updates).toHaveLength(0);
  });
});

describe("work binding trigger conditions", () => {
  const staleFiveMinutes: Binding = {
    ...binding,
    confirmed_at: now - 600_000,
    bound_at: now - 299_000,
  };
  const staleHour: Binding = {
    ...binding,
    confirmed_at: now - 3_700_000,
    bound_at: now - 3_600_000,
  };
  for (const [label, options] of [
    ["organization", { binding: { ...binding, org: "other-org" } }],
    ["space", { binding: { ...binding, space_id: "other-space" } }],
    ["work", { binding: { ...binding, work_id: randomUUID() } }],
    ["Bot", { binding: { ...binding, bot_id: "other-bot" } }],
    ["task", { binding: { ...binding, task_id: "other-task" } }],
    [
      "batch revision",
      { binding: { ...binding, revision: 2 }, grantRevision: 1, startRevision: 1 },
    ],
    ["five-minute window", { binding: staleFiveMinutes }],
    ["one-hour window", { binding: staleHour }],
  ] as const) {
    it(`refuses a mismatched ${label} and writes nothing`, async () => {
      enable();
      const flow = submitFlow(options as FlowOptions);
      const { submit } = trusted(flow);
      await expect(submit()).rejects.toMatchObject({ status: 409 });
      expect(flow.deliveries).toHaveLength(0);
      expect(flow.events).toHaveLength(0);
      expect(flow.updates).toHaveLength(0);
    });
  }
});

describe("decision authority after a Bot delivery", () => {
  it("denies the Bot itself, the delegator and any other human", async () => {
    enable();
    for (const user of [bot, me, other]) {
      const { tx, query } = transaction((sql) => {
        if (sql.includes("FROM torchling_governance.work_orders")) return [order()];
        return unexpected(sql);
      });
      await expect(
        changeOrder(context(user, tx), workId, { kind: "review", data: reviewInput }),
      ).rejects.toMatchObject({ status: 403 });
      expect(query).toHaveBeenCalledTimes(1);
      expect(writes(query)).toHaveLength(0);
    }
  });
  it("lets only the current designated human decide and records the batch version with a human actor", async () => {
    enable();
    for (const [decision, reason, state] of [
      ["approve", null, "approved"],
      ["return", "Redo", "returned"],
    ] as const) {
      const { tx, query } = transaction((sql) => {
        if (sql.includes("FROM torchling_governance.work_orders")) return [order()];
        if (sql.includes("work_people(")) return [reviewer];
        if (sql.includes("FROM torchling_governance.work_events")) return [];
        if (sql.includes("FROM torchling_governance.work_deliveries")) return [batch];
        if (sql.startsWith("INSERT") || sql.startsWith("UPDATE")) return 1;
        return unexpected(sql);
      });
      await expect(
        changeOrder(context(reviewer, tx), workId, {
          kind: "review",
          data: { ...reviewInput, requestId: randomUUID(), decision, reason },
        }),
      ).resolves.toMatchObject({ state, action: decision, revision: 3 });
      const saved = query.mock.calls.find(([sql]) =>
        sql.startsWith("INSERT INTO torchling_governance.work_reviews"),
      )?.[1] as unknown[];
      expect(saved.slice(4, 8)).toEqual([reviewer.id, reviewer.name, 1, 2]);
      expect(saved.slice(10)).toEqual([decision, reason]);
      const event = query.mock.calls.find(([sql]) =>
        sql.startsWith("INSERT INTO torchling_governance.work_events"),
      )?.[1] as unknown[];
      expect(event.slice(6, 10)).toEqual([reviewer.id, reviewer.name, decision, state]);
      expect(event[15]).toBe(false);
    }
  });
  it("rejects a Bot credential and a Bot identity at the HTTP boundary before checkout", async () => {
    enable();
    const { tx, query } = transaction(unexpected);
    const connect = vi.fn(async () => tx);
    const app = new Hono();
    app.onError((error, c) => c.json({ message: error.message }, 500));
    mountTorchlingWork(
      app,
      { connect } as unknown as Pool,
      origin,
      {} as PrismaClient,
      async () => ({
        actor,
      }),
    );
    const post = (headers: Record<string, string>) =>
      app.request(`${path}/${workId}/review`, {
        method: "POST",
        headers: { origin, "content-type": "application/json", ...headers },
        body: JSON.stringify(reviewInput),
      });
    expect((await post({ "x-bot-token": "fake" })).status).toBe(403);
    expect((await post({ "x-api-key": "fake" })).status).toBe(403);
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});

describe("replayed Bot command", () => {
  it("returns the original batch for the same binding ticket and command hash", async () => {
    enable();
    const flow = submitFlow();
    const { submit } = trusted(flow);
    const first = await submit();
    expect(first).toMatchObject({ replayed: false, deliveryId: flow.deliveries[0]?.[0] });
    await expect(submit()).resolves.toMatchObject({
      replayed: true,
      deliveryId: first.deliveryId,
      state: "pending_review",
    });
    expect(flow.deliveries).toHaveLength(1);
    expect(flow.events).toHaveLength(1);
    expect(flow.updates).toHaveLength(1);
    await expect(submit({ ...botSubmission, criteriaVersion: 2 })).rejects.toMatchObject({
      status: 409,
    });
    expect(flow.deliveries).toHaveLength(1);
  });
});

type Role = "human" | "bot";

function race(winner: Role) {
  const state: { revision: number; state: Order["state"]; current: string | null } = {
    revision: 1,
    state: "open",
    current: null,
  };
  const deliveries: unknown[][] = [];
  const events: unknown[][] = [];
  const updates: unknown[][] = [];
  const opened = deferred<void>();
  const loserInsert = deferred<void>();
  let reads = 0;
  const proofs: Record<Role, Scope> = { human: {}, bot: {} };
  const statements: Record<Role, string[]> = { human: [], bot: [] };
  function queryFor(role: Role) {
    return vi.fn(async (sql: string, params: unknown[] = []) => {
      const proof = /^SET LOCAL app\.work_binding = '([^']*)'$/.exec(sql);
      if (proof) {
        proofs[role].workBinding = proof[1];
        return { rows: [], rowCount: 0 };
      }
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.startsWith("SET LOCAL"))
        return { rows: [], rowCount: 0 };
      statements[role].push(sql);
      if (sql.includes("SELECT * FROM torchling_governance.work_orders")) {
        const snapshot = order({
          state: state.state,
          revision: state.revision,
          current_delivery_id: state.current,
        });
        reads += 1;
        if (reads === 2) opened.resolve();
        await opened.promise;
        return { rows: [snapshot], rowCount: 1 };
      }
      if (sql.includes("work_people(")) return { rows: [reviewer], rowCount: 1 };
      if (sql.includes("FROM torchling_governance.work_events"))
        return { rows: events.filter((event) => event[4] === params[3]), rowCount: 0 };
      if (role === "bot") {
        if (sql.includes("work_bot_choices")) return { rows: botChoices, rowCount: 1 };
        if (sql.includes("FROM torchling_governance.work_assignments"))
          return {
            rows: [{ task_id: taskId, status: "completed", group_id: null }],
            rowCount: 1,
          };
        if (sql.includes("public.artifacts")) return { rows: [artifact], rowCount: 1 };
      }
      if (sql.startsWith("INSERT INTO torchling_governance.work_deliveries")) {
        if (role !== winner) await loserInsert.promise;
        const accepted = triggerDelivery(
          params,
          proofs[role],
          binding,
          deliveries,
          {
            revision: binding.revision,
            grantRevision: binding.revision,
            task: taskId,
            bot: bot.id,
          },
          now,
        );
        if (role === winner) loserInsert.resolve();
        return { rows: [], rowCount: accepted };
      }
      if (sql.startsWith("UPDATE torchling_governance.work_orders")) {
        if (state.revision !== params[3] || state.state !== params[8])
          return { rows: [], rowCount: 0 };
        state.revision = (params[3] as number) + 1;
        state.state = params[4] as Order["state"];
        state.current = params[5] as string;
        updates.push(params);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith("INSERT INTO torchling_governance.work_events")) {
        if (events.some((event) => event[3] === params[3])) return { rows: [], rowCount: 0 };
        events.push(params);
        return { rows: [], rowCount: 1 };
      }
      return unexpected(sql);
    });
  }
  const submission = {
    requestId: randomUUID(),
    expectedRevision: 1,
    previousDeliveryId: null,
    criteriaVersion: 1,
    version: "v1",
    summary: "Report",
    evidence: "Results",
  };
  return {
    run: () => {
      const humanTx = { query: queryFor("human"), release: vi.fn() } as unknown as Tx;
      const botTx = { query: queryFor("bot"), release: vi.fn() } as unknown as Tx;
      return Promise.allSettled([
        changeOrder(context(me, humanTx), workId, { kind: "submit", data: submission }),
        changeOrder(context(me, botTx), workId, { kind: "submitBot", data: botSubmission }),
      ]);
    },
    humanRequestId: submission.requestId,
    state,
    deliveries,
    events,
    updates,
    proofs,
    statements,
  };
}

describe("human submit racing a Bot completion", () => {
  it("keeps exactly one pending batch in both orders and refuses the loser with 409", async () => {
    enable();
    for (const winner of ["human", "bot"] as const) {
      const flow = race(winner);
      const settled = await flow.run();
      const [humanResult, botResult] = settled;
      const winnerResult = winner === "human" ? humanResult : botResult;
      const loser = winner === "human" ? botResult : humanResult;
      expect(winnerResult.status).toBe("fulfilled");
      expect(loser.status).toBe("rejected");
      expect((loser as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
      expect(flow.deliveries).toHaveLength(1);
      expect(flow.events).toHaveLength(1);
      expect(flow.updates).toHaveLength(1);
      expect(flow.state).toMatchObject({ revision: 2, state: "pending_review" });
      expect(flow.proofs.bot.workBinding).toBe(ticketId);
      const row = flow.deliveries[0]!;
      const botWon = winner === "bot";
      expect(row[15]).toBe(botWon);
      expect(row[6]).toBe(botWon ? bot.id : me.id);
      expect(row[9]).toBe(botWon ? ticketId : flow.humanRequestId);
      expect(row[9]).not.toBe(botWon ? flow.humanRequestId : ticketId);
      expect(row[16]).toBe(botWon ? me.id : null);
      expect(flow.events[0]![15]).toBe(botWon);
      expect(flow.events[0]![6]).toBe(row[6]);
      const loserWrites = flow.statements[botWon ? "human" : "bot"].filter((sql) =>
        /^(INSERT|UPDATE)/.test(sql),
      );
      expect(loserWrites).toHaveLength(1);
      expect(loserWrites[0]).toContain("work_deliveries");
    }
  });
});
