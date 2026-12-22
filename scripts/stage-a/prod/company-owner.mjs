// @ts-check

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  hasRuntimeLoopback,
  verifyDescriptor,
} from "../../../packages/core/src/node/stage-a-preflight/descriptor.ts";
import { runtimeProfileReady } from "./runtime-profile.mjs";
import { ensure, equal, regular, sha256 } from "./web-gate.mjs";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const manifest = fileURLToPath(
  new URL("../../../yansheng/governance/prod-install/prod-sql-manifest.json", import.meta.url),
);

export function companyPlan(env) {
  const org = env.TORCHLING_COMPANY_WORKSPACE_ORG;
  ensure(
    org?.trim() &&
      org === org.trim() &&
      env.NODE_ENV === "production" &&
      !("TORCHLING_W5_DBA_URL" in env),
  );
  const raw = regular(env.STAGE_A_BOOT_PLAN).toString("utf8");
  verifyDescriptor(raw, "production", env);
  const plan = JSON.parse(raw);
  ensure(
    plan.profile === "production" &&
      plan.resolved.flags.TORCHLING_PRODUCTION_GOVERNANCE === "1" &&
      equal(plan.resources.TORCHLING_COMPANY_WORKSPACE_ORG, sha256(org)) &&
      !hasRuntimeLoopback(plan) &&
      [sha256("false"), sha256("0")].includes(plan.resources.SIGNUPS_ENABLED),
  );
  return { org, plan, planDigest: sha256(raw) };
}

export function ownerTarget(database, env) {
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
  return url;
}

// Only member provisioning may target an RC3 install. Its online step 527 grants
// deliberately leave the original 526-step migration ledger intact.
export async function companyTransaction(database, url, work, { allowRc3Ledger = false } = {}) {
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
      AND (SELECT
          (count(*)=153 AND min(step)=378 AND max(step)=530 AND bool_and(plan_sha256=$1))
          OR (count(*)=152 AND min(step)=378 AND max(step)=529 AND bool_and(plan_sha256='d58702eafd3e1ae7e06e716a7bf3af9ac428a2a24b274cdb67176f6a1fc638cd'))
          OR (count(*)=151 AND min(step)=378 AND max(step)=528 AND bool_and(plan_sha256='3b67ca25cd1f2ed70f7a9434ea802e9eb2f2715eae4eafc2ac2927d982352959'))
          OR (count(*)=150 AND min(step)=378 AND max(step)=527
            AND bool_and(plan_sha256='5c2eba279d26c4497af3cd1f68e62a77242e9f73e5422d254556cb588031f181')
            AND bool_or(step=527 AND path='yansheng/governance/prod-install/16-runtime-binding-grants.sql'
              AND sha256='9bb02a5366b39d656657629421d7f5d766c4ad9ea6b796d337f4c755b43a9e40'))
          OR ($2::boolean AND count(*)=149 AND min(step)=378 AND max(step)=526
            AND bool_and(plan_sha256='b8d75e4fd349997dc4115a82969f33a128abbd5934518c15418718aacebfacdd')
            AND bool_or(step=526 AND path='yansheng/governance/prod-install/15-force.sql'
              AND sha256='103d68f301ebd6cd5ea87500d2506adbf5baa2ef4eb18ceab045538da301b49d'))
        FROM torchling_install.migrations)
      AND (SELECT count(*)=311 AND bool_and(relrowsecurity AND relforcerowsecurity)
        FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p'))
      AND (SELECT count(*)=117 AND bool_and(relrowsecurity AND relforcerowsecurity)
        FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p') AND left(relname,2)='a_')
      AS ready`,
      [sha256(regular(manifest)), allowRc3Ledger === true],
    );
    ensure(
      audit.ready &&
        sha256(regular(manifest)) ===
          "f75a4aeb6f94901f9846dab24aa03edc23687c3df62ff6cc005167d0a304c553",
    );
    const expected = JSON.parse(regular(manifest).toString("utf8")).steps;
    const ledger = await db.query(
      "SELECT step,path,role_name,sha256 FROM torchling_install.migrations ORDER BY step",
    );
    // Only the reviewed legacy plans used the original DBA preparation at step 500.
    if (ledger.rows.at(-1)?.step < 530)
      expected[499].sha256 = "51575649b853b40a7a02c39b7a2b9145871a313bfc876f6db810b8b99537d97b";
    for (const row of ledger.rows) {
      const step = expected[row.step - 1];
      ensure(step.path === row.path && step.role === row.role_name && step.sha256 === row.sha256);
    }
    ensure((await db.query(runtimeProfileReady)).rows[0].ready);
    const result = await work(db, identity);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}
