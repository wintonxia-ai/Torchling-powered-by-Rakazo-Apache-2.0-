import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  accessibleBotSql,
  conversationInsertSql,
  conversationSelectSql,
  fileAccessSql,
  projectBotSql,
  projectBotsSql,
} from "./sql.js";

// Static contract checks only. The runtime behaviour is covered by the route tests; these checks
// exercise the shipped statements and the migration rather than a duplicate description of them.
const dir = new URL(".", import.meta.url);
const migration = readFileSync(
  new URL("../../../../../yansheng/governance/torchling-bot-access.sql", import.meta.url),
  "utf8",
);
const compact = (text: string) =>
  text
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
const sql = compact(migration);
const sources = readdirSync(dir)
  .filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.includes("test-support"),
  )
  .map((file) => readFileSync(new URL(file, dir), "utf8"))
  .join("\n");
const storeSource = readFileSync(new URL("./store.ts", dir), "utf8");
const mountSource = readFileSync(new URL("./mount.ts", dir), "utf8");

/** The text between two markers; an absent marker yields an empty string so assertions fail loudly. */
function section(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) return "";
  const to = text.indexOf(end, from + start.length);
  return compact(to < 0 ? text.slice(from) : text.slice(from, to));
}

const visibleColumns = ["id", "name", "bytes", "created_at", "contents"];

describe("the six-entry statement resolves every outer column reference", () => {
  it("exposes exactly the columns the outer select and order use", () => {
    const visible = section(fileAccessSql, "visible AS (", ")\nSELECT\n");
    expect(visible).toContain("SELECT id, name, bytes, created_at, contents FROM referenced");
    expect(visible).toContain("SELECT id, name, bytes, created_at, contents FROM published");
    expect(fileAccessSql).toContain("ORDER BY v.created_at DESC, v.id");
    expect(fileAccessSql).not.toContain("v.file");
    const referenced = [...fileAccessSql.matchAll(/\bv\.(\w+)/g)].map((match) => match[1]);
    expect(referenced.length).toBeGreaterThan(0);
    for (const column of referenced) expect(visibleColumns).toContain(column);
  });

  it("selects bytes only for a direct read or an old link", () => {
    expect(
      fileAccessSql.match(/CASE WHEN \$7::boolean THEN f\.contents END AS contents/g),
    ).toHaveLength(2);
    expect(fileAccessSql).toContain("v.contents");
  });

  it("returns the three decision flags and the file columns the route maps", () => {
    expect(fileAccessSql).toContain("AS member");
    expect(fileAccessSql).toContain("AS bot");
    expect(fileAccessSql).toContain("AS granted");
    expect(fileAccessSql).toContain("v.id AS file");
    expect(fileAccessSql).toContain("$2 = nullif(current_setting('app.user_id', true), '')");
  });
});

describe("file authorization matches project, reference and grant scope exactly", () => {
  it("matches the grant scope to the requested project instead of merging scopes", () => {
    const scope = section(fileAccessSql, "scope AS (", "), referenced AS (");
    expect(scope).toContain("g.project IS NOT DISTINCT FROM $5::text");
    expect(scope).not.toContain("g.project IS NULL OR g.project = $5");
    expect(fileAccessSql).not.toMatch(/g\.project IS NULL OR g\.project = \$5/);
  });

  it("matches a referenced file to the requested project and never falls back to Bot-wide refs", () => {
    expect(fileAccessSql.match(/r\.project IS NOT DISTINCT FROM \$5::text/g)).toHaveLength(2);
    expect(fileAccessSql).not.toMatch(/r\.project IS NULL OR r\.project = \$5/);
  });

  it("independently rechecks that the caller belongs to the requested approved project", () => {
    const caller = section(fileAccessSql, "caller AS (", "), target AS (");
    expect(caller).toContain("$5::text IS NULL OR EXISTS");
    expect(caller).toContain('JOIN public.space_members sm ON sm."spaceId" = ps.id');
    expect(caller).toContain("w.kind = 'project'");
    expect(caller).toContain("w.state = 'approved'");
    expect(caller).toContain("w.result_id = ps.id");
    expect(caller).toContain('sm."userId" = $2');
  });

  it("limits the publisher right to a file this Bot owns or references in the requested scope", () => {
    const published = section(fileAccessSql, "published AS (", "), visible AS (");
    expect(published).toContain("f.publisher = $2");
    expect(published).toContain("f.bot = $3 OR EXISTS");
    expect(published).toContain("r.project IS NOT DISTINCT FROM $5::text");
    expect(published).toContain("$4::uuid IS NULL OR f.id = $4::uuid");
  });

  it("filters revoked grants in the one runtime statement every entry shares", () => {
    const scope = section(fileAccessSql, "scope AS (", "), referenced AS (");
    expect(scope).toContain("g.revoked_at IS NULL");
    // One statement, used once by the guard; the six route entries all call that guard.
    expect(storeSource.match(/fileAccessSql/g)).toHaveLength(2);
    expect(storeSource).toContain("db.query<BotFileAccessRow>(fileAccessSql,");
    for (const path of [
      '"/bots/:bot/files"',
      '"/bots/:bot/files/search"',
      '"/bots/:bot/file-config"',
      '"/bots/:bot/shared-files"',
      '"/bots/:bot/files/:file"',
      '"/bots/:bot/files/:file/legacy"',
    ]) {
      expect(mountSource).toContain(path);
    }
  });
});

describe("the project projection decides ambiguity globally", () => {
  it("computes ambiguity from every candidate before membership or Space state", () => {
    const matched = section(projectBotsSql, "matched AS (", "), resolved AS (");
    const resolved = section(projectBotsSql, "resolved AS (", "), project AS (");
    const project = section(projectBotsSql, "project AS (", ")\nSELECT b.id");
    expect(matched).not.toContain("space_members");
    expect(matched).not.toContain("pausedAt");
    expect(matched).toContain("w.kind = 'project'");
    expect(resolved).toContain("(SELECT count(*) FROM matched) = 1");
    expect(project).toContain("space_members");
    expect(projectBotsSql.indexOf("space_members")).toBeGreaterThan(
      projectBotsSql.indexOf("resolved AS"),
    );
    expect(projectBotSql).toContain("(SELECT count(*) FROM matched) = 1");
  });

  it("filters the projection's file flag by the projected project", () => {
    expect(projectBotsSql).toContain("g.project = p.space");
    expect(projectBotSql).toContain("g.project = p.space");
  });
});

describe("conversation uniqueness reuses the existing table", () => {
  it("repairs the (org,bot,member_id) key instead of creating a parallel conversation table", () => {
    expect(sql).toContain("to_regclass('torchling_governance.bot_dm')");
    expect(sql).toContain("GROUP BY org, bot, member_id");
    expect(sql).toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS bot_dm_member_bot_key ON torchling_governance.bot_dm (org,bot,member_id)",
    );
    expect(sql).not.toMatch(/CREATE TABLE[^;]*bot_dm/i);
    expect(sql).not.toMatch(/CREATE TABLE[^;]*\bmember\b/i);
    expect(sources).not.toContain("CREATE TABLE");
  });

  it("compares indkey per column so a rerun recognises the existing constraint", () => {
    expect(sql).toContain("i.indkey[0]");
    expect(sql).toContain("i.indkey[1]");
    expect(sql).toContain("i.indkey[2]");
    expect(sql).not.toContain("indkey::int2[]");
    expect(sql).toContain("CREATE UNIQUE INDEX IF NOT EXISTS bot_dm_member_bot_key");
  });

  it("claims the row with DO NOTHING and then locks the winner", () => {
    expect(conversationInsertSql).toContain("ON CONFLICT (org, bot, member_id) DO NOTHING");
    expect(conversationSelectSql).toContain("FOR UPDATE OF d");
    expect(conversationInsertSql).toContain("torchling_governance.bot_dm");
    expect(conversationInsertSql).toContain("torchling_governance.bot_access_workspace");
    expect(conversationSelectSql).toContain("torchling_governance.bot_access_workspace");
    expect(conversationSelectSql).toContain("nullif(current_setting('app.user_id', true), '')");
    expect(accessibleBotSql).toContain("torchling_governance.bot_access_workspace");
  });
});

describe("file resources are authorized independently", () => {
  it("adds reference and grant tables that reuse the existing file and member rows", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS torchling_governance.bot_file_references");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS torchling_governance.bot_file_grants");
    expect(sql).toContain("REFERENCES torchling_governance.public_bot_files(id)");
    expect(sql).toContain('REFERENCES public."user"(id)');
    expect(sql).toContain("REFERENCES torchling_governance.company_workspaces(org)");
    expect(sql).toContain("WHERE revoked_at IS NULL");
    expect(sql).toContain("coalesce(project, '')");
  });

  it("keeps the audit append-only and independent from a cascading file takedown", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS torchling_governance.bot_file_grant_event");
    expect(sql).not.toMatch(/grant_id uuid NOT NULL REFERENCES/);
    expect(sql).toContain("BEFORE UPDATE OR DELETE OR TRUNCATE");
    expect(sql).toContain("reject_event_change()");
    expect(sql).toContain("AFTER INSERT ON torchling_governance.bot_file_grants");
    expect(sql).toContain("AFTER UPDATE OF revoked_at ON torchling_governance.bot_file_grants");
  });

  it("lets a Bot owner or enterprise admin see and revoke another member's grant without widening files", () => {
    const read = section(
      sql,
      "CREATE POLICY bot_file_grant_read ",
      "CREATE POLICY bot_file_grant_read_system",
    );
    expect(read).toContain("b.\"userId\" = nullif(current_setting('app.user_id', true), '')");
    expect(read).toContain("m.role IN ('owner', 'admin')");
    expect(read).toContain("member_id = nullif(current_setting('app.user_id', true), '')");
    const revoke = section(
      sql,
      "CREATE POLICY bot_file_grant_revoke ",
      "CREATE POLICY bot_file_grant_revoke_system",
    );
    expect(revoke).toContain("b.\"userId\" = nullif(current_setting('app.user_id', true), '')");
    expect(revoke).toContain("granted_by = nullif(current_setting('app.user_id', true), '')");
    const referenceRead = section(
      sql,
      "CREATE POLICY bot_file_reference_read ",
      "CREATE POLICY bot_file_reference_read_system",
    );
    expect(referenceRead).toContain("g.project IS NOT DISTINCT FROM bot_file_references.project");
  });

  it("uses a separate app_rls_bypass() system policy per table, as the native schema does", () => {
    expect(sql).toContain("IF to_regprocedure('public.app_rls_bypass()') IS NULL THEN");
    expect(sql).toContain("USING ((SELECT public.app_rls_bypass()))");
    const system = sql.match(/CREATE POLICY \w+_system/g) ?? [];
    expect(system).toHaveLength(6);
    expect(sql).not.toContain("current_setting('app.rls_bypass'");
    for (const table of ["bot_file_references", "bot_file_grants", "bot_file_grant_event"]) {
      expect(sql).toContain(`ALTER TABLE torchling_governance.${table} ENABLE ROW LEVEL SECURITY`);
    }
  });

  it("is idempotent, transactional and follows the governance grant style", () => {
    expect(migration.trimStart().startsWith("-- T52")).toBe(true);
    expect(sql.trimStart().startsWith("BEGIN;")).toBe(true);
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(sql).toContain("TO rakazo_app");
    expect(sql).toContain(
      "GRANT SELECT, INSERT ON torchling_governance.bot_file_references TO rakazo_app",
    );
    expect(sql).toContain(
      "GRANT SELECT, INSERT, UPDATE (revoked_by, revoked_at, revision, revoke_request_id, revoke_command_hash) ON torchling_governance.bot_file_grants TO rakazo_app",
    );
  });
});

describe("module hygiene", () => {
  it("exports the standard mount function and the shared file guard", () => {
    expect(sources).toContain("export function mountTorchlingBotAccess(");
    expect(sources).toContain("export async function authorizeBotFileAccess(");
    expect(sources).toContain("export function createBotAccessRoutes(");
  });

  it("does not import app.ts or another route module and does not swallow a rejection", () => {
    expect(sources).not.toMatch(/from\s+["'][^"']*app\.js/);
    expect(sources).not.toMatch(/from\s+["'][^"']*company-private-chat/);
    expect(sources).not.toMatch(/from\s+["'][^"']*company-bot-files/);
    expect(sources).not.toMatch(
      /\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(undefined|null|false|void 0|\{\s*\}|\[\])\s*\)/,
    );
  });
});
