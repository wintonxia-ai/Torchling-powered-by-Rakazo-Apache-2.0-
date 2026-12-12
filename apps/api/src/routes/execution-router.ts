import type { SecretStore } from "@rakazo/adapter-kit";
import {
  accountRouterModels,
  enableAccountRouterModel,
  pickerCandidate,
} from "./router-account-models.js";
import type { Hono } from "hono";
import { z } from "zod";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { companyPolicyOrg, companyWorkspaceOrg, runAsSystemInTransaction, type PrismaClient } from "@rakazo/db";
import {
  compileRouter,
  routerSettings,
  routerVersion,
  routerVersionPattern,
  type RouterConnection,
} from "@rakazo/adapters";
import { requestBodyLimit } from "../http/request-body-limit.js";

const path = "/api/v1/torchling/router";
const write = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("enableModel"), model: z.string().min(1).max(180) }),
  z.strictObject({ action: z.literal("upload"), source: z.string().min(1).max(16000) }),
  z.strictObject({
    action: z.literal("activate"),
    version: z.string().regex(routerVersionPattern),
    base: z.string().min(1).max(180).nullable(),
    enableBase: z.literal(true).optional(),
    revision: z.number().int().nonnegative().max(2147483646),
  }),
]);
export function mountExecutionRouter(
  app: Hono,
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  origin: string,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  app.use(path, requestBodyLimit(70000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    let command: z.infer<typeof write> | undefined;
    if (c.req.method === "POST") {
      if (c.req.header("origin") !== new URL(origin).origin)
        return c.json({ error: "请求来源无效" }, 403);
      if (c.req.header("content-type")?.split(";")[0] !== "application/json")
        return c.json({ error: "需要 JSON 请求" }, 415);
      const input = write.safeParse(await c.req.json().catch(() => null));
      if (!input.success) return c.json({ error: "路由配置或源码格式无效" }, 400);
      command = input.data;
    }
    try {
      const result = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, session.actor, true);
        if (!org) throw new ClientError("NOT_FOUND", "企业不可用");
        const adminId = session.actor.userId;
        let accountChoices: ReturnType<typeof accountRouterModels> | undefined;
        const candidates = () =>
          (accountChoices ??= accountRouterModels(tx, secrets, org, adminId));
        const enable = async (id: string) => {
          const source = (await candidates()).find((m) => m.id === id);
          if (!source) throw new ClientError("BAD_REQUEST", "这条模型连接已不可用，请重新选择");
          // The administrator and their credential were checked in tenant context.
          // Only the guarded organization link write needs the native model service scope.
          await runAsSystemInTransaction(tx, "link one verified admin model to its organization", () =>
            enableAccountRouterModel(tx, org, adminId, source),
          );
        };
        if (command) {
          await tx.$queryRaw`SELECT id FROM public.organization WHERE id=${org} FOR UPDATE`;
          if (command.action === "enableModel") {
            await enable(command.model);
          } else if (command.action === "upload") {
            const source = command.source.replaceAll("\r\n", "\n");
            let plugin;
            try {
              plugin = compileRouter(source);
            } catch {
              throw new ClientError(
                "BAD_REQUEST",
                "源码校验失败。请下载当前版本，保留导出格式后再上传。",
              );
            }
            const existing = await routerVersion(tx, org, plugin.version);
            if (existing && existing.digest !== plugin.digest)
              throw new ClientError("CONFLICT", "该版本号已被使用，请提高版本号后再上传");
            if (!existing)
              await tx.$executeRaw`INSERT INTO torchling_governance.router_versions (org,version,source,digest,registered_by)
              VALUES(${org},${plugin.version},${source},${plugin.digest},${session.actor.userId})`;
          } else {
            const current = await routerSettings(tx, org);
            const valid = await routerVersion(tx, org, command.version);
            if (!valid) throw new ClientError("BAD_REQUEST", "请选择本企业已登记的路由版本");
            if (command.enableBase && command.base) await enable(command.base);
            if (command.base) {
              const [model] = await tx.$queryRaw<
                { id: string }[]
              >`SELECT id FROM torchling_governance.available_router_models WHERE "organizationId"=${org} AND id=${command.base} FOR SHARE`;
              if (!model) throw new ClientError("BAD_REQUEST", "请选择本企业已连接的模型");
            }
            if (current.base !== command.base || current.version !== command.version) {
              if (current.revision !== command.revision)
                throw new ClientError("CONFLICT", "路由设置已更新，请重新载入后再保存");
              const revision = current.revision + 1;
              await tx.$executeRaw`INSERT INTO torchling_governance.router_settings(org,base_connection,version,revision,updated_by)
                VALUES(${org},${command.base},${command.version},${revision}::int,${session.actor.userId}) ON CONFLICT(org)
                DO UPDATE SET base_connection=excluded.base_connection,version=excluded.version,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now()`;
              await tx.$executeRaw`INSERT INTO torchling_governance.router_changes(org,base_connection,version,revision,actor)
                VALUES(${org},${command.base},${command.version},${revision}::int,${session.actor.userId})`;
            }
          }
        }
        const requested = c.req.query("source");
        if (requested !== undefined) {
          const release = await routerVersion(tx, org, requested);
          if (!release) throw new ClientError("NOT_FOUND", "路由版本不存在");
          return { source: release.source, version: requested, digest: release.digest };
        }
        const [config, models, versions] = await Promise.all([
          routerSettings(tx, org),
          tx.$queryRaw<
            RouterConnection[]
          >`SELECT id,label,provider,"modelId" FROM torchling_governance.available_router_models WHERE "organizationId"=${org} ORDER BY label,id`,
          tx.$queryRaw<
            { version: string; digest: string }[]
          >`SELECT version,digest FROM torchling_governance.router_versions WHERE org IN ('',${org}) ORDER BY registered_at DESC,version`,
        ]);
        const published = new Set(models.map((m) => m.id));
        const available = (await candidates())
          .filter((m) => !published.has(m.id))
          .map(pickerCandidate);
        return { config, models, versions, candidates: available };
      });
      return c.json(result);
    } catch (e) {
      if (!(e instanceof ClientError)) throw e;
      return c.json(
        { error: e.message },
        e.kind === "FORBIDDEN"
          ? 403
          : e.kind === "CONFLICT"
            ? 409
            : e.kind === "NOT_FOUND"
              ? 404
              : 400,
      );
    }
  });
}
