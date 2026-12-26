import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rlsBypassKey } from "../../database/row-security.js";
import { bindScope } from "../live/ledger.js";
import { evaluateBots } from "./eval-store.js";
import { proactiveFairnessBridge, recordHumanWaitCase } from "./proactive-fairness-bridge.js";

// Local PG15 only. Start with the disposable eval-store fixture (57),
// a minimal Wave 5 decision source and 59. No superuser test connection.
const database = process.env.TORCHLING_FAIRNESS_TEST_DB;
const s = {
  orgId: "org",
  spaceId: "space",
  userId: "owner",
  botId: "lead",
  threadId: "thread",
  channel: "native" as const,
};

describe.runIf(database)("proactive evidence into append-only evaluation cases", () => {
  const worker = new Client({ database, user: "rakazo_app" });
  const owner = new Client({ database, user: "tlowner" });
  const wait = { refKind: "decision" as const, refId: randomUUID(), sourceBotId: "lead" };
  const policy = {
    evolutionRollout: {
      orgIds: ["org"],
      mode: "org_owned_teams",
      allowedKinds: ["knowledge_patch"],
    },
  };

  beforeAll(async () => {
    if (process.env.PGHOST !== "127.0.0.1" || !database?.match(/^tl_eval_test_[a-z0-9_]+$/))
      throw Error("Expected a disposable evaluation fixture");
    await owner.connect();
    await worker.connect();
    await owner.query(
      `INSERT INTO torchling_governance.a_w5_work_decisions
      (decision_id,org_id,space_id,requester_bot_id,target_user_id,status,created_at)
      VALUES ($1,'org','space','lead','owner','open',now()-interval '26 hours')`,
      [wait.refId],
    );
  });
  afterAll(async () => {
    await worker.end();
    await owner.end();
  });
  beforeEach(async () => {
    vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
    await worker.query("BEGIN");
    await bindScope(worker, s);
  });
  afterEach(async () => {
    await worker.query("ROLLBACK");
  });
  async function receipt(
    tier: string,
    status: string,
    reason: string,
    overrides: Partial<
      Record<"org" | "space" | "bot" | "user" | "ref" | "source" | "kind" | "age", string>
    > = {},
  ) {
    await worker.query(
      "SELECT set_config('app.rls_bypass','on',true),set_config('app.rls_bypass_key',$1,true)",
      [rlsBypassKey(process.env.TORCHLING_P3_URL)],
    );
    await worker.query(
      `
      INSERT INTO torchling_governance.a_proactive_digest_queue
       (org_id,space_id,recipient_user_id,source_bot_id,exit_bot_id,source_kind,tier,status,gate_reason,
        dedupe_key,title,ref_kind,ref_id,created_at,release_after,dispatched_at)
      VALUES ($1,$2,$3,$4,'lead',$5,$6,$7,$8,$9,'notice',$10,$11,now()-$12::interval,
        CASE WHEN $7='pending' THEN now()+interval '1 hour' ELSE now()-interval '30 minutes' END,
        CASE WHEN $7='dispatched' THEN now()-interval '10 minutes' END)`,
      [
        overrides.org ?? s.orgId,
        overrides.space ?? s.spaceId,
        overrides.user ?? s.userId,
        overrides.bot ?? s.botId,
        overrides.source ?? (tier === "L2" ? "decision_l2" : "wave5_deadline"),
        tier,
        status,
        reason,
        randomUUID(),
        overrides.kind ?? "decision",
        overrides.ref ?? wait.refId,
        overrides.age ?? "1 hour",
      ],
    );
    await worker.query("SELECT set_config('app.rls_bypass_key','',true)");
    await bindScope(worker, s);
  }
  async function recorded(expected: boolean) {
    const row = await recordHumanWaitCase(worker, s, "live", policy, wait);
    expect(row.human_wait_exempt).toBe(expected);
    expect(
      (
        await worker.query(
          `SELECT human_wait_exempt,source_ref FROM torchling_governance.a_bot_eval_cases
      WHERE id=$1`,
          [row.id],
        )
      ).rows,
    ).toEqual([{ human_wait_exempt: expected, source_ref: `task:${wait.refId}` }]);
    return row;
  }
  it.each([
    ["L2", "dispatched", "immediate", "awaiting_human_decision_notified"],
    ["L1", "pending", "buffered_quiet_hours", "compliant_quiet_hours_deferral"],
    ["L1", "dispatched", "buffered_quiet_hours", "compliant_quiet_hours_deferral"],
    ["L0", "suppressed", "quiet_hours", "compliant_quiet_hours_deferral"],
    ["L0", "suppressed", "suppressed_daily_cap", "compliant_proactive_brake_cap"],
    ["L1", "suppressed", "suppressed_proactive_budget", "compliant_proactive_brake_cap"],
  ])("records %s %s %s on INSERT", async (tier, status, reason, code) => {
    await receipt(tier, status, reason);
    expect((await recorded(true)).reason).toBe(code);
  });
  it("leaves goal attainment and proactivity unscored on the evaluated case", async () => {
    await receipt("L2", "dispatched", "immediate");
    const { id } = await recorded(true);
    const run = {
      caseId: id,
      evaluatorBotId: "judge",
      runStage: "baseline_eval",
      costFen: 1,
      verdict: "pass",
      scoresJson: {
        role_fulfillment: 5,
        task_quality: 4,
        resource_efficiency: 5,
        collaboration: 4,
        goal_attainment: null,
        proactivity: null,
      },
    };
    await expect(
      evaluateBots(worker, s, "live", policy, "runs", "POST", {
        ...run,
        scoresJson: { ...run.scoresJson, proactivity: 1 },
      }),
    ).rejects.toMatchObject({ code: "WAIT_EXEMPT" });
    await expect(
      evaluateBots(worker, s, "live", policy, "runs", "POST", run),
    ).resolves.toMatchObject({ humanWaitExemptApplied: true });
  });
  it("does not excuse a missed reminder or allow a tenant to update the flag", async () => {
    const { id } = await recorded(false);
    await expect(
      worker.query(
        "UPDATE torchling_governance.a_bot_eval_cases SET human_wait_exempt=true WHERE id=$1",
        [id],
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
  it("ignores stale, unrelated, foreign, unconfirmed and ordinary receipts", async () => {
    for (const mismatch of [
      { org: "elsewhere" },
      { user: "peer" },
      { space: "home" },
      { bot: "judge" },
      { ref: randomUUID() },
      { kind: "run" },
      { age: "30 hours" },
      { source: "mail_signal" },
      { source: "vip_overdue_l2" },
    ])
      await receipt("L2", "dispatched", "immediate", mismatch);
    await receipt("L2", "pending", "immediate");
    await receipt("L2", "suppressed", "missing_exit");
    await receipt("L1", "expired", "buffered_quiet_hours");
    await receipt("L1", "dispatched", "queued_digest");
    await recorded(false);
  });
  it("accepts a matching takeover receipt only while the run awaits its user", async () => {
    const refId = randomUUID();
    await owner.query(
      `INSERT INTO public.runs(id,"spaceId","botId","userId",status,"createdAt","updatedAt")
      VALUES ($1,'space','lead','owner','waiting_takeover',
       (now() AT TIME ZONE 'UTC')-interval '30 hours',(now() AT TIME ZONE 'UTC')-interval '26 hours')`,
      [refId],
    );
    const run = { ...wait, refId, refKind: "run" as const };
    await receipt("L2", "dispatched", "immediate", {
      ref: refId,
      kind: "run",
      source: "takeover_l2",
    });
    expect((await proactiveFairnessBridge(worker, s, run)).human_wait_exempt).toBe(true);
    await owner.query("UPDATE public.runs SET status='completed' WHERE id=$1", [refId]);
    expect((await proactiveFairnessBridge(worker, s, run)).human_wait_exempt).toBe(false);
  });
  it("requires an open timed-out decision in this tenant", async () => {
    for (const [status, age] of [
      ["open", "2 hours"],
      ["answered", "26 hours"],
    ]) {
      const refId = randomUUID();
      await owner.query(
        `INSERT INTO torchling_governance.a_w5_work_decisions
        (decision_id,org_id,space_id,requester_bot_id,target_user_id,status,created_at)
        VALUES ($1,'org','space','lead','owner',$2,now()-$3::interval)`,
        [refId, status, age],
      );
      await receipt("L2", "dispatched", "immediate", { ref: refId });
      expect((await proactiveFairnessBridge(worker, s, { ...wait, refId })).human_wait_exempt).toBe(
        false,
      );
    }
  });
});
