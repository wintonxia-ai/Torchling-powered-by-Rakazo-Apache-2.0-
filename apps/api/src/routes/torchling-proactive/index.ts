import { effectiveProactiveLimits } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  lockProactive,
  monthlyUsage,
  orgPolicy,
  proactiveReady,
  proactiveTransaction,
  respondToOffer,
  saveOrgPolicy,
  saveUserSettings,
  userSettings,
} from "../../../../../packages/adapters/src/proactive/proactive-store.js";
import {
  ProactiveOrgPolicyPatch,
  ProactiveSettingsPatch,
  ProactiveUsageSchema,
  RoutineOfferResponse,
} from "../../../../../packages/contracts/src/proactive/proactive-settings.js";

type Actor = { userId: string; spaceId: string };
type Session = (request: Request) => Promise<{ actor: Actor } | null>;
type Scope = Actor & { org: string };
const base = "/api/torchling/proactive";

export function mountTorchlingProactive(
  app: Hono,
  pool: Pool,
  org: string,
  origin: string,
  session: Session,
) {
  app.use(`${base}/*`, bodyLimit({ maxSize: 64 * 1024 }));
  async function tenant(
    c: Context,
    work: (tx: PoolClient, a: Scope, admin: boolean) => Promise<Response>,
  ) {
    c.header("Cache-Control", "private, no-store");
    const write = c.req.method === "PATCH" || c.req.method === "POST";
    const from = c.req.header("origin");
    if ((write || from !== undefined) && from !== origin) return c.json({ code: "FORBIDDEN" }, 403);
    if (
      write &&
      c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    )
      return c.json({ code: "UNSUPPORTED_MEDIA_TYPE" }, 415);
    const current = await session(c.req.raw);
    if (!current) return c.json({ code: "UNAUTHORIZED" }, 401);
    const { userId, spaceId } = current.actor;
    return runAsTenant({ spaceId, userId }, () =>
      proactiveTransaction(pool, async (tx) => {
        await tx.query(
          `SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),
    set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)`,
          [org, spaceId, userId],
        );
        const {
          rows: [member],
        } = await tx.query<{ admin: boolean }>(
          `SELECT torchling_governance.pi_member($1,$2,true) AS admin
     WHERE torchling_governance.pi_member($1,$2)`,
          [org, userId],
        );
        if (!member) return c.json({ code: "FORBIDDEN" }, 403);
        if (!(await proactiveReady(tx))) return c.json({ code: "PROACTIVE_UNAVAILABLE" }, 503);
        return work(tx, { org, spaceId, userId }, member.admin);
      }),
    );
  }
  app.on(["GET", "PATCH"], `${base}/org-policy`, (c) =>
    tenant(c, async (tx, a, admin) => {
      if (c.req.method !== "PATCH") return c.json(await orgPolicy(tx, org));
      if (!admin) return c.json({ code: "FORBIDDEN" }, 403);
      const parsed = ProactiveOrgPolicyPatch.safeParse(await body(c));
      if (!parsed.success) return c.json({ code: "BAD_REQUEST" }, 400);
      await lockProactive(tx, { org, userId: "" });
      const policy = { ...(await orgPolicy(tx, org)), ...parsed.data };
      await saveOrgPolicy(tx, a, policy);
      return c.json(policy);
    }),
  );
  app.on(["GET", "PATCH"], `${base}/settings`, (c) =>
    tenant(c, async (tx, a) => {
      const write = c.req.method === "PATCH";
      if (write) {
        await lockProactive(tx, { org, userId: "" });
        await lockProactive(tx, a);
      }
      const policy = await orgPolicy(tx, org);
      const current = await userSettings(tx, a, policy);
      const parsed = write ? ProactiveSettingsPatch.safeParse(await body(c)) : undefined;
      if (parsed && !parsed.success) return c.json({ code: "BAD_REQUEST" }, 400);
      const settings = { ...current, ...parsed?.data };
      const effective = effectiveProactiveLimits(settings, policy);
      const result = { ...settings, ...effective };
      if (write) {
        // Keep null as "inherit" so future policy changes also take effect.
        await saveUserSettings(tx, a, {
          ...result,
          monthlyProactiveCapCny:
            settings.monthlyProactiveCapCny === null ? null : effective.monthlyProactiveCapCny,
          monthlyProactiveTokenCap:
            settings.monthlyProactiveTokenCap === null ? null : effective.monthlyProactiveTokenCap,
        });
      }
      return c.json(result);
    }),
  );
  app.get(`${base}/usage`, (c) =>
    tenant(c, async (tx, a) => {
      const policy = await orgPolicy(tx, org);
      const limits = effectiveProactiveLimits(await userSettings(tx, a, policy), policy);
      return c.json(
        ProactiveUsageSchema.parse({ ...(await monthlyUsage(tx, a, new Date())), limits }),
      );
    }),
  );
  app.post(`${base}/routine-offer/respond`, (c) =>
    tenant(c, async (tx, a) => {
      const parsed = RoutineOfferResponse.safeParse(await body(c));
      if (!parsed.success) return c.json({ code: "BAD_REQUEST" }, 400);
      if (!(await respondToOffer(tx, a, parsed.data)))
        return c.json({ code: "OFFER_NOT_FOUND" }, 404);
      return c.json({ status: parsed.data.status });
    }),
  );
}

async function body(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
