// @ts-check
// Run after the empty-install audit, before serving traffic. Never issue a link as the owner.
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { verifyDescriptor } from "../../../packages/core/src/node/stage-a-preflight/descriptor.ts";
import { cli, ensure, equal, hex, options, regular, sha256 } from "./web-gate.mjs";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const manifest = fileURLToPath(
  new URL("../../../yansheng/governance/prod-install/prod-sql-manifest.json", import.meta.url),
);

export async function bootstrapCompany({ database, name, slug }, env) {
  const org = env.TORCHLING_COMPANY_WORKSPACE_ORG;
  ensure(
    database &&
      name?.trim() &&
      name === name.trim() &&
      name.length <= 120 &&
      !/[\p{Cc}]/u.test(name) &&
      slug &&
      /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug),
  );
  ensure(
    org?.trim() && org === org.trim() && env.NODE_ENV === "production" && !env.TORCHLING_W5_DBA_URL,
  );
  const raw = regular(env.STAGE_A_BOOT_PLAN).toString("utf8");
  verifyDescriptor(raw, "production", env);
  const plan = JSON.parse(raw);
  ensure(
    plan.profile === "production" &&
      plan.resolved.flags.TORCHLING_PRODUCTION_GOVERNANCE === "1" &&
      equal(plan.resources.TORCHLING_COMPANY_WORKSPACE_ORG, sha256(org)) &&
      equal(plan.resources.RAKAZO_FIRST_ACCOUNT_SETUP, sha256("true")) &&
      hex(plan.resources.TORCHLING_FIRST_ADMIN_EMAIL) &&
      [sha256("false"), sha256("0")].includes(plan.resources.SIGNUPS_ENABLED),
  );
  const url = new URL(env.DATABASE_MIGRATION_URL);
  ensure(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.username === "tlowner" &&
      url.hostname &&
      url.password &&
      decodeURIComponent(url.pathname.slice(1)) === database &&
      [...url.searchParams.keys()].every((k) =>
        ["sslmode", "sslrootcert", "sslcert", "sslkey"].includes(k),
      ),
  );
  const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 10000 });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL lock_timeout = '5s'");
    const {
      rows: [identity],
    } = await db.query(`SELECT current_database() AS db, session_user AS operator,
      pg_try_advisory_xact_lock(195326,681) AS locked, txid_current()::text AS tx,
      current_setting('server_version_num')::int / 10000 AS major
      FROM pg_roles WHERE rolname=current_user AND current_user=session_user
      AND oid=(SELECT datdba FROM pg_database WHERE datname=current_database())
      AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)`);
    ensure(
      identity?.locked &&
        identity.major === 15 &&
        identity.db === database &&
        identity.operator === "tlowner",
    );
    const {
      rows: [audit],
    } = await db.query(
      `SELECT
      (SELECT count(*)=377 AND bool_and(finished_at IS NOT NULL AND rolled_back_at IS NULL)
        FROM public._prisma_migrations)
      AND (SELECT count(*)=150 AND min(step)=378 AND max(step)=527 AND bool_and(plan_sha256=$1)
        FROM torchling_install.migrations)
      AND (SELECT count(*)=311 AND bool_and(relrowsecurity AND relforcerowsecurity)
        FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p'))
      AND (SELECT count(*)=117 AND bool_and(relrowsecurity AND relforcerowsecurity)
        FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p') AND left(relname,2)='a_')
      AS ready`,
      [sha256(regular(manifest))],
    );
    ensure(audit.ready);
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
    await db.query("COMMIT");
    return {
      event: create ? "company-created" : "company-verified",
      database,
      operator: identity.operator,
      tx: identity.tx,
      org,
      shared: company.shared,
      planDigest: sha256(raw),
      at: new Date().toISOString(),
    };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}

if (import.meta.main)
  await cli("bootstrap-company", () => {
    const { database, name, slug } = options(["database", "name", "slug"]);
    return bootstrapCompany({ database, name, slug }, process.env);
  });
