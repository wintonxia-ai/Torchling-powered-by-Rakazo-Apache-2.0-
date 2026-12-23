import { ORPCError } from "@orpc/server";
import { OPENAI_COMPATIBLE_VOICE_PROVIDER_ID } from "@rakazo/adapters";
import { ClientError } from "@rakazo/core";
import type { EnterpriseVoiceInfo, PolicyActor } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg, runAsSystem } from "@rakazo/db";
import { resetVoiceHealth } from "./enterprise-local-services.js";
import type { VoiceDeps } from "./voice.js";
import { putVoiceSecret, voiceContext } from "./voice.js";

// Do not advertise a synthetic voice for an explicitly STT-only server.
export function dictationOnly(input: {
  provider: string;
  voiceId?: string;
  sttModel?: string;
  ttsModel?: string;
}) {
  return Boolean(
    companyWorkspaceOrg() &&
      input.provider === OPENAI_COMPATIBLE_VOICE_PROVIDER_ID &&
      input.voiceId === "" &&
      input.sttModel?.trim() &&
      !input.ttsModel?.trim(),
  );
}

export async function loadCompanyVoice(deps: VoiceDeps, actor: PolicyActor, provider?: string) {
  const org = await companyPolicyOrg(deps.prisma, actor);
  const rows = await runAsSystem(
    "Load voice for the verified company",
    () => deps.prisma.$queryRaw<(EnterpriseVoiceInfo & { secretId: string; ciphertext: string })[]>`
    SELECT org AS id,provider,"voiceId","speechModel","secretId",ciphertext FROM torchling_governance.service_voice
    WHERE org=${org} AND (${provider ?? null}::text IS NULL OR provider=${provider ?? null})`,
  );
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
  const sealed = await putVoiceSecret(deps.secrets, plaintext, voiceContext(actor, signal), {
    ephemeral: true,
  });
  return deps.prisma.$transaction(async (tx) => {
    const org = await companyPolicyOrg(tx, actor, true);
    const [result] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT torchling_governance.company_voice_change(
      ${org},${actor.userId},${actor.spaceId},'connect',${provider},${voiceId},${speechModel},${sealed.id},${sealed.ciphertext}) AS ok`;
    if (!result?.ok) throw new ClientError("FORBIDDEN", "无权设置企业语音");
    resetVoiceHealth();
    return { id: org!, provider, voiceId, speechModel, isDefault: true };
  });
}

export async function changeCompanyVoice(
  deps: VoiceDeps,
  actor: PolicyActor,
  provider: string | undefined,
  change: { voiceId?: string; speechModel?: string; remove?: boolean },
) {
  return deps.prisma.$transaction(
    async (tx) => {
      const org = await companyPolicyOrg(tx, actor, true);
      if (change.voiceId !== undefined || change.speechModel !== undefined) {
        const [current] = await tx.$queryRaw<
          EnterpriseVoiceInfo[]
        >`SELECT provider,"voiceId" FROM torchling_governance.company_voice WHERE org=${org}`;
        if (current?.provider === OPENAI_COMPATIBLE_VOICE_PROVIDER_ID && current.voiceId === "")
          throw new ClientError("CONFLICT", "仅听写连接需重新连接后才能启用朗读。");
      }
      const [result] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT torchling_governance.company_voice_change(
      ${org},${actor.userId},${actor.spaceId},${change.remove ? "disconnect" : "update"},${provider ?? null},${change.voiceId ?? null},${change.speechModel ?? null},NULL,NULL) AS ok`;
      if (!result?.ok) throw new ClientError("CONFLICT", "企业语音设置已变更，请刷新");
      resetVoiceHealth();
      if (change.remove) return null;
      const rows = await tx.$queryRaw<
        EnterpriseVoiceInfo[]
      >`SELECT org AS id,provider,"voiceId","speechModel"
     FROM torchling_governance.company_voice WHERE org=${org}`;
      if (!rows[0]) throw new ORPCError("CONFLICT", { message: "请先连接企业语音服务" });
      return { ...rows[0], isDefault: true };
    },
    { isolationLevel: "Serializable" },
  );
}
