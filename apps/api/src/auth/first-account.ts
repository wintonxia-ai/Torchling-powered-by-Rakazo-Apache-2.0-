import { randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import { checkBreachedPassword } from "@rakazo/auth";
import { firstAccountEmailSchema } from "@rakazo/contracts";
import { isMessagingEmail, MAX_PASSWORD_LENGTH } from "@rakazo/core";
import type { Db, HeldLease } from "@rakazo/db";
import {
  assertLeaseHeld,
  bootstrapUserSpace,
  companyWorkspaceOrg,
  ensureCompanyHomeInTransaction,
  LeaseHeldError,
  LeaseLostError,
  recordSecurityEvent,
  runAsSystem,
  withLease,
} from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env.js";
import {
  firstAccountAvailable,
  firstAccountTokenWhere,
  lockFirstCompany,
  withFirstAccountSetupTransaction,
} from "./first-account-link.js";

const firstAccountInput = z.object({
  email: firstAccountEmailSchema,
  password: z.string().min(16).max(MAX_PASSWORD_LENGTH),
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

async function claimFirstAccount(
  prisma: Db,
  lease: HeldLease,
  org: string | undefined,
  { email, hash, token }: { email: string; hash: string; token: string },
) {
  return withFirstAccountSetupTransaction(prisma, async (tx) => {
    if (!(await firstAccountAvailable(tx))) return { status: 409 } as const;
    if (org && !(await lockFirstCompany(tx, org))) return { status: 403 } as const;
    const consumed = await tx.verification.deleteMany({ where: firstAccountTokenWhere(token) });
    if (!consumed.count) return { status: 403 } as const;

    const id = randomUUID();
    const user = await tx.user.create({
      data: {
        id,
        name: org ? email.split("@")[0]! : "Account",
        email,
        emailVerified: true,
        accounts: {
          create: { id: randomUUID(), accountId: id, providerId: "credential", password: hash },
        },
      },
      select: { id: true },
    });
    if (org) {
      await tx.member.create({
        data: {
          id: randomUUID(),
          organizationId: org,
          userId: user.id,
          role: "owner",
          createdAt: new Date(),
        },
      });
      if (!(await ensureCompanyHomeInTransaction(tx, org, user.id, "founder")))
        throw Error("企业所有者初始化失败");
    } else {
      await bootstrapUserSpace(tx, user);
    }
    await tx.deploymentSettings.update({
      where: { id: "default" },
      data: { firstAccountCreatedAt: new Date() },
    });
    // Fence the commit without holding a lock on the lease while workspace writes run.
    await assertLeaseHeld(tx, lease);
    return { status: 204, userId: user.id } as const;
  });
}

export function mountFirstAccount(
  app: Hono,
  {
    env,
    auth,
    prisma,
    onSetupClosed,
  }: { env: AppEnv; auth: Auth; prisma: Db; onSetupClosed: () => void },
) {
  if (!env.firstAccountSetup) return;
  const org = process.env.NODE_ENV === "production" ? companyWorkspaceOrg() : undefined;
  const closed = org ? 403 : 409;

  app.post("/api/auth/first-account", async (c) => {
    if (c.req.header("origin") !== new URL(env.webOrigin).origin) return c.body(null, 403);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return c.body(null, 400);
    }
    const parsed = firstAccountInput.safeParse(body);
    if (!parsed.success) {
      const { token, email } = z.flattenError(parsed.error).fieldErrors;
      if (token) return c.body(null, 403);
      if (email) return c.json({ code: "INVALID_EMAIL" }, 400);
      return c.body(null, 400);
    }

    return runAsSystem("create the first self-hosted account", async () => {
      const { token, email, password } = parsed.data;
      if (!(await firstAccountAvailable(prisma))) {
        onSetupClosed();
        return c.body(null, closed);
      }
      const verification = await prisma.verification.findUnique({
        where: firstAccountTokenWhere(token),
        select: { id: true },
      });
      if (!verification || (org && email !== env.firstAdminEmail)) return c.body(null, 403);
      if (isMessagingEmail(email)) return c.json({ code: "EMAIL_NOT_AVAILABLE" }, 400);

      try {
        const claim = await withLease(
          prisma,
          "rakazo:first-account",
          { ttlMs: 30_000 },
          async (lease) => {
            const context = await auth.$context;
            if (
              env.breachedPasswordCheck &&
              (await checkBreachedPassword(password, context.logger))
            ) {
              return { status: 400, code: "PASSWORD_COMPROMISED" } as const;
            }
            const hash = await context.password.hash(password);
            return claimFirstAccount(prisma, lease, org, { email, hash, token });
          },
        );
        if (claim.status === 400) return c.json({ code: claim.code }, 400);
        if (claim.status === 204 || claim.status === 409) onSetupClosed();
        if (claim.status === 409) return c.body(null, closed);
        if (claim.status === 204) {
          await recordSecurityEvent({
            type: "auth.sign_up",
            userId: claim.userId,
            metadata: { via: "/first-account" },
          });
          if (org) return c.body(null, 200);
        }
        return c.body(null, claim.status);
      } catch (error) {
        if (error instanceof LeaseHeldError || error instanceof LeaseLostError) {
          return c.body(null, 429);
        }
        throw error;
      }
    });
  });
}
