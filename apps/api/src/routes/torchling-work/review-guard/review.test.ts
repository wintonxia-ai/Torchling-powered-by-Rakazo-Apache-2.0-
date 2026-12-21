import { randomUUID } from "node:crypto";
import { deferred } from "@rakazo/core/test-async";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountTorchlingWork } from "../index.js";
import { hash } from "../model.js";

const origin = "https://review.example.test";
const actor = {
  userId: "human",
  spaceId: "home",
  email: "a@example.test",
  isDeploymentOwner: false,
};
const work = randomUUID();
const delivery = randomUUID();
const path = `/api/torchling/work/${work}`;
const headers = { origin, "content-type": "application/json" };
const decision = (action: "approve" | "return", expectedRevision = 2) => ({
  deliveryId: delivery,
  criteriaVersion: 1,
  requestId: randomUUID(),
  expectedRevision,
  decision: action,
  reason: action === "return" ? "Please revise" : null,
});

type Entry = {
  delivery_id: string;
  event_id: string;
  kind: "failed" | "conflict" | "recovered";
  resolves: string | null;
  late: boolean;
  expected_revision: number;
  revision: number;
};
type Receipt = {
  request_id: string;
  command_hash: string;
  action: string;
  revision: number;
  state: string;
  deliveryId: string;
  actor_id: string;
  actor_is_bot: boolean;
};

// An offline T14 lock and SQL result fixture, not a PostgreSQL executor. Actual
// transactions, triggers, ACLs and two-connection schedules need the isolated DB.
function fixture(failAudit = false) {
  const batch = {
    id: delivery,
    batch_no: 1,
    criteria_version: 1,
    summary: "s",
    version: "v",
    evidence: "e",
    manifest_hash: hash("s", "v", "e"),
    decision: null as string | null,
    delegated_by_user_id: null,
    submitter_id: actor.userId,
    reviewer_id: actor.userId,
    reason: null,
  };
  const order = {
    id: work,
    revision: 2,
    state: "pending_review",
    current_delivery_id: delivery,
    creator_id: actor.userId,
    reviewer_id: actor.userId,
    reviewer_name: "Reviewer",
    criteria_version: 1,
    title: "P0-task",
    objective: "o",
    scope: "s",
    deliverable: "d",
    criteria: "c",
  };
  const ledger: Entry[] = [];
  const receipts: Receipt[] = [];
  const writes: string[] = [];
  const statements: string[] = [];
  let tail = Promise.resolve();
  let waiters = 0;
  async function lock() {
    const release = deferred();
    const previous = tail;
    tail = release.promise;
    waiters++;
    await previous;
    return release.resolve;
  }
  function project() {
    return ledger.map((e) => ({
      ...e,
      active: !e.late && !e.resolves && !ledger.some((r) => r.resolves === e.event_id),
    }));
  }
  function append(
    kind: Entry["kind"],
    resolves: string | null = null,
    deliveryId: string = delivery,
  ) {
    const late = order.state === "approved";
    const expected_revision = order.revision;
    if (!late && deliveryId === delivery) order.revision++;
    const event_id = randomUUID();
    ledger.push({
      event_id,
      delivery_id: deliveryId,
      kind,
      resolves,
      late,
      expected_revision,
      revision: order.revision,
    });
    return event_id;
  }
  const pool = {
    async connect() {
      let unlock: (() => void) | undefined;
      return {
        release() {
          unlock?.();
        },
        async query(sql: string, p: string[] = []) {
          statements.push(sql);
          if (sql === "BEGIN" || sql.startsWith("SET LOCAL")) return {};
          if (["COMMIT", "ROLLBACK"].includes(sql)) {
            unlock?.();
            unlock = undefined;
            return {};
          }
          if (sql.includes("work_people"))
            return { rows: [{ id: actor.userId, name: "Reviewer" }] };
          if (sql.startsWith("SELECT * FROM torchling_governance.work_orders")) {
            expect(p).toEqual(["org", actor.spaceId, actor.userId, work]);
            expect(sql).toMatch(/FOR (UPDATE|SHARE)/);
            unlock = await lock();
            return { rows: [{ ...order }] };
          }
          expect(unlock).toBeDefined();
          if (sql.includes("FROM torchling_governance.work_events")) {
            if (p.length === 4) return { rows: receipts.filter((r) => r.request_id === p[3]) };
            return {
              rows: [
                { action: "create", revision: 1 },
                { action: "submit", revision: 2, delivery_id: delivery },
                ...receipts.map((r) => ({ ...r, delivery_id: r.deliveryId })),
              ],
            };
          }
          if (sql.includes("FROM torchling_governance.work_deliveries")) {
            if (p.length === 3) return { rows: [batch] };
            expect(sql).toContain("work_review_ledger(d.org,d.space_id,d.work_id)");
            expect(sql).toContain("g.delivery_id=d.id AND g.active");
            const active = project().filter((e) => e.active && e.delivery_id === p[3]);
            return {
              rows: [
                {
                  ...batch,
                  failed: active.some((e) => e.kind === "failed"),
                  conflict: active.some((e) => e.kind === "conflict"),
                },
              ],
            };
          }
          if (sql.includes("FROM torchling_governance.work_review_ledger"))
            return { rows: project() };
          writes.push(sql);
          if (sql.startsWith("INSERT INTO torchling_governance.work_reviews")) {
            expect(batch.decision).toBeNull();
            batch.decision = p[10]!;
          } else if (sql.startsWith("UPDATE torchling_governance.work_orders")) {
            expect(p[3]).toBe(order.revision);
            order.state = p[4]!;
            order.revision++;
          } else if (sql.startsWith("INSERT INTO torchling_governance.work_events")) {
            if (failAudit) throw new Error("Audit failed");
            receipts.push({
              request_id: p[4]!,
              command_hash: p[5]!,
              action: p[8]!,
              state: p[9]!,
              deliveryId: p[10]!,
              revision: Number(p[3]),
              actor_id: p[6]!,
              actor_is_bot: false,
            });
          } else throw new Error("Unexpected SQL");
          return { rowCount: 1 };
        },
      };
    },
  };
  const app = new Hono();
  app.onError((error) => {
    throw error;
  });
  mountTorchlingWork(app, pool as unknown as Pool, origin, {} as PrismaClient, async () => ({
    actor,
  }));
  const post = (data: unknown) =>
    app.request(`${path}/review`, { method: "POST", headers, body: JSON.stringify(data) });
  const read = async () =>
    (await app.request(path)).json() as Promise<{
      work: { state: string; revision: number; execState: string };
      permissions: { canReview: boolean };
      deliveries: { batchNo: number; review: unknown }[];
      events: { action: string }[];
      reviewEvents: { kind: string }[];
    }>;
  return { append, post, read, receipts, writes, statements, order, lock, waiters: () => waiters };
}

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
});

describe("A05-9/11/12 review guard", () => {
  it.each([
    ["failed", "EXECUTION_FAILED"],
    ["conflict", "DELIVERY_CONFLICT"],
  ] as const)("rejects both decisions without a single write while %s", async (kind, code) => {
    const f = fixture();
    const cause = f.append(kind);
    const before = await f.read();
    expect(before.work).toMatchObject({ execState: kind, state: "pending_review" });
    expect(before.permissions.canReview).toBe(false);
    expect(before.deliveries).toMatchObject([{ batchNo: 1, review: null }]);
    expect(before.events.map((e) => e.action)).toEqual(["create", "submit"]);
    for (const direction of ["approve", "return"] as const) {
      const result = await f.post(decision(direction, before.work.revision));
      expect(result.status).toBe(409);
      expect(await result.json()).toMatchObject({ code });
      expect(await f.read()).toEqual(before);
    }
    expect(f.writes).toEqual([]);
    expect(f.statements.filter((s) => s === "ROLLBACK")).toHaveLength(2);
    f.append("recovered", cause);
    const clear = await f.read();
    expect(clear.work.execState).toBe("unverified");
    expect(clear.permissions.canReview).toBe(true);
    expect(clear.deliveries).toEqual(before.deliveries);
    expect(clear.events).toEqual(before.events);
    expect(f.receipts).toEqual([]);
    const approved = await f.post(decision("approve", clear.work.revision));
    expect(await approved.json()).toMatchObject({
      state: "approved",
      revision: clear.work.revision + 1,
    });
  });

  it("requests rollback instead of committing a decision without its T19 audit", async () => {
    const f = fixture(true);
    await expect(f.post(decision("approve"))).rejects.toThrow("Audit failed");
    expect(f.statements.at(-1)).toBe("ROLLBACK");
    expect(f.statements).not.toContain("COMMIT");
    expect(f.writes).toHaveLength(3);
  });

  it("retains multiple independent causes through interleaved recovery, including two failures", async () => {
    const f = fixture();
    f.append("failed", null, randomUUID());
    const a = f.append("failed");
    const b = f.append("conflict");
    const c = f.append("failed");
    f.append("recovered", a);
    expect((await f.read()).work.execState).toBe("failed");
    expect((await f.post(decision("return", 6))).status).toBe(409);
    f.append("recovered", c);
    expect((await f.read()).work.execState).toBe("conflict");
    expect(await (await f.post(decision("approve", 7))).json()).toMatchObject({
      code: "DELIVERY_CONFLICT",
    });
    f.append("recovered", b);
    expect((await f.read()).work.execState).toBe("unverified");
    expect((await f.post(decision("approve", 7))).status).toBe(409);
    expect((await f.post({ ...decision("approve", 8), deliveryId: randomUUID() })).status).toBe(
      409,
    );
    expect(f.writes).toEqual([]);
    expect((await f.post(decision("return", 8))).status).toBe(200);
  });

  it("leaves the approved order, its permission, history and receipt intact on three late events", async () => {
    const f = fixture();
    const cause = f.append("failed");
    f.append("recovered", cause);
    const command = decision("approve", 4);
    expect((await f.post(command)).status).toBe(200);
    const before = await f.read();
    const late = f.append("failed");
    f.append("conflict");
    f.append("recovered", late);
    const after = await f.read();
    expect({ ...after, reviewEvents: after.reviewEvents.slice(0, 2) }).toEqual(before);
    expect(after.reviewEvents.map((e) => e.kind)).toEqual([
      "failed",
      "recovered",
      "late_failed",
      "late_conflict",
      "late_recovered",
    ]);
    expect(after.work).toMatchObject({ state: "approved", revision: 5, execState: "unverified" });
    expect(after.permissions.canReview).toBe(false);
    expect(await (await f.post(command)).json()).toMatchObject({ revision: 5, replayed: true });
    expect((await f.post(decision("return", 5))).status).toBe(409);
    expect(f.writes).toHaveLength(3);
  });

  it("denies both actions when the current delivery already has a terminal review", async () => {
    const f = fixture();
    expect((await f.post(decision("approve"))).status).toBe(200);
    // Simulate an inconsistent stale projection of T14. T34 remains final.
    f.order.state = "pending_review";
    expect((await f.read()).permissions.canReview).toBe(false);
    for (const action of ["approve", "return"] as const)
      expect((await f.post(decision(action, 3))).status).toBe(409);
    expect(f.writes).toHaveLength(3);
  });

  it("replays a returned receipt separately from the current resubmission and denies a former reviewer", async () => {
    const f = fixture();
    const command = decision("return");
    await f.post(command);
    Object.assign(f.order, {
      state: "pending_review",
      revision: 4,
      current_delivery_id: randomUUID(),
    });
    expect(await (await f.post(command)).json()).toMatchObject({
      state: "returned",
      revision: 3,
      replayed: true,
      deliveryId: delivery,
    });
    expect((await f.read()).work).toMatchObject({ state: "pending_review", revision: 4 });
    f.order.reviewer_id = "other";
    expect((await f.post(command)).status).toBe(403);
    expect(f.writes).toHaveLength(3);
  });

  it.each(["approve", "return"] as const)(
    "serializes %s against opposite and identical requests",
    async (action) => {
      const f = fixture();
      const first = decision(action);
      const release = await f.lock();
      const one = f.post(first);
      await vi.waitFor(() => expect(f.waiters()).toBe(2));
      const opposite = f.post(decision(action === "approve" ? "return" : "approve"));
      const same = f.post(first);
      const mismatch = f.post({ ...first, reason: "different" });
      const other = f.post({ ...first, requestId: randomUUID() });
      await vi.waitFor(() => expect(f.waiters()).toBe(6));
      release();
      const results = await Promise.all([one, opposite, same, mismatch, other]);
      expect(results.map((r) => r.status)).toEqual([200, 409, 200, 409, 409]);
      expect(await results[2]!.json()).toMatchObject({ replayed: true, action, revision: 3 });
      expect(f.receipts).toHaveLength(1);
      expect(f.writes).toHaveLength(3);
    },
  );

  it.each([true, false])(
    "rechecks the lock winner and never converts a blocked request into approval (recovery first %s)",
    async (first) => {
      const f = fixture();
      const failed = f.append("failed");
      const release = await f.lock();
      const recover = async () => {
        const unlock = await f.lock();
        f.append("recovered", failed);
        unlock();
      };
      const earlier = first ? recover() : undefined;
      const review = f.post(decision("approve", 3));
      await vi.waitFor(() => expect(f.waiters()).toBe(first ? 3 : 2));
      const recovery = earlier ?? recover();
      release();
      const result = await review;
      await recovery;
      expect(result.status).toBe(409);
      expect(await result.json()).toMatchObject({ code: first ? "CONFLICT" : "EXECUTION_FAILED" });
      expect(f.writes).toEqual([]);
      expect((await f.post(decision("approve", 4))).status).toBe(200);
      expect(f.receipts).toHaveLength(1);
    },
  );
});
