import { createPool, runAsSystem, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";
import { mountTorchlingProactive } from "./index.js";

const url = process.env.PROACTIVE_TEST_URL;
const origin = "https://test.invalid";
const base = "/api/torchling/proactive";
const viewer = { userId: "viewer", spaceId: "web" };

describe.runIf(url)("proactive tenant API on disposable PG15", () => {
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
  const app = new Hono();
  mountTorchlingProactive(app, pool, "api", origin, async (request) => {
    const userId = request.headers.get("test-user");
    return userId
      ? { actor: { userId, spaceId: request.headers.get("test-space") ?? viewer.spaceId } }
      : null;
  });
  function request(path: string, data?: unknown, user = "viewer", space = "web") {
    return app.request(`${base}/${path}`, {
      method: data === undefined ? "GET" : path === "routine-offer/respond" ? "POST" : "PATCH",
      headers: {
        origin,
        "content-type": "application/json",
        "test-user": user,
        "test-space": space,
      },
      body: JSON.stringify(data),
    });
  }
  it("rejects missing sessions, disabled members, foreign spaces and cross-origin writes", async () => {
    expect((await request("settings", undefined, "")).status).toBe(401);
    expect((await request("settings", undefined, "gone")).status).toBe(403);
    expect((await request("settings", undefined, "viewer", "outside")).status).toBe(403);
    expect(
      (
        await app.request(`${base}/settings`, {
          method: "PATCH",
          headers: { origin: "https://foreign.invalid", "test-user": "viewer" },
        })
      ).status,
    ).toBe(403);
  });
  it("validates patch shape, minutes and both VIP limits", async () => {
    for (const value of [
      {},
      { userId: "other" },
      { quietStartMin: 1440 },
      { monthlyProactiveTokenCap: -1 },
      { vipSenderRules: Array(51).fill("example.invalid") },
    ]) {
      expect((await request("settings", value)).status).toBe(400);
    }
    await expect(
      runAsTenant(viewer, () =>
        pool.query(
          `INSERT INTO torchling_governance.a_proactive_user_settings
    (org_id,user_id,vip_sender_rules) VALUES('api','viewer',$1::jsonb)`,
          [JSON.stringify(Array(51).fill("x"))],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
  it("permits only administrators to change defaults, clamps personal limits and preserves zero", async () => {
    expect(await (await request("org-policy")).json()).toMatchObject({
      monthlyProactiveCapCny: 100,
    });
    expect((await request("org-policy", { defaultBotDailyCap: 1 })).status).toBe(403);
    const changed = await request(
      "org-policy",
      { defaultBotDailyCap: 1, defaultUserMonthlyCapCny: 4, defaultUserMonthlyTokenCap: 300 },
      "admin",
    );
    expect(changed.status).toBe(200);
    const result = await request("settings", {
      botDailyProactiveCap: 10,
      monthlyProactiveCapCny: 50,
      monthlyProactiveTokenCap: 900,
    });
    expect(await result.json()).toMatchObject({
      botDailyProactiveCap: 1,
      monthlyProactiveCapCny: 4,
      monthlyProactiveTokenCap: 300,
    });
    const muted = await request("settings", {
      monthlyProactiveCapCny: 0,
      monthlyProactiveTokenCap: 0,
      botDailyProactiveCap: 0,
    });
    expect(await muted.json()).toMatchObject({
      monthlyProactiveCapCny: 0,
      monthlyProactiveTokenCap: 0,
      botDailyProactiveCap: 0,
    });
    expect(await (await request("settings", undefined, "other")).json()).toMatchObject({
      monthlyProactiveCapCny: 4,
    });
  });
  it("limits cross-space usage to the caller and exposes only aggregate organization spend to administrators", async () => {
    expect(await (await request("usage")).json()).toMatchObject({
      user: { costCny: 1.23, tokens: 45 },
      org: null,
    });
    expect(await (await request("usage", undefined, "admin")).json()).toMatchObject({
      org: { costCny: 3.23, tokens: 145 },
    });
    await expect(
      runAsTenant(viewer, () =>
        pool.query("SELECT * FROM torchling_governance.proactive_month_usage('api','other',now())"),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
  it("does not let members edit policy via direct SQL or call the linked-bot definer", async () => {
    await runAsTenant(viewer, async () => {
      expect(
        (
          await pool.query(
            "UPDATE torchling_governance.a_proactive_org_policies SET default_bot_daily_cap=9 WHERE org_id='api'",
          )
        ).rowCount,
      ).toBe(0);
      await expect(
        pool.query("SELECT torchling_governance.proactive_linked_bot('api','webbot')"),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });
  it("commits a decline once and denies other users access to the offer", async () => {
    const data = { botId: "webbot", patternHash: "b".repeat(64), status: "declined" };
    await runAsSystem("seed offer", () =>
      pool.query(
        `INSERT INTO torchling_governance.a_proactive_routine_offers
    (org_id,user_id,bot_id,pattern_hash) VALUES ('api','viewer','webbot',$1)`,
        [data.patternHash],
      ),
    );
    expect((await request("routine-offer/respond", data, "other")).status).toBe(404);
    expect((await request("routine-offer/respond", data)).status).toBe(200);
    expect((await request("routine-offer/respond", { ...data, status: "accepted" })).status).toBe(
      404,
    );
  });
  it("allows reading only own receipts and never editing them, even as the recipient", async () => {
    await runAsSystem("seed real receipt", () =>
      pool.query(`INSERT INTO torchling_governance.a_proactive_digest_queue
    (org_id,recipient_user_id,space_id,tier,status,source_kind,dedupe_key,title,dispatched_at)
    VALUES('api','viewer','web','L2','dispatched','approval_l2','receipt','proof',now()),
    ('outside','viewer','outside','L2','dispatched','approval_l2','receipt','other',now())`),
    );
    const read = "SELECT title FROM torchling_governance.a_proactive_digest_queue";
    await runAsTenant(viewer, async () => {
      expect((await pool.query(read)).rows).toEqual([{ title: "proof" }]);
      expect(
        (
          await pool.query(
            "UPDATE torchling_governance.a_proactive_digest_queue SET status='expired'",
          )
        ).rowCount,
      ).toBe(0);
      await expect(
        pool.query(
          "INSERT INTO torchling_governance.a_proactive_user_settings(org_id,user_id) VALUES('outside','viewer')",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        pool.query(
          "INSERT INTO torchling_governance.a_proactive_user_settings(org_id,user_id) VALUES('api','other')",
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });
    expect(
      (await runAsTenant({ ...viewer, userId: "other" }, () => pool.query(read))).rows,
    ).toEqual([]);
  });
});
