import type { Pool, PrismaClient } from "@rakazo/db";
import { contentEncryptionOf, runAsTenant } from "@rakazo/db";
import { z } from "zod";
import { content } from "../torchling-work/storage.js";
import { exchanges } from "./exchanges.js";
import type { Target } from "./index.js";
import { audit, cognition } from "./runtime.js";
import type { mutation } from "./topics.js";
import { management, serviceContext, topics } from "./topics.js";
import { workLinks } from "./work-links.js";

export const lensInput = z.strictObject({
  service: z.literal("1").optional(),
  project: z.string().min(1).max(160).optional(),
  bot: z.string().min(1).max(160),
  assignment: z.string().min(1).max(160).optional(),
  thread: z.string().min(1).max(160).optional(),
  filter: z.enum(["all", "running", "mine", "blocked", "done", "review"]).default("all"),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});
export type Lens = {
  bot: string;
  resource: string;
  business: string;
  title: string;
  owned: boolean;
  thread_id: string | null;
  last_turn: string | null;
  history_size: number;
};
type Params = z.infer<typeof lensInput>;
export type Subject = { userId: string; spaceId: string; botId: string; org: string };
type Order = {
  id: string;
  title: string;
  state: string;
  bot: string;
  name: string;
  bucket: string;
  mine: boolean;
  blocked: boolean;
  total: number;
};
const groups = `WITH visible AS MATERIALIZED (
 SELECT id,title,state,lead_bot_id AS bot,lead_bot_name AS name,updated_at,
  creator_id=$3 AS owner,reviewer_id=$3 AS reviewer,
  CASE WHEN state='pending_review' THEN EXISTS(
   SELECT FROM torchling_governance.work_review_ledger($1,$2,id) e WHERE e.active AND e.delivery_id=current_delivery_id)
  ELSE false END AS blocked
 FROM torchling_governance.work_orders
 WHERE org=$1 AND space_id=$2 AND (creator_id=$3 OR reviewer_id=$3)
 AND showcase_archived_at IS NULL
), classified AS (
 SELECT *,CASE WHEN state='returned' THEN 'blocked' WHEN state='approved' THEN 'done'
 WHEN state='pending_review' THEN 'review' ELSE 'running' END AS bucket,
 (state='pending_review' AND reviewer AND NOT blocked OR state='returned' AND owner) AS mine
 FROM visible
)`;
async function board(
  pool: Pool,
  prisma: PrismaClient,
  scope: Subject,
  input: Params,
  lens: Lens,
  targets: Target[],
) {
  const { userId, org } = scope;
  const spaceId = lens.business;
  const keys = [org, spaceId, userId];
  const access = async () =>
    (await pool.query("SELECT id FROM torchling_governance.work_people($1,$2,$3)", keys))
      .rowCount === 1;
  const title = lens.title + " · 任务";
  if (!(await access())) return { spaceId, title, available: false };
  const {
    rows: [counts],
  } = await pool.query(
    `${groups} SELECT count(*)::int AS total,
 count(*) FILTER(WHERE bucket='running')::int AS running,count(*) FILTER(WHERE mine)::int AS mine,
 count(*) FILTER(WHERE bucket='blocked')::int AS blocked,count(*) FILTER(WHERE bucket='done')::int AS done,
 count(*) FILTER(WHERE bucket='review')::int AS review FROM classified`,
    keys,
  );
  const { rows } = await pool.query<Order>(
    `${groups} SELECT *,count(*) OVER()::int AS total FROM classified
 WHERE $4='all' OR bucket=$4 OR ($4='mine' AND mine)
 ORDER BY mine DESC, updated_at DESC, id LIMIT 12 OFFSET $5`,
    [...keys, input.filter, input.offset],
  );
  const ids = [...new Set(rows.map((r) => r.bot))];
  const bots = await prisma.bot.findMany({
    where: { id: { in: ids }, spaceId, archivedAt: null },
    select: { id: true, name: true, color: true, avatarSet: true },
  });
  const codec = { org, spaceId, ring: contentEncryptionOf(prisma)?.ring };
  const orders = await Promise.all(
    rows.map(async (r) => {
      const b = bots.find((b) => b.id === r.bot);
      const known = targets.find((t) => t.bot === r.bot && t.space === lens.resource);
      return {
        id: r.id,
        title: await content(codec, "work_orders", r.id).open("title", r.title),
        state: r.state,
        mine: r.mine,
        blocked: r.blocked,
        botId: r.bot,
        name: b?.name ?? known?.name ?? r.name,
        color: b?.color ?? known?.color,
        avatarSet: b?.avatarSet ?? known?.avatar_set,
      };
    }),
  );
  if (!(await access())) return { spaceId, title, available: false };
  return { title, spaceId, available: true, counts, orders, total: rows[0]?.total ?? 0 };
}
async function anchors(pool: Pool, prisma: PrismaClient, scope: Subject, spaceId: string) {
  const { org, userId, botId } = scope;
  const keys = [org, spaceId, userId, botId];
  const codec = { org, spaceId, ring: contentEncryptionOf(prisma)?.ring };
  const permitted = await pool.query(
    "SELECT id FROM torchling_governance.work_people($1,$2,$3)",
    keys.slice(0, 3),
  );
  if (!permitted.rowCount) return { goals: [], tasks: [], nodes: [] };
  async function titles(table: "goals" | "work_orders", sql: string) {
    const { rows } = await pool.query<{ id: string; title: string }>(sql, keys);
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        title: await content(codec, table, r.id).open("title", r.title),
      })),
    );
  }
  const goals = await titles(
    "goals",
    `SELECT id,title FROM torchling_governance.goals
 WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND bot_id=$4 AND status='active' ORDER BY updated_at DESC LIMIT 4`,
  );
  const tasks = await titles(
    "work_orders",
    `SELECT id,title FROM torchling_governance.work_orders WHERE org=$1
 AND showcase_archived_at IS NULL
 AND space_id=$2 AND (creator_id=$3 OR reviewer_id=$3) AND lead_bot_id=$4 AND state<>'approved' ORDER BY updated_at DESC LIMIT 4`,
  );
  const nodes = await pool.query<{ label: string; state: string }>(
    `SELECT coalesce(n->>'name',n->>'title',n->>'label','工作流节点') AS label,r.state
 FROM torchling_governance.workflow_instances i JOIN torchling_governance.workflow_node_runs r ON r.instance=i.id
 JOIN torchling_governance.workflow_releases d USING(org,owner_id,draft_id,revision)
 JOIN LATERAL jsonb_array_elements(d.definition->'nodes') n ON n->>'id'=r.node::text
 WHERE i.org=$1 AND i.space_id=$2 AND i.owner_id=$3 AND i.state IN ('running','paused','failed')
 AND (i.coordinator=$4 OR n->>'botId'=$4) AND r.state IN ('running','waiting','failed') ORDER BY r.updated_at DESC LIMIT 5`,
    keys,
  );
  return { goals, tasks, nodes: nodes.rows, links: await workLinks(prisma, { ...scope, spaceId }) };
}

export async function inspect(
  pool: Pool,
  prisma: PrismaClient,
  org: string,
  userId: string,
  sid: string,
  targets: Target[],
  input: Params,
  section: string,
  change?: z.infer<typeof mutation>,
) {
  if (input.service)
    return section === "context" && !input.assignment && !input.thread
      ? serviceContext(pool, prisma, org, userId, sid, input.bot, input.project, change)
      : null;
  const assignment = input.assignment ?? null;
  const selected = targets.find((t) => t.bot === input.bot && t.assignment === assignment);
  if (!selected) return null;
  const gate = () =>
    selected.mode === "supervision" ? management(pool, org, sid, input.bot) : true;
  if (section === "context" && !(await gate())) return null;
  const resolve = async () => {
    const result = (
      await pool.query<Lens>("SELECT * FROM torchling_governance.workbench_lens($1,$2,$3,$4)", [
        org,
        sid,
        input.bot,
        assignment,
      ])
    ).rows[0];
    if (!result || result.resource !== selected.space) return null;
    if (!input.thread || input.thread === result.thread_id) return result;
    if (assignment || !result.owned || !result.thread_id) return null;
    const id = input.thread;
    const topic = await runAsTenant({ userId, spaceId: result.resource }, () =>
      prisma.thread.findFirst({
        where: {
          id,
          botId: input.bot,
          spaceId: result.resource,
          userId,
          isHome: false,
          groupId: null,
          helperBotId: null,
          externalConversationId: null,
          ...(change ? { archivedAt: null } : {}),
        },
        select: { id: true },
      }),
    );
    return topic ? { ...result, thread_id: topic.id } : null;
  };
  const lens = await resolve();
  if (!lens) return null;
  const scope = { org, userId, spaceId: lens.resource, botId: input.bot };
  const business = { userId, spaceId: lens.business };
  const load = async () => {
    if (section === "tasks")
      return runAsTenant(business, () => board(pool, prisma, scope, input, lens, targets));
    if (section === "peers") {
      const peers = targets.filter(
        (t) =>
          t.bot &&
          t.space === lens.resource &&
          t.team === selected.team &&
          t.mode === selected.mode,
      );
      return { items: lens.owned ? await exchanges(prisma, scope, peers, selected) : [] };
    }
    const cards = await topics(
      pool,
      prisma,
      scope,
      sid,
      assignment ? "supervision" : "thread",
      assignment ?? lens.thread_id,
      change,
    );
    if (change || !cards) return cards;
    const profile = await cognition(prisma, scope, lens.owned, selected.mode === "supervision", {
      pool,
      threadId: lens.thread_id,
    });
    const attention = await runAsTenant(business, () =>
      anchors(pool, prisma, scope, lens.business),
    );
    return {
      ...profile,
      ...attention,
      ...cards,
      label: selected.label,
      audit: await audit(prisma, scope, lens, profile),
    };
  };
  const data = await runAsTenant({ userId, spaceId: lens.resource }, load);
  if (!data || (section === "context" && !(await gate()))) return null;
  const fresh = await resolve();
  if (
    !fresh ||
    fresh.owned !== lens.owned ||
    fresh.thread_id !== lens.thread_id ||
    fresh.resource !== lens.resource ||
    fresh.business !== lens.business
  )
    return null;
  return {
    uid: userId,
    botId: input.bot,
    assignmentId: assignment,
    resource: lens.resource,
    spaceId: lens.business,
    data,
  };
}
