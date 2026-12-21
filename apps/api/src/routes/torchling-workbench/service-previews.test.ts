import type { Pool } from "@rakazo/db";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { servicePreviews } from "./service-previews.js";

it("does not widen an unrelated tenant or take a user supplied storage space", async () => {
  const query = vi.fn();
  const pool = { query } as unknown as Pool;
  const result = await runAsTenant({ userId: "乙", spaceId: "home" }, () =>
    servicePreviews(pool, "org", "home", "甲", "session"),
  );
  expect(result).toBeNull();
  expect(query).not.toHaveBeenCalled();
});
it("groups catalog hits by storage space and keeps the same session and member on every read", async () => {
  const caller = { userId: "甲", spaceId: "研发" };
  const scopes: unknown[] = [];
  const query = vi.fn(async (sql: string, args: string[]) => {
    scopes.push(currentDbContext());
    if (sql.includes("SELECT DISTINCT c.space"))
      return { rows: [{ space: "storage" }, { space: "storage" }] };
    expect(sql).toContain("dm.member_id=$3");
    expect(sql).toContain("ss.id=$4");
    expect(sql).toContain("ORDER BY seq DESC LIMIT 1");
    expect(sql).toContain("b.id=dm.bot");
    expect(sql).not.toMatch(/public\.messages|workbench_turns|gov_review_scope/);
    expect(args).toEqual(["org", "研发", "甲", "session"]);
    return { rows: [] };
  });
  const result = await runAsTenant(caller, () =>
    servicePreviews({ query } as unknown as Pool, "org", "研发", "甲", "session"),
  );
  expect(scopes).toMatchObject([caller, caller, { ...caller, spaceId: "storage" }]);
  expect(result).toEqual({ uid: "甲", spaceId: "研发", items: [] });
});
