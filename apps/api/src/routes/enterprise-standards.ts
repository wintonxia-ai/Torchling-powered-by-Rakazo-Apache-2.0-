import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";

const path = "/api/v1/torchling/enterprise-standards";
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"));
const submission = z.strictObject({
  baseRevision: z.number().int().nonnegative().max(2147483646),
  version: text(64),
  content: text(32000),
});

type Publication = {
  revision: number;
  version: string;
  content: string;
  publisher: string;
  publishedAt: string;
};

export function mountEnterpriseStandards(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  app.use(path, requestBodyLimit(256000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    const actor = session.actor;
    const requested = c.req.query("revision");
    const revision = requested === undefined ? null : Number(requested);
    if (
      requested !== undefined &&
      (!/^[1-9]\d{0,9}$/.test(requested) || Number(requested) > 2147483647)
    )
      return c.json({ error: "版本序号无效" }, 400);

    let draft: z.infer<typeof submission> | undefined;
    if (c.req.method === "POST") {
      if (c.req.header("origin") !== origin) return c.json({ error: "发布来源无效" }, 403);
      if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ error: "请提交 JSON 格式的企业规范" }, 415);
      const parsed = submission.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || revision !== null)
        return c.json({ error: "请检查版本号和规范正文" }, 400);
      draft = parsed.data;
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor, Boolean(draft) || revision !== null);
        if (!org) throw new ClientError("NOT_FOUND", "当前环境未启用企业规范");
        if (!draft) {
          const rows = await tx.$queryRaw<Publication[]>`
            SELECT revision, version, content, publisher, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt"
            FROM torchling_governance.enterprise_standard_versions
            WHERE org=${org} AND (${revision}::int IS NULL OR revision=${revision}::int)
            ORDER BY revision DESC LIMIT 1`;
          if (revision !== null && !rows.length)
            throw new ClientError("NOT_FOUND", "找不到这个历史版本");
          return rows[0] ?? null;
        }
        // Serialize even the first publication, when there is no previous version row to lock.
        await tx.$queryRaw`SELECT id FROM public.organization WHERE id=${org} FOR NO KEY UPDATE`;
        const [existing] = await tx.$queryRaw<(Publication & { author: string })[]>`
          SELECT revision, version, content, publisher, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt", published_by AS author
          FROM torchling_governance.enterprise_standard_versions WHERE org=${org} AND version=${draft.version}`;
        if (existing) {
          if (
            existing.author === actor.userId &&
            existing.content === draft.content &&
            existing.revision === draft.baseRevision + 1
          ) {
            const { author: _author, ...receipt } = existing;
            return receipt;
          }
          throw new ClientError("CONFLICT", "这个版本号已发布，请填写新的版本号。");
        }
        const [last] = await tx.$queryRaw<{ revision: number }[]>`
          SELECT revision FROM torchling_governance.enterprise_standard_versions
          WHERE org=${org} ORDER BY revision DESC LIMIT 1`;
        if ((last?.revision ?? 0) !== draft.baseRevision)
          throw new ClientError("CONFLICT", "当前版本已更新，请核对后再发布。");
        const [published] = await tx.$queryRaw<Publication[]>`
          INSERT INTO torchling_governance.enterprise_standard_versions
            (org, revision, version, content, published_by, publisher)
          SELECT ${org}, ${draft.baseRevision + 1}::int, ${draft.version}, ${draft.content}, u.id, coalesce(nullif(u.name,''),u.email)
          FROM public."user" u WHERE u.id=${actor.userId}
          RETURNING revision, version, content, publisher, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt"`;
        if (!published) throw new Error("Missing enterprise standard publication");
        return published;
      });
      return c.json({ publication: result });
    } catch (error) {
      if (!(error instanceof ClientError)) throw error;
      if (error.kind === "FORBIDDEN") return c.json({ error: error.message }, 403);
      if (error.kind === "CONFLICT") return c.json({ error: error.message }, 409);
      if (error.kind === "NOT_FOUND") return c.json({ error: error.message }, 404);
      throw error;
    }
  });
}
