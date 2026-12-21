import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import type { ContentKeyRing } from "@rakazo/db";
import { registerWavePool, wavePool } from "../../torchling/wave5/pool-role.js";
import type { Context, Identity, Ref, Source, Tx } from "./model.js";
import { check } from "./model.js";

type Candidate = Ref & {
  authority: "private" | "project" | "catalog" | "ai-organization";
  ai_org_id: string | null;
  leader_revision: number | null;
};

export const ref = ({ id, name }: Ref): Ref => ({ id, name });

async function people(tx: Tx, who: Identity, uid: string | null) {
  // The database reads the caller from runAsTenant and locks membership and visibility.
  const { rows } = await tx.query<Ref & { space_name: string }>(
    `SELECT id,name,space_name FROM torchling_governance.work_people($1,$2,$3)`,
    [who.org, who.spaceId, uid],
  );
  return rows;
}

// The work module can also be mounted alone against the previous schema.
// The composition root attaches the P1 routes only after installing its tables.
export { wavePool };

const mountedOrgs = new Set<string>();
export function activateWave5(pool: object, org: string) {
  if (!wavePool(pool)) registerWavePool(pool, "application", "rakazo_app");
  mountedOrgs.add(org);
}
export function waveOrg(org: string) {
  return mountedOrgs.has(org);
}
export function isWave5(ctx: Context) {
  return "wave5" in ctx && ctx.wave5 === true;
}
export async function bindSpace(tx: Tx, who: Identity) {
  check(who.org && who.spaceId && who.userId, 403);
  await tx.query(
    `SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),
 set_config('app.space_id',$3,true),set_config('app.rls_bypass','off',true),set_config('app.exec_bot_id','',true)`,
    [who.org, who.userId, who.spaceId],
  );
}
export async function authorizeReadOnly(
  tx: Tx,
  who: Identity,
  ring?: ContentKeyRing,
): Promise<Context> {
  await bindSpace(tx, who);
  const {
    rows: [actor],
  } = await tx.query<Ref & { space_name: string }>(
    `SELECT u.id,u.name,s.name AS space_name
 FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN torchling_governance.visible_workspaces($1,$2) v ON v.id=$3
 JOIN public.spaces s ON s.id=v.id AND s."organizationId"=m."organizationId"
 WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('owner','admin','member')`,
    [who.org, who.userId, who.spaceId],
  );
  check(actor?.id === who.userId, 403);
  return Object.assign(
    { ...who, tx, ring, me: ref(actor), space: { id: who.spaceId, name: actor.space_name } },
    { wave5: true },
  );
}
export async function activeReader(ctx: Context, userId: string) {
  const {
    rows: [person],
  } = await ctx.tx.query<Ref>(
    `SELECT u.id,u.name FROM public.space_members s
 JOIN public.member m USING ("organizationId","userId") JOIN public."user" u ON u.id=m."userId"
 WHERE s."organizationId"=$1 AND s."spaceId"=$2 AND u.id=$3 AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')`,
    [ctx.org, ctx.spaceId, userId],
  );
  return person;
}
export const workReader = `(creator_id=$3 OR reviewer_id=$3 OR EXISTS(SELECT FROM torchling_governance.a_w5_object_grants gr
 WHERE gr.org=$1 AND gr.space_id=$2 AND gr.object_type='task' AND gr.object_id=work_orders.id
 AND gr.grantee_user_id=$3 AND gr.permission IN ('work_read','work_supplement') AND gr.revoked_at IS NULL))`;

export async function authorize(
  tx: Tx,
  who: Identity,
  ring: ContentKeyRing | undefined,
): Promise<Context> {
  const [actor] = await people(tx, who, who.userId);
  check(actor && actor.id === who.userId, 403);
  return { ...who, tx, ring, me: ref(actor), space: { id: who.spaceId, name: actor.space_name } };
}

export async function activePerson(ctx: Context, uid: string) {
  const [person] = await people(ctx.tx, ctx, uid);
  return person?.id === uid ? ref(person) : undefined;
}

export async function candidates(ctx: Context, source: Source | null) {
  const { tx, org, userId, spaceId } = ctx;
  let groupId: string | null = null;
  let originBot: string | null = null;
  let allowed: string[] | null = null;
  if (source && (source.threadId.startsWith("tlt_") || source.messageId.startsWith("tlm_"))) {
    if (!source.threadId.startsWith("tlt_") || !source.messageId.startsWith("tlm_")) return null;
    // A managed source must never fall back to the native owner's rights.
    const {
      rows: [catalog],
    } = await tx.query<{ ready: boolean }>(
      "SELECT to_regprocedure('torchling_governance.group_work_source(text,text,text,text)') IS NOT NULL AS ready",
    );
    if (!catalog?.ready) return null;
    const {
      rows: [group],
    } = await tx.query<{
      group_id: string;
      origin_bot_id: string | null;
      active: boolean;
      bot_ids: string[];
    }>(
      "SELECT group_id,origin_bot_id,active,bot_ids FROM torchling_governance.group_work_source($1,$2,$3,$4)",
      [org, spaceId, source.threadId, source.messageId],
    );
    if (!group?.group_id.startsWith("tlg_")) return null;
    if (!group.active || !group.bot_ids.length)
      return { bots: [], defaultBot: undefined, managedGroupId: group.group_id };
    groupId = group.group_id;
    allowed = group.bot_ids;
    originBot = group.origin_bot_id;
  } else if (source) {
    // Native group members are Bots. Until there are human participation periods,
    // require the original human owner of both the group and the conversation.
    const {
      rows: [group],
    } = await tx.query<{ id: string; bot: string | null }>(
      `SELECT g.id,m."botId" AS bot FROM public.chat_groups g
       JOIN public.threads t ON t."groupId"=g.id AND t."spaceId"=g."spaceId"
       JOIN public.messages m ON m."threadId"=t.id
       WHERE g."spaceId"=$1 AND g."userId"=$2 AND t."userId"=$2 AND t.id=$3 AND m.id=$4
         AND g."archivedAt" IS NULL AND m.role IN ('user','bot')
       FOR SHARE OF g,t,m`,
      [spaceId, userId, source.threadId, source.messageId],
    );
    if (!group) return null;

    groupId = group.id;
    originBot = group.bot;
  }
  const { rows: bots } = await tx.query<Candidate>(
    `SELECT id,name,authority,ai_org_id,leader_revision FROM torchling_governance.work_bot_choices($1,$2,$3) choice
     WHERE choice.authority <> 'catalog' OR EXISTS (SELECT FROM torchling_governance.public_chat_state s
       WHERE s.org=$1 AND s.bot=choice.id AND s.reason IS NULL)`,
    [org, spaceId, allowed ? null : groupId],
  );
  if (allowed) {
    const choices = new Map(bots.map((b) => [b.id, b]));
    const members = allowed.flatMap((id) => choices.get(id) ?? []);
    return {
      bots: members,
      managedGroupId: groupId,
      defaultBot:
        originBot === null
          ? members[0]
          : choices.get(originBot) && members.find((b) => b.id === originBot),
    };
  }
  if (source && bots.length < GROUP_MEMBER_MIN) return null;
  const defaultBot = originBot === null ? bots[0] : bots.find((b) => b.id === originBot);
  return { bots, defaultBot };
}

export async function options(ctx: Context, source: Source | null) {
  const found = await candidates(ctx, source);
  check(found, 404);
  const { org, spaceId, userId, me, space, tx } = ctx;
  const linked = source
    ? (
        await tx.query<{ id: string }>(
          `SELECT id FROM torchling_governance.work_orders
      WHERE org=$1 AND space_id=$2 AND (creator_id=$3 OR reviewer_id=$3) AND thread_id=$4 AND message_id=$5
      FOR SHARE`,
          [org, spaceId, userId, source.threadId, source.messageId],
        )
      ).rows[0]
    : null;
  return {
    me,
    space,
    bots: found.bots.map((b) => ({
      ...ref(b),
      spaceName: b.authority === "catalog" ? "公共岗位" : space.name,
    })),
    reviewers: (await people(tx, ctx, null)).map(ref),
    defaultBotId: found.defaultBot?.id ?? null,
    linkedWorkId: linked?.id ?? null,
  };
}
