import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  databaseUrls,
  provisionRuntimeRole,
  rowSecurityWarning,
  scramSha256Verifier,
  timeZoneWarning,
} from "./database-access.js";

const sent = vi.hoisted(() => [] as string[]);
const restored = vi.hoisted(() => ({ login: false }));
vi.mock("pg", async (importActual) => ({
  ...(await importActual<typeof import("pg")>()),
  Client: class {
    async connect() {}
    async end() {}
    async query(sql: string) {
      sent.push(sql);
      if (restored.login) {
        if (sql.startsWith("SELECT rolsuper, rolbypassrls FROM pg_roles"))
          return { rowCount: 1, rows: [{ rolsuper: false, rolbypassrls: false }] };
        if (sql.startsWith("SELECT to_regclass(")) return { rowCount: 1, rows: [{ ready: true }] };
        if (sql === "SELECT torchling_governance.check_workspace_reader($1::name)")
          throw new Error("Review existing authority grants");
      }
      if (sql.includes("current_user"))
        return { rowCount: 1, rows: [{ can: true, superuser: true }] };
      return sql.startsWith("SELECT 1") ? { rowCount: 1, rows: [{}] } : { rowCount: 0, rows: [] };
    }
  },
}));

const owner = "postgres://rakazo:owner-password@postgres:5432/rakazo";
const runtime = "postgres://rakazo_app:app-password@postgres:5432/rakazo";

describe("databaseUrls", () => {
  it("migrates as the owner and runs the app as the runtime login", () => {
    expect(databaseUrls({ DATABASE_URL: runtime, DATABASE_MIGRATION_URL: owner })).toEqual({
      url: runtime,
      migrationUrl: owner,
      separate: true,
    });
  });

  it("falls back to one shared login when only DATABASE_URL is set", () => {
    expect(databaseUrls({ DATABASE_URL: owner })).toEqual({
      url: owner,
      migrationUrl: owner,
      separate: false,
    });
    expect(databaseUrls({ DATABASE_URL: owner, DATABASE_MIGRATION_URL: " " }).separate).toBe(false);
  });

  it("treats two URLs for the same login as shared", () => {
    const sameLogin = "postgres://rakazo:owner-password@127.0.0.1:5433/rakazo";
    expect(databaseUrls({ DATABASE_URL: sameLogin, DATABASE_MIGRATION_URL: owner }).separate).toBe(
      false,
    );
  });

  it("requires DATABASE_URL", () => {
    expect(() => databaseUrls({ DATABASE_MIGRATION_URL: owner })).toThrow("DATABASE_URL");
  });
});

describe("rowSecurityWarning", () => {
  it("is silent when the policies apply", () => {
    expect(rowSecurityWarning({ enforced: true, role: "rakazo_app" })).toBeUndefined();
  });

  it("says to rerun db:migrate when the bypass key is stale", () => {
    expect(rowSecurityWarning({ enforced: true, role: "rakazo_app", systemBlocked: true })).toMatch(
      /db:migrate/,
    );
  });

  it("names the login and why it bypasses the policies", () => {
    expect(
      rowSecurityWarning({ enforced: false, role: "rakazo", reason: "is a superuser" }),
    ).toContain("connects as rakazo, which is a superuser");
  });
});

describe("scramSha256Verifier", () => {
  it("matches what PostgreSQL stores for the same password, salt and iterations", () => {
    expect(
      scramSha256Verifier("app-password", Buffer.from("sTvbJ/EJNVLOgpmYdsR30Q==", "base64")),
    ).toBe(
      "SCRAM-SHA-256$4096:sTvbJ/EJNVLOgpmYdsR30Q==$KyaqWOivMwaMBR/m/ef/wkRtX2w6mPEhZg8xjgAKi/Y=:rGhNKb4nxeU9ipcVOm0JEOaPoHFJO2QHItj2UNOcVV4=",
    );
  });

  it("prepares the password the way PostgreSQL does before hashing", () => {
    expect(
      scramSha256Verifier("\uFB01\u00A0x", Buffer.from("n3PEXisxfO3xisw8EGkLvw==", "base64")),
    ).toBe(
      "SCRAM-SHA-256$4096:n3PEXisxfO3xisw8EGkLvw==$dHX8hzcpW/+6sZ5VFjapRaC+7GEk08wlDfKwwF0m+BU=:y2HSQo6LJdUG4Z+vmfVE1ItSGQ4qo4LeqKSY0Zn+mgM=",
    );
  });
});

describe("provisionRuntimeRole", () => {
  it("checks a restored login before granting it runtime role membership", async () => {
    sent.length = 0;
    restored.login = true;
    try {
      await expect(
        provisionRuntimeRole(owner, runtime.replace("rakazo_app", "standalone")),
      ).rejects.toThrow(/Review existing authority grants/);
      expect(sent.join("\n")).not.toContain('GRANT rakazo_app TO "standalone"');
    } finally {
      restored.login = false;
    }
  });

  it("requires the R2 preflight when appointments and company workspaces coexist", async () => {
    sent.length = 0;
    await provisionRuntimeRole(owner, runtime);
    const check = sent.find((sql) => sql.includes("check_governance_access()"));
    expect(check).toContain("to_regclass('torchling_governance.company_workspaces') IS NOT NULL");
    expect(check).toContain("to_regclass('torchling_governance.appointments') IS NOT NULL");
    expect(check).toContain("PERFORM torchling_governance.check_governance_access()");
    expect(check).not.toMatch(/GRANT|REVOKE/);
  });

  it("sets the runtime password without sending it to the server", async () => {
    sent.length = 0;
    await provisionRuntimeRole(owner, runtime);
    const setPassword = sent.find((sql) => sql.includes("PASSWORD"));
    expect(setPassword).toMatch(/^CREATE ROLE "rakazo_app" LOGIN PASSWORD 'SCRAM-SHA-256\$4096:/);
    expect(sent.join("\n")).not.toContain("app-password");
  });
});

describe("timeZoneWarning", () => {
  const session = (zone: string) =>
    ({ $queryRawUnsafe: async () => [{ zone, login: "rakazo_app", database: "rakazo" }] }) as never;

  it.each(["UTC", "Etc/UTC", "GMT", "Etc/GMT", "GMT0", "Etc/GMT+0", "Greenwich", "Zulu"])(
    "stays quiet for %s",
    async (zone) => {
      await expect(timeZoneWarning(session(zone))).resolves.toBeUndefined();
    },
  );

  it("warns for a zone with an offset, naming the database and the login", async () => {
    const warning = await timeZoneWarning(session("Europe/London"));
    expect(warning).toContain("ALTER DATABASE rakazo SET timezone TO 'UTC'");
    expect(warning).toContain("ALTER ROLE rakazo_app");
    expect(warning).not.toContain("db:migrate");
  });
});

const governance = (name: string) =>
  readFileSync(
    new URL(`../../../../yansheng/governance/${name}.sql`, import.meta.url),
    "utf8",
  ).replaceAll("\r\n", "\n");

it("repairs only legacy ledger UPDATE inside the T47 lock, before the strict preflight", () => {
  const ledger = "torchling_governance.project_admin_grant";
  const columns = [
    "revoked_by_user_id",
    "revoked_at",
    "revision",
    "revoke_request_id",
    "revoke_command_hash",
  ];
  const updates = `UPDATE(${columns.join(",")})`;
  expect(governance("torchling-project")).toContain(`GRANT SELECT,INSERT,${updates}`);
  const sql = governance("torchling-project-rls")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ");
  const migration = sql.split("DO $preflight$")[0] ?? "";
  expect(migration).toMatch(
    /ACCESS EXCLUSIVE MODE;.*IF has_table_privilege\('rakazo_app','torchling_governance\.project_admin_grant','UPDATE'\) THEN REVOKE UPDATE/,
  );
  expect(migration.match(/\b(?:GRANT|REVOKE) [^;]*;/gi)).toEqual([
    `REVOKE UPDATE ON ${ledger} FROM rakazo_app;`,
    `GRANT ${updates} ON ${ledger} TO rakazo_app;`,
  ]);
  const preflight = sql.match(/DO \$preflight\$ (.*?) \$preflight\$;/)?.[1];
  expect(preflight).toContain(
    "OR has_table_privilege('rakazo_app',c.oid,'TRUNCATE,TRIGGER,UPDATE,DELETE')",
  );
  expect(preflight?.replace(/, /g, ",")).toContain(
    "has_column_privilege('rakazo_app',a.attrelid,a.attnum,'UPDATE') IS DISTINCT FROM " +
      `(a.attrelid=g AND a.attname IN ('${columns.join("','")}'))) THEN RAISE EXCEPTION`,
  );
});

it("provisions the same optional company ACLs as both owner migrations, with column-level writes", async () => {
  sent.length = 0;
  await provisionRuntimeRole(owner, runtime);
  const acl = sent.find((sql) => sql.includes("DO $company_bot_acl$"))?.trim();
  const blocks = ["company-workspaces", "company-private-chat"].map((name) => {
    const sql = governance(name);
    return sql.slice(sql.lastIndexOf("DO $"), sql.lastIndexOf("COMMIT;")).trim();
  });
  expect(acl).toBe(blocks.join("\n"));
  const grants = acl
    ?.replace(/\s+/g, " ")
    .match(
      /GRANT [^;]+ ON torchling_governance\.(?:bot_dm\w*|public_bot_\w+|representative_posts) TO rakazo_app;/g,
    );
  expect(grants).toEqual([
    "GRANT SELECT ON torchling_governance.public_bot_catalog TO rakazo_app;",
    "GRANT SELECT, INSERT(bot,org,space) ON torchling_governance.public_bot_resource_spaces TO rakazo_app;",
    "GRANT SELECT, INSERT(bot,request,brief,skills), UPDATE(skills,brief,recipients,revision) ON torchling_governance.representative_posts TO rakazo_app;",
    "GRANT UPDATE(selected_by,selected_at) ON torchling_governance.representative_posts TO rakazo_app;",
    "GRANT SELECT, INSERT(bot,responsibilities,collaboration,example,revision), UPDATE(responsibilities,collaboration,example,revision) ON torchling_governance.public_bot_guides TO rakazo_app;",
    "GRANT SELECT, INSERT(bot,name,contents,publisher), DELETE ON torchling_governance.public_bot_files TO rakazo_app;",
    "GRANT SELECT, INSERT(org,bot,member_id), UPDATE(member_id) ON torchling_governance.bot_dm TO rakazo_app;",
    "GRANT SELECT, INSERT(conversation,nonce,prompt,state,answer), UPDATE(state,answer) ON torchling_governance.bot_dm_turn TO rakazo_app;",
    "GRANT INSERT(model_connection) ON torchling_governance.bot_dm_turn TO rakazo_app;",
    "GRANT INSERT(reply_to,reply_answer) ON torchling_governance.bot_dm_turn TO rakazo_app;",
    "GRANT SELECT, INSERT(conversation,membership,space,recipient,version), UPDATE(version,granted_at) ON torchling_governance.bot_dm_model_consents TO rakazo_app;",
    "GRANT INSERT(reviewer,conversation,reason) ON torchling_governance.bot_dm_review_log TO rakazo_app;",
  ]);
  expect(acl).toContain("PERFORM torchling_governance.check_workspace_reader()");
  expect(acl).toContain("GRANT EXECUTE ON FUNCTION torchling_governance.workspace_lead");
  expect(acl).toContain("torchling_governance.lock_workspace_source(text,text,text,bigint,uuid)");
  expect(acl).not.toMatch(
    /(?:GRANT|REVOKE)[^;]+ ON torchling_governance\.(project_sources|principals|rakazo_organization_binding)\b/i,
  );
  expect(acl).toContain("a.attidentity=''");
  expect(acl).toContain("('company_workspaces','','')");
  expect(acl).toContain("('personal_workspaces','org,uid,space','main_bot')");
  expect(acl).toContain("('ai_org_members','ai_org,bot,template_id,template_revision','')");
  expect(acl).toContain("('private_bot_positions','bot,owner_id,space_id,roles,revision','')");
  expect(acl).toContain("('workflow_coordinators','org,owner_id,space_id,bot,revision,active','')");
  expect(acl).toContain("attname='approved_at' AND NOT attisdropped");
  expect(acl).toContain("has_column_privilege('rakazo_app',attrelid,attnum,'UPDATE')");
  expect(acl).toContain("THEN 'charter,revision'");
  expect(acl).toContain("THEN 'bot,active,revision,changed_at'");
  expect(acl).toContain("a.attname=ANY(string_to_array(expected_updates,','))");
  expect(acl).not.toContain("TO rakazo_app',expected_updates");
  expect(acl).toContain("SELECT(request_id,leader) ON torchling_governance.ai_organizations");
  expect(acl).toContain("PERFORM torchling_governance.check_home_role()");
  expect(acl).toContain("CREATE OR REPLACE TRIGGER a01_home_guard");
  expect(acl).not.toMatch(
    /GRANT ALL|ON ALL (?:TABLES|SEQUENCES)|BYPASSRLS|ALTER DEFAULT PRIVILEGES/i,
  );
});
