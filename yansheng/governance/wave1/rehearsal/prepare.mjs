import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { installTorchlingRouter } from "../../../router/install.mjs";
import { session } from "../acl/local.mjs";
import { queue } from "../acl/queue.mjs";
import { seedWave1Builtins } from "../seeds/seed.mjs";
import { directPrivileges, verifyAppointmentDenials } from "./appointment-reads.mjs";
import { check, here, org, root } from "./clone.mjs";
import { quarantine, verifyIsolation } from "./quarantine.mjs";

export const sha = (value) => createHash("sha256").update(value).digest("hex");
export const ref = (value) => (value ? sha(String(value)).slice(0, 16) : null);
const read = (path) => readFile(join(here, path), "utf8");
export async function prepare(ctx) {
  const { db, name, report, state } = ctx;
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  ctx.one = one;
  report.increment = [];
  const archive = await read("../acl/02-archive.sql");
  const acl = await read("../acl/01-runtime.sql");
  report.inputs = { archive: sha(archive), acl: sha(acl) };
  for (const path of [
    ...(report.edition.endsWith("-current")
      ? ["../../../../packages/adapters/src/tools/torchling-skill-guide.json"]
      : []),
    "../rehearsal/access.mjs",
    "../rehearsal/clone.mjs",
    "../rehearsal/environment.cjs",
    "../rehearsal/offline.cjs",
    "../rehearsal/services.mjs",
    "../rehearsal/prepare.mjs",
    "../rehearsal/run.mjs",
    "../rehearsal/stages.mjs",
    "../rehearsal/members.mjs",
    "../rehearsal/model.mjs",
    "../acl/local.mjs",
    "../acl/fixture.mjs",
    "../acl/queue.mjs",
    "../seeds/guide-releases.json",
    "../seeds/seed.mjs",
    "../../../router/install.mjs",
    "../../../../packages/adapters/src/tools/torchling-skill-read.ts",
    "../../../../packages/adapters/src/tools/skill-tools.ts",
    "../../../../apps/api/src/routes/skills/skill-center.ts",
    "../../../../packages/adapters/src/models/torchling-router/route-plan.ts",
    "../../../../packages/adapters/src/models/torchling-router/route.ts",
    "../../../../packages/adapters/src/models/torchling-router/turn-routing.ts",
    "../../../../packages/adapters/src/models/torchling-router/author-skill.ts",
  ]) {
    report.inputs[path] = sha(await read(path));
  }
  const increments = [];
  // Both the application and its access probe load the current AI membership projection.
  // Install its schema even in a short probe that stops before Worker startup.
  {
    const paths = [
      "../acl/03-dispatch.sql",
      "../acl/04-publishing.sql",
      "../acl/05-appointments.sql",
    ];
    if (report.appointmentReads) paths.push("../acl/06-appointment-reads.sql");
    paths.push("../organization/01-members.sql");
    for (const path of paths) {
      const sql = await read(path);
      report.inputs[path] = sha(sql);
      if (path.endsWith("/06-appointment-reads.sql"))
        check(
          report.inputs[path] ===
            "02a923c64c39187ab49d1cf2449f3a142eba3066a3531d3a06f19f96f243fc50",
          "reviewed appointment SQL",
        );
      increments.push(sql);
    }
  }
  for (const source of [
    "apps/api/src/routes/organization/public-appointments.ts",
    "apps/api/src/routes/company-workspace-policy.ts",
    "apps/api/src/billing/usage-breakdown.ts",
    "apps/api/src/routes/engineering/execution-router.ts",
    "apps/worker/src/index.ts",
    "apps/worker/src/company-private-chat.ts",
    "apps/worker/src/skill-case-runner.ts",
    "apps/worker/src/workflow-runner.ts",
    "apps/worker/src/worker-cancellation.test.ts",
    "packages/db/src/database/scope.ts",
    "packages/db/src/spaces/private-ai-organizations.ts",
    "packages/db/src/torchling/bot-drafts.ts",
    "packages/db/src/torchling/bot-drafts.test.ts",
    "packages/adapters/src/models/model-roles.ts",
    "apps/api/src/routes/organization/ai-organizations.ts",
    "apps/api/src/routes/organization/ai-team-members.ts",
    "apps/api/src/threads/thread-send.ts",
    "apps/api/src/threads/project-draft-dispatch.ts",
    "apps/api/src/routes/operations/workflow-drafts.ts",
    "apps/api/src/routes/operations/workflow-runs.ts",
  ]) {
    const key = "../../../../" + source;
    report.inputs[key] = sha(await read(key));
  }
  await quarantine(ctx, archive);
  if (report.appointmentReads) report.initialPrivileges = await directPrivileges(ctx);
  for (const pass of [1, 2]) {
    const stats = { pass };
    report.increment.push(stats);
    stats.before = await one(
      "select (select count(*)::int from torchling_governance.bot_dm_turn where state='pending') pending,(select count(*)::int from graphile_worker._private_jobs) jobs",
    );
    await queue(name);
    await session(name, false, async (c) => {
      await c.query(acl);
      for (const sql of increments) await c.query(sql);
      await c.query(archive);
    });
    await session(name, false, async (c) => {
      await c.query("select set_config('wave1.mode','apply',false)");
      await c.query(archive);
    });
    if (report.appointmentReads) {
      stats.appointmentPrivileges = await directPrivileges(ctx);
      check(
        Object.values(stats.appointmentPrivileges).every((p) => !p.whole && !p.any_column),
        "appointment reads revoked",
      );
    }
    await installTorchlingRouter(db);
    const seed = await seedWave1Builtins(db, name, org);
    if (pass === 2) check(!seed.routerInserted && !seed.guideInserted, "seed idempotence");
    Object.assign(
      stats,
      seed,
      await one(`select (select count(*)::int from torchling_governance.bot_dm_turn where state='pending') pending,
 (select count(*)::int from graphile_worker._private_jobs) jobs,
 (select count(*)::int from torchling_governance.router_versions) versions`),
    );
    check(!stats.pending && !stats.jobs, "archive and queue");
  }
  if (report.appointmentReads) await verifyAppointmentDenials(ctx);
  // Refuse live histories and model state. Only synthetic, disconnected fixtures can run.
  await verifyIsolation(ctx, "beforeServices");
  const clean = await one(`SELECT
 (SELECT count(*)::int FROM public.runs WHERE status not in ('cancelled','failed') or "leaseOwner" is not null or "completedAt" is null or "delegatedFromRunId" is not null) runs,
 (SELECT count(*)::int FROM public.secrets) secrets,
 (SELECT count(*)::int FROM public.organization_model_connections) models,
 (SELECT count(*)::int FROM public.user_model_credentials) credentials,
 (SELECT count(*)::int FROM public.ai_data_consents) consents,
 (SELECT count(*)::int FROM public.deployment_settings WHERE "deploymentModelCredentialCipher" IS NOT NULL OR "computerProviderCipher" IS NOT NULL) deployment,
 (SELECT count(*)::int FROM torchling_governance.skill_case_runs) cases,
 (SELECT count(*)::int FROM torchling_governance.workflow_instances) workflows,
 (SELECT count(*)::int FROM torchling_governance.task_delegations) delegations,
 (SELECT count(*)::int FROM torchling_governance.engineering_requests) engineering,
 (SELECT count(*)::int FROM torchling_governance.bot_draft_jobs) drafts,
 (SELECT count(*)::int FROM torchling_governance.router_plans) plans,
 (SELECT count(*)::int FROM graphile_worker._private_jobs) jobs`);
  report.baseline = clean;
  check(
    Object.values(clean).every((n) => n === 0),
    "unexpected historical jobs or settings",
  );
  report.isolation = {
    routines: (await db.query("update public.routines set active=false where active")).rowCount,
    connections: (await db.query("delete from public.connections")).rowCount,
  };
  check(
    (
      await one(
        "select not exists(select from public.routines where active) and not exists(select from public.connections) ok",
      )
    ).ok,
    "outbound isolation",
  );
  {
    const privs = await one(
      `select has_any_column_privilege('rakazo_app','torchling_governance.router_plans','select') as visible`,
    );
    check(!privs.visible, "no direct router plan read");
    report.rawPlansVisible = privs.visible;
  }
  const source = JSON.parse(await readFile(join(root, "yansheng/skills/catalog.v1.json"), "utf8"));
  state.guide = source.guide;
  const pkg = source.packages.find(
    (p) => p.cases.length && !p.findings.some((f) => f.level === "block"),
  );
  check(
    pkg &&
      pkg.digest ===
        sha(JSON.stringify(Object.entries(pkg.files).map(([key, text]) => [key, sha(text)]))),
    "draft package digest",
  );
  // Import one unmodified catalog draft as input for the authorized run_case endpoint.
  await db.query(
    "insert into torchling_governance.skill_center_versions(org,skill,version,digest,package) values($1,$2,$3,$4,$5)",
    [org, pkg.id, pkg.version, pkg.digest, pkg],
  );
  ctx.pkg = pkg;
  report.inputs.package = pkg.digest;
}
