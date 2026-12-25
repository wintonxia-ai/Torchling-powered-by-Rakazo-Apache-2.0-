import { createHash } from "node:crypto";
import {
  aiRecipient,
  matchesLocalVoice,
  OPENAI_COMPATIBLE_VOICE_PROVIDER_ID,
  openAiCompatibleVoiceServer,
  parseOpenAiCompatibleVoiceSecret,
  probeLocalService,
  serializeOpenAiCompatibleVoiceSecret,
  voiceCatalogEntry,
} from "@rakazo/adapters";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { LocalVoice } from "@rakazo/core/node/stage-a-boot";
import type { AsrGlossaryEntry, PolicyActor, PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyVoiceInfo, companyWorkspaceOrg, runAsSystem } from "@rakazo/db";
import { loadCompanyVoice } from "./company-voice.js";
import type { VoiceDeps } from "./voice.js";

type Health = Awaited<ReturnType<typeof probeLocalService>>;
const cache = new Map<string, { expires: number; result: Promise<Health> }>();
function healthKey(target: NonNullable<LocalVoice[keyof LocalVoice]>, token?: string) {
  return JSON.stringify([
    target,
    createHash("sha256")
      .update(token ?? "")
      .digest("hex"),
  ]);
}
// Only after a successful credentialed /v1/models check and company save.
export function cacheVerifiedStt(target: LocalVoice["stt"], token: string | undefined) {
  if (token)
    cache.set(healthKey(target, token), {
      expires: Date.now() + 20000,
      result: Promise.resolve("verified"),
    });
}
export function cachedHealth(
  target: NonNullable<LocalVoice[keyof LocalVoice]>,
  token?: string,
  probe = probeLocalService,
) {
  const now = Date.now();
  const key = healthKey(target, token);
  const active = cache.get(key);
  if (active && active.expires > now) return active.result;
  for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
  const result = probe(target, token);
  cache.set(key, { expires: now + 20000, result });
  return result;
}
export function resetVoiceHealth() {
  cache.clear();
}

export async function canManage(prisma: PrismaClient, actor: PolicyActor) {
  const [row] = await prisma.$queryRaw<
    { role: string }[]
  >`SELECT role FROM public.member WHERE "userId"=${actor.userId} AND "organizationId"=${companyWorkspaceOrg()}`;
  return row?.role === "owner" || row?.role === "admin";
}

export async function memoryHealth(prisma: PrismaClient, actor: PolicyActor) {
  const org = await companyPolicyOrg(prisma, actor);
  if (!org) throw new ClientError("FORBIDDEN", "仅适用于企业工作区");
  const [state] = await prisma.$queryRaw<
    { state: Health }[]
  >`SELECT state FROM torchling_governance.org_rerank_health WHERE org=${org} AND checked_at BETWEEN now()-interval '60 seconds' AND now()`;
  const [provider] = await runAsSystem(
    "Read only organization memory connection presence",
    () =>
      prisma.$queryRaw<
        { connected: boolean }[]
      >`SELECT EXISTS(SELECT FROM torchling_governance.org_memory_provider WHERE org=${org}) AS connected`,
  );
  return {
    rerank: state?.state ?? "offline",
    external: !!provider?.connected,
    canManage: await canManage(prisma, actor),
  };
}

// Match the local recognizer's hotwords() contract. Keep rejected entries for literal correction.
const instruction =
  /ignore|instruction|systemprompt|assistant|jailbreak|forgetprevious|忽略|无视|指令|提示词|输出|不要转写|照抄|改为|回答|扮演|系统消息/;
export function localVocabulary(entries: AsrGlossaryEntry[]) {
  return localHotwords(
    ["pin", "misheard"].flatMap((kind) =>
      entries.filter((entry) => entry.kind === kind).map((entry) => entry.correct_text),
    ),
  );
}

function localHotwords(words: string[]) {
  const seen = new Set<string>();
  let prompt = "";
  for (const raw of words) {
    const normalized = raw.normalize("NFKC");
    if (!/^[\u3400-\u9fffA-Za-z0-9 ._+·-]+$/.test(normalized)) continue;
    const word = normalized.trim().replace(/ +/g, " ");
    const key = word.toLowerCase();
    const compact = key.replace(/[ ._+-]/g, "");
    if (!compact || instruction.test(compact) || word.length > 32 || seen.has(key)) continue;
    const next = prompt ? prompt + "、" + word : word;
    if (next.length > 192) continue;
    seen.add(key);
    prompt = next;
    if (seen.size === 32) break;
  }
  return prompt || undefined;
}

type Operation = "transcribe" | "synthesize";
export async function enterpriseVoice(deps: VoiceDeps, actor: PolicyActor, op: Operation) {
  const row = await companyVoiceInfo(deps.prisma, actor);
  const local = deps.env?.localVoice;
  const provider = OPENAI_COMPATIBLE_VOICE_PROVIDER_ID;
  if (row && (!local || row.provider !== provider)) {
    const entry = voiceCatalogEntry(row.provider);
    const enabled = entry ? (op === "transcribe" ? !!entry.transcribe : !!row.voiceId) : false;
    return { kind: "external" as const, enabled, row };
  }
  if (!local) return { kind: "offline" as const, enabled: false };
  const saved =
    row || !deps.env?.localSttToken ? await loadCompanyVoice(deps, actor, provider) : null;
  if (row && !saved) return { kind: "offline" as const, enabled: false };
  const target = op === "transcribe" ? local.stt : local.tts;
  if (!target || (op === "synthesize" && !row?.voiceId))
    return { kind: "offline" as const, enabled: false };
  const secret = saved ? parseOpenAiCompatibleVoiceSecret(saved.apiKey) : undefined;
  const token = secret
    ? op === "transcribe" && secret.sttBaseUrl
      ? secret.sttApiKey
      : secret.apiKey
    : deps.env?.localSttToken;
  // An older compatible record is local only if the adapter accepts its exact pinned targets.
  if (saved && !matchesLocalVoice(saved.apiKey, local))
    return { kind: "offline" as const, enabled: false };
  const kind = await cachedHealth(target, token);
  if (kind !== "verified") return { kind, enabled: false };
  let apiKey =
    saved?.apiKey ??
    serializeOpenAiCompatibleVoiceSecret(
      { baseUrl: local.stt.origin, sttModel: local.stt.model, apiKey: token },
      undefined,
      { localVoice: local, dictationOnly: true },
    );
  // With no dynamic prompt the adapter falls back to the connection's saved vocabulary.
  if (op === "transcribe" && secret?.transcriptionVocabulary) {
    apiKey = JSON.stringify({
      ...secret,
      transcriptionVocabulary: localHotwords(
        secret.transcriptionVocabulary.normalize("NFKC").split(/[,、;\r\n\t]+/),
      ),
    });
  }
  return {
    kind,
    enabled: true,
    connection: {
      cred: { provider, voiceId: row?.voiceId ?? "", speechModel: row?.speechModel ?? "" },
      apiKey,
      linked: false,
      deployment: false,
      local: true,
    },
  };
}

export async function resolveEnterpriseCredential(
  deps: VoiceDeps,
  actor: PolicyActor,
  operation: Operation,
) {
  const route = await enterpriseVoice(deps, actor, operation);
  if (!route.enabled) return null;
  if (route.kind === "verified") return route.connection;
  if (route.kind !== "external") return null;
  const loaded = await loadCompanyVoice(deps, actor, route.row.provider);
  if (!loaded) return null;
  const server =
    loaded.cred.provider === OPENAI_COMPATIBLE_VOICE_PROVIDER_ID
      ? openAiCompatibleVoiceServer(loaded.apiKey)
      : undefined;
  const recipient = aiRecipient({
    provider: loaded.cred.provider,
    use: "voice",
    baseUrl: (operation === "transcribe" && server?.sttEndpoint) || server?.endpoint,
  });
  if (
    recipient &&
    !(await deps.prisma.aiDataConsent.findFirst({
      where: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        recipientKey: recipient.key,
        version: AI_DISCLOSURE_VERSION,
      },
      select: { recipientKey: true },
    }))
  )
    throw new ClientError("FORBIDDEN", "请先确认语音数据的外部接收方", "AI_CONSENT_REQUIRED");
  return loaded;
}
