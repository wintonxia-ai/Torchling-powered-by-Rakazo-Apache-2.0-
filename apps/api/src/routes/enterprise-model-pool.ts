import { enterpriseMediaKind, validateModelAuthAvailability } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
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
      groupSize: number;
    }[]
  >`
 SELECT c.id,c.provider,c."modelId",c.label,p.enabled,(count(*) OVER (PARTITION BY p.source))::int AS "groupSize"
 FROM torchling_governance.enterprise_model_map p JOIN public.organization_model_connections c
 ON c.id=p.connection AND c."organizationId"=p.org AND p.model=c."modelId"
 WHERE p.org=${org} AND c."torchlingCredentialId" IS NULL AND c."torchlingMemberId" IS NULL ORDER BY c."createdAt",c.id`;
  const roles = await tx.$queryRaw<
    { id: string; role: "main" | "approval" | "computer" | "media"; position: number }[]
  >`
 SELECT connection AS id,role,position FROM torchling_governance.enterprise_model_roles WHERE org=${org} ORDER BY role,position`;
  return {
    revision: event!.revision,
    connections: connections.map((c) => ({
      ...c,
      media: Boolean(enterpriseMediaKind(c.provider, c.modelId)),
    })),
    roles,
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

export function enterprisePoolRoutes({ deps, authed, codexCatalog }: RouterContext) {
  const procedures = authed.models.organizationConnections;
  const connector = createModelConnector(deps, codexCatalog);
  const read = (actor: Actor) =>
    withEnterprisePool(deps.prisma, actor, async (_tx, _org, state) => state);
  return {
    pool: procedures.pool.handler(({ context: { actor } }) => read(actor)),
    managePool: procedures.managePool.handler(async ({ context: { actor }, input, signal }) => {
      let sealed: { id: string; ciphertext: string } | undefined;
      if (input.action === "create" || input.action === "rotate") {
        // Never hold a database lock across provider I/O. Revalidate membership
        // and the entire snapshot version before writing the new material.
        const before = await read(actor);
        if (before.revision !== input.revision) changed();
        const target =
          input.action === "rotate" ? before.connections.find((c) => c.id === input.id) : null;
        const spec =
          input.action === "create"
            ? input.connection
            : target
              ? {
                  provider: target.provider,
                  modelId: target.modelId,
                  label: target.label,
                  apiKey: input.apiKey,
                  baseUrl: input.baseUrl,
                }
              : changed();
        // Media IDs do not speak the agent streaming protocol. Keep the provider key check.
        const probe = enterpriseMediaKind(spec.provider, spec.modelId)
          ? createModelConnector({ ...deps, modelConnectionCheck: undefined }, codexCatalog)
          : connector;
        const { plaintext } = await probe.verifyModelConnection(
          actor,
          { ...spec, credentialId: null },
          signal,
        );
        if (validateModelAuthAvailability(spec.provider, spec.modelId, plaintext))
          throw new ClientError("BAD_REQUEST", "此连接不支持该模型");
        sealed = await deps.secrets.put(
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
      }
      const org = await withEnterprisePool(deps.prisma, actor, async (tx, org, state) => {
        if (state.revision !== input.revision) changed();
        signal?.throwIfAborted();
        let target: string;
        if (input.action === "create") {
          const { provider, modelId, label, supportsImages } = input.connection;
          const row = await tx.organizationModelConnection.create({
            data: {
              organizationId: org,
              provider,
              modelId,
              label,
              supportsImages: supportsImages ?? false,
              secretId: sealed!.id,
              ciphertext: sealed!.ciphertext,
            },
            select: { id: true },
          });
          target = row.id;
          await tx.$executeRaw`INSERT INTO torchling_governance.enterprise_model_map(org,source,model,connection,alias)
          VALUES(${org},${target},${modelId},${target},'reply_'||encode(sha256(convert_to(jsonb_build_array(${org}::text,${target}::text)::text,'UTF8')),'hex'))`;
        } else if (input.action === "assign") {
          target = input.role;
          if (
            (input.role !== "main" && input.ids.length > 1) ||
            new Set(input.ids).size !== input.ids.length ||
            input.ids.some(
              (id) =>
                !state.connections.some(
                  (c) => c.id === id && c.enabled && c.media === (input.role === "media"),
                ),
            )
          )
            throw new ClientError("BAD_REQUEST", "请选择已启用且不重复的企业连接");
          await tx.$executeRaw`DELETE FROM torchling_governance.enterprise_model_roles WHERE org=${org} AND role=${target}`;
          for (const [position, id] of input.ids.entries())
            await tx.$executeRaw`INSERT INTO torchling_governance.enterprise_model_roles(org,role,position,connection)
            VALUES(${org},${target},${position}::int,${id})`;
        } else {
          target = input.id;
          const entry = state.connections.find((c) => c.id === target);
          if (!entry) throw new ClientError("NOT_FOUND", "该企业连接不可用");
          if (input.action === "rotate") {
            const count =
              await tx.$executeRaw`UPDATE public.organization_model_connections c SET "secretId"=${sealed!.id},ciphertext=${sealed!.ciphertext}
           FROM torchling_governance.enterprise_model_map p JOIN torchling_governance.enterprise_model_map selected USING(org,source)
           WHERE selected.org=${org} AND selected.connection=${target} AND c."organizationId"=p.org AND c.id=p.connection
             AND c."torchlingCredentialId" IS NULL AND c."torchlingMemberId" IS NULL AND c.provider=${entry.provider}`;
            if (count !== entry.groupSize) changed();
            await tx.$executeRaw`UPDATE torchling_governance.enterprise_model_map p SET revision=p.revision+1
            FROM torchling_governance.enterprise_model_map selected WHERE p.org=${org} AND selected.org=p.org
            AND p.source=selected.source AND selected.connection=${target}`;
          } else if (input.action === "toggle") {
            await tx.$executeRaw`UPDATE torchling_governance.enterprise_model_map SET enabled=${input.enabled},revision=revision+1 WHERE org=${org} AND connection=${target}`;
          } else {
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
