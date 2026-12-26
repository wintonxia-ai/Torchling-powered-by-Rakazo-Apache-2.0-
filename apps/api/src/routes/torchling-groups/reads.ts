import type { Bot, Context, Group, Person, Role } from "./model.js";
import { botMemberLimit, botMentionLimit, check, manager, ref } from "./model.js";
import { bots, member } from "./store.js";

type Summary = Group & {
  role: Role | null;
  participant_id?: string;
  read_seq: number | null;
  pinned: boolean | null;
  muted: boolean | null;
  unread: number;
};

function summary(row: Summary) {
  const active = row.role !== null && !row.dissolved_at;
  return {
    groupId: row.group_id,
    threadId: row.thread_id,
    name: row.name,
    ...(row.role === null
      ? {}
      : {
          version: Number(row.lifecycle_version ?? 1),
          myPeriod: row.participant_id,
          dissolved: !!row.dissolved_at,
        }),
    active,
    role: row.role,
    cursor: active ? { readSeq: row.read_seq, pinned: row.pinned, muted: row.muted } : null,
    unread: active ? row.unread : 0,
  };
}

// Ordering never uses unfiltered activity, including messages sent after departure.
async function summaries(ctx: Context, locked: string[]) {
  const { rows } = await ctx.tx.query<Summary>(
    `SELECT c.group_id,c.thread_id,c.name,c.lifecycle_version,c.dissolved_at,p.participant_id,
       CASE WHEN p.role='admin' AND NOT torchling_governance.group_management_open(c.org,c.space_id,c.group_id)
         THEN 'member' ELSE p.role END AS role,p.read_seq,p.pinned,p.muted,
       CASE WHEN p.participant_id IS NULL THEN 0 ELSE
         (SELECT count(*)::int FROM torchling_governance.group_readable_messages m
          WHERE m.group_id=c.group_id AND m.seq>p.read_seq AND m.seq>=p.visible_from AND m.author_id<>$3)
       END AS unread
     FROM torchling_governance.group_conversations c
     LEFT JOIN torchling_governance.group_participants p ON p.group_id=c.group_id AND p.kind='human'
       AND p.subject_id=$3 AND p.member_key=$4 AND p.left_at IS NULL AND p.revoked_at IS NULL
       AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
     WHERE c.org=$1 AND c.space_id=$2 AND c.group_id=ANY($5::text[])
       ${ctx.aiOrganization ? "AND c.next_seq > 0" : ""}
       AND (p.participant_id IS NOT NULL OR EXISTS (
         SELECT 1 FROM torchling_governance.group_readable_messages m WHERE m.group_id=c.group_id))
     ORDER BY coalesce(p.pinned,false) DESC,c.created_at DESC,c.group_id`,
    [ctx.org, ctx.spaceId, ctx.userId, ctx.key, locked],
  );
  return rows.map(summary);
}

export type InviteRow = {
  invite_id: string;
  group_id: string;
  kind: "human" | "bot";
  target_id: string;
  target_name: string;
  target_key: string | null;
  inviter_id: string;
  inviter_name: string;
  inviter_period: string;
  expires_at: Date;
  state: "pending" | "accepted" | "declined" | "withdrawn" | "expired";
};
export function invitation(row: InviteRow, groupName: string) {
  return {
    inviteId: row.invite_id,
    groupId: row.group_id,
    groupName,
    kind: row.kind,
    target: { id: row.target_id, name: row.target_name },
    inviter: { id: row.inviter_id, name: row.inviter_name },
    expiresAt: row.expires_at.toISOString(),
    state: row.state,
  };
}

async function pending(ctx: Context, locked: string[], inbox: boolean) {
  const { rows } = await ctx.tx.query<InviteRow & { group_name: string }>(
    `WITH people AS MATERIALIZED (SELECT id,member_key FROM torchling_governance.group_people($1,$2,NULL))
     SELECT i.*,c.name AS group_name FROM torchling_governance.group_invites i
     JOIN torchling_governance.group_conversations c ON c.group_id=i.group_id
     JOIN torchling_governance.group_participants p ON p.participant_id=i.inviter_period
       AND p.group_id=i.group_id AND p.subject_id=i.inviter_id AND p.kind='human'
       AND p.role IN ('owner','admin') AND p.left_at IS NULL AND p.revoked_at IS NULL
     JOIN people a ON a.id=i.inviter_id AND a.member_key=p.member_key
     JOIN people b ON b.id=i.target_id AND b.member_key=i.target_key
     WHERE i.org=$1 AND i.space_id=$2 AND i.kind='human' AND i.state='pending'
       AND torchling_governance.group_management_open(c.org,c.space_id,c.group_id)
       AND torchling_governance.group_invite_valid(i.group_id,i.inviter_period,i.target_id,i.created_at)
       AND i.expires_at>clock_timestamp()
       AND i.group_id=ANY($4::text[]) AND (NOT $5::boolean OR i.target_id=$3)
     ORDER BY i.created_at,i.invite_id`,
    [ctx.org, ctx.spaceId, ctx.userId, locked, inbox],
  );
  return rows.map((row) => invitation(row, row.group_name));
}

export async function list(ctx: Context) {
  // A renewal writes both the authority deadline and period closures. Never
  // combine the renewed deadline with a pre-closure snapshot of memberships.
  // Lock only possible inbox / history groups, in the same order as expiry.
  const { rows } = await ctx.tx.query<{ group_id: string }>(
    `SELECT c.group_id FROM torchling_governance.group_conversations c
     WHERE c.org=$1 AND c.space_id=$2 AND (
       EXISTS (SELECT FROM torchling_governance.group_participants p
         WHERE p.group_id=c.group_id AND p.kind='human' AND p.subject_id=$3
           AND p.member_key=$4 AND p.revoked_at IS NULL)
       OR EXISTS (SELECT FROM torchling_governance.group_invites i
         WHERE i.group_id=c.group_id AND i.kind='human' AND i.target_id=$3
           AND i.target_key=$4 AND i.state='pending'))
     ORDER BY c.group_id FOR SHARE OF c`,
    [ctx.org, ctx.spaceId, ctx.userId, ctx.key],
  );
  const locked = rows.map((row) => row.group_id);
  return {
    me: ctx.me,
    space: ctx.space,
    items: locked.length ? await summaries(ctx, locked) : [],
    invitations: !ctx.aiOrganization && locked.length ? await pending(ctx, locked, true) : [],
  };
}

export async function roster(ctx: Context, g: Group) {
  const { rows } = await ctx.tx.query<Person & { role: Role; participant_id: string }>(
    `SELECT u.id,u.name,p.participant_id,
       CASE WHEN p.role='admin' AND NOT torchling_governance.group_management_open(p.org,p.space_id,p.group_id)
         THEN 'member' ELSE p.role END AS role
     FROM torchling_governance.group_participants p
     JOIN torchling_governance.group_people($1,$2,NULL) u ON u.id=p.subject_id AND u.member_key=p.member_key
     WHERE p.group_id=$3 AND p.kind='human' AND p.left_at IS NULL AND p.revoked_at IS NULL
       AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
     ORDER BY p.joined_at,p.participant_id`,
    [ctx.org, ctx.spaceId, g.group_id],
  );
  return [
    ...rows.map((p) => ({
      ...ref(p),
      participantId: p.participant_id,
      kind: "human" as const,
      role: p.role,
    })),
    ...(await bots(ctx, g)).flatMap((b) =>
      b.participant_id
        ? [
            {
              ...ref(b),
              participantId: b.participant_id,
              kind: "bot" as const,
              botKind: b.bot_kind,
            },
          ]
        : [],
    ),
  ];
}

export async function detail(ctx: Context, g: Group) {
  const [group] = await summaries(ctx, [g.group_id]);
  check(group, 404);
  const writable = !ctx.aiOrganization && group.active;
  const canManage = !ctx.aiOrganization && g.management_frozen === false && manager(group.role);
  return {
    me: ctx.me,
    space: ctx.space,
    group,
    botsPaused: !!g.bots_paused,
    ...(ctx.aiOrganization ? { botMentionLimit: botMentionLimit(ctx) } : {}),
    members: group.active ? await roster(ctx, g) : [],
    pending: canManage ? await pending(ctx, [g.group_id], false) : [],
    permissions: {
      canSend: writable,
      canPause: writable && !g.management_frozen && (canManage || !!g.space_manager),
      canInviteHuman: canManage,
      canManage,
      canSetRole: canManage && group.role === "owner",
      canLeave: writable && group.role !== "owner",
    },
  };
}

export function canInviteBot(b: Bot) {
  return !b.participant_id && b.can_invite && (b.bot_kind !== "private" || !!b.share_id);
}

export async function botCount(ctx: Context, g: Group) {
  const {
    rows: [result],
  } = await ctx.tx.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM torchling_governance.group_participants
     WHERE group_id=$1 AND kind='bot' AND left_at IS NULL AND revoked_at IS NULL
       AND (share_id IS NULL OR torchling_governance.group_share_valid(group_id,share_id))`,
    [g.group_id],
  );
  check(result);
  return result.total;
}

export async function options(ctx: Context, g: Group) {
  const current = await member(ctx, g);
  if (ctx.aiOrganization) return { humans: [], bots: [], ownPrivateBots: [], shares: [] };
  const open = g.management_frozen === false;
  const humans =
    open && manager(current.role)
      ? (
          await ctx.tx.query<Person>(
            `SELECT u.id,u.name FROM torchling_governance.group_people($1,$2,NULL) u
     WHERE NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants p
       WHERE p.group_id=$3 AND p.kind='human' AND p.subject_id=u.id AND p.member_key=u.member_key AND p.left_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.group_invites i
       WHERE i.group_id=$3 AND i.kind='human' AND i.target_id=u.id AND i.target_key=u.member_key
         AND i.state='pending' AND i.expires_at>clock_timestamp()
         AND torchling_governance.group_invite_valid(i.group_id,i.inviter_period,i.target_id,i.created_at))
     ORDER BY u.name,u.id`,
            [ctx.org, ctx.spaceId, g.group_id],
          )
        ).rows.map(ref)
      : [];
  const directory = await bots(ctx, g);
  const full = !open || (await botCount(ctx, g)) >= botMemberLimit(ctx);
  return {
    humans,
    bots: full
      ? []
      : directory.filter(canInviteBot).map((b) => ({ ...ref(b), botKind: b.bot_kind })),
    ownPrivateBots: open ? directory.filter((b) => b.own_private).map(ref) : [],
    shares: directory.flatMap((b) =>
      b.own_private && b.share_id
        ? [{ botId: b.id, shareId: b.share_id, groupId: g.group_id }]
        : [],
    ),
  };
}
