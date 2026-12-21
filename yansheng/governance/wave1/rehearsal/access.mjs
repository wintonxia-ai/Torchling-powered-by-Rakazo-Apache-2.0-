import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { rehearsalRuntimeFromProcess } from "./environment.cjs";

const config = rehearsalRuntimeFromProcess(process.env);
const url = process.env.DATABASE_URL;
if (
  !process.send ||
  config.processKind !== "access" ||
  !/^\/torchling_wave1_c_[0-9a-f]{20}$/.test(new URL(url).pathname) ||
  new URL(url).hostname !== "127.0.0.1"
)
  throw new Error("Expected isolated verifier");
// Resolve only the Worker's declared package entry points through its pnpm workspace.
const workerRequire = createRequire(
  new URL("../../../../apps/worker/package.json", import.meta.url),
);
const { selectedOrganizationModelConnection: resolve } = await import(
  pathToFileURL(workerRequire.resolve("@rakazo/adapters")).href
);
const { createDb, runAsSystem, runAsTenant } = await import(
  pathToFileURL(workerRequire.resolve("@rakazo/db")).href
);
const { pool, prisma } = createDb(url, { applicationName: "wave1_permissions", poolMax: 3 });
const checks = {};
let step = "identity";
try {
  const {
    rows: [row],
  } = await pool.query(
    `select current_database()=$1 and session_user=current_user and current_user='rakazo_app' and not rolsuper and not rolbypassrls and current_setting('server_version_num')::int/10000=15 as ok from pg_roles where rolname=current_user`,
    [new URL(url).pathname.slice(1)],
  );
  if (!row?.ok) throw Error();
  step = "read model references";
  const { rows: models } = await runAsSystem("read only synthetic fixture model references", () =>
    pool.query(`
 select id,provider,"modelId" from torchling_governance.platform_reply_models where "organizationId"='tl3-local'
 union all select id,provider,"modelId" from torchling_governance.available_router_models where "organizationId"='tl3-local'`),
  );
  if (models.length !== 3) throw Error();
  const scope = (name) => ({
    userId: "w1-" + (name === "foreign" ? "valid" : name),
    spaceId: "w1-" + name,
  });
  async function verify(label, actor, requested, allowed) {
    step = label;
    let n = 0;
    for (const model of models)
      for (const byBot of [false, true]) {
        const read = () =>
          resolve(
            prisma,
            { ...requested, botId: byBot ? requested.spaceId : undefined },
            "organization:" + model.id,
            model.provider,
            model.modelId,
          );
        const found = Boolean(await (actor ? runAsTenant(actor, read) : read()));
        if (found !== allowed) throw Error();
        n++;
      }
    checks[label] = { allowed, verified: n };
  }
  for (const name of ["valid", "foreign", "hidden", "guest", "inactive", "paused", "deleting"]) {
    const target = scope(name);
    await verify(name, target, target, name === "valid");
  }
  const valid = scope("valid");
  await verify("wrongActor", { ...valid, userId: "w1-hidden" }, valid, false);
  await verify("wrongSpace", { ...valid, spaceId: "w1-foreign" }, valid, false);
  await verify("missingContext", null, valid, false);
  delete process.env.TORCHLING_ISOLATED_DRAFTS;
  await verify("ordinaryPolicy", valid, valid, false);
  process.send({ accessChecks: checks });
} catch {
  process.send({ accessFailure: step });
  process.exitCode = 1;
} finally {
  try {
    await prisma.$disconnect();
  } finally {
    await pool.end();
  }
  process.channel?.unref();
}
