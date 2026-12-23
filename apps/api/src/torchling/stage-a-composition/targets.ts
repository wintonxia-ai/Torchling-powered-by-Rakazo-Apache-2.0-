import type { Pool } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";

type Space = { id: string; kind: string };
type Thread = { id: string; bot: string; space: string; service: boolean; run: string | null };

// Only the signed-in user's active workspace directory can supply a tenant pin.
// Never use the caller's lookup string as a space or widen the connection's RLS.
export async function visible(pool: Pool, org: string, userId: string) {
  return (
    await pool.query<Space>(
      `select v.id,v.kind from torchling_governance.visible_workspaces($1,$2) v
     join public."user" u on u.id=$2 and u."deactivatedAt" is null
     where v.kind <> 'shared' or v.manager order by v.id`,
      [org, userId],
    )
  ).rows;
}

export async function modeSpace(
  pool: Pool,
  org: string,
  userId: string,
  current: string,
  botId: string,
) {
  const spaces = await runAsTenant({ spaceId: current, userId }, () => visible(pool, org, userId));
  const home = spaces.some((s) => s.id === current && s.kind === "private");
  for (const { id: spaceId, kind } of spaces) {
    if (spaceId !== current && !(home && kind === "ai-organization")) continue;
    const bot = await runAsTenant({ spaceId, userId }, () =>
      pool.query(
        'select 1 from public.bots where id=$1 and "spaceId"=$2 and ("userId"=$3 or $4::boolean) and "archivedAt" is null',
        [botId, spaceId, userId, kind === "project"],
      ),
    );
    if (bot.rowCount === 1) return spaceId;
  }
  return null;
}

const native = `from public.threads t join public.bots b
 on b.id=t."botId" and b."userId"=t."userId" and b."spaceId"=t."spaceId"
 where t."spaceId"=$1 and t."userId"=$2 and b."archivedAt" is null
 and t."groupId" is null and t."externalConversationId" is null`;

export async function owned(
  pool: Pool,
  org: string,
  userId: string,
  spaces: Space[],
  lookup: string,
) {
  const rows: Thread[] = [];
  for (const { id: spaceId } of spaces) {
    // A persisted assistant message links to exactly one run by primary key.
    // A user message, a different Bot or a stale run is never a substitute.
    const found = await runAsTenant({ spaceId, userId }, () =>
      pool.query<Thread>(
        `select t.id,b.id as bot,t."spaceId" as space,false as service,r.id as run
       from public.runs r join public.threads t on t.id=r."threadId" and t."spaceId"=r."spaceId"
         and t."userId"=r."userId" and t."botId"=r."botId"
       join public.bots b on b.id=r."botId" and b."spaceId"=r."spaceId" and b."userId"=r."userId"
       where r."spaceId"=$1 and r."userId"=$2 and b."archivedAt" is null
         and t."groupId" is null and t."externalConversationId" is null
         and r.id in ($3,(select m."runId" from public.messages m where m.id=$3 and m.role='bot'))
         and (r.id=$3 or exists(select from public.messages m where m.id=$3 and m."runId"=r.id
           and m.role='bot' and m."threadId"=t.id and (m."botId" is null or m."botId"=b.id)))`,
        [spaceId, userId, lookup],
      ),
    );
    rows.push(...found.rows);
  }
  if (rows.length) return rows.length === 1 ? rows : [];
  // Historical trace reply IDs and service conversations need not be public runs.
  // These may match only the exact recorded turn/reply pair under its full RLS scope.
  for (const { id: spaceId } of spaces) {
    const legacy = await runAsTenant({ spaceId, userId }, () =>
      pool.query<Thread>(
        `select t.id,b.id as bot,t."spaceId" as space,false as service,null as run ${native}`,
        [spaceId, userId],
      ),
    );
    rows.push(...legacy.rows);
  }
  const services = await pool.query<Thread>(
    `select d.id::text,d.bot,p.space,true as service,null as run
     from torchling_governance.bot_dm d join torchling_governance.public_chat_state p
     on p.bot=d.bot and p.org=d.org and p.reason is null where d.member_id=$1 and d.org=$2`,
    [userId, org],
  );
  return rows.concat(services.rows);
}

export async function stillOwned(
  pool: Pool,
  userId: string,
  spaceId: string,
  threadId: string,
  botId: string,
) {
  const result = await runAsTenant({ spaceId, userId }, () =>
    pool.query(`select 1 ${native} and t.id=$3 and b.id=$4`, [spaceId, userId, threadId, botId]),
  );
  return result.rowCount === 1;
}
