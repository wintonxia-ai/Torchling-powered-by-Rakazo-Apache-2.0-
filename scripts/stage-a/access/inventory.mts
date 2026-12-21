import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// Use the API consumer's workspace exports under pnpm's isolated dependency layout.
const workspace = createRequire(new URL("../../../apps/api/package.json", import.meta.url));
const { BOT_TEMPLATES } = workspace("@rakazo/core") as typeof import("@rakazo/core");
export const { accessExportSchema: exportSchema, measurePosition } = workspace(
  "@rakazo/db",
) as typeof import("@rakazo/db");
export type Existing = import("@rakazo/db").AccessExisting;
export type Snapshot = import("@rakazo/db").AccessSnapshot;
const catalog = workspace("@rakazo/contracts/role-templates.v1.json") as typeof sqlCatalog;

import sqlCatalog from "../../../yansheng/governance/role-templates.v1.json" with { type: "json" };

export const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const hash = (value: unknown) => sha(JSON.stringify(value));
export const flag = (name: string) => process.argv.includes(`--${name}`);
export function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`),
    value = process.argv[i + 1];
  if (i < 2 || !value || value.startsWith("--")) throw Error(`缺少参数 ${name}`);
  return value;
}
export const main = (url: string) =>
  !!process.argv[1] && url === pathToFileURL(process.argv[1]).href;
export const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
export const print = (report: unknown) =>
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
export function inventory(value: unknown) {
  const current = exportSchema.parse(value);
  if (!current.quiescent || !current.backupVerified || !current.recoveryVerified)
    throw Error("活动写入或备份恢复未核实");
  if (
    hash(catalog.roles) !== hash(sqlCatalog.roles) ||
    catalog.roles.length !== 15 ||
    BOT_TEMPLATES.length !== 13
  )
    throw Error("岗位目录漂移");
  const catalogMap = BOT_TEMPLATES.map((t) => {
    const role = catalog.roles.find((r) => r.id === t.profile?.role.id);
    if (!role || !t.profile || ["ROLE-009", "ROLE-010"].includes(role.id))
      throw Error("非建时任职模板");
    const caps = t.profile.capabilities;
    return {
      template: t.id,
      position: role.id,
      total: caps.length,
      exact: caps.filter((c) => role.responsibilities.includes(c)).length,
      studio: t.id !== "BOT-001",
    };
  });
  const entries = current.rows.map((row) => ({
    org: row.org,
    space: row.space,
    botId: row.botId,
    sourceRevision: row.sourceRevision,
    hash: hash(row),
    beforeHash: sha(Buffer.from(row.original, "base64")),
    selfHash: row.selfHash,
    summaries: Object.fromEntries(
      Object.entries(row)
        .filter(([, v]) => Array.isArray(v))
        .map(([k, v]) => [k, { count: v.length, hash: hash(v) }]),
    ),
  }));
  return {
    scope: current.scope,
    revision: current.revision,
    snapshotHash: hash(current),
    catalogMap,
    governanceOnly: ["ROLE-009", "ROLE-010"],
    entries,
  };
}
export { BOT_TEMPLATES, catalog };

if (main(import.meta.url)) {
  if (!flag("read-only")) throw Error("仅支持只读盘点");
  print(inventory(read(arg("scope"))));
}
