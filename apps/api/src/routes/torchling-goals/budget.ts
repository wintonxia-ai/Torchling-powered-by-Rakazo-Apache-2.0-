import { z } from "zod";
import type { Context } from "../torchling-work/model.js";
import { check, parse } from "../torchling-work/model.js";

const command = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    cents: z.number().int().min(0).max(999999999),
    revision: z.number().int().nonnegative(),
  })
  .strict();
const table = "torchling_governance.ai_space_budgets";

export async function spaceBudget(ctx: Context, body?: unknown) {
  const { tx, org, spaceId, userId } = ctx;
  const keys = [org, spaceId, userId];
  const {
    rows: [space],
  } = await tx.query<{ month: string }>(
    `SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM') AS month
     FROM torchling_governance.visible_workspaces($1,$3) WHERE id=$2 AND kind='ai-organization'`,
    keys,
  );
  check(space, 403);
  await tx.query("SELECT set_config('app.org_id',$1,true)", [org]);
  const month = `${space.month}-01`;
  if (body !== undefined) {
    const input = parse(command, body);
    check(input.month === space.month);
    const saved = await tx.query(
      input.revision === 0
        ? `INSERT INTO ${table} (org,space_id,owner_id,month,cents)
          VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`
        : `UPDATE ${table} SET cents=$5,revision=revision+1
          WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND month=$4 AND revision=$6`,
      [...keys, month, input.cents, ...(input.revision ? [input.revision] : [])],
    );
    check(saved.rowCount === 1);
  }
  const {
    rows: [result],
  } = await tx.query<{
    cents: number | null;
    revision: number;
    spent: number;
    unknown: number;
    calls: number;
    runs: { run: string; state: string; reserved: string; day: string }[];
  }>(
    `SELECT b.cents,coalesce(b.revision,0) AS revision,u.spent,u.unknown,u.calls,
    (SELECT coalesce(json_agg(x),'[]') FROM (SELECT right(run_id,8) AS run,state,bounds->>'costMicros' AS reserved,day_key AS day FROM torchling_governance.a_cost_hold WHERE org=$1 AND space_id=$2 AND actor=$3 AND action='inference' AND month_key=to_char($4::date,'YYYY-MM') ORDER BY day_key DESC,run_id DESC LIMIT 20) x) AS runs
    FROM (SELECT coalesce(sum("costUsd"),0)::float8 AS spent,
      count(*) FILTER (WHERE "costUsd" IS NULL)::int AS unknown, count(*)::int AS calls
      FROM public.usage_records WHERE "spaceId"=$2 AND "createdAt">=$4::date
       AND "createdAt"<$4::date+interval '1 month') u
    LEFT JOIN ${table} b ON b.org=$1 AND b.space_id=$2 AND b.owner_id=$3 AND b.month=$4::date`,
    [...keys, month],
  );
  return { spaceId, month: space.month, ...result };
}
