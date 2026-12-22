// @ts-check
// Run after the empty-install audit, before serving traffic. Never issue a link as the owner.
import { randomUUID } from "node:crypto";
import { companyPlan, companyTransaction, ownerTarget } from "./company-owner.mjs";
import { cli, ensure, equal, hex, options, sha256 } from "./web-gate.mjs";

export async function bootstrapCompany({ database, name, slug }, env) {
  ensure(
    database &&
      name?.trim() &&
      name === name.trim() &&
      name.length <= 120 &&
      !/[\p{Cc}]/u.test(name) &&
      slug &&
      /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug),
  );
  const { plan, org, planDigest } = companyPlan(env);
  ensure(
    equal(plan.resources.RAKAZO_FIRST_ACCOUNT_SETUP, sha256("true")) &&
      hex(plan.resources.TORCHLING_FIRST_ADMIN_EMAIL),
  );
  return companyTransaction(database, ownerTarget(database, env), async (db, identity) => {
    await db.query(`INSERT INTO public.deployment_settings (id,"updatedAt") VALUES ('default',now())
      ON CONFLICT (id) DO NOTHING`);
    const settings = await db.query(`SELECT id FROM public.deployment_settings
      WHERE id='default' AND "firstAccountCreatedAt" IS NULL FOR UPDATE`);
    ensure(settings.rowCount === 1);
    await db.query(`LOCK TABLE public."user", public.member, public.organization, public.spaces,
      torchling_governance.company_workspaces IN SHARE ROW EXCLUSIVE MODE`);
    const {
      rows: [state],
    } = await db.query(`SELECT
      NOT EXISTS(SELECT FROM public."user") AND NOT EXISTS(SELECT FROM public.member)
      AND NOT EXISTS(SELECT FROM public.account) AND NOT EXISTS(SELECT FROM public.bots) AS unused,
      (SELECT count(*)::int FROM public.organization) AS orgs,
      (SELECT count(*)::int FROM public.spaces) AS spaces,
      (SELECT count(*)::int FROM torchling_governance.company_workspaces) AS companies`);
    ensure(state.unused);
    const create = !state.orgs && !state.spaces && !state.companies;
    if (create) {
      const shared = randomUUID();
      await db.query(
        `INSERT INTO public.organization (id,name,slug,"createdAt") VALUES ($1,$2,$3,now())`,
        [org, name, slug],
      );
      await db.query(
        `INSERT INTO public.spaces (id,"organizationId",name) VALUES ($1,$2,'共享空间')`,
        [shared, org],
      );
      await db.query(
        "INSERT INTO torchling_governance.company_workspaces (org,shared) VALUES ($1,$2)",
        [org, shared],
      );
    } else ensure(state.orgs === 1 && state.spaces === 1 && state.companies === 1);
    const {
      rows: [company],
    } = await db.query(
      `SELECT c.shared FROM torchling_governance.company_workspaces c
      JOIN public.organization o ON o.id=c.org JOIN public.spaces s ON s.id=c.shared AND s."organizationId"=o.id
      WHERE c.org=$1 AND o.name=$2 AND o.slug=$3 AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
      AND s.name='共享空间' AND s."createdByUserId" IS NULL AND NOT s."isDefault"`,
      [org, name, slug],
    );
    ensure(company);
    return {
      event: create ? "company-created" : "company-verified",
      database,
      operator: identity.operator,
      tx: identity.tx,
      org,
      shared: company.shared,
      planDigest,
      at: new Date().toISOString(),
    };
  });
}

if (import.meta.main)
  await cli("bootstrap-company", () => {
    const { database, name, slug } = options(["database", "name", "slug"]);
    return bootstrapCompany({ database, name, slug }, process.env);
  });
