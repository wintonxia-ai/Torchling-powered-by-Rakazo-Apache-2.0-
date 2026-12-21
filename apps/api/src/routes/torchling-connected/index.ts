import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, currentDbContext } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { localContent, previewAccess } from "./local-content.js";
import { contentUnavailable, sectionAccounts } from "./model.js";

export const connectedPath = "/api/v1/torchling/connected";

/** The member's private workspace in the governance schema, never taken from the request. */
const privateWorkspace =
  "SELECT space FROM torchling_governance.personal_workspaces WHERE org = $1 AND uid = $2 LIMIT 1";

type SessionFor = (request: Request) => Promise<{ actor: Actor; sessionId?: string } | null>;

export type TorchlingConnectedDeps = {
  /** The one enterprise this deployment serves, fixed at mount time. */
  org: string;
  pool: Pick<Pool, "query">;
  prisma: Pick<PrismaClient, "connection">;
  sessionFor: SessionFor;
  webOrigin?: string;
};

const sectionParam = z.enum(["mail", "calendar"]);

const body = (code: string, error: string) => ({ error, code });

/**
 * Read-only accounts for the mail and calendar entries, in the caller's private workspace only.
 * Every request resolves the actor from the session and the private workspace from the governance
 * schema, then reads that member's own connection rows. A stale, revoked or foreign authorization
 * is never turned into content. Only an inert local fixture can expose synthetic examples.
 */
export function createTorchlingConnectedRoutes(deps: TorchlingConnectedDeps): Hono {
  const api = new Hono();

  const isolated =
    process.env.NODE_ENV === "test" &&
    process.env.TORCHLING_ISOLATED_DRAFTS === "1" &&
    deps.org === "tl3-local" &&
    !!deps.webOrigin &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(deps.webOrigin).hostname);
  const read = async (c: Context, channel?: "mail" | "calendar") => {
    c.header("Cache-Control", "private, no-store");
    if (Object.values(c.req.queries()).some((values) => values.length !== 1))
      return c.json(body("INVALID_QUERY", "参数重复"), 400);
    const session = await deps.sessionFor(c.req.raw);
    if (!session) return c.json(body("UNAUTHENTICATED", "请先登录炬灵"), 401);
    const { actor } = session;

    const tenant = currentDbContext();
    if (tenant?.kind !== "tenant") return c.json(body("NO_TENANT", "当前工作空间不可用"), 403);
    if (tenant.userId !== actor.userId)
      return c.json(body("ACCOUNT_CHANGED", "登录账号已变化"), 403);

    const section = sectionParam.safeParse(channel ?? c.req.query("section"));
    if (!section.success) return c.json(body("INVALID_SECTION", "未指定邮件或日程"), 400);

    const declared = c.req.header("x-rakazo-space-id");
    if (declared !== undefined && declared !== tenant.spaceId)
      return c.json(body("SPACE_NOT_ALLOWED", "只允许在私人工作台读取"), 403);

    try {
      const workspace = await deps.pool.query<{ space: string }>(privateWorkspace, [
        deps.org,
        actor.userId,
      ]);
      const spaceId = workspace.rows[0]?.space;
      if (!spaceId) return c.json(body("NO_PRIVATE_SPACE", "私人工作台不可用"), 409);
      if (tenant.spaceId !== spaceId)
        return c.json(body("SPACE_NOT_ALLOWED", "只允许在私人工作台读取"), 403);

      const rows = await deps.prisma.connection.findMany({
        // Only this member's own rows: an organization-shared connection is not theirs to show.
        where: { spaceId, userId: actor.userId, organizationId: null },
        select: { id: true, provider: true, displayName: true, status: true },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
      });

      const provider = "local-" + section.data;
      const accountId = "tl34-" + provider;
      // Never infer preview rights from a provider name, request host, account
      // label or caller-supplied space. Recheck the session and inert row together.
      const eligible =
        isolated &&
        session.sessionId &&
        actor.userId === "local-user-0" &&
        spaceId === "private-local-user-0" &&
        (!channel || c.req.query("accountId") === accountId) &&
        rows.some((r) => r.id === accountId && r.status === "connected" && r.provider === provider);
      const preview =
        eligible &&
        (
          await deps.pool.query(
            `SELECT 1 FROM torchling_governance.gov_employee($1) e
        JOIN public."user" u ON u.id=e.user_id AND u.email='tester0@example.invalid'
        JOIN public.space_members m ON m."userId"=u.id AND m."organizationId"=e.org_id AND m."spaceId"=e.scope_id AND m.role='owner'
        JOIN torchling_governance.personal_workspaces h ON h.org=e.org_id AND h.space=e.scope_id AND h.uid=u.id
        JOIN public.connections c ON c."userId"=u.id AND c."spaceId"=h.space AND c."organizationId" IS NULL
        WHERE e.org_id=$2 AND e.scope_id=$3 AND e.user_id=$4 AND c.id=$5 AND c.provider=$6 AND c."connectorId"=$6
          AND c.status='connected' AND c."secretId" IS NULL AND c."providerRef" IS NULL AND c.metadata='{}'::jsonb`,
            [session.sessionId, deps.org, spaceId, actor.userId, accountId, provider],
          )
        ).rows.length === 1;
      if (channel) {
        if (!preview) return c.notFound();
        const content = localContent(channel, c.req.query(), c.req.param("id"));
        if (content === null) return c.json(body("INVALID_QUERY", "请检查筛选条件"), 400);
        return content ? c.json(content) : c.notFound();
      }
      return c.json({
        uid: actor.userId,
        spaceId,
        section: section.data,
        accounts: sectionAccounts(rows, section.data),
        content: preview
          ? { available: true, ...previewAccess(section.data, accountId) }
          : contentUnavailable,
      });
    } catch (error) {
      getLogger().error("torchling connected accounts could not be read", error);
      return c.json(body("READ_FAILED", "读取连接失败"), 500);
    }
  };
  api.get("/accounts", (c) => read(c));
  if (isolated)
    for (const channel of ["mail", "calendar"] as const) {
      api.get("/" + channel, (c) => read(c, channel));
      api.get("/" + channel + "/:id", (c) => read(c, channel));
    }
  return api;
}

export function mountTorchlingConnected(
  app: Hono,
  jobPool: Pool,
  prisma: PrismaClient,
  sessionFor: SessionFor,
  webOrigin?: string,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.route(
    connectedPath,
    createTorchlingConnectedRoutes({ org, pool: jobPool, prisma, sessionFor, webOrigin }),
  );
}
