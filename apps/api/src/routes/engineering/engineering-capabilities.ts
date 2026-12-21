import type { Actor } from "@rakazo/contracts";
import { EngineeringCapabilitiesSchema } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyPolicyOrg } from "@rakazo/db";
import type { Hono } from "hono";

export async function engineeringCapabilities(
  org: string,
  bot: string,
  base: string,
  token: string,
  send = fetch,
) {
  const url = new URL("/api/v1/bot-capabilities", base);
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
  ) {
    throw Error("Invalid Gateway transport");
  }
  url.search = new URLSearchParams({
    organization_id: org,
    platform: "rakazo",
    bot_id: bot,
  }).toString();
  const response = await send(url, {
    headers: { authorization: "Bearer " + token, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    cache: "no-store",
  });
  if (!response.ok) throw Error("Gateway lookup failed");
  const row = EngineeringCapabilitiesSchema.parse(await response.json());
  if (
    row.organization_id !== org ||
    row.bot_id !== bot ||
    (row.mapping !== "mapped" && row.grants.length)
  ) {
    throw Error("Gateway subject mismatch");
  }
  return row;
}

export function mountEngineeringCapabilities(
  app: Hono,
  prisma: PrismaClient,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  app.get("/api/v1/torchling/engineering-capabilities", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    const bot = c.req.query("bot");
    if (!bot || bot.length > 180) return c.json({ error: "请选择 Bot" }, 400);
    const { actor } = session;
    // Resolve the organization from the authenticated actor, never from request parameters.
    let org: string | null;
    try {
      org = await companyPolicyOrg(prisma, actor);
    } catch (error) {
      if (error instanceof ClientError && error.kind === "FORBIDDEN")
        return c.json({ error: "没有此空间的使用权限" }, 403);
      throw error;
    }
    if (
      !org ||
      !(await prisma.bot.findFirst({
        where: {
          id: bot,
          spaceId: actor.spaceId,
          archivedAt: null,
          space: { organizationId: org, pausedAt: null, deletingAt: null },
        },
        select: { id: true },
      }))
    )
      return c.json({ error: "当前空间没有这个 Bot" }, 404);
    const base = process.env.TORCHLING_YSEES_URL;
    const token = process.env.TORCHLING_YSEES_READ_TOKEN;
    if (!base || !token) return c.json({ status: "unconfigured" });
    try {
      const capabilities = await engineeringCapabilities(org, bot, base, token);
      return c.json({ status: "connected", capabilities });
    } catch {
      return c.json({ error: "YSEES 授权查询暂不可用" }, 503);
    }
  });
}
