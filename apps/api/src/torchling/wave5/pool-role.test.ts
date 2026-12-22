import { randomBytes, randomUUID } from "node:crypto";
import type { ContentKeyRing, Pool, PrismaClient } from "@rakazo/db";
import { createPool, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authorizeReadOnly } from "../../routes/torchling-work/access.js";
import { mountTorchlingWork } from "../../routes/torchling-work/index.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { decideSeals, disclose, sealDraft } from "./collab-blind-seal.js";
import { confirmReplan, previewReplan, recoverReplan } from "./cross-domain-replan.js";
import type { VerifyArtifact } from "./goal-evidence-complete.js";
import {
  completeGoal,
  readiness,
  submitEvidence,
  verifyEvidenceDecision,
  withdrawEvidence,
} from "./goal-evidence-complete.js";
import {
  bindWavePool,
  registerWavePool,
  requireSealPool,
  restoreWaveBase,
  workTransaction,
} from "./pool-role.js";
import { dispatchReminder } from "./reminder-scheduler.js";
import { commitMoves, previewMove } from "./reschedule-preview.js";
import { mountWave5P1 } from "./routes-p1.js";
import { mountWave5P2 } from "./routes-p2.js";
import { backfillWorkSchedules, workItems } from "./schedule-projection.js";

it("rejects unknown, conflicting and unbound pool identities", async () => {
  const pool = {};
  expect(() => registerWavePool(pool, "seal", "postgres")).toThrow();
  registerWavePool(pool, "application", "rakazo_app");
  expect(() => requireSealPool(pool)).toThrow();
  expect(() => registerWavePool(pool, "seal", "rakazo_app")).toThrow();
  const tx = { query: vi.fn() };
  await expect(restoreWaveBase(tx)).rejects.toThrow();
  await expect(bindWavePool({}, tx)).rejects.toThrow();
  expect(tx.query).not.toHaveBeenCalled();
});
it("discards a client on rollback failure and detaches its role", async () => {
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql === "ROLLBACK") throw new Error("offline");
    }),
    release: vi.fn(),
  };
  const pool = { connect: async () => client } as unknown as Pool;
  registerWavePool(pool, "seal", "tl_w5_base");
  await expect(
    workTransaction(pool, async () => {
      throw Error("fault");
    }),
  ).rejects.toThrow(AggregateError);
  expect(client.release).toHaveBeenCalledWith(true);
  await expect(restoreWaveBase(client as unknown as Context["tx"])).rejects.toThrow();
});
it.each([
  ["work", true],
  ["work-cards?hostKind=native_group&threadId=t&messageId=m", true],
  ["work-cards?hostKind=managed_group&threadId=tlt_g&messageId=tlm_m", false],
  ["work-overview", false],
  ["work/10000000-0000-4000-8000-000000000001", false],
] as const)("selects the snapshot before authorization for %s", async (route, strict) => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "test_org");
  const web = new Hono();
  const query = vi.fn(async (_sql: string) => ({ rows: [] }));
  const client = { query, release: vi.fn() };
  const pool = { connect: async () => client } as unknown as Pool;
  const actor = {
    userId: "user",
    spaceId: "space",
    email: "user@example.invalid",
    isDeploymentOwner: false,
  };
  try {
    mountTorchlingWork(web, pool, "https://example.invalid", {} as PrismaClient, async () => ({
      actor,
    }));
    mountWave5P1(web);
    const response = await web.request("/api/torchling/" + route);
    expect(response.status).toBe(403);
    const calls = query.mock.calls.map(([sql]) => sql);
    expect(calls.slice(0, 4)).toEqual([
      "BEGIN",
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ" + (strict ? ", READ ONLY" : ""),
      "SET LOCAL lock_timeout = '4s'",
      "SET LOCAL ROLE rakazo_app",
    ]);
    expect(calls.at(-1)).toBe("ROLLBACK");
    expect(client.release).toHaveBeenCalledWith(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("keeps legacy seal registration explicit", async () => {
  const pool = {},
    tx = { query: vi.fn() };
  registerWavePool(pool, "seal", "rakazo_app");
  requireSealPool(pool);
  await bindWavePool(pool, tx);
  await restoreWaveBase(tx);
  expect(tx.query).toHaveBeenLastCalledWith("SET LOCAL ROLE rakazo_app");
});

// Opt in only with the disposable P4 schema and synthetic fixtures. No owner
// connection or ordinary application URL is accepted from the environment.
const port = Number(process.env.P4_TEST_PORT);
const mode = process.env.P4_TEST_MODE;
const shadow = mode === "shadow";
const legacy = mode === "legacy";
const login = shadow ? "tlp4_shadow" : "tl_w5_seal_session";
const base = legacy ? "rakazo_app" : "tl_w5_base";
const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const scope = { org: "w5_org", spaceId: "w5_s", userId: "alice" };
const session = `SELECT session_user,current_user,pg_backend_pid() pid,
 current_setting('app.user_id',true) actor,current_setting('app.org_id',true) org,
 current_setting('app.space_id',true) space,current_setting('app.rls_bypass',true) bypass,
 current_setting('TimeZone') zone`;
const key = randomBytes(32);
const dataKey = { spaceId: scope.spaceId, version: 1, key: randomBytes(32), id: randomUUID() };
const ring = {
  encryptWrites: true,
  current: async () => dataKey,
  byId: async () => dataKey,
} as unknown as ContentKeyRing;
const booking = (n: number) =>
  ({
    objectType: "task",
    objectId: id(n),
    baseDateVersion: 1,
    fieldKind: "due_date",
    after: { dueLocalDate: "2027-01-05", dueSpaceTz: "UTC" },
  }) as const;
const artifact: VerifyArtifact = async ({ tx, spaceId, userId }, x) =>
  (
    await tx.query(
      'SELECT 1 FROM public.artifacts WHERE "spaceId"=$1 AND "userId"=$2 AND id=$3 AND version::text=$4 AND hash=$5',
      [spaceId, userId, x.artifactRef, x.artifactVersion, x.contentDigest],
    )
  ).rowCount === 1;

function trace(event: string, data: string) {
  process.stdout.write(`${event} ${data}\n`);
}
function connect(name: string) {
  const password = process.env.P4_TEST_PASSWORD;
  if (!password || !Number.isInteger(port) || port < 60000 || port > 65535)
    throw Error("Expected a disposable P4 database");
  const pool = createPool(
    `postgresql://${name}:${encodeURIComponent(password)}@127.0.0.1:${port}/test_w5_p4`,
    { poolMax: 1, applicationName: "w5-isolation-test" },
  );
  if (process.env.P4_TEST_TRACE === "1")
    pool.on("connect", (client) => {
      const query = client.query.bind(client);
      let last: Record<string, unknown> = {};
      client.query = new Proxy(client.query, {
        apply(target, self, args) {
          if (typeof args[0] !== "string" || typeof args.at(-1) === "function")
            return Reflect.apply(target, self, args);
          const sql = args[0].replace(/\s+/g, " ").trim();
          return (async () => {
            try {
              const result = await Reflect.apply(target, self, args);
              const info = (await query(session)).rows[0];
              last = info;
              trace("P4_SQL", JSON.stringify({ pool: name, sql, rows: result.rowCount, ...info }));
              return result;
            } catch (error) {
              trace(
                "P4_SQL",
                JSON.stringify({
                  pool: name,
                  ...last,
                  sql,
                  code: error instanceof Error && "code" in error ? error.code : "error",
                }),
              );
              throw error;
            }
          })();
        },
      });
    });
  return pool;
}

if (port)
  describe("isolated PG15 Wave 5 login", () => {
    let pool: Pool, app: Pool, delivery: Pool;
    const run = <T>(fn: (ctx: Context) => Promise<T>, who = scope, source = pool) =>
      runAsTenant(who, () =>
        workTransaction(source, async (tx) => {
          const ctx = await authorizeReadOnly(tx, who, ring);
          const state = (await tx.query(session)).rows[0];
          expect(state).toMatchObject({
            session_user: source === pool ? login : "rakazo_app",
            current_user: source === pool ? base : "rakazo_app",
            actor: who.userId,
            org: who.org,
            space: who.spaceId,
            bypass: "off",
            zone: "UTC",
          });
          const value = await fn(ctx);
          expect((await tx.query(session)).rows[0].current_user).toBe(state.current_user);
          return value;
        }),
      );
    beforeAll(async () => {
      expect(["legacy", "shadow", "overlap", "cutover"]).toContain(mode);
      pool = connect(login);
      app = connect("rakazo_app");
      delivery = connect("tlp4_delivery");
      registerWavePool(pool, "seal", base);
      registerWavePool(app, "application", "rakazo_app");
      const {
        rows: [meta],
      } = await pool.query(
        "SELECT session_user, current_setting('server_version_num')::int/10000 version, current_setting('cluster_name') name,pg_has_role(session_user,'rakazo_app','MEMBER') member,pg_has_role(session_user,'rakazo_app','USAGE') usage",
      );
      expect(meta).toMatchObject({
        session_user: login,
        version: 15,
        name: expect.stringMatching(/^tlp4_[a-z0-9]+$/),
        member: legacy || mode === "overlap",
        usage: false,
      });
      trace("P4_LOGIN", JSON.stringify(meta));
    });
    afterAll(async () => {
      await Promise.all([pool.end(), app.end(), delivery.end()]);
    });
    it("separates the application, delivery and dedicated logins", async () => {
      if (shadow || mode === "cutover") {
        const client = await pool.connect();
        try {
          await expect(client.query("SET ROLE rakazo_app")).rejects.toMatchObject({
            code: "42501",
          });
          expect((await client.query(session)).rows[0].current_user).toBe(login);
        } finally {
          client.release();
        }
      }
      await expect(pool.query("SET ROLE rakazo_tl_outbox_worker")).rejects.toMatchObject({
        code: "42501",
      });
      for (const p of [app, delivery]) {
        await expect(p.query("SET ROLE tl_w5_base")).rejects.toMatchObject({ code: "42501" });
        await expect(p.query("SET ROLE rakazo_w5_schedule")).rejects.toMatchObject({
          code: "42501",
        });
      }
      await expect(app.query("SET ROLE rakazo_tl_outbox_worker")).rejects.toMatchObject({
        code: "42501",
      });
      await expect(delivery.query("SET ROLE rakazo_app")).rejects.toMatchObject({ code: "42501" });
      await workTransaction(delivery, async (tx) => {
        await tx.query("SET LOCAL ROLE rakazo_tl_outbox_worker");
        expect((await tx.query(session)).rows[0].current_user).toBe("rakazo_tl_outbox_worker");
      });
    });
    it("filters foreign rows and rejects protected writes", async () => {
      await run(async ({ tx }) => {
        expect(
          (
            await tx.query(
              "SELECT work_id FROM torchling_governance.a_w5_work_schedules WHERE work_id=$1",
              [id(4)],
            )
          ).rowCount,
        ).toBe(0);
        if (!legacy)
          expect(
            (await tx.query("SELECT org FROM torchling_governance.workspace_requests")).rowCount,
          ).toBe(1);
        await tx.query("SELECT set_config('app.org_id','absent',true)");
        if (!legacy)
          expect(
            (await tx.query("SELECT org FROM torchling_governance.workspace_requests")).rowCount,
          ).toBe(0);
        expect(
          (await tx.query("SELECT work_id FROM torchling_governance.a_w5_work_schedules")).rowCount,
        ).toBe(0);
      });
      if (!legacy)
        for (const sql of [
          "UPDATE torchling_governance.a_w5_collab_seal_status SET unseal_decision_id=NULL",
          "UPDATE torchling_governance.a_w5_work_schedules SET date_version=99",
          "UPDATE torchling_governance.goals SET status='achieved'",
          "UPDATE torchling_governance.work_orders SET updated_at=now()",
          "UPDATE torchling_governance.a_w5_work_extensions SET updated_at=now()",
          "SELECT sealed_body FROM torchling_governance.a_w5_collab_sealed_bodies",
        ])
          await expect(run(({ tx }) => tx.query(sql))).rejects.toMatchObject({ code: "42501" });
    });
    it("rolls back a partial decision and reuses the same connection without tenant or role carryover", async () => {
      const prior = (await pool.query(session)).rows[0];
      await expect(
        run(async (ctx) => {
          await decideSeals(ctx, id(1), "disp", "exposure_detected", "v1", {
            bot: "exposed",
            channel: "test",
          });
          await ctx.tx.query("SET LOCAL ROLE rakazo_w5_schedule");
          throw Error("injected");
        }),
      ).rejects.toThrow("injected");
      const clean = async () => {
        const row = (await pool.query(session)).rows[0];
        expect(row).toMatchObject({
          pid: prior.pid,
          current_user: login,
          session_user: login,
          bypass: "off",
        });
        expect([row.actor, row.org, row.space].some(Boolean)).toBe(false);
      };
      await clean();
      await run(async ({ tx }) => {
        expect(
          (
            await tx.query(
              "SELECT decision_kind FROM torchling_governance.a_w5_collab_seal_decisions",
            )
          ).rowCount,
        ).toBe(0);
        expect(
          (
            await tx.query(
              "SELECT lock_state,body_digest FROM torchling_governance.a_w5_collab_seal_status WHERE member_bot_id='exposed'",
            )
          ).rows[0],
        ).toEqual({ lock_state: "pending", body_digest: null });
      });
      await clean();
    });
    it("seals through the application then resolves pending exposure, locked exposure, unseal and public review", async () => {
      for (const bot of ["red", "blue", "late"])
        await run((ctx) => sealDraft(ctx, id(1), "disp", bot, bot, bot, "v1"), scope, app);
      for (const bot of ["exposed", "late"])
        expect(
          (
            await run((ctx) =>
              decideSeals(ctx, id(1), "disp", "exposure_detected", "v1", { bot, channel: "test" }),
            )
          ).decisionKind,
        ).toBe("exposure_detected");
      const decision = await run((ctx) => decideSeals(ctx, id(1), "disp", "unseal", "v1"));
      expect(decision.unsealedCount).toBe(2);
      expect(await run((ctx) => disclose(ctx, id(1)), scope, app)).toEqual([
        { slotKey: "blue", body: "blue" },
        { slotKey: "red", body: "red" },
      ]);
      await run((ctx) => decideSeals(ctx, id(2), "disp", "switch_public_review", "v1"));
      await run(async ({ tx }) => {
        expect(
          (
            await tx.query(
              "SELECT state FROM torchling_governance.a_w5_collab_rounds WHERE work_id=$1",
              [id(2)],
            )
          ).rows[0].state,
        ).toBe("halted_no_solution");
        expect(
          (
            await tx.query(
              "SELECT lock_state FROM torchling_governance.a_w5_collab_seal_status WHERE lock_state='disqualified_exposed'",
            )
          ).rowCount,
        ).toBe(2);
      });
    });
    it("projects scheduled and missing work then backfills once", async () => {
      const items = await run((ctx) => workItems(ctx, { viewerTz: "UTC" }, "UTC"));
      expect(items.layers.unscheduled).toContainEqual(expect.objectContaining({ workId: id(3) }));
      expect(items.layers.taskDue).toHaveLength(2);
      expect((await run(backfillWorkSchedules)).processed).toBe(1);
      expect((await run(backfillWorkSchedules)).processed).toBe(0);
    });
    it("previews rescheduling without changing persisted dates", async () => {
      const value = await run((ctx) => previewMove(ctx, booking(1), key));
      expect(value.dbWrites).toBe(0);
      expect(value.impacts).toHaveLength(1);
    });
    it("chooses the pool by registered route before validation of request fields", async () => {
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", scope.org);
      vi.stubEnv("TORCHLING_W5_5B_ENABLED", "true");
      const web = new Hono(),
        origin = "https://test.invalid";
      const actor = { ...scope, email: "test@example.invalid", isDeploymentOwner: false };
      mountTorchlingWork(
        web,
        app,
        origin,
        {} as PrismaClient,
        async () => ({ actor }),
        undefined,
        undefined,
        undefined,
        pool,
      );
      mountWave5P1(web);
      mountWave5P2(web, { pool, signingKey: key });
      const hits: string[] = [];
      const application = () => {
        hits.push("application");
      };
      const seal = () => {
        hits.push("seal");
      };
      app.on("acquire", application);
      pool.on("acquire", seal);
      try {
        const get = await web.request("/api/torchling/schedule/work-items?viewerTz=UTC");
        expect(get.status).toBe(200);
        expect(hits.splice(0)).toEqual(["seal"]);
        for (const [path, expected] of [
          ["/work-intents", "application"],
          [`/work/${id(1)}/cross-delegations`, "application"],
          [`/work/${id(1)}/collab/unseal`, "seal"],
          ["/reschedules/preview", "seal"],
        ] as const) {
          const result = await web.request(`/api/torchling${path}`, {
            method: "POST",
            headers: {
              origin,
              "content-type": "application/json",
              "x-rakazo-space-id": scope.spaceId,
            },
            body: JSON.stringify({ role: "rakazo_app" }),
          });
          expect(result.status).toBe(400);
          expect(hits.splice(0)).toEqual([expected]);
        }
      } finally {
        app.off("acquire", application);
        pool.off("acquire", seal);
      }
    });
    it("locks an owner milestone and records the authorized reschedule", async () => {
      const move = await run((ctx) =>
        previewMove(
          ctx,
          {
            objectType: "milestone",
            objectId: id(8),
            baseDateVersion: 1,
            fieldKind: "milestone_date",
            after: { plannedLocalDate: "2027-01-06", spaceTz: "UTC" },
          },
          key,
        ),
      );
      const done = await run((ctx) =>
        commitMoves(
          ctx,
          {
            batchRequestId: randomUUID(),
            items: [{ itemSeq: 1, previewToken: move.previewToken, choice: "move_no_risk" }],
          },
          key,
        ),
      );
      expect(done.committedItems).toHaveLength(1);
    });
    it("checks artifact ownership, withdraws, verifies a delivered proof and completes under the holder grant", async () => {
      const bob = { ...scope, userId: "bob" };
      const e = {
        criterionId: id(6),
        criteriaVersion: 1,
        artifactRef: "asset",
        artifactVersion: "1",
        contentDigest: "b".repeat(64),
      };
      expect(await run((ctx) => artifact(ctx, e), bob)).toBe(false);
      expect(await run((ctx) => artifact(ctx, e))).toBe(true);
      const saved = await run((ctx) => submitEvidence(ctx, id(5), e, undefined, artifact, "one"));
      await run((ctx) =>
        withdrawEvidence(
          ctx,
          id(5),
          saved.evidenceId,
          { evidenceVersion: 1, reason: "replace" },
          "two",
        ),
      );
      const data = {
        ...e,
        artifactRef: "ref",
        artifactVersion: "2",
        contentDigest: "a".repeat(64),
        sourceCwfDeliveryId: id(7),
      };
      const proof = await run((ctx) =>
        submitEvidence(ctx, id(5), data, undefined, artifact, "three"),
      );
      expect(
        await run((ctx) => submitEvidence(ctx, id(5), data, undefined, artifact, "three")),
      ).toEqual(proof);
      expect((await run((ctx) => readiness(ctx, id(5), artifact))).ready).toBe(false);
      await run(
        (ctx) =>
          verifyEvidenceDecision(
            ctx,
            id(5),
            {
              requestId: randomUUID(),
              evidenceId: proof.evidenceId,
              evidenceVersion: proof.evidenceVersion,
              decision: "passed",
              reason: "verified",
            },
            artifact,
          ),
        bob,
      );
      const status = await run((ctx) => readiness(ctx, id(5), artifact), bob);
      expect(status.ready).toBe(true);
      const req = { requestId: randomUUID(), ...status.manifest };
      expect((await run((ctx) => completeGoal(ctx, id(5), req, artifact), bob)).goalRevision).toBe(
        5,
      );
      expect((await run((ctx) => completeGoal(ctx, id(5), req, artifact), bob)).replayed).toBe(
        true,
      );
    });
    it("rebinds a revoked reminder and dispatches only once", async () => {
      const send = vi.fn(async () => "synthetic-receipt");
      const channel = { lookup: async () => null, send };
      const rid = await run(
        async ({ tx }) =>
          (
            await tx.query(
              "SELECT id FROM torchling_governance.a_w5_reminder_schedules WHERE id=md5('new')::uuid",
            )
          ).rows[0].id,
      );
      expect(await run((ctx) => dispatchReminder(ctx, rid, channel))).toMatchObject({
        state: "sent",
      });
      expect(await run((ctx) => dispatchReminder(ctx, rid, channel, true))).toMatchObject({
        state: "sent",
        replayed: true,
      });
      expect(send).toHaveBeenCalledExactlyOnceWith("prior-channel-key", "alice", {
        objectType: "task",
        objectId: id(2),
      });
    });
    it("confirms two spaces then resumes a partially committed replan without duplicating receipts", async () => {
      const plan = await run((ctx) =>
        previewReplan(
          ctx,
          {
            targets: [
              { spaceId: "w5_s", move: booking(3), choice: "move_no_risk" },
              { spaceId: "w5_b", move: booking(4), choice: "move_no_risk" },
            ],
          },
          key,
        ),
      );
      for (const n of [3, 4]) {
        const result = await run(
          (ctx) =>
            confirmReplan(
              ctx,
              { planToken: plan.planToken, requestId: randomUUID(), objectId: id(n) },
              key,
            ),
          { ...scope, spaceId: n === 3 ? "w5_s" : "w5_b" },
        );
        expect(result.confirmations.length).toBe(n - 2);
      }
      const pin = { planId: plan.planId, planVersion: 1 };
      const ctx = await run(async (ctx) => ctx);
      const partial = await recoverReplan(pool, ctx, { ...pin, stepNo: 1 }, key);
      expect(partial.state).toBe("partially_committed_pending_recovery");
      expect(partial.steps[0]?.receiptId).toBeTruthy();
      const done = await recoverReplan(pool, ctx, pin, key);
      expect(done.state).toBe("committed");
      expect(done.steps.map((s) => s.state)).toEqual(["committed", "committed"]);
      expect((await recoverReplan(pool, ctx, pin, key)).steps).toEqual(done.steps);
    });
  });
