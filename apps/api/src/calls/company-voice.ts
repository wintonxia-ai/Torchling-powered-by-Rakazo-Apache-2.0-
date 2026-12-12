import { ORPCError } from "@orpc/server";
import { companyPolicyOrg, type PolicyActor, type EnterpriseVoiceInfo } from "@rakazo/db";
import type { VoiceDeps } from "./voice.js";
import { voiceContext } from "./voice.js";

export async function loadCompanyVoice(deps: VoiceDeps, actor: PolicyActor, provider?: string) {
  const org = await companyPolicyOrg(deps.prisma, actor);
  const rows = await deps.prisma.$queryRaw<
    (EnterpriseVoiceInfo & { secretId: string; ciphertext: string })[]
  >`
    SELECT org AS id,provider,"voiceId","speechModel","secretId",ciphertext FROM torchling_governance.company_voice
    WHERE org=${org} AND (${provider ?? null}::text IS NULL OR provider=${provider ?? null})`;
  const row = rows[0];
  if (!row) return null;
  const apiKey = await deps.secrets.load(row.ciphertext, row.secretId);
  return {
    cred: { provider: row.provider, voiceId: row.voiceId, speechModel: row.speechModel },
    apiKey,
    linked: false,
    deployment: false,
  };
}

export async function saveCompanyVoice(
  deps: VoiceDeps,
  actor: PolicyActor,
  provider: string,
  voiceId: string,
  speechModel: string,
  plaintext: string,
  signal?: AbortSignal,
) {
  const sealed = await deps.secrets.put(plaintext, voiceContext(actor, signal), {
    ephemeral: true,
  });
  return deps.prisma.$transaction(async (tx) => {
    const org = await companyPolicyOrg(tx, actor, true);
    await tx.$executeRaw`INSERT INTO torchling_governance.company_voice(org,provider,"voiceId","speechModel","secretId",ciphertext)
      VALUES(${org},${provider},${voiceId},${speechModel},${sealed.id},${sealed.ciphertext}) ON CONFLICT(org) DO UPDATE SET
      provider=excluded.provider,"voiceId"=excluded."voiceId","speechModel"=excluded."speechModel","secretId"=excluded."secretId",ciphertext=excluded.ciphertext`;
    return { id: org!, provider, voiceId, speechModel, isDefault: true };
  });
}

export async function changeCompanyVoice(
  deps: VoiceDeps,
  actor: PolicyActor,
  provider: string | undefined,
  change: { voiceId?: string; speechModel?: string; remove?: boolean },
) {
  return deps.prisma.$transaction(async (tx) => {
    const org = await companyPolicyOrg(tx, actor, true);
    if (change.remove) {
      await tx.$executeRaw`DELETE FROM torchling_governance.company_voice WHERE org=${org} AND provider=${provider}`;
      return null;
    }
    const rows = await tx.$queryRaw<EnterpriseVoiceInfo[]>`UPDATE torchling_governance.company_voice
      SET "voiceId"=coalesce(${change.voiceId ?? null}::text,"voiceId"),"speechModel"=coalesce(${change.speechModel ?? null}::text,"speechModel")
      WHERE org=${org} AND (${provider ?? null}::text IS NULL OR provider=${provider ?? null}) RETURNING org AS id,provider,"voiceId","speechModel"`;
    if (!rows[0]) throw new ORPCError("CONFLICT", { message: "请先连接企业语音服务" });
    return { ...rows[0], isDefault: true };
  });
}
