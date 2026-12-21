import { randomUUID } from "node:crypto";
import { check, org } from "../rehearsal/clone.mjs";

export async function botFixture(ctx, space = ctx.home) {
  const id = randomUUID();
  await ctx.db.query(
    `INSERT INTO public.bots(id,name,color,"spaceId","userId","updatedAt") VALUES($1,'R13 fixture','blue',$2,$3,now())`,
    [id, space, ctx.uid],
  );
  await ctx.db.query(
    `INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES ($1,$2,$3,$4)`,
    [randomUUID(), space, ctx.uid, id],
  );
  return id;
}
export async function profile(ctx, hit, label, botId, key, deny = false) {
  const read = async () =>
    ctx.one(`SELECT name,description,"updatedAt"::text AS at FROM public.bots WHERE id=$1`, [
      botId,
    ]);
  const before = await read();
  const value = `R13-${randomUUID().slice(0, 8)}`;
  const { row } = await hit(label, "/rpc/bots/update", { botId, [key]: value }, deny ? 403 : 200);
  const after = await read();
  if (deny || row.status !== 200) {
    row.unchanged = JSON.stringify(before) === JSON.stringify(after);
  } else {
    const view = await hit(`${label}-read`, "/rpc/bots/get", { botId });
    row.persisted = after[key] === value && view.value?.[key] === value;
  }
  return row;
}
export async function scope(ctx, hit, phase) {
  const { home, leader, uid, one, db } = ctx;
  ctx.useSpace(home);
  const privateBot = await botFixture(ctx);
  const team = await one(
    `SELECT a.space_id AS space,a.leader,m.bot FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot<>a.leader JOIN public.bots b ON b.id=m.bot AND b."archivedAt" IS NULL WHERE a.org=$1 AND a.owner_id=$2 ORDER BY a.is_default DESC,a.id,m.bot LIMIT 1`,
    [org, uid],
  );
  check(team?.bot, "team fixture");
  ctx.team = team;
  ctx.privateBot = privateBot;
  for (const [label, bot, space] of [
    ["private", privateBot, home],
    ["team-leader", team.leader, team.space],
    ["team-member", team.bot, team.space],
  ]) {
    ctx.useSpace(space);
    for (const field of ["name", "description"])
      await profile(ctx, hit, `${label}-${field}`, bot, field);
  }
  ctx.useSpace(home);
  const thread = await one(
    `SELECT t.id FROM public.threads t WHERE t."botId"=$1 AND t."spaceId"=$2 AND t."userId"=$3 AND NOT EXISTS(SELECT FROM public.messages m WHERE m."threadId"=t.id)`,
    [privateBot, home, uid],
  );
  check(thread?.id, "empty synthetic thread");
  for (const step of [1587, 1590]) {
    const view = await hit(`debug-view-${step}`, "/api/v1/torchling/bot-debug", {
      action: "view",
      mode: "history",
      reason: "R13",
      thread: thread.id,
    });
    view.row.empty = view.value?.turns?.length === 0 && view.value?.rows?.length === 0;
  }
  await ctx.asMember(async ({ uid: member, space }) => {
    ctx.memberId = member;
    ctx.memberHome = space;
    const { main_bot: main } = await one(
      "SELECT main_bot FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$2 AND space=$3",
      [org, member, space],
    );
    const second = await botFixture({ ...ctx, uid: member, home: space });
    for (const [label, target] of [
      ["member-main", main],
      ["member-private", second],
    ]) {
      for (const field of ["name", "description"])
        await profile(ctx, hit, `${label}-${field}`, target, field);
    }
    for (const [label, bot] of [
      ["other-main", leader],
      ["other-private", privateBot],
      ["other-team", team.bot],
    ]) {
      for (const field of ["name", "description"])
        await profile(ctx, hit, `${label}-${field}`, bot, field, true);
    }
  });
  if (phase === "revised") {
    const company = randomUUID(),
      space = randomUUID();
    await db.query(
      `INSERT INTO public.organization(id,name,slug,"createdAt") VALUES($1,'R13',$1,now())`,
      [company],
    );
    await db.query(`INSERT INTO public.spaces(id,name,"organizationId") VALUES($1,'R13',$2)`, [
      space,
      company,
    ]);
    const foreign = await botFixture(ctx, space);
    for (const field of ["name", "description"])
      await profile(ctx, hit, `other-tenant-${field}`, foreign, field, true);
    ctx.foreign = space;
  }
}
