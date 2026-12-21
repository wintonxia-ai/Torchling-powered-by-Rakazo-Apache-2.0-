import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withClone } from "./fixture.mjs";
import { check, fail, session } from "./local.mjs";

const cwd = fileURLToPath(new URL("../../../../../", import.meta.url));
const dir = "dev/yansheng/governance/wave1/acl";
const readme = readFileSync(new URL("./README.md", import.meta.url), "utf8");
const install = readme.match(/@'\r?\n([\s\S]+?)\r?\n'@ \| node/)?.[1];
const until = "--until=2026-12-14T14:50:00.000Z";

function command(args, input, expected = 0) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    input,
    windowsHide: true,
    encoding: "utf8",
    timeout: 45000,
  });
  check(result.status === expected && !result.error, "CLI exit");
  return result.stdout.trim().split(/\r?\n/);
}

await withClone(async (db) => {
  check(install, "README install");
  command([dir + "/queue.mjs", db]);
  command(["--input-type=module", "-", db, dir + "/01-runtime.sql"], install);
  await session(db, true, async (c) => {
    const {
      rows: [r],
    } = await c.query(`
      SELECT NOT has_any_column_privilege(current_user,'torchling_governance.bot_debug_grants','INSERT,UPDATE')
        AND NOT has_any_column_privilege(current_user,'torchling_governance.router_plans','SELECT')
        AND NOT EXISTS (SELECT FROM torchling_governance.debug_session(
          'wave1-missing','tl3-local','{}','read',NULL,NULL,NULL))
        AND NOT EXISTS (SELECT FROM torchling_governance.debug_decisions(
          'wave1-missing','tl3-local','{}','wave1-thread','wave1-message'))
        AND (SELECT count(*)=2 FROM pg_proc p WHERE p.pronamespace='torchling_governance'::regnamespace
          AND p.proname IN ('debug_session','debug_decisions') AND p.prosecdef
          AND p.proowner='torchling_workspace_reader'::regrole AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
          AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner
            AND (a.grantee<>'rakazo_app'::regrole OR a.is_grantable))) AS ok`);
    check(r.ok, "debug boundary and missing session");
    console.log("debug grants and missing session OK");
  });
  const cli = [dir + "/cutover.mjs", db, until];
  const preview = command(cli);
  const { confirmation, verified } = JSON.parse(preview.at(-1));
  check(preview.length === verified + 1 && verified >= 12, "preview output");
  check(command([...cli, "--preview"]).at(-1) === preview.at(-1), "explicit preview");
  command([...cli, "--apply=" + "0".repeat(64)], undefined, 1);
  for (const [mode, expected] of [
    ["apply", verified],
    ["apply", 0],
    ["restore", verified],
    ["restore", 0],
  ]) {
    const lines = command([...cli, "--" + mode + "=" + confirmation]);
    const result = JSON.parse(lines.at(-1));
    check(result.changed === expected && result.verified === verified, "CLI affected rows");
    const counts = await session(
      db,
      false,
      async (c) =>
        (
          await c.query(
            "SELECT count(*)::int AS n FROM torchling_governance.bot_dm_turn WHERE state='pending'",
          )
        ).rows[0],
    );
    check(counts.n === (mode === "apply" ? 0 : verified), "CLI pending");
    console.log("CLI", mode, "changed", result.changed, "pending", counts.n);
  }
}).catch(fail);
