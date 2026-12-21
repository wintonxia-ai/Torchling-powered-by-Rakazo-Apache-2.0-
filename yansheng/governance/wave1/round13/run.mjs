import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { session, verifyOwner } from "../acl/local.mjs";
import { queue } from "../acl/queue.mjs";
import { check, org, withClone } from "../rehearsal/clone.mjs";
import { quarantine, verifyIsolation } from "../rehearsal/quarantine.mjs";
import { services } from "../rehearsal/services.mjs";
import { verifiedGuide } from "../seeds/guide-asset.mjs";
import { seedWave1Builtins } from "../seeds/seed.mjs";
import { cases } from "./cases.mjs";
import { audit } from "./source.mjs";

const report = { mode: "round13", http: [], stages: [] },
  state = { phase: "prepare" };
const probe = process.argv.includes("--probe");
const out = { ...audit(), inputs: {}, checks: [], phases: [] };
const routes = [
  "company-workspaces",
  "company-workspace-policy",
  "company-specs",
  "company-chat-model",
  "company-private-chat",
  "skills/personal-skill-training",
  "skills/skill-role-configuration",
  "skills/skill-center",
  "organization/public-appointments",
  "organization/ai-organizations",
  "organization/ai-team-members",
  "operations/workflow-drafts",
  "engineering/execution-router",
];
const sources = [
  ...routes.map((file) => `../../../../apps/api/src/routes/${file}.ts`),
  "../../../../apps/api/src/torchling/mount.ts",
  "../../../../apps/api/src/auth/request-session.ts",
  "../../../../packages/db/src/database/scope.ts",
  "../../../../apps/api/src/routes/company-workspace-policy.test.ts",
  "../../../../apps/api/src/billing/usage-breakdown.ts",
  "../../../../packages/db/src/spaces/private-ai-organizations.ts",
  "../../../../packages/adapters/src/tools/torchling-skill-read.ts",
  "../../../../packages/adapters/src/tools/torchling-skill-guide.json",
  "../../../../packages/adapters/src/tools/skill-tools.ts",
  "../../../../packages/adapters/src/models/torchling-router/route.ts",
  "../../../../packages/adapters/src/models/torchling-router/turn-routing.ts",
  "../../../../packages/adapters/src/models/torchling-router/author-skill.ts",
  "../../../../apps/api/package.json",
  "../../../../packages/adapters/package.json",
  "../../../skills/catalog.v1.json",
  "../../../router/install.mjs",
  "../../../router/torchling-v0.1.mjs",
  "../acl/local.mjs",
  "../acl/queue.mjs",
  "../rehearsal/access.mjs",
  "../rehearsal/clone.mjs",
  "../rehearsal/environment.cjs",
  "../rehearsal/offline.cjs",
  "../rehearsal/services.mjs",
  "../rehearsal/quarantine.mjs",
  "../seeds/guide-asset.mjs",
  "../seeds/guide-releases.json",
  "../seeds/seed.mjs",
  "./run.mjs",
  "./source.mjs",
  "./cases.mjs",
  "./scope.mjs",
  "./skills.mjs",
  "./members.mjs",
  "./verify.mjs",
  "./appointments.mjs",
  "./audience.mjs",
];
async function read(path) {
  const b = await readFile(new URL(path, import.meta.url), "utf8");
  const hash = createHash("sha256").update(b).digest("hex");
  check(!out.inputs[path] || out.inputs[path] === hash, "version changed during verification");
  out.inputs[path] = hash;
  return b;
}
async function prepare(ctx) {
  const { name, db } = ctx;
  await verifyOwner(db, name);
  const archive = await read("../acl/02-archive.sql");
  await quarantine(ctx, archive);
  await queue(name);
  await session(name, false, async (c) => {
    await c.query(archive);
    await c.query("select set_config('wave1.mode','apply',false)");
    await c.query(archive);
  });
  await verifyIsolation(ctx, "beforeServices");
  const clean = await ctx.one(
    `SELECT NOT EXISTS (SELECT FROM public.runs WHERE status NOT IN ('failed','cancelled')) AND NOT EXISTS (SELECT FROM graphile_worker._private_jobs) AND NOT EXISTS (SELECT FROM public.organization_model_connections) AS ok`,
  );
  check(clean.ok, "fresh synthetic data");
  await db.query("UPDATE public.routines SET active=false WHERE active");
}
async function apply(ctx) {
  const files = [
    "../acl/01-runtime.sql",
    "../acl/03-dispatch.sql",
    "../acl/04-publishing.sql",
    "../acl/05-appointments.sql",
    "../acl/06-appointment-reads.sql",
    "../organization/01-members.sql",
  ];
  for (let pass = 0; pass < 2; pass++) {
    await session(ctx.name, false, async (c) => {
      for (const file of files) await c.query(await read(file));
    });
    const seed = await seedWave1Builtins(ctx.db, ctx.name, org);
    check(seed.guideDigest === out.guideDigest, "approved guide digest");
    out.seeds.push(seed);
    if (pass === 1) check(!seed.routerInserted && !seed.guideInserted, "repeat seeds");
  }
  out.passes = 2;
}
function safeSql(q) {
  return [
    q.sql,
    ...[q.relation, q.r, q.fn].filter((s) => typeof s === "string" && /^[a-zA-Z0-9_ .]+$/.test(s)),
  ].join("/");
}
async function run(ctx) {
  const process = report.processes[0];
  const hit = async (label, path, body, expected = 200) => {
    const start = report.http.length,
      errors = process.sql.length;
    let value;
    try {
      value = await ctx.http(path, body, { status: expected });
    } catch (e) {
      if (report.http.length === start) throw e;
    }
    const r = report.http.at(-1);
    const row = {
      phase: state.phase,
      label,
      status: r.status,
      expected,
      sql: process.sql.slice(errors).map(safeSql),
    };
    out.checks.push(row);
    console.log(row.phase, label, row.status, row.sql.join(","));
    return { row, value };
  };
  for (const phase of ["original", "revised"]) {
    state.phase = phase;
    if (phase === "revised") await apply(ctx);
    await session(ctx.name, true, async (client) => {
      ctx.appDb = client;
      await cases(ctx, hit, out.rows, phase, probe);
    });
    out.phases.push(phase);
  }
}
try {
  for (const source of sources) await read(source);
  out.guideDigest = (await verifiedGuide()).guideDigest;
  out.seeds = [];
  await withClone(report, async (c) => {
    const { version, readOnly, local, utc } = report.source;
    check(readOnly && local && utc && Math.floor(version / 10000) === 15, "local read-only PG15");
    out.sourceIdentity = { version, readOnly, local, utc };
    const ctx = {
      ...c,
      report,
      state,
      one: async (s, args) => (await c.db.query(s, args)).rows[0],
    };
    await prepare(ctx);
    await services(ctx, run);
    await verifyIsolation(ctx, "after");
    check(
      report.processesStopped &&
        !report.blocked.length &&
        report.processes.length === 1 &&
        report.processes[0].kind === "api" &&
        !report.httpStub.length,
      "API only",
    );
  });
  check(report.clone.dropped, "cleanup");
  check(out.checks.length === 303 || probe, "R13 check count");
  for (const source of Object.keys(out.inputs)) await read(source);
  const problems = out.checks.filter(
    (c) =>
      c.phase === "revised" &&
      (c.status !== c.expected || c.sql.length || Object.values(c).includes(false)),
  );
  out.exceptions = problems.map((c) => c.label);
  console.log("result exceptions", JSON.stringify(out.exceptions));
  if (out.exceptions.length) process.exitCode = 1;
  out.ok = out.exceptions.length === 0;
} catch (e) {
  out.failed = {
    phase: state.phase,
    code: /^[A-Z0-9_]{4,25}$/.test(e.code) ? e.code : "failed",
    table: /^[a-z_]+$/.test(e.table) ? e.table : undefined,
    step: String(e.step ?? e.wave1 ?? "")
      .replace(/[^a-z0-9 _-]/gi, "")
      .slice(0, 45),
    frames: e.stack
      ?.match(
        /(?:run|cases|source|services|clone|quarantine|scope|skills|members|verify|audience|appointments)\.mjs:\d+/g,
      )
      ?.slice(0, 4),
  };
  process.exitCode = 1;
} finally {
  out.isolation = {
    oid: report.clone?.oid,
    dropped: report.clone?.dropped,
    role: report.clone?.role,
    api: report.ports?.api,
    stopped: report.processesStopped ?? report.processes?.every((p) => !!p.exit),
    apiOnly: report.processes?.length === 1 && report.processes[0].kind === "api",
    modelRequests: report.httpStub?.length,
    blocked: report.blocked?.length,
    signIns: report.http.filter((r) => r.path.includes("sign-in") && r.status === 200).length,
  };
  console.log(
    "result",
    JSON.stringify({ isolation: out.isolation, failed: out.failed, phases: out.phases }),
  );
  if (out.ok !== undefined && !probe)
    await writeFile(new URL("final.json", import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
}
