// @ts-check
// Private operator terminal only. Use the signed API environment and tlowner migration URL.
// Supply one password line on redirected stdin or TORCHLING_MEMBER_PASSWORD. Never in argv.
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../../../packages/core/src/account/password-policy.ts";
import { isMessagingEmail } from "../../../packages/core/src/account/signup-policy.ts";
import { companyPlan, companyTransaction, ownerTarget } from "./company-owner.mjs";
import { cli, ensure, equal, hex, options, sha256 } from "./web-gate.mjs";

const authRequire = createRequire(new URL("../../../packages/auth/package.json", import.meta.url));
const { hashPassword } = authRequire("better-auth/crypto");
const { z } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))("zod");

async function readPassword(env) {
  const secret = env.TORCHLING_MEMBER_PASSWORD;
  delete env.TORCHLING_MEMBER_PASSWORD;
  if (secret !== undefined) return secret;
  ensure(!process.stdin.isTTY);
  process.stdin.setEncoding("utf8");
  let value = "";
  for await (const chunk of process.stdin) {
    value += chunk;
    ensure(value.length <= MAX_PASSWORD_LENGTH + 2);
  }
  return value.replace(/\r?\n$/, "");
}

export async function provisionMember({ database, email, name }, env) {
  ensure(
    database &&
      name?.trim() &&
      name === name.trim() &&
      name.length <= 100 &&
      !/[\p{Cc}]/u.test(name),
  );
  ensure(
    email && email.length <= 254 && z.email().safeParse(email).success && !isMessagingEmail(email),
  );
  email = email.toLowerCase();
  const { org, plan, planDigest } = companyPlan(env);
  const { resources } = plan;
  ensure(
    plan.resolved.AGENT_RUNTIME === "pi" &&
      [
        "BETTER_AUTH_SECRET",
        "BETTER_AUTH_URL",
        "STAGE_A_RUNTIME_TLS_CERT",
        "STAGE_A_RUNTIME_TLS_KEY",
        "TRUSTED_PROXIES",
      ].every((key) => hex(resources[key])) &&
      !resources.RUN_DRAIN_ENABLED &&
      (!resources.AUTH_PASSWORD_ENABLED ||
        equal(resources.AUTH_PASSWORD_ENABLED, sha256("true"))) &&
      // Do not bypass a mailbox proof or a configured breached-password check.
      (!resources.AUTH_BREACHED_PASSWORD_CHECK_ENABLED ||
        equal(resources.AUTH_BREACHED_PASSWORD_CHECK_ENABLED, sha256("false"))) &&
      (!resources.SIGNUP_ALLOWLIST || equal(resources.SIGNUP_ALLOWLIST, sha256(""))) &&
      equal(resources.DATABASE_URL, sha256(env.DATABASE_URL)),
  );
  const url = ownerTarget(database, env);
  const app = new URL(env.DATABASE_URL);
  ensure(
    ["postgres:", "postgresql:"].includes(app.protocol) &&
      app.username === "rakazo_app" &&
      app.hostname === url.hostname &&
      (app.port || "5432") === (url.port || "5432") &&
      decodeURIComponent(app.pathname.slice(1)) === database &&
      ![...app.searchParams.keys()].some((key) =>
        ["host", "port", "database", "user", "options"].includes(key.toLowerCase()),
      ),
  );
  const password = await readPassword(env);
  ensure(
    typeof password === "string" &&
      password.length >= MIN_PASSWORD_LENGTH &&
      password.length <= MAX_PASSWORD_LENGTH &&
      !/[\r\n\0]/.test(password),
  );
  const hash = await hashPassword(password);

  const provision = async (db, identity) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `organization-members:${org}`,
    ]);
    const company = await db.query(
      `SELECT c.shared FROM torchling_governance.company_workspaces c
      JOIN public.organization o ON o.id=c.org
      JOIN public.spaces s ON s.id=c.shared AND s."organizationId"=o.id
      WHERE c.org=$1 AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL AND NOT s."isDefault"
      AND EXISTS(SELECT FROM public.deployment_settings WHERE id='default' AND "firstAccountCreatedAt" IS NOT NULL)
      AND EXISTS(SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
        WHERE m."organizationId"=o.id AND m.role='owner' AND u."deactivatedAt" IS NULL)
      FOR SHARE OF c,o,s`,
      [org],
    );
    ensure(company.rowCount === 1);
    const existing = await db.query(
      `SELECT u.id,u."deactivatedAt",m."organizationId",m.role
      FROM public."user" u LEFT JOIN public.member m ON m."userId"=u.id
      WHERE lower(u.email)=$1 FOR UPDATE OF u`,
      [email],
    );
    const receipt = {
      database,
      operator: identity.operator,
      tx: identity.tx,
      org,
      role: "member",
      planDigest,
      at: new Date().toISOString(),
    };
    if (existing.rowCount) {
      const [row] = existing.rows;
      ensure(
        existing.rowCount === 1 &&
          row.deactivatedAt === null &&
          row.organizationId === org &&
          row.role === "member",
      );
      return { ...receipt, event: "member-unchanged", userId: row.id };
    }
    const userId = randomUUID();
    await db.query(
      `INSERT INTO public."user"(id,name,email,"emailVerified","updatedAt") VALUES($1,$2,$3,false,now())`,
      [userId, name, email],
    );
    await db.query(
      `INSERT INTO public.account(id,"accountId","userId","providerId",password,"updatedAt")
      VALUES($1,$2,$2,'credential',$3,now())`,
      [randomUUID(), userId, hash],
    );
    await db.query(
      `INSERT INTO public.member(id,"organizationId","userId",role,"createdAt")
      VALUES($1,$2,$3,'member',now())`,
      [randomUUID(), org, userId],
    );
    const metadata = JSON.stringify({
      via: "provision-member",
      operator: identity.operator,
      tx: identity.tx,
      planDigest,
      role: "member",
    });
    await db.query(
      `INSERT INTO public.security_events(id,type,"userId",metadata)
      VALUES($1,'auth.sign_up',$2,$3::jsonb)`,
      [randomUUID(), userId, metadata],
    );
    await db.query(
      `INSERT INTO public.audit_events(id,"organizationId","actorType","actorId",action,"targetType","targetId",outcome,metadata)
      VALUES($1,$2,'system',$3,'organization.member.provisioned','user',$4,'success',$5::jsonb)`,
      [randomUUID(), org, identity.operator, userId, metadata],
    );
    return { ...receipt, event: "member-created", userId };
  };
  return companyTransaction(database, url, provision, { allowRc3Ledger: true });
}

if (import.meta.main)
  await cli("provision-member", () => {
    const { database, email, name } = options(["database", "email", "name"]);
    return provisionMember({ database, email, name }, process.env);
  });
