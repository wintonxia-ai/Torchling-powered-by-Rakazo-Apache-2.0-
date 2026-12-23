import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool } from "../database/client.js";
import {
  reserveEnterpriseSpend,
  updateEnterpriseSpend,
  withEnterpriseLedger,
} from "./enterprise-reservations.js";
import { nativeTokenUsage, referenceTokenRate, usdMicrosToCny } from "./enterprise-spend.js";

it("prices vision once, separating cache from input and including reasoning in output", () => {
  const rate = {
    provider: "dashscope",
    sku: "vision",
    source: "enterprise",
    version: "v1",
    input: 0.4,
    output: 2.4,
    cacheRead: 0.1,
    cacheWrite: 1,
  };
  expect(
    nativeTokenUsage(
      rate,
      {
        inputTokens: 1000000,
        outputTokens: 500000,
        reasoningTokens: 300000,
        cacheReadTokens: 100000,
        cacheWriteTokens: 10000,
        totalTokens: 1610000,
        costUsd: 999,
      },
      "vision",
    ),
  ).toMatchObject({
    currency: "cny",
    costUsd: null,
    pricingSnapshot: { costCny: 1.62, kind: "vision", estimated: false },
  });
  expect(usdMicrosToCny(320000)).toBe(2176000);
});

// Run against an isolated PG15 installation with the online supplement applied.
describe.runIf(process.env.VERIFY_DATABASE && process.env.DATABASE_URL)(
  "enterprise monthly spending",
  () => {
    const org = randomUUID();
    let pool: ReturnType<typeof createPool>;
    const query = (sql: string, args: unknown[] = [org]) =>
      withEnterpriseLedger((db) => db.query(sql, args), pool);
    const spend = (id: string, cost?: number) =>
      reserveEnterpriseSpend({ callId: id, kind: "video", maxMicrosCny: cost }, pool);
    beforeEach(() => {
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    });
    beforeAll(async () => {
      pool = createPool(process.env.DATABASE_URL!, { poolMax: 8 });
      await query(
        "INSERT INTO torchling_governance.org_monthly_budgets(org_id,month_cap_cny) VALUES ($1,4.8)",
      );
    });
    afterAll(async () => {
      vi.unstubAllEnvs();
      await pool.end();
    });
    async function customer() {
      const id = randomUUID();
      await query(
        "INSERT INTO public.organization(id,name,slug,\"createdAt\") VALUES ($1,'test',$1,now())",
        [id],
      );
      await query(
        "INSERT INTO public.\"user\"(id,name,email,\"updatedAt\") VALUES ($1,'test',$1||'@example.test',now())",
        [id],
      );
      await query("INSERT INTO public.spaces(id,\"organizationId\",name) VALUES ($1,$1,'test')", [
        id,
      ]);
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", id);
      return id;
    }
    const charge = (
      kind: "chat" | "vision" | "image" | "video",
      maxMicrosCny?: number,
      probe = false,
    ) => reserveEnterpriseSpend({ callId: randomUUID(), kind, maxMicrosCny, probe }, pool);
    const budget = (id: string, cap: number) =>
      query(
        "INSERT INTO torchling_governance.org_monthly_budgets(org_id,month_cap_cny) VALUES ($1,$2) ON CONFLICT(org_id) DO UPDATE SET month_cap_cny=EXCLUDED.month_cap_cny",
        [id, cap],
      );
    it("keeps chat and vision online before funding, then shares both limits and freezes at explicit zero", async () => {
      const id = await customer();
      await expect(charge("chat")).resolves.toBeUndefined();
      await expect(charge("vision")).resolves.toBeUndefined();
      await expect(charge("chat", 1, true)).resolves.toBeUndefined();
      for (const kind of ["image", "video"] as const)
        await expect(charge(kind, 1)).rejects.toThrow("预算");
      await query(
        "INSERT INTO torchling_governance.enterprise_model_budgets(org,monthly_budget_cny,updated_by) VALUES ($1,50,$1)",
        [id],
      );
      const chat = await charge("chat", 20000000);
      await updateEnterpriseSpend(chat!, "settled", 20000000, pool);
      expect(await charge("image", 10000000)).toBeDefined();
      expect(await charge("video", 20000000)).toBeDefined();
      for (const kind of ["chat", "vision", "image", "video"] as const)
        await expect(charge(kind, 1)).rejects.toThrow("预算");
      await budget(id, 100);
      await expect(charge("chat", 1)).rejects.toThrow("预算");
      await query(
        "UPDATE torchling_governance.enterprise_model_budgets SET monthly_budget_cny=120 WHERE org=$1",
        [id],
      );
      await expect(charge("chat", 50000001)).rejects.toThrow("预算");
      await budget(id, 0);
      for (const kind of ["chat", "vision", "image", "video"] as const)
        await expect(charge(kind, 0)).rejects.toThrow("预算为零");
      await budget(id, 100);
      await query(
        "UPDATE torchling_governance.enterprise_model_budgets SET monthly_budget_cny=0 WHERE org=$1",
        [id],
      );
      for (const kind of ["chat", "vision", "image", "video"] as const)
        await expect(charge(kind, 1)).rejects.toThrow("预算为零");
    });
    it("excludes pre-cutover MiMo usage and empty placeholders but refuses unpriced live tokens", async () => {
      const id = await customer();
      const watermark = async () =>
        (
          await query(
            "SELECT enforcement_started_at::text AS at FROM torchling_governance.spend_enforcement",
            [],
          )
        ).rows[0]?.at;
      const started = await watermark();
      expect(started).toBeTruthy();
      const usage = (model: string, tokens: number | null, old = false) =>
        query(
          `
        INSERT INTO public.usage_records(id,"spaceId","userId",provider,model,billing,"inputTokens","outputTokens","createdAt")
        SELECT $2,$1,$1,'xiaomi',$3,'organization',$4::int,CASE WHEN $4::int IS NULL THEN NULL ELSE 0 END,
        (CASE WHEN $5 THEN enforcement_started_at - interval '1 millisecond' ELSE clock_timestamp() END) AT TIME ZONE 'UTC'
        FROM torchling_governance.spend_enforcement`,
          [id, randomUUID(), model, tokens, old],
        );
      await usage("mimo-v2.6-pro", 1000000, true);
      await usage("placeholder", null, true);
      await usage("placeholder", null);
      await budget(id, 100000);
      const first = await charge("chat", 100000000000);
      expect(first).toBeDefined();
      await updateEnterpriseSpend(first!, "released", undefined, pool);
      await budget(id, 10);
      expect(await watermark()).toBe(started);
      await usage("unpriced-real-tokens", 1);
      await expect(charge("chat", 1)).rejects.toThrow("未定价");
    });
    it("serializes independent clients and never releases an uncertain dispatch", async () => {
      const tries = await Promise.allSettled(
        Array.from({ length: 8 }, (_, i) => spend("task" + i, 2400000)),
      );
      const accepted = tries.flatMap((x) => (x.status === "fulfilled" && x.value ? [x.value] : []));
      if (!accepted.length && tries[0]?.status === "rejected") throw tries[0].reason;
      expect(accepted).toHaveLength(2);
      const [a, b] = accepted;
      await updateEnterpriseSpend(a!, "reconciling", undefined, pool);
      await expect(spend("over", 1)).rejects.toThrow("预算");
      await updateEnterpriseSpend(b!, "settled", 1200000, pool);
      await updateEnterpriseSpend(b!, "settled", 1200000, pool);
      await expect(updateEnterpriseSpend(b!, "released", undefined, pool)).rejects.toThrow("冲突");
      await expect(spend(a!.callId, 1)).rejects.toThrow();
      const hold = await spend("releasable", 1200000);
      await updateEnterpriseSpend(hold!, "released", undefined, pool);
      await expect(spend("unknown")).rejects.toThrow("上限");
      const { rows } = await query(
        "SELECT state,billing_month=to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai','YYYY-MM') AS current FROM torchling_governance.org_spend_reservations WHERE org_id=$1 ORDER BY state",
      );
      expect(rows.map((x) => x.state)).toEqual(["reconciling", "released", "settled"]);
      expect(rows.every((x) => x.current)).toBe(true);
    });
    it("settles late delivery in its original month", async () => {
      await query(
        "INSERT INTO torchling_governance.org_spend_reservations(org_id,call_id,billing_month,estimated_cny,state,kind) VALUES ($1,'old','2000-01',100,'reconciling','video')",
      );
      await updateEnterpriseSpend(
        { org, callId: "old", month: "2000-01" },
        "settled",
        99900000,
        pool,
      );
      expect((await spend("current", 1))?.month).not.toBe("2000-01");
    });
    it("caps a root task across simultaneous screenshot and action requests", async () => {
      await query(
        "INSERT INTO torchling_governance.cloud_gui_task_usage(org_id,root_task_id) VALUES ($1,'root')",
      );
      const results = await Promise.all(
        Array.from({ length: 36 }, () =>
          query(
            `UPDATE torchling_governance.cloud_gui_task_usage SET screenshots_used=screenshots_used+1,actions_used=actions_used+2 WHERE org_id=$1 AND root_task_id='root' AND screenshots_used<max_screenshots AND actions_used+2<=max_actions`,
          ),
        ),
      );
      expect(results.filter((r) => r.rowCount === 1)).toHaveLength(30);
      expect(
        (await query("SELECT * FROM torchling_governance.cloud_gui_task_usage WHERE org_id=$1"))
          .rows[0],
      ).toMatchObject({ screenshots_used: 30, actions_used: 60 });
    });
  },
);

it("selects native Beijing vision rates only for an official origin in the verified interval", () => {
  const at = new Date("2026-12-23T00:00:00Z");
  expect(
    referenceTokenRate("openai-compatible", "doubao-seed-evolving", "volcengine-ark", at),
  ).toMatchObject({ input: 3, output: 15, cacheRead: 0.15 });
  expect(referenceTokenRate("openai-compatible", "qwen4-35b-a3b", "dashscope", at)).toMatchObject({
    input: 0.4,
    output: 2.4,
  });
  expect(referenceTokenRate("openai-compatible", "qwen4-35b-a3b", undefined, at)).toBeUndefined();
  expect(
    referenceTokenRate(
      "openai-compatible",
      "qwen4-35b-a3b",
      "dashscope",
      new Date("2026-12-31T16:00:00Z"),
    ),
  ).toBeUndefined();
});
