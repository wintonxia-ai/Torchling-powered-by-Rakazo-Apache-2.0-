import { createHash } from "node:crypto";
import type { SecretStore } from "@rakazo/adapter-kit";
import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import {
  listPiCatalog,
  modelCredentialDto,
  modelProviderAllowed,
  modelProviderAllowlist,
  catalogModelAvailableForAuth,
} from "@rakazo/adapters";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";

type Db = Pick<PrismaClient, "$queryRaw">;
type Source = {
  id: string;
  provider: string;
  label: string;
  supportsImages: boolean;
  secretId: string;
  ciphertext: string;
  defaultModel: string | null;
  roles: string[];
};
type Candidate = {
  id: string;
  label: string;
  provider: string;
  modelId: string;
  connectionName: string;
  credentialId: string;
  sourceSecretId: string;
  supportsImages: boolean;
};

/** Only the authenticated administrator's model connections are eligible. The picker receives metadata. */
export async function accountRouterModels(
  db: Db,
  secrets: Pick<SecretStore, "load">,
  org: string,
  user: string,
) {
  const sources = await db.$queryRaw<Source[]>`
    SELECT c.id,c.provider,c.label,c."supportsImages",s.id AS "secretId",s.ciphertext,p."modelId" AS "defaultModel",
      ARRAY(SELECT r."modelId" FROM public.user_model_role_choices r WHERE r."userId"=c."userId" AND r."credentialId"=c.id
        UNION SELECT r."modelId" FROM public.space_model_role_choices r JOIN public.spaces sp ON sp.id=r."spaceId"
          WHERE r."userId"=c."userId" AND r."credentialId"=c.id AND sp."organizationId"=${org}
        UNION SELECT r."modelId" FROM public.space_model_preferences r JOIN public.spaces sp ON sp.id=r."spaceId"
          WHERE r."userId"=c."userId" AND r."credentialId"=c.id AND sp."organizationId"=${org} AND r."modelId" IS NOT NULL) AS roles
    FROM public.user_model_credentials c
    JOIN public.secrets s ON s.id=c."secretId" AND s."userId"=c."userId" AND s.kind='model' AND s."spaceId" IS NULL AND s."organizationId" IS NULL
    LEFT JOIN public.user_model_preferences p ON p."credentialId"=c.id AND p."userId"=c."userId"
    WHERE c."userId"=${user} ORDER BY c.label,c.id`;
  const catalog = listPiCatalog();
  const allowlist = modelProviderAllowlist();
  const models: Candidate[] = [];
  for (const source of sources) {
    if (!modelProviderAllowed(allowlist, source.provider)) continue;
    let dto;
    try {
      dto = modelCredentialDto(source, await secrets.load(source.ciphertext, source.secretId));
    } catch (error) {
      if (error instanceof SecretStoreUnavailableError) throw error;
      continue; // As in the native picker, one unreadable connection does not hide the others.
    }
    if (!dto.hasKey || (dto.authKind !== "api_key" && dto.authKind !== "openai_compatible"))
      continue;
    const entries = catalog.filter((e) => e.provider === dto.provider && !e.placeholder);
    const configured =
      dto.authKind === "openai_compatible"
        ? [...(dto.enabledModelIds ?? []), dto.modelId]
        : [dto.modelId, ...source.roles];
    const ids = new Set(configured.filter((id): id is string => !!id));
    if (!ids.size && dto.authKind === "api_key") for (const entry of entries) ids.add(entry.id);
    for (const modelId of ids) {
      const entry = entries.find((e) => e.id === modelId);
      if (!catalogModelAvailableForAuth(dto.provider, modelId, dto.authKind, entry?.auth)) continue;
      const id =
        "tm_" +
        createHash("sha256")
          .update(JSON.stringify([org, source.id, modelId]))
          .digest("hex");
      models.push({
        id,
        provider: source.provider,
        modelId,
        label: entry?.label || modelId,
        connectionName: source.label,
        credentialId: source.id,
        sourceSecretId: source.secretId,
        supportsImages:
          dto.visionModelIds?.includes(modelId) ??
          entry?.images ??
          (source.supportsImages && source.defaultModel === modelId),
      });
    }
  }
  return models.sort(
    (a, b) => a.label.localeCompare(b.label) || a.connectionName.localeCompare(b.connectionName),
  );
}

export function pickerCandidate({ id, label, provider, modelId, connectionName }: Candidate) {
  return { id, label, provider, modelId, connectionName };
}

/** Link only this model. Native organization connections remain managed through the existing organization settings. */
export async function enableAccountRouterModel(
  db: Db,
  org: string,
  user: string,
  model: Candidate | undefined,
) {
  if (!model) throw new ClientError("BAD_REQUEST", "这条模型连接已不可用，请重新选择");
  const [linked] = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO public.organization_model_connections(id,"organizationId",provider,"modelId",label,"supportsImages","secretId",ciphertext,"torchlingCredentialId","torchlingMemberId")
    SELECT ${model.id},m."organizationId",c.provider,${model.modelId},${model.label},${model.supportsImages},'','',c.id,m.id
    FROM public.user_model_credentials c JOIN public.member m ON m."userId"=c."userId"
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    WHERE c.id=${model.credentialId} AND c."secretId"=${model.sourceSecretId} AND c."userId"=${user} AND c.provider=${model.provider}
      AND m."organizationId"=${org} AND m.role IN ('owner','admin')
    ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label, "supportsImages"=EXCLUDED."supportsImages"
      WHERE organization_model_connections."organizationId"=EXCLUDED."organizationId"
        AND organization_model_connections."torchlingCredentialId"=EXCLUDED."torchlingCredentialId"
        AND organization_model_connections."torchlingMemberId"=EXCLUDED."torchlingMemberId"
    RETURNING id`;
  if (!linked) throw new ClientError("CONFLICT", "连接或成员资格已变更，请重新载入");
  return linked.id;
}
