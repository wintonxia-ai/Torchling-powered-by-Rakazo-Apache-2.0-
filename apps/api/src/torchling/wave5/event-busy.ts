import type { Context } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";
export async function directory(ctx: Context) {
  return (
    await ctx.tx.query<{ userRef: string; name: string }>(
      `SELECT u.id "userRef",u.name FROM public."user" u
 JOIN public.space_members m ON m."userId"=u.id
 WHERE m."organizationId"=$1 AND m."spaceId"=$2 AND torchling_planner.event_member($1,$2,u.id)
 ORDER BY u.name,u.id LIMIT 500`,
      [ctx.org, ctx.spaceId],
    )
  ).rows;
}
export async function eventBusy(
  ctx: Context,
  x: { userRefs: string[]; start: string; end: string },
) {
  const span = Date.parse(x.end) - Date.parse(x.start);
  check(span > 0 && span <= 31 * 86400000, 400);
  return (
    await ctx.tx.query(
      `SELECT u AS "userRef",$4::timestamptz AS "start",$5::timestamptz AS "end",
 CASE WHEN NOT torchling_planner.event_member($1,$2,u) THEN 'unknown'
 WHEN EXISTS(SELECT FROM torchling_planner.event_busy_v1 b WHERE b."userRef"=u AND b."start"<$5 AND b."end">$4) THEN 'busy'
 ELSE 'free' END status FROM unnest($3::text[]) u`,
      [ctx.org, ctx.spaceId, [...new Set(x.userRefs)], x.start, x.end],
    )
  ).rows;
}
