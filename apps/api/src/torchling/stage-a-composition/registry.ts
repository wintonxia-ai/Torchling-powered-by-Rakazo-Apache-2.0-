import { deadlineSignal } from "@rakazo/core";
import type { Hono } from "hono";
import { z } from "zod";
import type { mountLive } from "./live.js";
import type { LiveOptions } from "./status.js";

const confirmation = new WeakMap<Hono, string>();
type Wiring = LiveOptions & { evolutionDbUrl?: string } & { accept?: ReturnType<typeof mountLive> };
const pending = new WeakMap<Hono, Wiring>();
export function attachLive(app: Hono, config: LiveOptions): Wiring {
  const record: Wiring = { ...config, evolutionDbUrl: confirmation.get(app) };
  confirmation.delete(app);
  pending.set(app, record);
  return record;
}
export function takeLive(app: Hono) {
  const config = pending.get(app);
  pending.delete(app);
  return config;
}

import { phaseOneRuntime, reviewPolicySchema } from "@rakazo/adapters/stage-a";
import type { FullAccessHost } from "@rakazo/contracts/stage-a";
import type { BootSnapshot } from "@rakazo/core/node/stage-a-boot";
import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { personalCreationRollout } from "@rakazo/db/stage-a";
import type { requestSessions } from "../../auth/request-session.js";
import type { Operations } from "../stage-a-gateway/authority.js";
import type { Admission } from "../stage-a-gateway/operations.js";
export type Deployment = {
  boot?: BootSnapshot;
  operations?: Operations;
  execution?: {
    enabled: true;
    hosts: Admission[];
    fullAccessHosts?: FullAccessHost[];
  };
  policies?: unknown;
  billingUrl?: string;
  evolutionDbUrl?: string;
};
// A deployment can configure inference before registering review rules.
// Only signed personal creation can accompany billing without a complete review policy.
export function requestPolicies(org: string, policies: unknown) {
  const checked = reviewPolicySchema.safeParse(policies);
  if (checked.success) return checked.data.org === org ? policies : undefined;
  const billing = z
    .object({
      org: z.literal(org),
      billing: z.looseObject({}),
      standards: z.undefined().optional(),
      privateGoal: z.undefined().optional(),
    })
    .safeParse(policies).data;
  if (!billing) return;
  const evolutionRollout = personalCreationRollout(org, policies);
  return evolutionRollout ? { ...billing, evolutionRollout } : billing;
}

export function createPhaseOneBind(
  pool: Pool | undefined,
  signal: AbortSignal,
  key: string,
  stage?: Deployment,
) {
  const org = companyWorkspaceOrg();
  if (!pool || !org || !stage) return;
  const bind = phaseOneRuntime(
    {
      pool,
      org,
      signal,
      key,
      policies: requestPolicies(org, stage.policies),
      // Keep invalid policies distinguishable from absence (undefined or JSON null) for review only.
      reviewPolicies: stage.policies ?? undefined,
    },
    stage.billingUrl,
  );
  return { bind, runScope: <T>(work: () => Promise<T>) => bind(work) };
}

export function bindRequests(
  app: Hono,
  sessions: ReturnType<typeof requestSessions>,
  bind: ReturnType<typeof phaseOneRuntime> | undefined,
  stage?: Deployment,
) {
  const { sendRenewedCookies, requestSession: session } = sessions;
  app.use("*", sendRenewedCookies);
  // Session and account replies must never be stored by a client or an HTTP cache.
  for (const path of ["/api/auth/*", "/rpc/*"]) {
    app.use(path, async (c, next) => {
      await next();
      c.header("cache-control", "no-store");
    });
  }
  if (!bind) return;
  const url = stage?.boot?.env.STAGE_A_EVOLUTION_DB_URL;
  if (url) confirmation.set(app, url);
  app.use("*", (c, next) => bind(next, () => session(c.req.raw, true)));
  app.post("/rpc/preferences/adoptTimezone", async (c, next) => {
    const current = await session(c.req.raw, true);
    if (!current?.sessionId) return next();
    const signal = deadlineSignal(12000, c.req.raw.signal);
    try {
      await bind.adoptTimezone(current.actor.userId, signal, next);
    } catch (error) {
      if (!signal.aborted) throw error;
      return c.json({ error: "资料同步已暂停，请稍后重新打开页面" }, 503);
    }
  });
}
