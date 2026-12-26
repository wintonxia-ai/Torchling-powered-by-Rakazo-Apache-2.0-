import { proactiveDefaults, proactiveOrgDefaults } from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";
import { createDb, createPool, recordUsage, runAsSystem, runAsTenant } from "@rakazo/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { turnOperationKind } from "../runs/turn/run-turn.js";
import { createBriefingDigestReconciler } from "./briefing-digest.js";
import {
  admitProactiveRun,
  escalateHopExhausted,
  gateProactiveDelivery,
  recordRoutineOffer,
} from "./proactive-gate.js";
import {
  monthlyUsage,
  proactiveTransaction,
  saveOrgPolicy,
  saveUserSettings,
} from "./proactive-store.js";

const url = process.env.PROACTIVE_TEST_URL;
const a = { org: "org", userId: "worker", spaceId: "home", sourceBotId: "private" };
const day = new Date("2026-01-09T04:00Z");
const night = new Date("2026-01-09T15:00Z");
const budget = { ...a, userId: "budget", spaceId: "fund", sourceBotId: "cash" };
const run = { ...a, trigger: "routine", now: day } as const;
const notice = { ...a, source: "routine_digest", title: "Update", now: day } as const;

describe.runIf(url)("proactive gate on disposable PG15", () => {
  if (!url) return;
  const target = new URL(url);
  if (
    target.hostname !== "127.0.0.1" ||
    target.username !== "rakazo_app" ||
    target.pathname !== "/p1_test" ||
    target.search
  )
    throw Error("Expected disposable proactive fixture");
  const pool = createPool(url);
  afterAll(() => pool.end());
  function isolated(work: (tx: PoolClient) => Promise<void>) {
    return runAsSystem("rollback proactive fixture", async () => {
      const tx = await pool.connect();
      try {
        await tx.query("BEGIN");
        await work(tx);
      } finally {
        try {
          await tx.query("ROLLBACK");
        } finally {
          tx.release();
        }
      }
    });
  }

  it("attributes real Prisma usage to proactive and leaves the answer outside the cap", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const db = createDb(url, { encryptContent: false });
    try {
      await runAsSystem("verify recorded operation", async () => {
        for (const trigger of ["routine", "user"]) {
          await recordUsage(
            db.prisma,
            {
              type: "usage",
              billing: "organization",
              provider: "fixture",
              model: "test",
              inputTokens: 5,
              outputTokens: 7,
              totalTokens: 12,
              pricingSnapshot: { costCny: 0.01 },
            },
            {
              spaceId: "home",
              userId: "worker",
              botId: "private",
              operationKind: turnOperationKind({ trigger }),
            },
          );
        }
        const result = await db.pool.query(`SELECT "operationKind" AS kind FROM public.usage_records
    WHERE "userId"='worker' AND model='test' ORDER BY kind`);
        expect(result.rows).toEqual([{ kind: "answer" }, { kind: "proactive" }]);
      });
    } finally {
      await db.pool.end();
    }
  });
  it("uses the Shanghai month edge, original org, token fallback and zero empty sums", () =>
    isolated(async (tx) => {
      expect(await monthlyUsage(tx, budget, day)).toEqual({
        month: "2026-01",
        user: { tokens: 100, costCny: 10 },
        org: { tokens: 115, costCny: 12 },
      });
      expect(await monthlyUsage(tx, a, new Date("2024-01-01T00:00Z"))).toMatchObject({
        user: { tokens: 0, costCny: 0 },
        org: { tokens: 0, costCny: 0 },
      });
    }));
  it("clamps overlarge persisted caps, emits one monthly notice and never gates a user", () =>
    isolated(async (tx) => {
      await saveUserSettings(tx, budget, { ...proactiveDefaults, monthlyProactiveCapCny: 1000 });
      for (let i = 0; i < 2; i++)
        expect(await admitProactiveRun(tx, { ...run, ...budget })).toEqual({
          admitted: false,
          reason: "proactive_budget_exhausted",
        });
      const { rows } = await tx.query(
        `SELECT dedupe_key,status FROM torchling_governance.a_proactive_digest_queue WHERE recipient_user_id='budget'`,
      );
      expect(rows).toEqual([{ dedupe_key: "budget:2026-01", status: "pending" }]);
      expect(await admitProactiveRun(tx, { ...run, ...budget, trigger: "user" })).toEqual({
        admitted: true,
      });
    }));
  it("keeps a separate brake receipt per task while deduplicating the user notice", () =>
    isolated(async (tx) => {
      for (const refId of ["one", "two", "one"])
        await admitProactiveRun(tx, { ...run, ...budget, refKind: "quick_work", refId });
      const { rows } = await tx.query(
        "SELECT tier,status,ref_id FROM torchling_governance.a_proactive_digest_queue WHERE recipient_user_id='budget' ORDER BY tier,ref_id",
      );
      expect(rows).toEqual([
        { tier: "L0", status: "suppressed", ref_id: "one" },
        { tier: "L0", status: "suppressed", ref_id: "two" },
        { tier: "L1", status: "pending", ref_id: null },
      ]);
    }));
  it("honors corporate and personal token ceilings independently", () =>
    isolated(async (tx) => {
      expect(await admitProactiveRun(tx, run)).toEqual({ admitted: true });
      await saveOrgPolicy(tx, a, { ...proactiveOrgDefaults, monthlyProactiveTokenCap: 115 });
      expect(await admitProactiveRun(tx, run)).toMatchObject({
        reason: "proactive_budget_exhausted",
      });
      await saveOrgPolicy(tx, a, { ...proactiveOrgDefaults, defaultUserMonthlyTokenCap: 0 });
      await saveUserSettings(tx, a, { ...proactiveDefaults, monthlyProactiveTokenCap: 300000 });
      expect(await admitProactiveRun(tx, run)).toMatchObject({
        reason: "proactive_budget_exhausted",
      });
    }));
  it("rejects shared, project, linked and registered public bots without the project ledger", () =>
    isolated(async (tx) => {
      expect(
        (
          await tx.query(
            "SELECT to_regclass('torchling_governance.a_project_public_bots') AS optional",
          )
        ).rows[0].optional,
      ).toBeNull();
      for (const [spaceId, sourceBotId] of [
        ["shared", "public"],
        ["project", "project"],
        ["home", "resource"],
        ["home", "linked"],
      ] as const) {
        expect(await admitProactiveRun(tx, { ...run, spaceId, sourceBotId })).toMatchObject({
          admitted: false,
        });
      }
    }));
  it("counts pending L1 once, ignores silence, enforces the local day and resets at midnight", () =>
    isolated(async (tx) => {
      expect(
        await gateProactiveDelivery(tx, { ...notice, dedupeKey: "zero", text: "NO_RESPONSE" }),
      ).toMatchObject({ tier: "L0" });
      for (const key of ["one", "two"])
        expect(await gateProactiveDelivery(tx, { ...notice, dedupeKey: key })).toMatchObject({
          tier: "L1",
        });
      expect(await gateProactiveDelivery(tx, { ...notice, dedupeKey: "two" })).toMatchObject({
        reason: "duplicate",
      });
      expect(await gateProactiveDelivery(tx, { ...notice, dedupeKey: "three" })).toMatchObject({
        tier: "L0",
        reason: "suppressed_daily_cap",
      });
      expect(await admitProactiveRun(tx, run)).toMatchObject({ reason: "suppressed_daily_cap" });
      expect(await admitProactiveRun(tx, { ...run, now: new Date("2026-01-12T00:00Z") })).toEqual({
        admitted: true,
      });
    }));
  it("serializes competing admissions to the last daily slot", async () => {
    const decide = (key: string) =>
      runAsSystem("concurrent gate check", () =>
        proactiveTransaction(pool, (tx) =>
          gateProactiveDelivery(tx, {
            ...notice,
            now: new Date("2028-01-07T04:00Z"),
            dedupeKey: key,
          }),
        ),
      );
    const results = await Promise.all(["a", "b", "c"].map(decide));
    expect(results.map((row) => row.tier).sort()).toEqual(["L0", "L1", "L1"]);
  });
  it("defers a team routine, forwards one urgent hop alert through its leader, and respects snooze", () =>
    isolated(async (tx) => {
      const seat = { ...notice, spaceId: "team", sourceBotId: "seat", now: night };
      expect(await admitProactiveRun(tx, { ...run, now: night })).toMatchObject({
        reason: "quiet_hours",
      });
      expect(await gateProactiveDelivery(tx, { ...seat, dedupeKey: "night" })).toMatchObject({
        tier: "L1",
        reason: "buffered_quiet_hours",
        release: new Date("2026-01-12T00:30Z"),
      });
      const persist = vi.fn(async () => {});
      for (let i = 0; i < 2; i++)
        await escalateHopExhausted(tx, { ...seat, chainId: "chain" }, persist);
      expect(persist).toHaveBeenCalledExactlyOnceWith(
        tx,
        expect.objectContaining({ exitBotId: "leader", exitSpaceId: "team" }),
      );
      const result = await gateProactiveDelivery(
        tx,
        {
          ...seat,
          source: "approval_l2",
          dedupeKey: "snooze",
          snoozedUntil: new Date(night.getTime() + 1000),
        },
        persist,
      );
      expect(result.reason).toBe("snoozed");
      expect(
        (
          await tx.query(
            `SELECT exit_bot_id,status FROM torchling_governance.a_proactive_digest_queue WHERE recipient_user_id='worker' AND status<>'suppressed' AND dedupe_key IN ('night','hop:chain','snooze') ORDER BY tier`,
          )
        ).rows,
      ).toEqual([
        { exit_bot_id: "main", status: "pending" },
        { exit_bot_id: "leader", status: "dispatched" },
      ]);
    }));
  it("merges the two queued notices once across concurrent reconcilers and rolls back a failed send", async () => {
    const actor = {
      ...notice,
      sourceBotId: "news",
      spaceId: "brief",
      userId: "digest",
      now: night,
    };
    await runAsSystem("seed briefing", () =>
      proactiveTransaction(pool, async (tx) => {
        for (const title of ["first", "second"])
          await gateProactiveDelivery(tx, { ...actor, title, dedupeKey: title });
      }),
    );
    const morning = new Date("2026-01-12T00:30Z");
    const fail = createBriefingDigestReconciler(pool, async () => {
      throw Error("write failed");
    });
    await expect(fail(morning)).rejects.toThrow("write failed");
    const cards: string[] = [];
    const sweep = createBriefingDigestReconciler(pool, async (_tx, card) => {
      cards.push(card.text);
    });
    await Promise.all([sweep(morning), sweep(morning)]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toContain("first");
    expect(cards[0]).toContain("second");
  });
  it("issues an offer once and honors the global opt-out", () =>
    isolated(async (tx) => {
      const offer = { ...a, patternHash: "e".repeat(64) };
      expect(await recordRoutineOffer(tx, offer)).toBe(true);
      expect(await recordRoutineOffer(tx, offer)).toBe(false);
      await saveUserSettings(tx, a, { ...proactiveDefaults, routineOfferEnabled: false });
      expect(await recordRoutineOffer(tx, { ...offer, patternHash: "f".repeat(64) })).toBe(false);
    }));
  it("cannot forge a dispatched L2 receipt as a tenant, even with the bypass flag alone", async () => {
    await runAsTenant(a, async () => {
      const role = await pool.query(
        "SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
      );
      expect(role.rows).toEqual([
        { current_user: "rakazo_app", rolsuper: false, rolbypassrls: false },
      ]);
      for (const flag of ["off", "on"]) {
        await expect(
          proactiveTransaction(pool, async (tx) => {
            await tx.query(
              "SELECT set_config('app.org_id','org',true),set_config('app.rls_bypass',$1,true)",
              [flag],
            );
            await tx.query(`INSERT INTO torchling_governance.a_proactive_digest_queue
     (org_id,recipient_user_id,space_id,tier,status,source_kind,dedupe_key,title,dispatched_at)
     VALUES('org','worker','home','L2','dispatched','approval_l2','fake','fake',now())`);
          }),
        ).rejects.toMatchObject({ code: "42501" });
      }
    });
  });
});
