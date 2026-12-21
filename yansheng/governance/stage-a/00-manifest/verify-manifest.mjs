import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const first = ["10-access", "20-intent", "30-schedule", "40-live"];
const second = ["50-runtime"];
const phases = [...first, "45-delegation", "46-evolution", ...second];
const meta = "00-manifest";
const here = fileURLToPath(import.meta.url);
function requireTrue(value, reason) {
  if (!value) throw new Error(reason);
}
function exact(object, names) {
  requireTrue(
    object &&
      typeof object === "object" &&
      Object.keys(object).sort().join("/") === names.toSorted().join("/") &&
      names.every((k) => Object.hasOwn(object, k)),
    "Unexpected manifest fields",
  );
}
function ordinary(file, folder = false) {
  const stat = lstatSync(file);
  requireTrue(
    !stat.isSymbolicLink() &&
      realpathSync.native(file) === path.resolve(file) &&
      (folder ? stat.isDirectory() : stat.isFile() && stat.nlink === 1),
    `Non-regular entry: ${file}`,
  );
}
// Strip nested block and line comments, but deliberately keep quoted SQL and
// embedded bodies under inspection. A migration with opaque dynamic SQL fails closed.
const governanceSql = "46-evolution/02-platform-governance-proposals.sql";
const governanceGrant =
  "GRANT EXECUTE ON FUNCTION torchling_governance.register_private_team(text,uuid,uuid,text,text,text,jsonb) TO rakazo_stage_a_evolution;";
export function checkSql(text, relativePath) {
  if (relativePath === governanceSql) {
    // This static grant is approved only in the reviewed migration, exactly once.
    const lines = text.split("\n");
    requireTrue(
      lines.filter((line) => line === governanceGrant).length === 1 &&
        createHash("sha256").update(text).digest("hex") ===
          "59cad4e4230fe428d0a06f46e1562df7df68875fdb75ca2cdfb5f6f4a002c882",
      "Unexpected governance grant or SQL revision",
    );
    text = text.replace(governanceGrant, "");
  }
  // Only these complete static ACL statements and the exact comment contain
  // reserved words. Scan all other text, including quoted bodies, as before.
  const staticLines = new Set([
    "GRANT EXECUTE ON FUNCTION torchling_governance.org_action_policy(text,text,text),torchling_governance.team_members(text,uuid,text,jsonb) TO rakazo_stage_a_evolution;",
    "GRANT EXECUTE ON FUNCTION public.app_organization_item(text),public.app_manage_organization_item(text),public.app_rls_bypass() TO rakazo_stage_a_evolution;",
    "-- A confirmation login cannot call bot_skill_rows (it checks session_user).",
    "GRANT EXECUTE ON FUNCTION torchling_governance.skill_center_bot_roles(text,text,text,text) TO rakazo_stage_a_evolution;",
  ]);
  text = text
    .split("\n")
    .map((line) => (staticLines.has(line) ? "" : line))
    .join("\n");
  let depth = 0,
    plain = "";
  for (let i = 0; i < text.length; i++) {
    const pair = text.slice(i, i + 2);
    if (pair === "/*") {
      depth++;
      i++;
      plain += " ";
      continue;
    }
    if (depth) {
      if (pair === "*/") {
        depth--;
        i++;
      }
      continue;
    }
    if (pair === "--") {
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
      plain += " ";
      continue;
    }
    plain += text[i];
  }
  requireTrue(!depth && !text.includes("\0"), "Malformed SQL");
  const forbidden =
    /\bcreate\s+(?:or\s+replace\s+)?(?:(?:constraint|event)\s+)?(?:function|procedure|trigger)\b|\b(?:do|execute|call)\b/i;
  requireTrue(
    !forbidden.test(text) &&
      !forbidden.test(plain) &&
      !forbidden.test(text.replace(/\/\*[\s\S]*?\*\/|--[^\r\n]*/g, " ")),
    "RT-18 forbids routines, triggers and dynamic commands",
  );
}
export function verifyManifest(root = path.dirname(path.dirname(here))) {
  root = path.resolve(root);
  ordinary(root, true);
  const folder = path.join(root, meta);
  ordinary(folder, true);
  const manifest = path.join(folder, "order.json");
  ordinary(manifest);
  const order = JSON.parse(readFileSync(manifest, "utf8"));
  exact(order, ["v", "rt18NoBusinessProcedures", "phase1", "phase2", "files"]);
  requireTrue(
    order.v === 1 &&
      order.rt18NoBusinessProcedures === true &&
      JSON.stringify(order.phase1) === JSON.stringify(first) &&
      JSON.stringify(order.phase2) === JSON.stringify(second) &&
      Array.isArray(order.files),
    "Wrong manifest version or phase order",
  );
  const actual = [];
  for (const name of readdirSync(root).sort()) {
    if (name === meta) {
      for (const item of readdirSync(folder)) {
        requireTrue(
          ["order.json", "verify-manifest.mjs"].includes(item),
          "Unexpected manifest file",
        );
        ordinary(path.join(folder, item));
      }
      continue;
    }
    requireTrue(phases.includes(name), `Unexpected phase: ${name}`);
    const dir = path.join(root, name);
    ordinary(dir, true);
    const entries = readdirSync(dir).sort();
    requireTrue(entries.length > 0 && entries.length <= 40, "Empty or oversized phase");
    for (const item of entries) {
      requireTrue(
        /^\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.sql$/.test(item),
        `Unexpected SQL file: ${item}`,
      );
      const file = path.join(dir, item);
      ordinary(file);
      const data = readFileSync(file);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      requireTrue(
        data.length > 0 && text.split(/\r\n?|\n/).length - Number(/[\r\n]$/.test(text)) <= 1000,
        "Invalid SQL size",
      );
      checkSql(text, `${name}/${item}`);
      actual.push({
        path: `${name}/${item}`,
        sha256: createHash("sha256").update(data).digest("hex"),
      });
    }
  }
  // This migration follows the runtime profiles despite its earlier directory.
  const governanceIndex = actual.findIndex((row) => row.path === governanceSql);
  if (governanceIndex !== -1) {
    const [governance] = actual.splice(governanceIndex, 1);
    const profiles = actual.findIndex(
      (row) => row.path === "50-runtime/03-runtime-harness-profiles.sql",
    );
    requireTrue(profiles !== -1, "Missing runtime profiles");
    actual.splice(profiles + 1, 0, governance);
  }
  requireTrue(actual.length === order.files.length, "Undeclared or missing SQL files");
  for (const [i, row] of order.files.entries()) {
    exact(row, ["path", "sha256"]);
    requireTrue(
      actual[i].path === row.path && actual[i].sha256 === row.sha256,
      "SQL path, order or hash mismatch",
    );
  }
  return {
    phase1: first,
    phase2: second,
    rt18NoBusinessProcedures: true,
    verifiedFiles: actual.length,
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === here) {
  try {
    console.log(JSON.stringify(verifyManifest()));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
