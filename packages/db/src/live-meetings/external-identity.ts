import { PRIVATE_BOT_NOT_ELIGIBLE } from "@rakazo/contracts";
import type {
  BotExternalIdentity,
  LiveMeetingBotEligibility,
} from "@rakazo/contracts/live-meetings";
import { BotExternalIdentitySchema, LIVE_MEETING_SKILL_ID } from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import { configuration } from "@rakazo/core/node/torchlink-assertion";
import type { PoolClient } from "pg";
import { liveSkillProjection } from "../stage-a/composition/bot-skills.js";
import { mountableBuiltinSkills } from "../stage-a/composition/office-skills.prompt.js";

export type MeetingActor = { orgId: string; spaceId: string; userId: string; sessionId: string };
export type Query = Pick<PoolClient, "query">;
type Bot = { botId: string; name: string; archived: boolean; privateInternal: boolean };
type Source = BotExternalIdentity["source"];

function denied(
  source: Source,
  reasonCode:
    | "BOT_ARCHIVED"
    | "SPACE_ACCESS_REVOKED"
    | "NO_EXTERNAL_MAILBOX" = "NO_EXTERNAL_MAILBOX",
) {
  const humanReasonZh = {
    NO_EXTERNAL_MAILBOX: "未开通对外邮箱身份",
    SPACE_ACCESS_REVOKED: "当前空间无权使用此助手",
    BOT_ARCHIVED: "助手已归档",
  }[reasonCode];
  return BotExternalIdentitySchema.parse({
    source,
    eligible: false,
    mailboxAddress: null,
    fencingEpoch: null,
    reasonCode,
    humanReasonZh,
  });
}

// Phase 1 is limited to a user's own bot in the current space. Neither a catalogue
// entry nor an admin role grants permission to speak as another person's bot.
export async function ownedBots(tx: Query, a: MeetingActor, botId?: string) {
  return (
    await tx.query<Bot>(
      `SELECT b.id AS "botId", b.name, b."archivedAt" IS NOT NULL AS archived,
    (torchling_governance.external_bot_class($1,$2,$3,b.id)
      IN ('personal_external','enterprise_public','project_public')) IS NOT TRUE AS "privateInternal"
    FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
    JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=s."organizationId" AND sm."userId"=b."userId"
    JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=sm."userId"
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    WHERE s."organizationId"=$1 AND b."spaceId"=$2 AND b."userId"=$3
      AND m.role IN ('owner','admin','member') AND ($4::text IS NULL OR b.id=$4)
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND torchling_governance.live_actor($1,$2)=$3 ORDER BY b.id`,
      [a.orgId, a.spaceId, a.userId, botId ?? null],
    )
  ).rows;
}

export async function resolveBotExternalIdentity(
  tx: Query,
  a: MeetingActor,
  botId: string,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<BotExternalIdentity> {
  const settings = configuration(env);
  const enterprise = typeof settings !== "string" && settings.signingKey.alg === "EdDSA";
  const source =
    enterprise || env.TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM?.trim() ? "torchlink" : "bot_email";
  const [bot] = await ownedBots(tx, a, botId);
  if (!bot) return denied(source, "SPACE_ACCESS_REVOKED");
  if (bot.archived) return denied(source, "BOT_ARCHIVED");
  if (bot.privateInternal)
    throw new ClientError("FORBIDDEN", "普通私人 Bot 不能参加外部会议", PRIVATE_BOT_NOT_ELIGIBLE);
  const domain = env.INBOUND_EMAIL_DOMAIN?.trim();
  if (source === "torchlink" ? !enterprise : !domain) return denied(source);
  const { rows } = await tx.query<{ mailboxAddress: string; fencingEpoch: number | null }>(
    source === "torchlink"
      ? `SELECT l.mailbox_address AS "mailboxAddress",l.fencing_epoch AS "fencingEpoch"
     FROM torchling_governance.a_bot_torchlink_bindings l
     JOIN public.bots b ON b.id=l.host_bot_id AND b."spaceId"=l.space_id
     WHERE l.org_id=$1 AND l.space_id=$2 AND b."userId"=$3 AND b.id=$4
       AND l.sync_state='active' AND l.mailbox_address IS NOT NULL
       AND l.certificate_fingerprint IS NOT NULL AND l.certificate_serial IS NOT NULL
       AND btrim(l.certificate_fingerprint)<>'' AND btrim(l.certificate_serial)<>''
       AND l.fencing_epoch>=0 AND b."archivedAt" IS NULL`
      : `SELECT bea.name||'@'||$5::text AS "mailboxAddress",NULL::integer AS "fencingEpoch"
     FROM public.bot_email_addresses bea JOIN public.bots b ON b.id=bea."botId"
     JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=$1
     WHERE b."spaceId"=$2 AND b."userId"=$3 AND b.id=$4 AND b."archivedAt" IS NULL`,
    [a.orgId, a.spaceId, a.userId, botId, ...(source === "bot_email" ? [domain] : [])],
  );
  if (rows.length !== 1) return denied(source);
  const parsed = BotExternalIdentitySchema.safeParse({
    ...rows[0],
    source,
    eligible: true,
    reasonCode: null,
    humanReasonZh: null,
  });
  return parsed.success ? parsed.data : denied(source);
}

export async function activeMeetingSkill(tx: Query, a: MeetingActor, botId: string) {
  // Equipment is projected on the native management channel, including pauses,
  // digest drift and overflow. This does not open a native inference session.
  const { projection } = await liveSkillProjection(tx, {
    orgId: a.orgId,
    userId: a.userId,
    spaceId: a.spaceId,
    botId,
    threadId: botId,
    channel: "native",
  });
  const recipe = mountableBuiltinSkills().find((x) => x.skill === LIVE_MEETING_SKILL_ID);
  return (
    !!recipe &&
    projection.active.some((x) => x.skill === recipe.skill && x.version === recipe.version)
  );
}

export async function checkAdmission(
  tx: Query,
  a: MeetingActor,
  botId: string,
  previous?: { source: string; epoch: number | null },
) {
  const identity = await resolveBotExternalIdentity(tx, a, botId);
  if (!identity.eligible)
    throw new ClientError("FORBIDDEN", identity.humanReasonZh, identity.reasonCode);
  if (previous && (identity.source !== previous.source || identity.fencingEpoch !== previous.epoch))
    throw new ClientError("FORBIDDEN", "邮箱身份已变化，请重新入会", "NO_EXTERNAL_MAILBOX");
  if (!(await activeMeetingSkill(tx, a, botId)))
    throw new ClientError("FORBIDDEN", "未装配在线会议技能", "MISSING_LIVE_MEETING_SKILL");
  return { source: identity.source, epoch: identity.fencingEpoch };
}

export async function listEligibility(tx: Query, a: MeetingActor) {
  const result: LiveMeetingBotEligibility[] = [];
  for (const { botId, name } of await ownedBots(tx, a)) {
    try {
      await checkAdmission(tx, a, botId);
      result.push({ botId, name, eligible: true, reasonCode: null, humanReasonZh: null });
    } catch (error) {
      if (!(error instanceof ClientError)) throw error;
      // The list contract has a closed reason enum. Admission retains the precise denial code.
      const reasonCode =
        error.code === PRIVATE_BOT_NOT_ELIGIBLE ? "SPACE_ACCESS_REVOKED" : error.code;
      if (
        reasonCode !== "NO_EXTERNAL_MAILBOX" &&
        reasonCode !== "BOT_ARCHIVED" &&
        reasonCode !== "SPACE_ACCESS_REVOKED" &&
        reasonCode !== "MISSING_LIVE_MEETING_SKILL"
      )
        throw error;
      result.push({ botId, name, eligible: false, reasonCode, humanReasonZh: error.message });
    }
  }
  return result;
}
