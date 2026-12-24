import type { Actor } from "@rakazo/contracts";
import { industryId } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { companyPolicyOrg } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

export async function bindCompany(tx: Prisma.TransactionClient, org: string, actor: Actor) {
  await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${actor.userId},true),set_config('app.space_id',${actor.spaceId},true),set_config('app.rls_bypass','off',true)`;
}
const input = z.strictObject({ industry: industryId });
export function mountIndustryProfile(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  const path = "/api/v1/torchling/industry-profile";
  app.use(path, requestBodyLimit(2048));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const { actor } = session;
    const write = c.req.method === "POST";
    if (
      write &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
    )
      return c.json({ error: "提交来源无效" }, 403);
    const parsed = write ? input.safeParse(parseJson(await c.req.text())) : null;
    if (parsed && !parsed.success) return c.json({ error: "请选择有效的行业" }, 400);
    try {
      const profile = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor, true);
        if (!org) throw new ClientError("FORBIDDEN", "未启用企业空间");
        await bindCompany(tx, org, actor);
        if (parsed) {
          await tx.$queryRaw`SELECT torchling_governance.seed_standard_if_empty(${org})`;
          await tx.$executeRaw`INSERT INTO torchling_governance.company_onboarding_profiles(org,industry,selected_by) VALUES(${org},${parsed.data.industry},${actor.userId}) ON CONFLICT(org) DO NOTHING`;
        }
        const [row] = await tx.$queryRaw<
          { industry: string; revision: number }[]
        >`SELECT industry,revision FROM torchling_governance.company_onboarding_profiles WHERE org=${org}`;
        return row ? { industry: industryId.parse(row.industry), revision: row.revision } : null;
      });
      return c.json({ profile });
    } catch (e) {
      if (e instanceof ClientError && e.kind === "FORBIDDEN")
        return c.json({ error: e.message }, 403);
      throw e;
    }
  });
}
