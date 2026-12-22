// @ts-check
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { companyTransaction } from "./company-owner.mjs";
import { provisionMember } from "./provision-member.mjs";
import { sha256 } from "./web-gate.mjs";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const { verifyPassword } = createRequire(
  new URL("../../../packages/auth/package.json", import.meta.url),
)("better-auth/crypto");
const target = { database: "fixture", email: "member@qa.example.invalid", name: "测试成员" };
const org = "company-fixture";
const secret = () => randomBytes(10).toString("base64url").slice(0, 13);

function fixture(t, audit = async (_sql, _values) => ({ rows: [{ ready: true }] })) {
  const dir = mkdtempSync(join(tmpdir(), "provision-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "api.json");
  const databaseUrl = `postgresql://rakazo_app:${secret()}@db.example.invalid/fixture`;
  const pair = generateKeyPairSync("ed25519");
  const raw = JSON.stringify({
    profile: "production",
    resolved: { flags: { TORCHLING_PRODUCTION_GOVERNANCE: "1" }, AGENT_RUNTIME: "pi" },
    resources: {
      TORCHLING_COMPANY_WORKSPACE_ORG: sha256(org),
      SIGNUPS_ENABLED: sha256("false"),
      DATABASE_URL: sha256(databaseUrl),
      BETTER_AUTH_SECRET: sha256(secret()),
      BETTER_AUTH_URL: sha256("https://qa.example.invalid"),
      TRUSTED_PROXIES: sha256("proxy"),
      STAGE_A_RUNTIME_TLS_CERT: sha256(secret()),
      STAGE_A_RUNTIME_TLS_KEY: sha256(secret()),
    },
  });
  writeFileSync(path, raw);
  const env = {
    NODE_ENV: "production",
    TORCHLING_COMPANY_WORKSPACE_ORG: org,
    STAGE_A_BOOT_PLAN: path,
    STAGE_A_PLAN_PUBLIC_KEY: pair.publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64"),
    STAGE_A_PLAN_SIGNATURE: sign(null, Buffer.from(raw), pair.privateKey).toString("base64"),
    DATABASE_URL: databaseUrl,
    DATABASE_MIGRATION_URL: `postgresql://tlowner:${secret()}@db.example.invalid/fixture`,
  };
  // Exercise signing, policy, real scrypt and transaction boundaries without a database by default.
  const inserts = [];
  let rows = [];
  const connect = t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "end", async () => {});
  t.mock.method(Client.prototype, "query", async (sql, values) => {
    if (sql.includes("session_user AS operator"))
      return { rows: [{ locked: true, major: 15, operator: "tlowner", db: "fixture", tx: "1" }] };
    if (sql.includes("AS ready")) return audit(sql, values);
    if (sql.includes("SELECT c.shared")) return { rowCount: 1 };
    if (sql.includes("SELECT u.id")) return { rowCount: rows.length, rows };
    if (sql.startsWith("INSERT")) inserts.push({ sql, values });
    if (sql.startsWith("INSERT INTO public.member"))
      rows = [{ id: values[2], deactivatedAt: null, organizationId: org, role: "member" }];
    return { rows: [] };
  });
  return {
    inserts,
    connect,
    env,
    run: (password, extra = {}) =>
      provisionMember(target, { ...env, TORCHLING_MEMBER_PASSWORD: password, ...extra }),
  };
}

test("only an ordinary member is provisioned with an interoperable credential and audit", async (t) => {
  const { run, inserts } = fixture(t);
  const password = secret();
  const result = await run(password);
  assert.equal(result.event, "member-created");
  assert.equal(inserts.length, 5);
  assert.match(inserts[2].sql, /'member'/);
  assert.match(inserts[3].sql, /security_events/);
  assert.match(inserts[4].sql, /audit_events/);
  assert(await verifyPassword({ hash: inserts[1].values[2], password }));
  assert(!JSON.stringify(result).includes(password));
});

test("repeating an existing membership does not replace the credential or profile", async (t) => {
  const { run, inserts } = fixture(t);
  const first = await run(secret());
  const again = await run(secret());
  assert.equal(again.userId, first.userId);
  assert.equal(again.event, "member-unchanged");
  assert.equal(inserts.length, 5);
});

test("an unsigned plan, unsigned organization, DBA and mismatched database fail before connect", async (t) => {
  const { run, connect, env } = fixture(t);
  for (const extra of [
    { STAGE_A_PLAN_SIGNATURE: undefined, STAGE_A_PLAN_PUBLIC_KEY: undefined },
    { TORCHLING_COMPANY_WORKSPACE_ORG: "other" },
    { TORCHLING_W5_DBA_URL: "forbidden" },
    {
      DATABASE_MIGRATION_URL: env.DATABASE_MIGRATION_URL.replace(
        "db.example.invalid",
        "other.example.invalid",
      ),
    },
    { DATABASE_MIGRATION_URL: env.DATABASE_MIGRATION_URL.replace("tlowner", "other") },
  ])
    await assert.rejects(run(secret(), extra));
  assert.equal(connect.mock.callCount(), 0);
});

// Run the unmodified readiness query in PostgreSQL WASM from the pinned Prisma toolchain.
async function rc3Fixture(t) {
  const dbRequire = createRequire(new URL("../../../packages/db/package.json", import.meta.url));
  const prisma = createRequire(dbRequire.resolve("prisma/package.json"));
  const { PGlite } = createRequire(prisma.resolve("@prisma/dev"))("@electric-sql/pglite");
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE public._prisma_migrations(finished_at timestamptz,rolled_back_at timestamptz);
    INSERT INTO public._prisma_migrations SELECT now(),NULL FROM generate_series(1,377);
    CREATE SCHEMA torchling_install;
    CREATE TABLE torchling_install.migrations(step int PRIMARY KEY, path text NOT NULL,sha256 text NOT NULL,plan_sha256 text NOT NULL);
    INSERT INTO torchling_install.migrations
      SELECT n, CASE WHEN n=526 THEN 'yansheng/governance/prod-install/15-force.sql' ELSE 'fixture-'||n END,
        CASE WHEN n=526 THEN '103d68f301ebd6cd5ea87500d2506adbf5baa2ef4eb18ceab045538da301b49d' ELSE repeat('0',64) END,
        'b8d75e4fd349997dc4115a82969f33a128abbd5934518c15418718aacebfacdd'
      FROM generate_series(378,526) n;
    CREATE SCHEMA torchling_governance;
    DO $$ DECLARE tab text; BEGIN
      FOR i IN 1..311 LOOP
        tab := 'torchling_governance.' || CASE WHEN i<=117 THEN 'a_' ELSE 'fixture_' END || i;
        EXECUTE 'CREATE TABLE '||tab||'(id int)';
        EXECUTE 'ALTER TABLE '||tab||' ENABLE ROW LEVEL SECURITY';
        EXECUTE 'ALTER TABLE '||tab||' FORCE ROW LEVEL SECURITY';
      END LOOP;
    END $$;
    -- Model the online grants without inserting a new migration.
    CREATE ROLE tl_runtime_binding NOLOGIN;
    GRANT USAGE ON SCHEMA torchling_governance TO tl_runtime_binding;
    CREATE ROLE tlowner NOLOGIN;
    CREATE ROLE rakazo_app NOLOGIN;
    ALTER TABLE torchling_governance.a_1 RENAME TO a_bot_harness_profiles;
    ALTER TABLE torchling_governance.a_bot_harness_profiles
      ADD COLUMN agent_id text CHECK(agent_id IN ('codex','cursor','dsh','xiaomi')),
      ADD COLUMN permission_mode text CHECK(permission_mode IN ('read_only','approve_writes','workspace_write_approved','full_access')),
      ADD COLUMN full_access_ref text,
      ADD CONSTRAINT a_bot_harness_profiles_full_access_ref_check
       CHECK ((permission_mode='full_access' AND full_access_ref IS NOT NULL AND full_access_ref ~ '^[0-9a-f]{64}$')
            OR (permission_mode<>'full_access' AND full_access_ref IS NULL));
    ALTER TABLE torchling_governance.a_bot_harness_profiles OWNER TO tlowner;
    GRANT SELECT ON torchling_governance.a_bot_harness_profiles TO rakazo_app;
    GRANT SELECT,INSERT ON torchling_governance.a_bot_harness_profiles TO tl_runtime_binding;
    ALTER TABLE torchling_governance.fixture_118 RENAME TO harness_requests;
    ALTER TABLE torchling_governance.harness_requests ADD COLUMN result jsonb;
    ALTER TABLE torchling_governance.fixture_119 RENAME TO bot_device_binding;
    ALTER TABLE torchling_governance.bot_device_binding ADD COLUMN ends_at timestamptz;
    ALTER TABLE torchling_governance.a_4 RENAME TO a_local_event;
    CREATE TABLE public.user_devices("tokenHash" text);
    CREATE TABLE public.session(token text);
    GRANT UPDATE(result) ON torchling_governance.harness_requests TO tl_runtime_binding;
    GRANT UPDATE(ends_at) ON torchling_governance.bot_device_binding TO tl_runtime_binding;
    GRANT INSERT("tokenHash") ON public.user_devices TO tl_runtime_binding;
    DO $$ BEGIN FOR i IN 1..15 LOOP
      EXECUTE 'CREATE POLICY rb_'||i||' ON torchling_governance.a_5 TO tl_runtime_binding USING (false)';
    END LOOP; END $$;
  `);
  return { db, ...fixture(t, (sql, values) => db.query(sql, values)) };
}

test("RC3 with online grants accepts provisioning, but the default bootstrap gate stays closed", async (t) => {
  const { db, env, run } = await rc3Fixture(t);
  await assert.rejects(
    companyTransaction(target.database, new URL(env.DATABASE_MIGRATION_URL), () =>
      assert.fail("unexpected bootstrap"),
    ),
    /invalid release input/,
  );
  assert.equal((await run(secret())).event, "member-created");
  assert.deepEqual(
    (
      await db.query(
        "SELECT count(*)::int AS rows,max(step) AS last FROM torchling_install.migrations",
      )
    ).rows,
    [{ rows: 149, last: 526 }],
  );
});

test("a single altered RC3 plan digest stops provisioning before any inserts", async (t) => {
  const { db, run, inserts } = await rc3Fixture(t);
  await db.exec(
    "UPDATE torchling_install.migrations SET plan_sha256=repeat('0',64) WHERE step=413",
  );
  await assert.rejects(run(secret()), /invalid release input/);
  assert.equal(inserts.length, 0);
});

test("an RC3 ledger must bind step 526 to the reviewed force-RLS file", async (t) => {
  const { db, run, inserts } = await rc3Fixture(t);
  await db.exec("UPDATE torchling_install.migrations SET sha256=repeat('0',64) WHERE step=526");
  await assert.rejects(run(secret()), /invalid release input/);
  assert.equal(inserts.length, 0);
});

test("a valid RC3 ledger cannot hide a missing online reference check", async (t) => {
  const { db, run, inserts } = await rc3Fixture(t);
  await db.exec(
    "ALTER TABLE torchling_governance.a_bot_harness_profiles DROP CONSTRAINT a_bot_harness_profiles_full_access_ref_check",
  );
  await assert.rejects(run(secret()), /invalid release input/);
  assert.equal(inserts.length, 0);
});
