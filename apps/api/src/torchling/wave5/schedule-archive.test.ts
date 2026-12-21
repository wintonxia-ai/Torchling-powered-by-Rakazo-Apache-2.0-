import { expect, it, vi } from "vitest";
import type { Context } from "../../routes/torchling-work/model.js";
import { bindWavePool, registerWavePool } from "./pool-role.js";
import { backfillWorkSchedules, workItems } from "./schedule-projection.js";

it("omits archived tasks with or without a projection and preserves active unscheduled work", async () => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("work_orders.title")) {
      expect(sql).toContain("work_orders.showcase_archived_at IS NULL");
      return { rows: [{ id: "missing", title: "草稿", creator_id: "u" }] };
    }
    if (sql.includes("display_title"))
      return {
        rows: ["active", "old"].map((work_id) => ({
          work_id,
          creator_id: "u",
          work_status: "open",
          display_title: work_id,
          date_version: 1,
        })),
      };
    if (sql.includes("showcase_archived_at IS NOT NULL")) return { rows: [{ id: "old" }] };
    if (sql.includes("FROM unnest")) return { rows: [{ id: "active" }, { id: "old" }] };
    return { rows: [] };
  });
  const ctx = { tx: { query }, org: "o", spaceId: "s", userId: "u" } as unknown as Context;
  const pool = {};
  registerWavePool(pool, "seal", "tl_w5_base");
  await bindWavePool(pool, ctx.tx);
  const { layers } = await workItems(ctx, { viewerTz: "UTC" }, "UTC");
  expect(layers.unscheduled.map((item) => "workId" in item && item.workId)).toEqual([
    "missing",
    "active",
  ]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("showcase_archived_at IS NOT NULL"), [
    "o",
    "s",
    ["active", "old"],
  ]);
  expect(await backfillWorkSchedules(ctx)).toEqual({ ok: true, processed: 0 });
  expect(query).toHaveBeenLastCalledWith(
    expect.stringContaining("w.showcase_archived_at IS NULL"),
    ["o", "s", "u"],
  );
});
