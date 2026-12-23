import type { MediaGenerationProvider, SecretStore } from "@rakazo/adapter-kit";
import type { MediaModelRole, ModelRoleSettings } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  appliedModelRole,
  companyWorkspaceOrg,
  JsonColumnMismatchError,
  newestModelCredentialOrder,
  readJsonColumn,
  reportJsonColumnOnce,
  runAsSystem,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { z } from "zod";
import {
  modelProviderAllowed,
  modelProviderAllowlist,
} from "../models/model-provider-allowlist.js";
import type { ModelProviderDefinition } from "../models/model-provider-registry.js";
import { modelProviderDefinition, modelProviders } from "../models/model-provider-registry.js";
import { selectedOrganizationModelConnection } from "../models/model-roles.js";
import { parseModelSecret } from "../models/model-secret.js";
import {
  domesticKind,
  imageSizeForRate,
  isDomestic,
  premiumVideo,
  publishedId,
  TARIFF_VERSION,
  unknownSeedance,
} from "../providers/media/domestic-media-catalog.js";
import { OPENAI_IMAGE_MODELS } from "../providers/media/openai/openai-media.js";
import { openRouterMediaKind } from "../providers/media/openrouter/openrouter-media.js";
import type { MediaKind } from "./media-models.js";

/**
 * What made a generation, saved on its job: the run owner's own model connection, which costs
 * them nothing on Rakazo's side, or the deployment's hosted provider, which metering charges.
 */
export const mediaSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("connection"),
    connectionId: z.string().min(1),
    model: z.string().min(1),
    sku: z.string().optional(),
    revision: z.number().int().optional(),
    tariff: z.string().optional(),
  }),
  z.object({ kind: z.literal("hosted") }),
]);
export type MediaSourceRecord = z.infer<typeof mediaSourceSchema>;

const HOSTED: MediaSourceRecord = { kind: "hosted" };

const mediaJobRequestSchema = z.object({ mediaSource: mediaSourceSchema });

/** Where a media job was made; undefined when its saved request is unreadable. */
export function readMediaJobSource(job: { id: string; request: unknown }) {
  try {
    return readJsonColumn(
      mediaJobRequestSchema,
      job.request,
      { table: "external_effects", column: "request", id: job.id },
      "reject",
    ).mediaSource;
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("Unreadable media job request", error.row);
    return undefined;
  }
}

export interface ResolvedMediaSource {
  record: MediaSourceRecord;
  provider: MediaGenerationProvider;
}

/** Where a run's media of one kind comes from, settled only when a tool first uses it. */
export type MediaSource = () => Promise<ResolvedMediaSource | undefined>;

export interface RunMediaSources {
  image?: MediaSource;
  video?: MediaSource;
}

export interface MediaSourceDeps {
  prisma: Pick<
    PrismaClient,
    | "userModelCredential"
    | "secret"
    | "spaceSettingOverride"
    | "userModelRoleChoice"
    | "spaceModelRoleChoice"
  >;
  secretStore: Pick<SecretStore, "load">;
  /** The deployment-wide provider, used when the owner has no connection that makes the media. */
  mediaGeneration?: MediaGenerationProvider;
}

type ConnectionMedia = NonNullable<ModelProviderDefinition["media"]>;

export function connectionMedia(provider: string): ConnectionMedia | undefined {
  if (!modelProviderAllowed(modelProviderAllowlist(), provider)) return undefined;
  return modelProviderDefinition(provider)?.media;
}

/** The pool advertises only media identifiers known locally, without remote catalog I/O under a lock. */
export function enterpriseMediaKind(
  provider: string,
  modelId: string,
  policy?: { sku?: string; purpose?: string },
): MediaModelRole | undefined {
  const media = connectionMedia(provider);
  if (!media) return undefined;
  if (isDomestic(provider)) {
    const kind = domesticKind(provider, modelId, policy?.sku);
    return policy?.purpose && policy.purpose !== kind ? undefined : kind;
  }
  if (provider === "openrouter") return openRouterMediaKind(modelId);
  if (
    media.images?.defaultModel.id === modelId ||
    (provider === "openai" && OPENAI_IMAGE_MODELS.some((model) => model.id === modelId))
  )
    return "image";
  if (media.video?.defaultModel.id === modelId) return "video";
  return undefined;
}

export const ROLE_KIND = { image: "images", video: "video" } as const satisfies Record<
  MediaModelRole,
  MediaKind
>;

/** The owner's connections whose provider makes some media, newest first. */
export async function mediaConnections(
  prisma: Pick<PrismaClient, "userModelCredential">,
  userId: string,
) {
  if (companyWorkspaceOrg()) return [];
  const connections = await prisma.userModelCredential.findMany({
    where: { userId, provider: { in: Object.keys(modelProviders).filter(connectionMedia) } },
    orderBy: newestModelCredentialOrder,
    select: { id: true, provider: true, label: true },
  });
  return connections.flatMap((connection) => {
    const media = connectionMedia(connection.provider);
    return media ? [{ ...connection, media }] : [];
  });
}
export type MediaConnection = Awaited<ReturnType<typeof mediaConnections>>[number];

/**
 * The connection and model a kind of media runs on: the member's choice while its connection
 * remains and makes that media, otherwise the newest connection that does, with its default.
 */
export function mediaChoice(
  role: MediaModelRole,
  connections: MediaConnection[],
  chosen: { credentialId?: string; modelId: string } | null,
): { connection: MediaConnection; model: string } | undefined {
  const kind = ROLE_KIND[role];
  const pinned = connections.find((item) => item.id === chosen?.credentialId);
  if (chosen && pinned?.media[kind]) return { connection: pinned, model: chosen.modelId };
  const newest = connections.find((item) => item.media[kind]);
  return newest && { connection: newest, model: newest.media[kind]!.defaultModel.id };
}

/** Builds the connection's media provider from its stored key; undefined once it is gone. */
async function connectionProvider(
  deps: MediaSourceDeps,
  userId: string,
  connectionId: string,
  models: { imageModel?: string; videoModel?: string },
): Promise<MediaGenerationProvider | undefined> {
  const connection = await deps.prisma.userModelCredential.findFirst({
    where: { id: connectionId, userId },
    select: { provider: true, secretId: true },
  });
  const media = connection && connectionMedia(connection.provider);
  if (!media) return undefined;
  const row = await deps.prisma.secret.findFirst({
    where: { id: connection.secretId, userId, spaceId: null },
  });
  if (!row) return undefined;
  const plaintext = await deps.secretStore.load(row.ciphertext, row.id);
  let secret: ReturnType<typeof parseModelSecret>;
  try {
    secret = parseModelSecret(plaintext);
  } catch {
    // A secret that decrypts but does not parse is as unusable as a removed connection.
    getLogger().warn("media.connection_secret_unreadable", { "media.connection_id": connectionId });
    return undefined;
  }
  return secret.kind === "api_key"
    ? media.create({ apiKey: secret.key, zeroDataRetention: secret.zeroDataRetention, ...models })
    : undefined;
}

/** The provider that made, or will keep checking, a video job saved with this source. */
export function mediaVideoProviderForSource(
  deps: MediaSourceDeps,
  userId: string,
  source: MediaSourceRecord,
  spaceId?: string,
  botId?: string,
): Promise<MediaGenerationProvider | undefined> {
  if (companyWorkspaceOrg()) {
    if (!spaceId || source.kind !== "connection") return Promise.resolve(undefined);
    return enterpriseMedia(deps, { userId, spaceId, botId }, "video").then((item) =>
      item?.record.kind === "connection" &&
      item.record.connectionId === source.connectionId &&
      item.record.model === source.model &&
      publishedId(item.record.sku ?? "") === publishedId(source.sku ?? "") &&
      item.record.revision === source.revision &&
      item.record.tariff === source.tariff
        ? item.provider
        : undefined,
    );
  }
  return source.kind === "hosted"
    ? Promise.resolve(deps.mediaGeneration)
    : connectionProvider(deps, userId, source.connectionId, { videoModel: source.model });
}

type Scope = { userId: string; spaceId: string; botId?: string };
type Seat = {
  id: string;
  provider: string;
  modelId: string;
  revision: number;
  sku: string | null;
  purpose: string | null;
  imageSize: string | null;
  premium: boolean;
  premiumMapping?: boolean;
  authorizedBy?: string | null;
};
async function enterpriseSeat(deps: MediaSourceDeps, scope: Scope, role: MediaModelRole) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const db = deps.prisma as PrismaClient;
  const position = role === "image" ? 0 : 1;
  // Fixed seats, never a fallback list. Only the server-managed map and live grants are trusted.
  const [seat] = await runAsSystem(
    "verify enterprise media seat and SKU",
    () => db.$queryRaw<Seat[]>`
 SELECT r.id,r.provider,r."modelId",p.revision,
 coalesce(to_jsonb(p)->>'sku',to_jsonb(r)->>'sku',to_jsonb(p)->>'media_sku') AS sku,
 coalesce(to_jsonb(p)->>'purpose',to_jsonb(r)->>'purpose') AS purpose,
 coalesce(to_jsonb(p)->>'image_size',to_jsonb(r)->>'imageSize') AS "imageSize",
 (to_jsonb(p)->>'premium_video')::boolean AS "premiumMapping",
 to_jsonb(p)->>'premium_authorized_by' AS "authorizedBy",
 coalesce(b.allow_premium_video AND m.role IN ('admin','owner') AND b.updated_by IS NOT NULL,false) AS premium
 FROM torchling_governance.enterprise_role_models r
 JOIN torchling_governance.enterprise_model_map p ON p.org=r."organizationId" AND p.connection=r.id AND p.enabled
 JOIN public.member m ON m."organizationId"=p.org AND m."userId"=${scope.userId}
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 LEFT JOIN torchling_governance.org_monthly_budgets b ON b.org_id=p.org
 WHERE p.org=${org} AND r.role='media' AND r.position=${position}
 AND m.role IN ('admin','owner','member')
 AND EXISTS(SELECT FROM torchling_governance.visible_workspaces(p.org,m."userId") v WHERE v.id=${scope.spaceId})`,
  );
  if (
    !seat?.id ||
    ((premiumVideo(seat.modelId) || premiumVideo(seat.sku) || seat.premiumMapping) && !seat.premium)
  )
    return;
  // Opaque IDs are provisional until the sealed credential has been reauthorized and read.
  if (unknownSeedance(seat.modelId)) return;
  const known = enterpriseMediaKind(seat.provider, seat.modelId);
  if ((known && known !== role) || (!known && !isDomestic(seat.provider))) return;
  return { ...seat, credentialId: `organization:media:${seat.id}` };
}

const sealedMedia = z.object({
  mediaKind: z.enum(["image", "video"]),
  supportsImages: z.literal(false).optional(),
  sku: z.string().min(1).optional(),
  premiumEnabled: z.boolean().optional(),
  premiumEnabledBy: z.string().trim().min(1).optional(),
  priceVersion: z.string().min(1).max(100).optional(),
  priceCny: z
    .strictObject({
      perImage: z.number().nonnegative().optional(),
      perSecond: z.number().nonnegative().optional(),
      perMillionVideoTokens: z.number().nonnegative().optional(),
      validUntil: z.iso.datetime().optional(),
    })
    .optional(),
});
// Also works during a rolling update where parseModelSecret still strips this field.
function mediaMetadata(plaintext: string) {
  if (!plaintext.trimStart().startsWith("{")) return;
  try {
    const parsed = z.object({ enterprise: sealedMedia.optional() }).parse(JSON.parse(plaintext));
    return parsed.enterprise;
  } catch {
    throw Error("企业媒体授权信息无效");
  }
}

/** Resolve the active media grant again for each call, including polling. */
async function enterpriseMedia(
  deps: MediaSourceDeps,
  scope: Scope,
  role: MediaModelRole,
): Promise<ResolvedMediaSource | undefined> {
  const primary = await enterpriseSeat(deps, scope, role);
  if (!primary) return;
  const media = connectionMedia(primary.provider);
  if (!media?.[ROLE_KIND[role]]) return;
  const row = await selectedOrganizationModelConnection(
    deps.prisma as PrismaClient,
    scope,
    primary.credentialId,
    primary.provider,
    primary.modelId,
  );
  if (!row) return undefined;
  const plaintext = await deps.secretStore.load(row.ciphertext, row.secretId);
  const secret = parseModelSecret(plaintext);
  if (secret.kind !== "api_key" || !secret.key.trim()) return undefined;
  const metadata =
    "enterprise" in secret && secret.enterprise
      ? sealedMedia.parse(secret.enterprise)
      : mediaMetadata(plaintext);
  const model = primary.modelId;
  const sku = publishedId(metadata?.sku ?? primary.sku ?? model);
  if (
    (/^ep-/i.test(model) && !metadata?.sku) ||
    (primary.sku && publishedId(primary.sku) !== sku) ||
    (primary.purpose && primary.purpose !== role) ||
    (metadata && metadata.mediaKind !== role) ||
    (metadata?.priceCny?.validUntil && Date.parse(metadata.priceCny.validUntil) <= Date.now()) ||
    enterpriseMediaKind(primary.provider, model, { sku, purpose: role }) !== role
  )
    return;
  if (sku === "wan2.7-image") throw Error("该图片档尚未核价，暂不可用");
  const premium = premiumVideo(sku) || premiumVideo(model);
  if (premium) {
    if (
      !primary.premium ||
      !primary.premiumMapping ||
      !primary.authorizedBy ||
      !metadata?.premiumEnabled ||
      metadata.premiumEnabledBy !== primary.authorizedBy
    )
      return;
  } else if (primary.premiumMapping || metadata?.premiumEnabled) return;
  const price = metadata?.priceCny;
  const provider = media.create({
    apiKey: secret.key,
    zeroDataRetention: secret.zeroDataRetention,
    sku,
    imageSize:
      primary.imageSize ??
      (price?.perImage === undefined ? undefined : imageSizeForRate(sku, price.perImage)),
    allowPremiumVideo: premium,
    ...(role === "image" ? { imageModel: model } : { videoModel: model }),
  });
  // A sealed price can select a published image tier. Never silently substitute
  // a different rate/unit or use an arbitrary low price as a spending bound.
  if (price && isDomestic(primary.provider)) {
    const expected = provider.priceCny?.[role];
    const quoted = [price.perImage, price.perSecond, price.perMillionVideoTokens];
    const index = expected?.unit === "image" ? 0 : expected?.unit === "second" ? 1 : 2;
    if (
      !expected ||
      !metadata?.priceVersion ||
      quoted[index] !== expected.rate ||
      quoted.some((value, i) => value !== undefined && i !== index)
    )
      return;
  }
  return {
    record: {
      kind: "connection",
      connectionId: primary.credentialId,
      model,
      revision: primary.revision,
      ...(isDomestic(primary.provider)
        ? {
            sku,
            tariff: metadata?.priceVersion
              ? `${TARIFF_VERSION}/${metadata.priceVersion}`
              : TARIFF_VERSION,
          }
        : {}),
    },
    provider,
  };
}

export async function resolveRunMediaSources(
  deps: MediaSourceDeps,
  scope: Scope,
): Promise<RunMediaSources> {
  if (companyWorkspaceOrg()) {
    const [image, video] = await Promise.all([
      enterpriseSeat(deps, scope, "image"),
      enterpriseSeat(deps, scope, "video"),
    ]);
    const source = (role: MediaModelRole) =>
      (role === "image" ? image : video)
        ? async () => {
            const value = await enterpriseMedia(deps, scope, role);
            if (!value) throw Error("企业媒体模型未授权或已停用");
            return value;
          }
        : undefined;
    return { image: source("image"), video: source("video") };
  }
  const connections = await mediaConnections(deps.prisma, scope.userId);
  // A choice can only name a connection, so without one there is nothing to read.
  const [image, video] = connections.length
    ? await Promise.all([
        appliedModelRole(deps.prisma, scope, "image"),
        appliedModelRole(deps.prisma, scope, "video"),
      ])
    : [null, null];
  const hosted = deps.mediaGeneration;
  const source = (
    role: MediaModelRole,
    chosen: ModelRoleSettings | null,
  ): MediaSource | undefined => {
    const kind = ROLE_KIND[role];
    const fallback = hosted?.capabilities[kind] ? { record: HOSTED, provider: hosted } : undefined;
    const choice = mediaChoice(role, connections, chosen?.primary ?? null);
    if (!choice) return fallback && (() => Promise.resolve(fallback));
    const { connection, model } = choice;
    let own: Promise<MediaGenerationProvider | undefined> | undefined;
    return async () => {
      // A failed key lookup is not kept, so a later call in the same turn tries it again.
      own ??= connectionProvider(
        deps,
        scope.userId,
        connection.id,
        role === "image" ? { imageModel: model } : { videoModel: model },
      ).catch((error: unknown) => {
        own = undefined;
        throw error;
      });
      const provider = await own;
      // A connection removed or left unreadable since leaves the media to the deployment.
      return provider
        ? { record: { kind: "connection", connectionId: connection.id, model }, provider }
        : fallback;
    };
  };
  return { image: source("image", image), video: source("video", video) };
}
