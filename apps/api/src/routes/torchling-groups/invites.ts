import type { Context, Group, Invite, Participant } from "./model.js";
import { botMemberLimit, check, manager, requireManagementOpen } from "./model.js";
import type { InviteRow } from "./reads.js";
import { botCount, canInviteBot, invitation } from "./reads.js";
import { bots, bump, lockGroup, member, person } from "./store.js";

export async function invite(ctx: Context, g: Group, input: Invite) {
  const inviter = await member(ctx, g);
  requireManagementOpen(g);
  if (input.kind === "human") return inviteHuman(ctx, g, inviter, input.targetId);
  return inviteBot(ctx, g, inviter, input.targetId);
}

async function inviteHuman(ctx: Context, g: Group, inviter: Participant, targetId: string) {
  check(manager(inviter.role), 403);
  const target = await person(ctx, targetId);
  check(target, 404);
  const { tx, org, spaceId, userId, key } = ctx;
  check(target.id !== userId && target.member_key !== key);
  await tx.query(
    `UPDATE torchling_governance.group_invites SET
       state=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'withdrawn' END,
       decided_at=clock_timestamp(),decided_by=$4
     WHERE group_id=$1 AND kind='human' AND target_id=$2 AND state='pending'
       AND (expires_at<=clock_timestamp() OR target_key<>$3 OR NOT
         torchling_governance.group_invite_valid(group_id,inviter_period,target_id,created_at))`,
    [g.group_id, target.id, target.member_key, userId],
  );
  const {
    rows: [row],
  } = await tx.query<InviteRow>(
    `INSERT INTO torchling_governance.group_invites
       (org,space_id,group_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
     SELECT $1,$2,$3,$4,$5,$6,'human',$7,$8,$9,'pending'
     WHERE NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants
       WHERE group_id=$3 AND kind='human' AND subject_id=$7 AND left_at IS NULL)
     RETURNING *`,
    [
      org,
      spaceId,
      g.group_id,
      inviter.participant_id,
      userId,
      ctx.me.name,
      target.id,
      target.member_key,
      target.name,
    ],
  );
  check(row);
  return invitation(row, g.name);
}

// Bots never leave a pending token that a human could accept on their behalf.
async function inviteBot(ctx: Context, g: Group, inviter: Participant, targetId: string) {
  const bot = (await bots(ctx, g)).find((b) => b.id === targetId);
  check(bot, 404);
  check(!bot.participant_id);
  check(canInviteBot(bot), 403);
  check((await botCount(ctx, g)) < botMemberLimit(ctx));
  const { tx, org, spaceId, userId } = ctx;
  const {
    rows: [row],
  } = await tx.query<InviteRow>(
    `INSERT INTO torchling_governance.group_invites
        (org,space_id,group_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_name,share_id,state,decided_at,decided_by)
     SELECT $1,$2,$3,$4,$5,$6,'bot',b.id,b.name,b.share_id,'accepted',clock_timestamp(),$5
     FROM torchling_governance.group_bots($1,$2,$3) b
     WHERE b.id=$7 AND b.bot_kind=$8 AND b.share_id IS NOT DISTINCT FROM $9::uuid
       AND b.participant_id IS NULL
       AND (b.can_invite OR ($10::boolean AND b.bot_kind='project'
          AND torchling_governance.group_management_open($1,$2,$3) AND b.share_id IS NULL))
     RETURNING *`,
    [
      org,
      spaceId,
      g.group_id,
      inviter.participant_id,
      userId,
      ctx.me.name,
      bot.id,
      bot.bot_kind,
      bot.share_id,
      ctx.projectSpace === true && g.management_frozen === false,
    ],
  );
  check(row);
  await tx.query(
    `INSERT INTO torchling_governance.group_participants
       (org,space_id,group_id,kind,subject_id,display_name,bot_kind,share_id,invite_id,visible_from)
     VALUES ($1,$2,$3,'bot',$4,$5,$6,$7,$8,$9)`,
    [
      org,
      spaceId,
      g.group_id,
      bot.id,
      row.target_name,
      bot.bot_kind,
      bot.share_id,
      row.invite_id,
      g.next_seq,
    ],
  );
  await bump(ctx, g);
  return invitation(row, g.name);
}

type Decision = "accept" | "decline" | "withdraw";

export async function decide(ctx: Context, id: string, action: Decision) {
  const { tx, org, spaceId, userId, key } = ctx;
  // Resolve only the caller's own invitation, then acquire the conversation lock
  // before taking any invitation row lock. Re-read every field under that lock.
  const {
    rows: [link],
  } = await tx.query<{ group_id: string }>(
    `SELECT group_id FROM torchling_governance.group_invites
     WHERE org=$1 AND space_id=$2 AND invite_id=$3 AND kind='human'
       AND ((target_id=$4 AND target_key=$5) OR inviter_id=$4)`,
    [org, spaceId, id, userId, key],
  );
  check(link, 404);
  const g = await lockGroup(ctx, link.group_id, true);
  check(!g.dissolved_at, 403);
  const {
    rows: [row],
  } = await tx.query<InviteRow>(
    `SELECT * FROM torchling_governance.group_invites
     WHERE group_id=$1 AND invite_id=$2 AND kind='human'
       AND (state<>'pending' OR (
         torchling_governance.group_management_open(org,space_id,group_id)
         AND torchling_governance.group_invite_valid(group_id,inviter_period,target_id,created_at)))
     FOR UPDATE`,
    [g.group_id, id],
  );
  check(row && row.kind === "human" && row.group_id === g.group_id, 404);
  if (action === "withdraw") {
    check(row.inviter_id === userId, 404);
    const current = await member(ctx, g);
    check(current.participant_id === row.inviter_period && manager(current.role), 403);
  } else {
    check(row.target_id === userId && row.target_key === key, 404);
    if (action === "accept") requireManagementOpen(g);
    if (action === "accept" && row.state === "accepted") {
      const replay = await tx.query(
        `SELECT 1 FROM torchling_governance.group_participants
         WHERE group_id=$1 AND invite_id=$2 AND kind='human' AND subject_id=$3
           AND member_key=$4 AND left_at IS NULL AND revoked_at IS NULL
           AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE`,
        [g.group_id, id, userId, key],
      );
      check(replay.rowCount, 404);
      return invitation(row, g.name);
    }
  }
  check(row.state === "pending");
  if (action === "accept") {
    const inviter = await person(ctx, row.inviter_id);
    check(inviter, 403);
    const {
      rows: [p],
    } = await tx.query<Participant>(
      `SELECT participant_id,subject_id,role,kind,member_key FROM torchling_governance.group_participants
       WHERE group_id=$1 AND participant_id=$2 AND subject_id=$3 AND member_key=$4
         AND kind='human' AND left_at IS NULL AND revoked_at IS NULL
         AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE`,
      [g.group_id, row.inviter_period, row.inviter_id, inviter.member_key],
    );
    check(p && manager(p.role), 403);
  }
  const state = { withdraw: "withdrawn", accept: "accepted", decline: "declined" }[action];
  const {
    rows: [result],
  } = await tx.query<InviteRow>(
    `UPDATE torchling_governance.group_invites SET state=$3,decided_at=clock_timestamp(),decided_by=$4
     WHERE group_id=$1 AND invite_id=$2 AND state='pending' AND expires_at>clock_timestamp()
       AND torchling_governance.group_management_open(org,space_id,group_id)
       AND torchling_governance.group_invite_valid(group_id,inviter_period,target_id,created_at) RETURNING *`,
    [g.group_id, id, state, userId],
  );
  check(result);
  if (action === "accept") {
    await tx.query(
      `INSERT INTO torchling_governance.group_participants
        (org,space_id,group_id,kind,subject_id,member_key,display_name,invite_id,visible_from)
       VALUES ($1,$2,$3,'human',$4,$5,$6,$7,$8)`,
      [org, spaceId, g.group_id, userId, key, ctx.me.name, id, g.next_seq],
    );
    await bump(ctx, g);
  }
  return invitation(result, g.name);
}
