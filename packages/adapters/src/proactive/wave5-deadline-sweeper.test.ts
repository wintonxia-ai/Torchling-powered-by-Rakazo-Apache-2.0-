import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import { createDb, createPool, runAsSystem } from "@rakazo/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { matchesVipSender, reconcileWave5Deadlines } from "./wave5-deadline-sweeper.js";

describe("private proactive sweep", () => {
  it("stops before scanning tenant data without 59", async () => {
    const query = vi.fn().mockResolvedValue([{ ready: false }]);
    const prisma = {
      $transaction: (fn: (tx: unknown) => unknown) => fn({ $queryRawUnsafe: query }),
    } as unknown as PrismaClient;
    const send = vi.fn();
    await reconcileWave5Deadlines(prisma, "org", send);
    expect(query).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });
  it("matches only exact user-selected mailboxes and domains", () => {
    expect(matchesVipSender("a@vip.test", [" A@vip.test "])).toBe(true);
    expect(matchesVipSender("a@vip.test", ["@VIP.TEST"])).toBe(true);
    expect(matchesVipSender("a@vip.test", ["vip.test"])).toBe(true);
    expect(matchesVipSender("a@evilvip.test", ["vip.test"])).toBe(false);
    expect(matchesVipSender("a@vip.test", ["b@vip.test", null])).toBe(false);
  });
});

// Minimal scoped Wave 5 sources, personal home and team in the local
// evaluation fixture. Only synthetic rows are written to the disposable DB.
const url = process.env.TORCHLING_P3_WAVE_URL;
describe.runIf(url)("Wave 5 on PG15", () => {
  if (!url) return;
  const target = new URL(url);
  if (
    target.hostname !== "127.0.0.1" ||
    target.pathname !== "/tl_eval_test_p3_wave" ||
    target.username !== "rakazo_app" ||
    target.search
  )
    throw Error("Expected local P3 fixture");
  const { prisma, pool } = createDb(url, { encryptContent: false });
  target.username = "tlowner";
  target.password = "";
  const seed = createPool(target.href);
  afterAll(async () => {
    await prisma.$disconnect();
    await pool.end();
    await seed.end();
  });
  it("sweeps only due rows, crosses Quiet Hours once and rolls back a failed card", async () => {
    const now = new Date("2026-01-09T15:00:00Z");
    const ids = Array.from({ length: 16 }, () => randomUUID());
    await seed.query(
      `INSERT INTO torchling_planner.quick_work (id,due_at,state,parked_at,assignee_id)
      VALUES ($1,$8::timestamptz+interval '24 hours','open',null,'owner'),
        ($2,$8::timestamptz+interval '1 second','returned',null,'owner'),
        ($3,$8::timestamptz+interval '24 hours 1 second','open',null,'owner'),
        ($4,null,'open',null,'owner'),($5,$8,'approved',null,'owner'),($6,$8,'open',$8,'owner'),
        ($7,$8,'open',null,'another')`,
      [...ids.slice(0, 7), now],
    );
    await seed.query(
      `INSERT INTO torchling_governance.goals (id,cadence,updated_at,status) VALUES
      ($1,'monthly',$6::timestamptz-interval '1 month','active'),
      ($2,'daily',$6::timestamptz-interval '1 day','paused'),
      ($3,'on-demand',$6::timestamptz-interval '1 year','active'),
      ($4,'weekly',$6::timestamptz-interval '8 days','active'),
      ($5,'quarterly',$6::timestamptz-interval '2 months','active')`,
      [...ids.slice(7, 12), now],
    );
    await seed.query(
      "INSERT INTO torchling_governance.goal_rounds VALUES ('org','space','owner',$1,$2)",
      [ids[10], now],
    );
    await seed.query(
      `INSERT INTO torchling_governance.a_w5_work_decisions (decision_id,status,created_at,target_user_id) VALUES
      ($1,'open',$5::timestamptz-interval '25 hours','owner'),($2,'answered',$5::timestamptz-interval '25 hours','owner'),
      ($3,'open',$5::timestamptz-interval '23 hours','owner'),($4,'open',$5::timestamptz-interval '25 hours','another')`,
      [...ids.slice(12), now],
    );
    await runAsSystem(
      "configure fixture",
      () => prisma.$executeRaw`
      INSERT INTO torchling_governance.a_proactive_org_policies(org_id,default_bot_daily_cap) VALUES ('org',10)
      ON CONFLICT (org_id) DO UPDATE SET default_bot_daily_cap=10`,
    );
    const sent = vi.fn(async () => {});
    const persist = vi.fn(async () => sent).mockRejectedValueOnce(new Error("home unavailable"));
    const sweep = () => reconcileWave5Deadlines(prisma, "org", persist, now);
    const receipts = () =>
      runAsSystem(
        "read test receipts",
        () => prisma.$queryRaw<
          { ref_id: string; source_kind: string; status: string; gate_reason: string }[]
        >`
      SELECT ref_id,source_kind,status,gate_reason FROM torchling_governance.a_proactive_digest_queue
      WHERE ref_id=ANY(${ids}::text[])`,
      );
    await sweep();
    expect((await receipts()).some((r) => r.ref_id === ids[12])).toBe(false);
    await Promise.all([sweep(), sweep()]);
    const rows = await receipts();
    expect(rows).toHaveLength(4);
    for (const id of [ids[0], ids[1], ids[7]])
      expect(rows).toContainEqual({
        ref_id: id,
        source_kind: id === ids[7] ? "goal_cadence" : "wave5_deadline",
        status: "pending",
        gate_reason: "buffered_quiet_hours",
      });
    expect(rows).toContainEqual({
      ref_id: ids[12],
      source_kind: "decision_l2",
      status: "dispatched",
      gate_reason: "immediate",
    });
    expect(persist).toHaveBeenCalledTimes(2);
    expect(sent).toHaveBeenCalledOnce();
    expect(persist).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ botId: "lead", spaceId: "space", userId: "owner" }),
    );
  });
});
