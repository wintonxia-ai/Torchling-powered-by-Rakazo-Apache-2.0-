import { createHash } from "node:crypto";
import { modelAiRecipient, routerConnection, routerSettings } from "@rakazo/adapters";
import type { AiRecipient } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION, AI_PRIVACY_URL } from "@rakazo/contracts";
import { companyChatModel } from "@rakazo/db";
import { z } from "zod";
import type { RecheckConsent } from "../account/ai-consent.js";
import { companyModelDisclosure } from "../account/ai-consent.js";
import type { RouterDeps } from "../router.js";

const grant = z.strictObject({
  scope: z.string(),
  version: z.string(),
  keys: z.array(z.string()).length(1),
});

/** A member can chat with a public Bot without entering its native workspace. Both
 * requests use the private-chat admission check and the Worker checks the same consent. */
export async function companyChatConsent(
  access: { project: boolean; recheck: RecheckConsent },
  deps: Pick<RouterDeps, "prisma" | "secrets" | "env">,
  org: string,
  actor: { spaceId: string; userId: string; botId: string },
  post: boolean,
  input: unknown,
) {
  const version = AI_DISCLOSURE_VERSION,
    recipients: AiRecipient[] = [];
  let connection: string | null = null;
  if (deps.env.agentRuntime !== "scripted") {
    const model = await companyChatModel(deps.prisma, org, actor);
    if (!model)
      return {
        status: 409 as const,
        body: { error: "请联系企业管理员在「管理 → 智能权限」中配置可用的模型" },
      };
    connection = model.id;
    const targets = [{ id: model.id, provider: model.provider, modelId: model.modelId }];
    if (!model.manual) {
      const { base } = await routerSettings(deps.prisma, org);
      if (base) {
        const routing = await routerConnection(deps.prisma, org, base);
        if (!routing)
          return {
            status: 409 as const,
            body: { error: "智能路由暂不可用，请手动选择主模型或备用模型" },
          };
        targets.push(routing);
      }
    }
    for (const target of targets) {
      const recipient = await modelAiRecipient(
        { prisma: deps.prisma, secretStore: deps.secrets },
        actor,
        {
          provider: target.provider,
          id: target.modelId,
          connectionId: `organization:${target.id}`,
        },
      );
      if (!recipient)
        return { status: 409 as const, body: { error: "模型连接已变更，请重新选择" } };
      if (!recipients.some((r) => r.key === recipient.key))
        recipients.push({ ...recipient, allowed: false });
    }
  }
  // Only project members use the account grant. Public posts keep their
  // separate conversation and membership checks.
  if (recipients.length && access.project) {
    const saved = post ? grant.safeParse(input) : undefined;
    const status =
      saved && !saved.success
        ? null
        : await companyModelDisclosure(
            deps.prisma,
            org,
            actor,
            recipients,
            saved?.data,
            access.recheck,
          );
    if (!status)
      return { status: 409 as const, body: { error: "模型或授权范围已变更，请重新确认" } };
    return {
      status: 200 as const,
      body: {
        scope: status.scope,
        version,
        recipients: status.recipients,
        privacyUrl: deps.env.privacyPolicyUrl ?? AI_PRIVACY_URL,
      },
    };
  }
  return deps.prisma.$transaction(async (tx) => {
    if (!(await access.recheck(tx)))
      return { status: 403 as const, body: { error: "无法访问此私聊" } };
    for (const recipient of recipients) {
      const found = await tx.$queryRawUnsafe<unknown[]>(
        `SELECT 1 FROM public.ai_data_consents WHERE "userId"=$1 AND "spaceId"=$2 AND "recipientKey"=$3 AND version=$4
      UNION ALL SELECT 1 FROM torchling_governance.bot_dm_model_consents c JOIN torchling_governance.bot_dm d ON d.id=c.conversation
      JOIN public.member m ON c.membership=m.id AND m."organizationId"=d.org AND m."userId"=d.member_id
      WHERE d.member_id=$1 AND c.space=$2 AND c.recipient=$3 AND c.version=$4 AND d.org=$5 AND d.bot=$6`,
        actor.userId,
        actor.spaceId,
        recipient.key,
        version,
        org,
        actor.botId,
      );

      recipient.allowed = found.length > 0;
    }
    const scope = createHash("sha256")
      .update(
        JSON.stringify([
          org,
          actor.spaceId,
          actor.userId,
          actor.botId,
          connection,
          version,
          recipients.map((r) => r.key),
        ]),
      )
      .digest("hex");
    if (post) {
      const saved = grant.safeParse(input),
        recipient = saved.success
          ? recipients.find((r) => r.key === saved.data.keys[0])
          : undefined;
      if (
        !saved.success ||
        !recipient ||
        saved.data.scope !== scope ||
        saved.data.version !== version ||
        saved.data.keys[0] !== recipient.key
      )
        return { status: 409 as const, body: { error: "模型或授权范围已变更，请重新确认" } };
      await tx.$executeRawUnsafe(
        "INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        org,
        actor.botId,
        actor.userId,
      );
      const written = await tx.$executeRawUnsafe(
        `INSERT INTO torchling_governance.bot_dm_model_consents(conversation,membership,space,recipient,version)
      SELECT d.id,m.id,b."spaceId",$5,$6 FROM torchling_governance.bot_dm d JOIN public.member m ON m."organizationId"=d.org AND m."userId"=d.member_id
      JOIN public.bots b ON b.id=d.bot WHERE d.org=$1 AND d.bot=$2 AND d.member_id=$3 AND b."spaceId"=$4
      ON CONFLICT(conversation,membership,space,recipient) DO UPDATE SET version=excluded.version,granted_at=now()`,
        org,
        actor.botId,
        actor.userId,
        actor.spaceId,
        recipient.key,
        version,
      );
      if (!written)
        return { status: 409 as const, body: { error: "成员或 Bot 空间已变更，请刷新后重试" } };
      recipient.allowed = true;
    }
    return {
      status: 200 as const,
      body: { scope, version, recipients, privacyUrl: deps.env.privacyPolicyUrl ?? AI_PRIVACY_URL },
    };
  });
}
