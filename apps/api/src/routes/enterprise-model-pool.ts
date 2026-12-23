import {
  assertModelProviderAllowed,
  authorizedEnterpriseMedia,
  enterpriseMediaPurpose,
  enterpriseOptions,
  enterprisePresets,
  parseModelSecret,
  serializeModelSecret,
  validateModelAuthAvailability,
} from "@rakazo/adapters";
import type { Actor, EnterpriseModelMetadata, ModelConnectInput } from "@rakazo/contracts";
import { ENTERPRISE_MEDIA_SLOTS, OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg, runAsSystemInTransaction } from "@rakazo/db";
import { createModelConnector } from "../models/model-credentials.js";
import type { RouterContext } from "./context.js";

type Tx = Prisma.TransactionClient;
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

async function snapshot(tx: Tx, org: string) {
  const [event] = await tx.$queryRaw<
    { revision: number }[]
  >`SELECT coalesce(max(revision),0) AS revision
 FROM torchling_governance.enterprise_model_events WHERE org=${org}`;
  const connections = await tx.$queryRaw<
    {
      id: string;
      provider: string;
      modelId: string;
      label: string;
      enabled: boolean;
      source: string;
      secretId: string;
      ciphertext: string;
      supportsImages: boolean;
      groupSize: number;
    }[]
  >`
 SELECT c.id,c.provider,c."modelId",c.label,c."secretId",c.ciphertext,c."supportsImages",p.source,p.enabled,(count(*) OVER (PARTITION BY p.source))::int AS "groupSize"
 FROM torchling_governance.enterprise_model_map p JOIN public.organization_model_connections c
 ON c.id=p.connection AND c."organizationId"=p.org AND p.model=c."modelId"
 WHERE p.org=${org} AND c."torchlingCredentialId" IS NULL AND c."torchlingMemberId" IS NULL ORDER BY c."createdAt",c.id`;
  const roles = await tx.$queryRaw<
    { id: string; role: "main" | "approval" | "computer" | "media"; position: number }[]
  >`
 SELECT connection AS id,role,position FROM torchling_governance.enterprise_model_roles WHERE org=${org} ORDER BY role,position`;
  const [budget] = await tx.$queryRaw<
    { amount: string }[]
  >`SELECT monthly_budget_cny::text AS amount FROM torchling_governance.enterprise_model_budgets WHERE org=${org}`;
  return {
    revision: event!.revision,
    connections,
    roles,
    monthlyBudgetCny: Number(budget?.amount ?? 0),
  };
}

async function withEnterprisePool<T>(
  prisma: PrismaClient,
  actor: Actor,
  fn: (tx: Tx, org: string, state: Snapshot) => Promise<T>,
) {
  const org = companyWorkspaceOrg();
  if (!org) throw new ClientError("FORBIDDEN", "企业模型池未启用");
  return prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM public.organization WHERE id=${org} FOR UPDATE`;
      if (!locked.length || (await companyPolicyOrg(tx, actor, true)) !== org)
        throw new ClientError("FORBIDDEN", "仅企业管理员可管理云模型");
      return runAsSystemInTransaction(tx, "manage one authorized enterprise model pool", async () =>
        fn(tx, org, await snapshot(tx, org)),
      );
    },
    { isolationLevel: "ReadCommitted" },
  );
}
function changed(): never {
  throw new ClientError("CONFLICT", "模型池已变化，请刷新后再试");
}

type Entry = Snapshot["connections"][number];
type Secrets = RouterContext["deps"]["secrets"];
async function decode(secrets: Secrets, c: Entry) {
  const secret = parseModelSecret(await secrets.load(c.ciphertext, c.secretId));
  if (
    secret.kind === "oauth" ||
    (secret.kind === "openai_compatible") !== (c.provider === OPENAI_COMPATIBLE_PROVIDER_ID) ||
    !(secret.kind === "api_key" ? secret.key : secret.apiKey)?.trim()
  )
    throw new ClientError("BAD_REQUEST", "企业连接密钥无效");
  return secret;
}
async function describe(secrets: Secrets, c: Entry) {
  const { id, provider, modelId, label, enabled, groupSize, supportsImages } = c;
  const legacy = enterpriseMediaPurpose(provider, modelId);
  const fields = { id, provider, modelId, label, enabled, groupSize, supportsImages };
  try {
    const secret = await decode(secrets, c);
    const info = secret.enterprise;
    const mediaKind = info?.mediaKind ?? legacy;
    const invalid = !!(
      (info && info.supportsImages !== supportsImages) ||
      (mediaKind && authorizedEnterpriseMedia(provider, modelId, info) !== mediaKind) ||
      (secret.kind === "openai_compatible" &&
        supportsImages &&
        secret.listedModels?.[modelId]?.images === false)
    );
    return {
      ...fields,
      media: !!mediaKind,
      mediaKind,
      sku: info?.sku,
      priceCny: info?.priceCny,
      premiumEnabled: info?.premiumEnabled,
      invalid,
    };
  } catch {
    return { ...fields, media: !!legacy, mediaKind: legacy, invalid: true };
  }
}

export function enterprisePoolRoutes({ deps, authed, codexCatalog }: RouterContext) {
  const procedures = authed.models.organizationConnections;
  const connector = createModelConnector(deps, codexCatalog);
  const read = (actor: Actor) =>
    withEnterprisePool(deps.prisma, actor, async (_tx, _org, state) => state);
  return {
    pool: procedures.pool.handler(async ({ context: { actor } }) => {
      const state = await read(actor);
      return {
        ...state,
        presets: enterprisePresets,
        connections: await Promise.all(state.connections.map((c) => describe(deps.secrets, c))),
      };
    }),
    managePool: procedures.managePool.handler(async ({ context: { actor }, input, signal }) => {
      const before = await read(actor);
      if (before.revision !== input.revision) changed();
      const version = String(before.revision + 1);
      const selected =
        "id" in input ? before.connections.find((c) => c.id === input.id) : undefined;
      if ("id" in input && !selected) throw new ClientError("NOT_FOUND", "该企业连接不可用");
      const sealed = new Map<
        string,
        {
          id: string;
          ciphertext: string;
          supportsImages: boolean;
          premium: boolean;
          authorizedBy: string | null;
        }
      >();
      async function seal(id: string, plaintext: string, info: EnterpriseModelMetadata) {
        const result = await deps.secrets.put(
          plaintext,
          {
            operationId: "enterprise-model",
            traceId: "enterprise-model",
            spaceId: actor.spaceId,
            userId: actor.userId,
            signal: signal ?? new AbortController().signal,
          },
          { ephemeral: true },
        );
        sealed.set(id, {
          id: result.id,
          ciphertext: result.ciphertext,
          supportsImages: info.supportsImages,
          premium: info.premiumEnabled !== undefined,
          authorizedBy: info.premiumEnabledBy ?? null,
        });
      }
      async function verify(
        spec: ModelConnectInput & { modelId: string },
        info: EnterpriseModelMetadata,
      ) {
        const { plaintext } = await connector.verifyModelConnection(
          actor,
          { ...spec, supportsImages: info.supportsImages, credentialId: null },
          signal,
          info,
        );
        const parsed = parseModelSecret(plaintext);
        if (
          parsed.kind === "oauth" ||
          !parsed.enterprise ||
          validateModelAuthAvailability(spec.provider, spec.modelId, plaintext)
        )
          throw new ClientError("BAD_REQUEST", "此连接不支持该模型");
        return parsed;
      }

      // Decrypt, check endpoints and reseal before locking. The second snapshot
      // checks the revision and authorization again before any writes.
      if (input.action === "create") {
        const info = enterpriseOptions(input.connection, actor.userId, version);
        await seal("", serializeModelSecret(await verify(input.connection, info)), info);
      } else if (input.action === "configure" || input.action === "rotate") {
        const group = before.connections.filter((c) =>
          input.action === "rotate" ? c.source === selected!.source : c.id === input.id,
        );
        if (input.action === "rotate" && group.length !== selected!.groupSize) changed();
        for (const c of group) {
          if (c.provider !== selected!.provider) changed();
          assertModelProviderAllowed(c.provider);
          const old = await decode(deps.secrets, c);
          const baseUrl = old.kind === "openai_compatible" ? old.baseUrl : undefined;
          const prior = old.enterprise ?? {
            supportsImages: c.supportsImages,
            mediaKind: enterpriseMediaPurpose(c.provider, c.modelId),
          };
          if (input.action === "configure") {
            const info = enterpriseOptions(
              {
                supportsImages: c.supportsImages,
                mediaKind: prior.mediaKind,
                sku: prior.sku,
                ...input.options,
                provider: c.provider,
                modelId: c.modelId,
                baseUrl,
              },
              actor.userId,
              version,
              true,
            );
            if (
              before.roles.some((r) => r.id === c.id) &&
              (info.mediaKind !== prior.mediaKind ||
                info.sku !== prior.sku ||
                (before.roles.some((r) => r.id === c.id && r.role === "computer") &&
                  !info.supportsImages))
            )
              throw new ClientError("BAD_REQUEST", "请先解除该连接的角色授权");
            await seal(
              c.id,
              serializeModelSecret({
                ...old,
                enterprise: info,
                ...(old.kind === "openai_compatible"
                  ? { visionModelIds: info.supportsImages ? [c.modelId] : [] }
                  : {}),
              }),
              info,
            );
          } else {
            if (input.baseUrl !== undefined && input.baseUrl !== baseUrl)
              throw new ClientError("BAD_REQUEST", "轮换不可更改接口地址");
            const replacement = await verify(
              {
                provider: c.provider,
                modelId: c.modelId,
                apiKey: input.apiKey,
                baseUrl,
                ...(old.kind === "openai_compatible"
                  ? { headers: old.headers, apiProtocol: old.apiProtocol }
                  : {}),
              },
              prior,
            );
            if (old.kind !== replacement.kind) changed();
            const refreshed =
              old.kind === "api_key"
                ? { ...old, key: input.apiKey, enterprise: prior }
                : { ...old, apiKey: input.apiKey, enterprise: prior };
            await seal(c.id, serializeModelSecret(refreshed), prior);
          }
        }
      } else if (input.action === "toggle" && input.enabled) {
        if ((await describe(deps.secrets, selected!)).invalid)
          throw new ClientError("BAD_REQUEST", "请先检查连接用途及高端授权");
      } else if (input.action === "assign") {
        if (
          (input.role === "media") !== (input.mediaKind !== undefined) ||
          (input.role !== "main" && input.ids.length > 1) ||
          new Set(input.ids).size !== input.ids.length
        )
          throw new ClientError("BAD_REQUEST", "请按用途分别分配不重复的连接");
        for (const id of input.ids) {
          const row = before.connections.find((c) => c.id === id);
          if (!row?.enabled) throw new ClientError("BAD_REQUEST", "请选择已启用的企业连接");
          assertModelProviderAllowed(row.provider);
          const c = await describe(deps.secrets, row);
          if (
            c.invalid ||
            c.mediaKind !== input.mediaKind ||
            (input.role === "computer" && c.supportsImages !== true)
          )
            throw new ClientError("BAD_REQUEST", "该连接缺少所需的模型能力或授权");
        }
      }
      const org = await withEnterprisePool(deps.prisma, actor, async (tx, org, state) => {
        if (state.revision !== input.revision) changed();
        signal?.throwIfAborted();
        let target: string;
        if (input.action === "budget") {
          target = "monthly_budget_cny";
          await tx.$executeRaw`INSERT INTO torchling_governance.enterprise_model_budgets(org,monthly_budget_cny,updated_by)
          VALUES(${org},${String(input.monthlyBudgetCny)}::numeric,${actor.userId})
          ON CONFLICT (org) DO UPDATE SET monthly_budget_cny=excluded.monthly_budget_cny,updated_by=excluded.updated_by`;
        } else if (input.action === "create") {
          const { provider, modelId, label } = input.connection;
          const item = sealed.get("")!;
          const row = await tx.organizationModelConnection.create({
            data: {
              organizationId: org,
              provider,
              modelId,
              label,
              supportsImages: item.supportsImages,
              secretId: item.id,
              ciphertext: item.ciphertext,
            },
            select: { id: true },
          });
          target = row.id;
          await tx.$executeRaw`INSERT INTO torchling_governance.enterprise_model_map(org,source,model,connection,premium_video,premium_authorized_by,alias)
          VALUES(${org},${target},${modelId},${target},${item.premium},${item.authorizedBy},'reply_'||encode(sha256(convert_to(jsonb_build_array(${org}::text,${target}::text)::text,'UTF8')),'hex'))`;
        } else if (input.action === "assign") {
          target = input.mediaKind ?? input.role;
          const position = input.mediaKind ? ENTERPRISE_MEDIA_SLOTS[input.mediaKind] : null;
          await tx.$executeRaw`DELETE FROM torchling_governance.enterprise_model_roles WHERE org=${org} AND role=${input.role}
            AND (${position}::int IS NULL OR position=${position}::int)`;
          for (const [index, id] of input.ids.entries()) {
            const c = state.connections.find((c) => c.id === id);
            if (
              !c?.enabled ||
              c.secretId !== before.connections.find((row) => row.id === id)?.secretId
            )
              changed();
            await tx.$executeRaw`INSERT INTO torchling_governance.enterprise_model_roles(org,role,position,connection)
            VALUES(${org},${input.role},${position ?? index}::int,${id})`;
          }
        } else {
          target = input.id;
          const entry = state.connections.find((c) => c.id === target);
          if (!entry || entry.source !== selected!.source) changed();
          if (input.action === "rotate" || input.action === "configure") {
            if (input.action === "rotate" && sealed.size !== entry.groupSize) changed();
            for (const [id, item] of sealed) {
              const c = state.connections.find((c) => c.id === id && c.source === entry.source);
              if (!c || c.secretId !== before.connections.find((row) => row.id === id)?.secretId)
                changed();
              const count =
                await tx.$executeRaw`UPDATE public.organization_model_connections SET "secretId"=${item.id},ciphertext=${item.ciphertext},
               "supportsImages"=${item.supportsImages},label=${input.action === "configure" ? input.label : c.label}
               WHERE "organizationId"=${org} AND id=${id} AND "secretId"=${c.secretId}
               AND "torchlingCredentialId" IS NULL AND "torchlingMemberId" IS NULL`;
              if (count !== 1) changed();
              await tx.$executeRaw`UPDATE torchling_governance.enterprise_model_map SET revision=revision+1,
                premium_video=${item.premium},premium_authorized_by=${item.authorizedBy},
                enabled=enabled AND NOT (${item.premium} AND ${item.authorizedBy}::text IS NULL)
                WHERE org=${org} AND connection=${id}`;
            }
          } else if (input.action === "toggle") {
            await tx.$executeRaw`UPDATE torchling_governance.enterprise_model_map SET enabled=${input.enabled},revision=revision+1 WHERE org=${org} AND connection=${target}`;
          } else {
            if (state.roles.some((r) => r.role === "computer" && r.id === target))
              throw new ClientError("BAD_REQUEST", "请先清空电脑模型以恢复继承");
            const result = await tx.organizationModelConnection.deleteMany({
              where: { organizationId: org, id: target },
            });
            if (result.count !== 1) changed();
          }
        }
        await tx.$executeRaw`INSERT INTO torchling_governance.enterprise_model_events(org,revision,actor,action,target)
        VALUES(${org},${state.revision + 1}::int,${actor.userId},${input.action},${target})`;
        return org;
      });
      await deps.events?.publishOrganizationChange?.(org);
      return { ok: true as const };
    }),
  };
}
