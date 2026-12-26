import { randomUUID } from "node:crypto";
import type { ContentKeyRing } from "@rakazo/db";
import type { Bot, Context, Create, Group, Identity, Participant, Person, Tx } from "./model.js";
import { check, ref } from "./model.js";

export async function authorize(
  tx: Tx,
  who: Identity,
  ring: ContentKeyRing | undefined,
): Promise<Context> {
  const {
    rows: [actor],
  } = await tx.query<Person & { can_create: boolean; ai_org: boolean; project_space: boolean }>(
    `SELECT p.*, v.kind IN ('shared','project') AS can_create,
       v.kind='ai-organization' AS ai_org, v.kind='project' AS project_space
     FROM torchling_governance.group_people($1,$2,$3) p
     LEFT JOIN torchling_governance.visible_workspaces($1,$3) v ON v.id=$2
     WHERE p.id=NULLIF(current_setting('app.user_id',true),'')`,
    [who.org, who.spaceId, who.userId],
  );
  check(actor?.id === who.userId && actor.member_key, 403);
  return {
    ...who,
    createScope: actor.can_create,
    aiOrganization: actor.ai_org,
    projectSpace: actor.project_space,
    tx,
    me: ref(actor),
    space: { id: who.spaceId, name: actor.space_name },
    key: actor.member_key,
    ring,
  };
}

export async function person(ctx: Context, id: string) {
  const {
    rows: [p],
  } = await ctx.tx.query<Person>(
    "SELECT * FROM torchling_governance.group_people($1,$2,$3) WHERE id=$3",
    [ctx.org, ctx.spaceId, id],
  );
  return p;
}

// Separate statement before reading participants. At READ COMMITTED a waiter must
// see the new period boundaries after the lock holder commits.
export async function lockGroup(ctx: Context, id: string, write: boolean) {
  const {
    rows: [g],
  } = await ctx.tx.query<Group>(
    `WITH locked AS MATERIALIZED (
       SELECT org,space_id,group_id,thread_id,name,next_seq,lifecycle_version,dissolved_at FROM torchling_governance.group_conversations
       WHERE org=$1 AND space_id=$2 AND group_id=$3 FOR ${write ? "UPDATE" : "SHARE"})
     SELECT group_id,thread_id,name,next_seq,lifecycle_version,dissolved_at,
       coalesce((SELECT pause_version FROM torchling_discussion.switches t WHERE t.group_id=locked.group_id),0)::text AS pause_version,
       EXISTS(SELECT FROM torchling_discussion.switches t WHERE t.group_id=locked.group_id AND t.paused_at IS NOT NULL) AS bots_paused,
       EXISTS(SELECT FROM torchling_governance.visible_workspaces($1,$4) v WHERE v.id=$2 AND v.manager) AS space_manager,
       NOT torchling_governance.group_management_open(org,space_id,group_id) AS management_frozen
     FROM locked`,
    [ctx.org, ctx.spaceId, id, ctx.userId],
  );
  check(g && (!ctx.aiOrganization || g.next_seq > 0), 404);
  return g;
}

export async function member(ctx: Context, g: Pick<Group, "group_id">) {
  const {
    rows: [p],
  } = await ctx.tx.query<Participant>(
    `SELECT participant_id,subject_id,member_key,
       CASE WHEN role='admin' AND NOT torchling_governance.group_management_open(org,space_id,group_id)
         THEN 'member' ELSE role END AS role,kind FROM torchling_governance.group_participants
     WHERE group_id=$1 AND kind='human' AND subject_id=$2 AND member_key=$3
       AND left_at IS NULL AND revoked_at IS NULL
       AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE`,
    [g.group_id, ctx.userId, ctx.key],
  );
  check(p, 404);
  return p;
}

export async function bots(ctx: Context, g: Group) {
  return (
    await ctx.tx.query<Bot>(
      "SELECT * FROM torchling_governance.group_bots($1,$2,$3) b WHERE b.bot_kind<>'public' OR b.participant_id IS NOT NULL OR EXISTS(SELECT FROM torchling_discussion.candidates($1,$2) c WHERE c.kind='public' AND c.id=b.id)",
      [ctx.org, ctx.spaceId, g.group_id],
    )
  ).rows.map((b) =>
    ctx.projectSpace &&
    g.management_frozen === false &&
    b.bot_kind === "project" &&
    b.share_id === null
      ? { ...b, can_invite: true }
      : b,
  );
}

export async function bump(ctx: Context, g: Group) {
  await ctx.tx.query(
    `UPDATE torchling_governance.group_conversations
    SET visibility_epoch=visibility_epoch+1 WHERE group_id=$1`,
    [g.group_id],
  );
}

export async function createGroup(ctx: Context, data: Create) {
  const { tx, org, spaceId, userId } = ctx;
  check(ctx.createScope && (!data.createSpaceId || data.createSpaceId === spaceId), 403);
  const groupId = `tlg_${randomUUID()}`,
    threadId = `tlt_${randomUUID()}`;
  const created = await tx.query(
    `INSERT INTO torchling_governance.group_conversations
      (org,space_id,group_id,thread_id,name,creator_id,request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (org,space_id,creator_id,request_id) DO NOTHING`,
    [org, spaceId, groupId, threadId, data.name, userId, data.requestId],
  );
  if (!created.rowCount) {
    const {
      rows: [g],
    } = await tx.query<Group>(
      `SELECT group_id,thread_id,name,next_seq,
         NOT torchling_governance.group_management_open(org,space_id,group_id) AS management_frozen
       FROM torchling_governance.group_conversations
       WHERE org=$1 AND space_id=$2 AND creator_id=$3 AND request_id=$4 FOR SHARE`,
      [org, spaceId, userId, data.requestId],
    );
    check(g, 404);
    check((await member(ctx, g)).role === "owner", 404);
    check(g.name === data.name);
    return { groupId: g.group_id, threadId: g.thread_id, replayed: true };
  }
  // The T06 insert trigger alone creates the first owner. No app INSERT(role).
  check((await member(ctx, { group_id: groupId })).role === "owner");
  return { groupId, threadId, replayed: false };
}
