import { createHash, randomBytes } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg, runAsSystemInTransaction } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

const manage = "/api/v1/torchling/directory-credentials";
const directory = "/api/v1/torchling/bot-directory";
const operation = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), name: z.string().trim().min(1).max(80) }),
  z.strictObject({ action: z.literal("revoke"), id: z.uuid() }),
]);
const page = z.strictObject({
  cursor: z.string().min(1).max(220).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
type Row = { id: string; name: string; owner: { id: string; name: string } };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function mountDirectoryCredentials(
  app: Hono,
  db: PrismaClient,
  origin: string,
  auth: Pick<Auth, "hasRecentIdentityConfirmation">,
  sessionFor: (req: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
) {
  app.use(manage, requestBodyLimit(2048));
  app.on(["GET", "POST"], manage, async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session || c.req.header("authorization"))
      return c.json({ error: "请使用炬灵登录账号" }, 401);
    const { actor } = session;
    const write = c.req.method === "POST";
    if (
      write &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ error: "请求来源无效" }, 403);
    const op = write ? operation.safeParse(parseJson(await c.req.text())).data : undefined;
    if (write && !op) return c.json({ error: "凭据名称或操作无效" }, 400);
    if (
      op?.action === "create" &&
      !(await auth.hasRecentIdentityConfirmation({
        sessionId: session.sessionId,
        userId: actor.userId,
      }))
    )
      return c.json(
        { code: IDENTITY_CONFIRMATION_REQUIRED, error: "创建凭据前请验证本人身份" },
        403,
      );
    try {
      return await db.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor);
        if (!org) return c.json({ error: "无企业目录访问权限" }, 403);
        if (!op) {
          const credentials =
            await tx.$queryRaw`SELECT id,name,created_at FROM torchling_governance.directory_credentials
            WHERE org=${org} AND uid=${actor.userId} AND revoked_at IS NULL ORDER BY created_at DESC`;
          return c.json({ credentials });
        }
        if (op.action === "revoke") {
          const changed =
            await tx.$executeRaw`UPDATE torchling_governance.directory_credentials SET revoked_at=now()
            WHERE org=${org} AND uid=${actor.userId} AND id=${op.id}::uuid AND revoked_at IS NULL`;
          return changed ? c.json({ revoked: true }) : c.json({ error: "未找到有效凭据" }, 404);
        }
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"directory:" + org + ":" + actor.userId},0))`;
        const token = "tl_dir_" + randomBytes(32).toString("base64url");
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`INSERT INTO torchling_governance.directory_credentials(org,uid,name,digest)
          SELECT ${org},${actor.userId},${op.name},${digest(token)} WHERE
          (SELECT count(*) FROM torchling_governance.directory_credentials WHERE org=${org} AND uid=${actor.userId} AND revoked_at IS NULL)<50
          RETURNING id`;
        if (!rows.length) return c.json({ error: "有效目录凭据已达上限，请先撤销旧凭据" }, 409);
        return c.json({ id: rows[0]!.id, token }, 201);
      });
    } catch (error) {
      if (error instanceof ClientError) return c.json({ error: "没有当前企业访问权限" }, 403);
      throw error;
    }
  });
  app.get(directory, async (c) => {
    c.header("Cache-Control", "no-store");
    const bearer = /^Bearer (tl_dir_[A-Za-z0-9_-]{43})$/i.exec(
      c.req.header("authorization") ?? "",
    )?.[1];
    if (!bearer) return c.json({ error: "需要只读目录凭据" }, 401);
    const pagination = page.safeParse(c.req.query());
    if (!pagination.success) return c.json({ error: "仅支持 cursor 和 limit 分页参数" }, 400);
    const { cursor, limit } = pagination.data;
    return db.$transaction(async (tx) => {
      const [credential] = await tx.$queryRaw<
        { org: string; uid: string }[]
      >`SELECT org,uid FROM torchling_governance.pi_directory_owner(${companyWorkspaceOrg()},${digest(bearer)})`;
      if (!credential) return c.json({ error: "凭据无效或已撤销" }, 401);
      // A directory credential spans multiple native Spaces. Only project metadata
      // visible to its verified owner, with membership and credential locked above.
      const rows = await runAsSystemInTransaction(
        tx,
        "list visible Bot metadata for a verified directory credential",
        async () =>
          tx.$queryRaw<
            Row[]
          >`SELECT b.id,b.name,jsonb_build_object('id',u.id,'name',u.name) AS owner
        FROM public.bots b JOIN public."user" u ON u.id=b."userId"
        WHERE torchling_governance.bot_access_workspace(${credential.org},${credential.uid},b.id,b."spaceId") IS NOT NULL
          AND (${cursor ?? null}::text IS NULL OR b.id>${cursor ?? null})
        ORDER BY b.id LIMIT ${limit + 1}`,
      );
      return c.json({
        bots: rows.slice(0, limit),
        next_cursor: rows.length > limit ? rows[limit - 1]!.id : null,
      });
    });
  });
}
