import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { Client, escapeIdentifier, escapeLiteral } from "pg";
import type { PrismaClient } from "../generated/prisma/client.js";
import { rlsBypassKey, runAsSystem } from "./row-security.js";

/**
 * NOLOGIN group role created by the row-level security migration. It holds the
 * runtime grants; the login in DATABASE_URL is this role or a member of it.
 */
export const RUNTIME_ROLE = "rakazo_app";

export interface DatabaseUrls {
  /** What the API and worker connect with. */
  url: string;
  /** What migrations run with: DATABASE_MIGRATION_URL, else DATABASE_URL. */
  migrationUrl: string;
  /** False when migrations and the app share one login, so policies are bypassed. */
  separate: boolean;
}

export function databaseUrls(env: Record<string, string | undefined>): DatabaseUrls {
  const url = env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  const migrationUrl = env.DATABASE_MIGRATION_URL?.trim() || url;
  return { url, migrationUrl, separate: loginOf(url) !== loginOf(migrationUrl) };
}

function loginOf(url: string): string {
  return decodeURIComponent(new URL(url).username);
}

export const SINGLE_DATABASE_URL_WARNING =
  "DATABASE_URL is used for both migrations and the app, so row-level security is not enforced. Set DATABASE_MIGRATION_URL to the owner role and DATABASE_URL to a runtime login (docs/self-host-configuration.md#database-roles).";

/**
 * Create or update the runtime login named in `runtimeUrl` and give it the
 * runtime grants. Runs as the migration (owner) role after migrations, so a
 * password change in DATABASE_URL takes effect on the next deploy. A login
 * that is a superuser or bypasses RLS is left alone and reported instead.
 */
export async function provisionRuntimeRole(
  migrationUrl: string,
  runtimeUrl: string,
): Promise<{ warning?: string }> {
  const owner = new Client({ connectionString: migrationUrl });
  await owner.connect();
  try {
    const provisioned = await provisionWith(owner, runtimeUrl);
    if (provisioned.warning) return provisioned;
    // A key from a password the login does not have would lock out the running release.
    const runtime = new Client({ connectionString: runtimeUrl });
    const connected = await runtime.connect().then(
      () => true,
      () => false,
    );
    await runtime.end().catch(() => undefined);
    if (!connected) return { warning: RUNTIME_LOGIN_FAILED_WARNING };
    if (!rlsBypassKey(runtimeUrl)) {
      // With no digest stored, the policies accept the keyless bypass this login sends.
      await owner.query("DELETE FROM rakazo_private.rls_bypass_keys");
      return { warning: NO_BYPASS_KEY_WARNING };
    }
    await storeBypassKey(owner, runtimeUrl);
    return {};
  } finally {
    await owner.end();
  }
}

async function provisionWith(owner: Client, runtimeUrl: string): Promise<{ warning?: string }> {
  const parsed = new URL(runtimeUrl);
  const login = decodeURIComponent(parsed.username);
  const password = decodeURIComponent(parsed.password);
  if (!login) throw new Error("DATABASE_URL must name the runtime login");
  // The migration creates the role and grants too; repeating them here covers a
  // restore into a fresh cluster (roles are not in a database dump) and tables
  // another role created.
  const group = await owner.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [RUNTIME_ROLE]);
  if (!group.rowCount) {
    await owner
      .query(`CREATE ROLE ${RUNTIME_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`)
      .catch((error: unknown) => {
        throw new Error(
          `Could not create role ${RUNTIME_ROLE}; the migration role needs CREATEROLE, or create it NOLOGIN NOBYPASSRLS yourself`,
          { cause: error },
        );
      });
  }
  await owner.query(`
    GRANT USAGE ON SCHEMA public TO ${RUNTIME_ROLE};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${RUNTIME_ROLE};
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${RUNTIME_ROLE};
    REVOKE ALL ON TABLE "_prisma_migrations" FROM ${RUNTIME_ROLE};
    REVOKE UPDATE ON TABLE "security_events" FROM ${RUNTIME_ROLE};
    REVOKE UPDATE ON TABLE "audit_events" FROM ${RUNTIME_ROLE};
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${RUNTIME_ROLE};
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${RUNTIME_ROLE};
  `);
  // The runtime group may be created after migrations, or restored without its grants.
  // Older databases need provisioning too, so each helper is optional until migrated.
  await owner.query(`DO $$ BEGIN
    IF to_regprocedure('public.app_vault_item_unrestricted(text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.app_vault_item_unrestricted(text) TO ${RUNTIME_ROLE};
    END IF;
    IF to_regprocedure('public.app_vault_run_unrestricted(text,text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.app_vault_run_unrestricted(text, text) TO ${RUNTIME_ROLE};
    END IF;
    IF to_regprocedure('public.app_organization_item(text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.app_organization_item(text) TO ${RUNTIME_ROLE};
    END IF;
    IF to_regprocedure('public.app_manage_organization_item(text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.app_manage_organization_item(text) TO ${RUNTIME_ROLE};
    END IF;
  END $$`);
  await owner.query(
    `DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${RUNTIME_ROLE}', current_database()); END $$`,
  );
  await grantJobQueue(owner);
  await grantCompanyChat(owner);
  // Do not report an enrolled approval deployment ready on the legacy
  // three-table ACL. R1 itself remains usable without the optional module.
  await owner.query(`DO $$ BEGIN
    IF to_regclass('torchling_governance.company_workspaces') IS NOT NULL
      AND to_regclass('torchling_governance.appointments') IS NOT NULL THEN
      IF to_regprocedure('torchling_governance.check_governance_access()') IS NULL THEN
        RAISE EXCEPTION 'Install torchling-governance-access.sql after company R1';
      END IF;
      PERFORM torchling_governance.check_governance_access();
    END IF;
  END $$`);
  const existing = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1",
    [login],
  );
  const role = existing.rows[0];
  if (role && (role.rolsuper || role.rolbypassrls)) {
    return {
      warning: `DATABASE_URL logs in as ${login}, which ${role.rolsuper ? "is a superuser" : "bypasses row-level security"}; row-level security is not enforced.`,
    };
  }
  // Before granting group membership, include an existing standalone login's
  // direct and inherited privileges in the company migration preflight.
  if (role && login !== RUNTIME_ROLE) {
    const installed = await owner.query<{ ready: boolean }>(
      "SELECT to_regclass('torchling_governance.company_workspaces') IS NOT NULL AS ready",
    );
    if (installed.rows[0]?.ready)
      await owner.query("SELECT torchling_governance.check_workspace_reader($1::name)", [login]);
  }
  const [admin] = (
    await owner.query<{ can: boolean; superuser: boolean }>(
      "SELECT rolsuper OR rolcreaterole AS can, rolsuper AS superuser FROM pg_roles WHERE rolname = current_user",
    )
  ).rows;
  // A login an administrator already created and granted rakazo_app (inheritably, so
  // it can use the grants without SET ROLE) is used as it is when this role may not
  // change it: no CREATEROLE (some managed Postgres), or, on PostgreSQL 16+,
  // CREATEROLE without ADMIN OPTION on that login.
  const provisioned =
    Boolean(role) &&
    (
      await owner.query<{ member: boolean }>("SELECT pg_has_role($1, $2, 'USAGE') AS member", [
        login,
        RUNTIME_ROLE,
      ])
    ).rows[0]?.member === true;
  const cannotChange = () =>
    new Error(
      `The migration role cannot create or change ${login}. Create it (LOGIN NOBYPASSRLS) and GRANT ${RUNTIME_ROLE} TO it, then deploy again.`,
    );
  if (!admin?.can) {
    if (provisioned) return {};
    throw cannotChange();
  }
  const name = escapeIdentifier(login);
  const secret = password ? `PASSWORD ${escapeLiteral(scramSha256Verifier(password))}` : "";
  // Only a superuser may set SUPERUSER, BYPASSRLS or REPLICATION, even to false. A
  // CREATEROLE owner leaves them at their defaults (off), and a login that already has
  // one of them was returned above.
  const limits = admin.superuser
    ? "NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION"
    : "";
  try {
    if (!role) await owner.query(`CREATE ROLE ${name} LOGIN ${secret} ${limits}`);
    else await owner.query(`ALTER ROLE ${name} LOGIN ${secret} ${limits}`);
    if (login !== RUNTIME_ROLE) await owner.query(`GRANT ${RUNTIME_ROLE} TO ${name}`);
  } catch (error) {
    const denied = (error as { code?: string }).code === "42501";
    if (denied && provisioned) return {};
    if (denied) throw Object.assign(cannotChange(), { cause: error });
    throw error;
  }
  return {};
}

// An enrolled instance may install governance before or after role provisioning.
// Mirror the two optional migration blocks so restoring a schema repairs grants too.
async function grantCompanyChat(owner: Client) {
  await owner.query(`
DO $company_bot_acl$
DECLARE target text; inserts text; updates text; expected_updates text; relation regclass; role_body text;
BEGIN
  IF to_regrole('rakazo_app') IS NULL OR to_regclass('torchling_governance.company_workspaces') IS NULL THEN
    RETURN;
  END IF;
  GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
  -- visible_workspaces, the approved applicant and the catalog's membership checks.
  GRANT SELECT ON torchling_governance.company_workspaces TO rakazo_app;
  IF to_regclass('torchling_governance.workspace_requests') IS NOT NULL THEN
    GRANT SELECT(id,org,applicant,kind,result_id,state,snapshot,source,authority_epoch,audience,
                 reason,created_at,decided_at,decided_by) ON torchling_governance.workspace_requests TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.personal_workspaces') IS NOT NULL THEN
    GRANT SELECT(org,uid,space) ON torchling_governance.personal_workspaces TO rakazo_app;
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='torchling_governance.personal_workspaces'::regclass
               AND attname='main_bot' AND NOT attisdropped) THEN
      GRANT SELECT(main_bot) ON torchling_governance.personal_workspaces TO rakazo_app;
    END IF;
  END IF;
  IF to_regclass('torchling_governance.ai_organizations') IS NOT NULL THEN
    GRANT SELECT(id,org,owner_id,space_id,is_default) ON torchling_governance.ai_organizations TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.public_bot_catalog') IS NOT NULL THEN
    GRANT SELECT ON torchling_governance.public_bot_catalog TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.public_bot_resource_spaces') IS NOT NULL THEN
    -- reserve_public_bot_space is an invoker function. Mappings are immutable.
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.public_bot_resource_spaces FROM rakazo_app;
    GRANT SELECT, INSERT(bot,org,space) ON torchling_governance.public_bot_resource_spaces TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.representative_posts') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.representative_posts FROM rakazo_app;
    GRANT SELECT, INSERT(bot,request,brief,skills), UPDATE(skills,brief,recipients,revision)
      ON torchling_governance.representative_posts TO rakazo_app;
    IF (SELECT count(*) FROM pg_attribute WHERE attrelid='torchling_governance.representative_posts'::regclass
        AND attname IN ('selected_by','selected_at') AND NOT attisdropped)=2 THEN
      GRANT UPDATE(selected_by,selected_at) ON torchling_governance.representative_posts TO rakazo_app;
    END IF;
  END IF;
  IF to_regclass('torchling_governance.public_bot_guides') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.public_bot_guides FROM rakazo_app;
    GRANT SELECT, INSERT(bot,responsibilities,collaboration,example,revision),
      UPDATE(responsibilities,collaboration,example,revision) ON torchling_governance.public_bot_guides TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.public_bot_files') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.public_bot_files FROM rakazo_app;
    GRANT SELECT, INSERT(bot,name,contents,publisher), DELETE ON torchling_governance.public_bot_files TO rakazo_app;
  END IF;
  -- A partial restore must not silently reinstall the old column grants.
  IF to_regprocedure('torchling_governance.check_workspace_reader(name)') IS NULL THEN
    RAISE EXCEPTION 'Reapply company-workspaces.sql before enabling workspace source access';
  END IF;
  PERFORM torchling_governance.check_workspace_reader();
  GRANT EXECUTE ON FUNCTION torchling_governance.workspace_lead(text,text,text,bigint),
    torchling_governance.workspace_sources(text,text),
    torchling_governance.lock_workspace_source(text,text,text,bigint,uuid),
    torchling_governance.workspace_private_bot(text,text,text,text),
    torchling_governance.private_position_eligible(text,text,text,text) TO rakazo_app;
  -- private-positions.sql is optional and can run after company-workspaces.
  -- Adapt only its known invoker body, preserving its owner, signature,
  -- role filters and trigger behavior. Refuse any unreviewed variant.
  IF to_regprocedure('torchling_governance.private_roles_for(text,text,text,text)') IS NOT NULL THEN
    SELECT replace(prosrc,chr(13)||chr(10),chr(10)) INTO role_body FROM pg_proc
      WHERE oid='torchling_governance.private_roles_for(text,text,text,text)'::regprocedure
        AND NOT prosecdef AND prolang=(SELECT oid FROM pg_language WHERE lanname='sql')
        AND NOT pg_has_role('rakazo_app',proowner,'MEMBER');
    IF encode(sha256(convert_to(role_body,'UTF8')),'hex') =
       'b388d8344a6451a711c2cb5284328069a1ba41c1ceab8b5056d7fb7d54fc7296' THEN
      role_body:=replace(role_body,
        'NOT EXISTS(SELECT 1 FROM torchling_governance.principals g WHERE g.bot_id=b.id AND g.platform=''rakazo'' AND g.kind=''public_ai'')',
        'torchling_governance.private_position_eligible(orgid,userid,spaceid,botid)');
      EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.private_roles_for(orgid text,userid text,spaceid text,botid text)
        RETURNS TABLE(id text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS %L',role_body);
    END IF;
    IF encode(sha256(convert_to(role_body,'UTF8')),'hex') IS DISTINCT FROM
       '1f387afed9d9f11a7438c86219948975b350762c685d734a0772d158c45ed7a3' THEN
      RAISE EXCEPTION 'Review custom private_roles_for before installing workspace privileges';
    END IF;
  ELSIF to_regclass('torchling_governance.private_position_records') IS NOT NULL THEN
    RAISE EXCEPTION 'Incomplete private-positions migration';
  END IF;
  -- A legacy restore must first install the invoker guards. Never grant
  -- write access merely because a table with the expected name exists.
  IF to_regprocedure('torchling_governance.guard_home_initialization()') IS NULL THEN
    RAISE NOTICE 'Reapply company-workspaces.sql before enabling invited account initialization';
    RETURN;
  END IF;
  IF to_regprocedure('public.app_rls_bypass()') IS NULL THEN
    RAISE NOTICE 'Install native RLS and rerun provisioning before initializing company homes';
    RETURN;
  END IF;
  PERFORM torchling_governance.check_home_role();
  IF EXISTS (SELECT FROM pg_proc WHERE oid IN (
        'torchling_governance.guard_home_initialization()'::regprocedure,
        'torchling_governance.check_home_context()'::regprocedure,
        'torchling_governance.ensure_workspaces(text,text)'::regprocedure)
        AND (prosecdef OR pg_has_role('rakazo_app',proowner,'USAGE'))) THEN
    RAISE EXCEPTION 'Unsafe or incomplete company initialization prerequisites';
  END IF;
  REVOKE EXECUTE ON FUNCTION torchling_governance.ensure_workspaces(text,text),
    torchling_governance.guard_home_initialization(), torchling_governance.check_home_context() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION torchling_governance.ensure_workspaces(text,text),
    torchling_governance.check_home_context() TO rakazo_app;

  -- The optional workflow and private-position migrations can be installed
  -- later. Rerun this block as owner after those migrations or a restore.
  FOR target, inserts, updates IN SELECT * FROM (VALUES
    ('company_workspaces','',''),
    ('personal_workspaces','org,uid,space','main_bot'),
    ('ai_organizations','id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id',''),
    ('workflow_coordinators','org,owner_id,space_id,bot,revision,active',''),
    ('ai_org_members','ai_org,bot,template_id,template_revision',''),
    ('private_bot_positions','bot,owner_id,space_id,roles,revision',''),
    ('private_position_records','bot,role_id,active,created_at','active,updated_at')
  ) AS rights(name,ins,upd) LOOP
    relation:=to_regclass(format('torchling_governance.%I',target));
    IF relation IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT FROM pg_class WHERE oid=relation AND pg_has_role('rakazo_app',relowner,'USAGE'))
       OR has_table_privilege('rakazo_app',relation,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') THEN
      RAISE EXCEPTION 'Unexpected company table privileges on %',target;
    END IF;
    IF inserts<>'' THEN
      EXECUTE format('CREATE OR REPLACE TRIGGER a01_home_guard BEFORE INSERT OR UPDATE ON %s
        FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_home_initialization()',relation);
      EXECUTE format('GRANT INSERT(%s) ON %s TO rakazo_app',inserts,relation);
    END IF;
    IF updates<>'' THEN
      EXECUTE format('GRANT UPDATE(%s) ON %s TO rakazo_app',updates,relation);
    END IF;
    -- Wave 1 grants UPDATE on the approval records together with these exact
    -- sets. The tables alone exist before Wave 1. Never create the UPDATE rights.
    expected_updates:=CASE
      WHEN target='ai_organizations' AND EXISTS (
        SELECT FROM pg_attribute WHERE attrelid=to_regclass('torchling_governance.ai_org_changes')
          AND attname='approved_at' AND NOT attisdropped
          AND has_column_privilege('rakazo_app',attrelid,attnum,'UPDATE'))
        THEN 'charter,revision'
      WHEN target='workflow_coordinators' AND EXISTS (
        SELECT FROM pg_attribute WHERE attrelid=to_regclass('torchling_governance.team_workflow_confirmations')
          AND attname='approved_at' AND NOT attisdropped
          AND has_column_privilege('rakazo_app',attrelid,attnum,'UPDATE'))
        THEN 'bot,active,revision,changed_at'
      ELSE updates END;
    IF EXISTS (SELECT FROM pg_attribute a WHERE attrelid=relation AND attnum>0 AND NOT attisdropped
      AND (has_column_privilege('rakazo_app',relation,a.attnum,'INSERT') IS DISTINCT FROM
          (a.attname=ANY(string_to_array(inserts,',')))
        OR has_column_privilege('rakazo_app',relation,a.attnum,'UPDATE') IS DISTINCT FROM
          (a.attname=ANY(string_to_array(expected_updates,','))))) THEN
      RAISE EXCEPTION 'Unexpected company column privileges on %',target;
    END IF;
  END LOOP;
  GRANT SELECT(request_id,leader) ON torchling_governance.ai_organizations TO rakazo_app;
  GRANT SELECT(ai_org,bot) ON torchling_governance.ai_org_members TO rakazo_app;
  IF to_regclass('torchling_governance.private_bot_positions') IS NOT NULL THEN
    GRANT SELECT(bot,owner_id,space_id,roles) ON torchling_governance.private_bot_positions TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.private_position_records') IS NOT NULL THEN
    GRANT SELECT(bot,role_id,active) ON torchling_governance.private_position_records TO rakazo_app;
  END IF;
END;
$company_bot_acl$;
DO $private_chat_acl$
DECLARE
  legacy_sequence regclass;
BEGIN
  IF to_regrole('rakazo_app') IS NULL OR to_regclass('torchling_governance.bot_dm') IS NULL THEN
    RETURN;
  END IF;
  GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
  IF to_regclass('torchling_governance.chat_reply_choice') IS NOT NULL THEN
    GRANT SELECT ON torchling_governance.chat_reply_choice TO rakazo_app;
  END IF;
  -- SELECT FOR UPDATE and workflow handoffs (ON CONFLICT ... DO UPDATE).
  REVOKE INSERT,UPDATE,DELETE ON torchling_governance.bot_dm FROM rakazo_app;
  GRANT SELECT, INSERT(org,bot,member_id), UPDATE(member_id) ON torchling_governance.bot_dm TO rakazo_app;
  IF to_regclass('torchling_governance.bot_dm_turn') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.bot_dm_turn FROM rakazo_app;
    GRANT SELECT, INSERT(conversation,nonce,prompt,state,answer), UPDATE(state,answer)
      ON torchling_governance.bot_dm_turn TO rakazo_app;
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='torchling_governance.bot_dm_turn'::regclass
               AND attname='model_connection' AND NOT attisdropped) THEN
      GRANT INSERT(model_connection) ON torchling_governance.bot_dm_turn TO rakazo_app;
    END IF;
    -- Keep the optional messaging.sql reply fields after the table-level REVOKE.
    IF (SELECT count(*) FROM pg_attribute
          WHERE attrelid='torchling_governance.bot_dm_turn'::regclass
            AND attname IN ('reply_to','reply_answer') AND NOT attisdropped)=2 THEN
      GRANT INSERT(reply_to,reply_answer) ON torchling_governance.bot_dm_turn TO rakazo_app;
    END IF;
  END IF;
  IF to_regclass('torchling_governance.bot_dm_model_consents') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.bot_dm_model_consents FROM rakazo_app;
    GRANT SELECT, INSERT(conversation,membership,space,recipient,version), UPDATE(version,granted_at)
      ON torchling_governance.bot_dm_model_consents TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.bot_dm_review_log') IS NOT NULL THEN
    REVOKE SELECT,INSERT,UPDATE,DELETE ON torchling_governance.bot_dm_review_log FROM rakazo_app;
    GRANT INSERT(reviewer,conversation,reason) ON torchling_governance.bot_dm_review_log TO rakazo_app;
  END IF;
  -- IDENTITY generates values internally. Only legacy serial defaults call nextval as the app.
  FOR legacy_sequence IN
    SELECT pg_get_serial_sequence(a.attrelid::regclass::text,a.attname)::regclass
    FROM pg_attribute a
    WHERE ((a.attrelid=to_regclass('torchling_governance.bot_dm_turn') AND a.attname='seq')
        OR (a.attrelid=to_regclass('torchling_governance.bot_dm_review_log') AND a.attname='id'))
      AND a.attidentity='' AND a.atthasdef AND NOT a.attisdropped
  LOOP
    IF legacy_sequence IS NOT NULL THEN
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO rakazo_app',legacy_sequence);
    END IF;
  END LOOP;
END;
$private_chat_acl$;
`);
}

const RUNTIME_LOGIN_FAILED_WARNING =
  "Could not log in with DATABASE_URL, so its row-level security bypass key was not registered.";

const NO_BYPASS_KEY_WARNING =
  "DATABASE_URL has no password, so SQL run for one tenant could turn on the cross-tenant bypass. Give the runtime login a password.";

/** Lets the runtime login's system context through the policies (see rlsBypassKey). */
async function storeBypassKey(owner: Client, runtimeUrl: string): Promise<void> {
  // One statement, so the table is never empty, which would accept the bypass alone.
  await owner.query(
    `WITH stored AS (
       INSERT INTO rakazo_private.rls_bypass_keys (digest) VALUES (sha256(convert_to($1, 'UTF8')))
       ON CONFLICT (digest) DO NOTHING
     )
     DELETE FROM rakazo_private.rls_bypass_keys WHERE digest <> sha256(convert_to($1, 'UTF8'))`,
    [rlsBypassKey(runtimeUrl)],
  );
}

/**
 * The SCRAM-SHA-256 verifier PostgreSQL would store for `password`. Sending it
 * instead of the password keeps the plaintext out of server logs and audit trails.
 */
export function scramSha256Verifier(password: string, salt = randomBytes(16), iterations = 4096) {
  // SASLprep's mappings (RFC 4013), as PostgreSQL and pg apply them.
  const prepared = password
    .replace(/[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000]/g, " ")
    .replace(
      /\u00AD|\u034F|\u1806|[\u180B-\u180D]|\u200C|\u200D|\u2060|[\uFE00-\uFE0F]|\uFEFF/g,
      "",
    )
    .normalize("NFKC");
  const salted = pbkdf2Sync(prepared, salt, iterations, 32, "sha256");
  const hmac = (text: string) => createHmac("sha256", salted).update(text).digest();
  const storedKey = createHash("sha256").update(hmac("Client Key")).digest("base64");
  const serverKey = hmac("Server Key").toString("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey}:${serverKey}`;
}

/** Policy on each graphile-worker table that lets the runtime role use the job queue. */
export const JOB_QUEUE_POLICY = "rakazo_app_queue";

/**
 * graphile-worker's schema is installed by the job queue migration that runs
 * just before this, so its grants cannot live in a Prisma migration.
 *
 * graphile-worker enables row-level security with no policies on its
 * `_private_*` tables. Their owner (the migration role) bypasses that; the
 * runtime role would see no jobs and could not add any. Those rows are queue
 * metadata whose payloads carry ids only, not tenant content, so the runtime
 * role gets every row. The policy is recreated on each run, for every table with
 * RLS on, so tables a graphile-worker upgrade adds or rebuilds are covered and a
 * hand-made policy of the same name is replaced by this definition.
 */
async function grantJobQueue(owner: Client): Promise<void> {
  await owner.query(`
    DO $$
    DECLARE
      queue_table regclass;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'graphile_worker') THEN
        RETURN;
      END IF;
      GRANT USAGE ON SCHEMA graphile_worker TO ${RUNTIME_ROLE};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA graphile_worker TO ${RUNTIME_ROLE};
      GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA graphile_worker TO ${RUNTIME_ROLE};
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA graphile_worker TO ${RUNTIME_ROLE};
      -- Skip tables that already have exactly this policy, so a deploy does not
      -- take the lock DROP and CREATE POLICY need on a busy queue.
      FOR queue_table IN
        SELECT c.oid FROM pg_class c
        WHERE c.relnamespace = 'graphile_worker'::regnamespace
          AND c.relkind IN ('r', 'p') AND c.relrowsecurity
          AND NOT EXISTS (
            SELECT 1 FROM pg_policy p
            WHERE p.polrelid = c.oid AND p.polname = '${JOB_QUEUE_POLICY}'
              AND p.polcmd = '*' AND p.polpermissive
              AND p.polroles = ARRAY['${RUNTIME_ROLE}'::regrole::oid]
              AND pg_get_expr(p.polqual, p.polrelid) = 'true'
              AND pg_get_expr(p.polwithcheck, p.polrelid) = 'true'
          )
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS ${JOB_QUEUE_POLICY} ON %s', queue_table);
        EXECUTE format(
          'CREATE POLICY ${JOB_QUEUE_POLICY} ON %s FOR ALL TO ${RUNTIME_ROLE} USING (true) WITH CHECK (true)',
          queue_table
        );
      END LOOP;
    END $$;
  `);
}

export interface RowSecurityStatus {
  enforced: boolean;
  role: string;
  reason?: string;
  /** The bypass key does not match the one `pnpm db:migrate` registered. */
  systemBlocked?: boolean;
}

/** Whether the connected login is actually subject to the row-level security policies. */
export async function describeRowSecurity(prisma: PrismaClient): Promise<RowSecurityStatus> {
  const [row] = await prisma.$queryRawUnsafe<
    Array<{
      role: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      owns: boolean;
    }>
  >(`SELECT current_user AS role, r.rolsuper, r.rolbypassrls,
        pg_has_role(current_user, c.relowner, 'USAGE') AS owns
      FROM pg_roles r, pg_class c
      WHERE r.rolname = current_user AND c.oid = 'public.messages'::regclass`);
  if (!row) return { enforced: false, role: "unknown", reason: "could not read the role" };
  const reason = row.rolsuper
    ? "is a superuser"
    : row.rolbypassrls
      ? "has BYPASSRLS"
      : row.owns
        ? "owns the tables"
        : undefined;
  if (reason) return { enforced: false, role: row.role, reason };
  const [system] = await runAsSystem(
    "check the row-level security bypass key",
    () => prisma.$queryRaw<Array<{ ok: boolean }>>`SELECT app_rls_bypass() AS ok`,
  );
  return { enforced: true, role: row.role, ...(system?.ok ? {} : { systemBlocked: true }) };
}

/** Warns when sessions do not run in UTC, which every timestamp comparison with now() assumes. */
export async function timeZoneWarning(prisma: PrismaClient): Promise<string | undefined> {
  const [row] = await prisma.$queryRawUnsafe<
    Array<{ zone: string; login: string; database: string }>
  >(
    "SELECT current_setting('TimeZone') AS zone, quote_ident(current_user) AS login, quote_ident(current_database()) AS database",
  );
  if (!row || /^(Etc\/)?(UTC|UCT|Universal|Zulu|GMT|GMT[+-]?0|Greenwich)$/i.test(row.zone))
    return undefined;
  // A time zone set on the login wins over the database's, so the fix may be either.
  return `The database time zone is ${row.zone}, so stored times are compared hours off. As the database owner, run ALTER DATABASE ${row.database} SET timezone TO 'UTC'; if the ${row.login} login has its own time zone, also run ALTER ROLE ${row.login} SET timezone TO 'UTC'.`;
}

export function rowSecurityWarning(status: RowSecurityStatus): string | undefined {
  if (status.systemBlocked)
    return "Background work across Spaces is blocked: DATABASE_URL's password changed since `pnpm db:migrate` last ran. Run it again.";
  if (status.enforced) return undefined;
  return `Row-level security is not enforced: the app connects as ${status.role}, which ${status.reason}. Point DATABASE_URL at a runtime login and DATABASE_MIGRATION_URL at the owner (docs/self-host-configuration.md#database-roles).`;
}
