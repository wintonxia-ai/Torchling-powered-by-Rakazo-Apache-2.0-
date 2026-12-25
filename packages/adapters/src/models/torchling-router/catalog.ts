import type { SecretStore } from "@rakazo/adapter-kit";
import { AI_DISCLOSURE_VERSION, OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { aiRecipient } from "../ai-consent.js";
import { modelProviderAllowed, modelProviderAllowlist } from "../model-provider-allowlist.js";
import { selectedOrganizationModelConnection } from "../model-roles.js";
import { parseModelSecret } from "../model-secret.js";
import { connectionModelSettings } from "../model-settings.js";
import { modelAcceptsImageInput } from "../model-vision.js";
import { builtinVersion } from "./plugin.js";
import type { Deps } from "./turn-routing.js";
import { authorizedModel } from "./turn-routing.js";

type Reader = Pick<PrismaClient, "$queryRaw">;
export type RouterSetting = { base: string | null; version: string; revision: number };
export type RouterConnection = { id: string; label: string; provider: string; modelId: string };
export type RouterVisionConnection = RouterConnection & {
  supportsImages: boolean;
  role?: "main" | "computer" | string;
  connectionId?: string;
};

/** Organization connectionId expected by selectedOrganizationModelConnection for a role choice. */
export function visionConnectionId(
  choice: Pick<RouterVisionConnection, "id" | "role" | "connectionId">,
): string {
  if (choice.connectionId) return choice.connectionId;
  return choice.role && choice.role !== "main"
    ? `organization:${choice.role}:${choice.id}`
    : `organization:${choice.id}`;
}
export type RouterVisionScope = {
  spaceId: string;
  userId: string;
  botId: string;
  publicConversation?: string;
};
export type RouterVisionOptions = {
  deps?: Pick<Deps, "prisma" | "secretStore" | "runtime">;
  secretStore?: Pick<SecretStore, "load">;
  authorize?: (choice: RouterVisionConnection) => Promise<boolean> | boolean;
};

export const NO_VISION_BRIDGE_MESSAGE =
  "当前模型不支持直接看图，且企业模型池暂未配置可用的视觉桥接模型，请切换支持视觉的模型或联系管理员配置后再试。";
export const VISION_BRIDGE_FAILED_MESSAGE =
  "当前模型不支持直接看图，自动图转文桥接暂时不可用或已超时，请稍后重试，或切换支持视觉的模型后再试。";

async function isMemberAuthorizedForChoice(
  db: PrismaClient,
  org: string,
  scope: RouterVisionScope,
  choice: RouterVisionConnection,
  baseUrl: string | undefined,
  options?: RouterVisionOptions,
): Promise<boolean> {
  if (options?.authorize) return Boolean(await options.authorize(choice));
  if (options?.deps) {
    return authorizedModel(
      options.deps as Deps,
      { ...scope, taskId: "", messageRef: "" },
      {
        provider: choice.provider,
        id: choice.modelId,
        connectionId: visionConnectionId(choice),
      },
    );
  }
  if (options?.secretStore && typeof db.aiDataConsent?.findFirst === "function") {
    if (choice.provider === "scripted") return true;
    const recipient = aiRecipient({ provider: choice.provider, baseUrl, use: "model" });
    if (!recipient) return false;
    if (scope.publicConversation) {
      const matches = await db.$queryRaw<{ ok: number }[]>`
        SELECT 1 AS ok FROM torchling_governance.bot_dm d
        JOIN torchling_governance.bot_dm_model_consents c ON c.conversation = d.id
        JOIN public.member m ON m.id = c.membership AND m."organizationId" = d.org AND m."userId" = d.member_id
        WHERE d.id = ${scope.publicConversation}::uuid AND d.bot = ${scope.botId} AND d.member_id = ${scope.userId}
          AND d.org = ${org} AND c.space = ${scope.spaceId} AND c.recipient = ${recipient.key} AND c.version = ${AI_DISCLOSURE_VERSION}`;
      if (matches.length) return true;
    }
    return Boolean(
      await db.aiDataConsent.findFirst({
        where: {
          userId: scope.userId,
          spaceId: scope.spaceId,
          recipientKey: recipient.key,
          version: AI_DISCLOSURE_VERSION,
        },
        select: { recipientKey: true },
      }),
    );
  }
  return true;
}

/** Only published organization vision connections that this tenant and member are authorized to use. */
export async function routerVisionConnection(
  db: PrismaClient,
  org: string,
  scope: RouterVisionScope,
  options?: RouterVisionOptions,
): Promise<RouterVisionConnection | null> {
  // Query the governed role-model view directly (no RLS-locked organization_model_connections join)
  // and include both main and computer vision roles so enterprise vision pools (e.g. qwen4-35b-a3b
  // assigned to computer) are discoverable under tenant RLS as well as system contexts.
  const candidates = await db.$queryRaw<
    Array<RouterVisionConnection & { position?: number | null }>
  >`
    SELECT r.id, r."organizationId", r.provider, r."modelId", r.label, r.role, r."position", r."supportsImages"
    FROM torchling_governance.enterprise_role_models_with_access r
    WHERE r."organizationId" = ${org}
      AND r.role IN ('main', 'computer')
      AND NOT r.admin_only
    ORDER BY r."supportsImages" DESC,
      CASE WHEN r.role = 'main' THEN 0 ELSE 1 END,
      r."position" ASC,
      r.id ASC`;
  const roleRank = (role: string | undefined) => (role === "computer" ? 1 : 0);
  const ordered = [...candidates].sort(
    (a, b) =>
      Number(Boolean(b.supportsImages)) - Number(Boolean(a.supportsImages)) ||
      roleRank(a.role) - roleRank(b.role) ||
      (a.position ?? 0) - (b.position ?? 0) ||
      a.id.localeCompare(b.id),
  );
  const allowlist = modelProviderAllowlist();
  const secretStore = options?.deps?.secretStore ?? options?.secretStore;
  for (const choice of ordered) {
    if (!modelProviderAllowed(allowlist, choice.provider)) continue;
    const connectionId = visionConnectionId(choice);
    const connection = await selectedOrganizationModelConnection(
      db,
      scope,
      connectionId,
      choice.provider,
      choice.modelId,
    );
    if (!connection) continue;
    let effectiveImages: boolean | undefined = connection.supportsImages ?? choice.supportsImages;
    let baseUrl: string | undefined;
    if (secretStore) {
      try {
        const secret = parseModelSecret(
          await secretStore.load(connection.ciphertext, connection.secretId),
        );
        if (secret.kind === "oauth") continue;
        if (secret.enterprise?.mediaKind) continue;
        if (
          (choice.provider === OPENAI_COMPATIBLE_PROVIDER_ID) !==
          (secret.kind === "openai_compatible")
        )
          continue;
        if (secret.kind === "openai_compatible" && URL.canParse(secret.baseUrl)) {
          baseUrl = secret.baseUrl;
        }
        effectiveImages = connectionModelSettings(secret, choice.provider, choice.modelId, {
          defaultModel: choice.modelId,
          supportsImages: connection.supportsImages,
          enterprise: true,
        }).images;
      } catch {
        continue;
      }
    }
    if (
      effectiveImages === false ||
      !modelAcceptsImageInput(choice.provider, choice.modelId, effectiveImages)
    )
      continue;
    const resolvedChoice: RouterVisionConnection = {
      id: choice.id,
      label: choice.label,
      provider: choice.provider,
      modelId: choice.modelId,
      ...(choice.role ? { role: choice.role } : {}),
      connectionId,
      supportsImages: true,
    };
    if (!(await isMemberAuthorizedForChoice(db, org, scope, resolvedChoice, baseUrl, options)))
      continue;
    return resolvedChoice;
  }
  return null;
}
export async function routerSettings(db: Reader, org: string): Promise<RouterSetting> {
  const [row] = await db.$queryRaw<
    RouterSetting[]
  >`SELECT base_connection AS base,version,revision FROM torchling_governance.router_settings WHERE org=${org}`;
  return row ?? { base: null, version: builtinVersion, revision: 0 };
}
export async function routerVersion(db: Reader, org: string, version: string) {
  const [row] = await db.$queryRaw<
    { source: string; digest: string }[]
  >`SELECT source,digest FROM torchling_governance.router_versions WHERE org IN ('',${org}) AND version=${version} ORDER BY org LIMIT 1`;
  return row;
}
export async function routerConnection(db: Reader, org: string, id: string) {
  const [row] = await db.$queryRaw<
    RouterConnection[]
  >`SELECT id, label,provider,"modelId" FROM torchling_governance.available_router_models WHERE "organizationId"=${org} AND id=${id}`;
  return row;
}
