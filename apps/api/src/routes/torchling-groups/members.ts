import { fenceSource } from "@rakazo/db/doc-engine";
import { configured } from "../torchling-documents/acl-and-tickets.js";
import type { Context, Group, Participant } from "./model.js";
import { check, GroupError, manager, ok, requireManagementOpen } from "./model.js";
import { bots, bump, member, person } from "./store.js";

export async function fenceGroup(ctx: Context, g: Group, user: string) {
  if (!configured(ctx.org) && !process.env.DOC_ENGINE_DATABASE_URL) return;
  await fenceSource(
    ctx.tx,
    ctx.org,
    [
      ["group", g.group_id],
      ["user_all", user],
    ],
    ctx.userId,
    "group_changed",
  );
}

async function cancelIssued(ctx: Context, g: Group, period: string) {
  await ctx.tx.query(
    `UPDATE torchling_governance.group_invites SET state='withdrawn',decided_at=clock_timestamp(),decided_by=$3
     WHERE group_id=$1 AND inviter_period=$2 AND state='pending'`,
    [g.group_id, period, ctx.userId],
  );
}

async function close(ctx: Context, g: Group, target: Participant, reason: "leave" | "remove") {
  check(!g.dissolved_at, 403);
  const period = target.participant_id;
  const result = await ctx.tx.query(
    `UPDATE torchling_governance.group_participants t
     SET left_at=clock_timestamp(),end_actor_id=$3,end_kind=$4,last_visible_seq=$5
     WHERE group_id=$1 AND participant_id=$2 AND left_at IS NULL AND revoked_at IS NULL
       AND ($4='leave' OR torchling_governance.group_management_open(t.org,t.space_id,t.group_id))
       AND EXISTS (SELECT FROM torchling_governance.group_participants a
         WHERE a.group_id=t.group_id AND a.kind='human' AND a.subject_id=$3
           AND a.left_at IS NULL AND a.revoked_at IS NULL
           AND torchling_governance.project_group_period_valid(a.org,a.space_id,a.subject_id,a.joined_at) IS TRUE)`,
    [g.group_id, period, ctx.userId, reason, g.next_seq - 1],
  );
  check(result.rowCount);
  await cancelIssued(ctx, g, period);
  await fenceGroup(ctx, g, target.subject_id);
  await bump(ctx, g);
  return ok;
}

export async function leave(ctx: Context, g: Group) {
  const me = await member(ctx, g);
  check(me.role !== "owner", 403);
  return close(ctx, g, me, "leave");
}

export async function manage(
  ctx: Context,
  g: Group,
  period: string,
  action: "remove" | "revoke" | "member" | "admin",
) {
  const me = await member(ctx, g);
  check(manager(me.role) && me.participant_id !== period, 403);
  requireManagementOpen(g);
  if (action === "revoke") {
    check(me.role === "owner", 403);
    const subject = (
      await ctx.tx.query<{ subject_id: string }>(
        "SELECT subject_id FROM torchling_governance.group_participants WHERE org=$1 AND group_id=$2 AND participant_id=$3",
        [ctx.org, g.group_id, period],
      )
    ).rows[0];
    check(subject, 404);
    const {
      rows: [result],
    } = await ctx.tx.query<{ changed: boolean }>(
      "SELECT torchling_governance.group_revoke_member($1,$2,$3,$4) AS changed",
      [ctx.org, ctx.spaceId, g.group_id, period],
    );
    check(result?.changed, 404);
    await fenceGroup(ctx, g, subject.subject_id);
    return ok;
  }
  const {
    rows: [target],
  } = await ctx.tx.query<Participant>(
    `SELECT participant_id,subject_id,member_key,role,kind FROM torchling_governance.group_participants
     WHERE group_id=$1 AND participant_id=$2 AND left_at IS NULL AND revoked_at IS NULL
       AND (kind='bot' OR torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE)
       AND (share_id IS NULL OR torchling_governance.group_share_valid(group_id,share_id))`,
    [g.group_id, period],
  );
  check(target, 404);
  check(target.role !== "owner" && (me.role === "owner" || target.role === "member"), 403);
  if (action === "remove") return close(ctx, g, target, "remove");
  check(me.role === "owner" && target.kind === "human", 403);
  check((await person(ctx, target.subject_id))?.member_key === target.member_key, 404);
  check(target.role !== action);
  const {
    rows: [result],
  } = await ctx.tx.query<{ changed: boolean }>(
    "SELECT torchling_governance.group_set_admin($1,$2,$3,$4,$5) AS changed",
    [ctx.org, ctx.spaceId, g.group_id, period, action === "admin"],
  );
  check(result?.changed);
  if (action === "member") await fenceGroup(ctx, g, target.subject_id);
  return ok;
}

export async function share(ctx: Context, g: Group, id: string) {
  await member(ctx, g);
  requireManagementOpen(g);
  const bot = (await bots(ctx, g)).find((b) => b.id === id);
  const denied = () => {
    const error = new GroupError(403);
    error.message = "仅个人对外身份 Bot 可加入多人协作群，普通私人 Bot 仅限工作台内部使用";
    return error;
  };
  if (!bot?.own_private || bot.bot_kind !== "private") throw denied();
  check(!bot.share_id);
  const {
    rows: [row],
  } = await ctx.tx
    .query<{ share_id: string }>(
      `INSERT INTO torchling_governance.group_bot_shares
       (org,space_id,group_id,owner_id,owner_key,bot_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING share_id`,
      [ctx.org, ctx.spaceId, g.group_id, ctx.userId, ctx.key, id],
    )
    .catch((error: unknown) => {
      // The share trigger rechecks the identity under lock after the candidate read.
      if ((error as { code?: string } | null)?.code === "42501") throw denied();
      throw error;
    });
  check(row);
  await bump(ctx, g);
  return { groupId: g.group_id, botId: id, shareId: row.share_id };
}

export async function unshare(ctx: Context, g: Group, id: string) {
  // The owner may have left. This operation never returns a roster or a group name.
  const result = await ctx.tx.query(
    `UPDATE torchling_governance.group_bot_shares SET revoked_at=clock_timestamp()
     WHERE group_id=$1 AND share_id=$2 AND owner_id=$3 AND owner_key=$4 AND revoked_at IS NULL
       AND torchling_governance.group_share_valid(group_id,share_id)`,
    [g.group_id, id, ctx.userId, ctx.key],
  );
  check(result.rowCount, 404);
  await ctx.tx.query(
    `UPDATE torchling_governance.group_participants SET left_at=clock_timestamp(),
       end_actor_id=$3,end_kind='share_revoked',last_visible_seq=$4
     WHERE group_id=$1 AND share_id=$2 AND kind='bot' AND left_at IS NULL`,
    [g.group_id, id, ctx.userId, g.next_seq - 1],
  );
  await fenceGroup(ctx, g, ctx.userId);
  await bump(ctx, g);
  return ok;
}
