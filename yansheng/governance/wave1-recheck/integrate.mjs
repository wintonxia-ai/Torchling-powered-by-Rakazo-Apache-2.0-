import assert from "node:assert/strict";
import { check, withClone } from "../wave1/rehearsal/clone.mjs";
import { prepare } from "../wave1/rehearsal/prepare.mjs";
import { verifyIsolation } from "../wave1/rehearsal/quarantine.mjs";
import { run } from "../wave1/rehearsal/stages.mjs";
import { access } from "./access.mjs";
import { conversation } from "./conversation.mjs";
import { snapshot } from "./inputs.mjs";
import { services } from "./services.mjs";
import { training } from "./training.mjs";

const report = {
  mode: "review",
  edition: "recheck-current",
  appointmentReads: true,
  at: new Date().toISOString(),
  http: [],
  stages: [],
  order: [
    "queue",
    "01-runtime",
    "03-dispatch",
    "04-publishing",
    "05-appointments",
    "06-appointment-reads",
    "organization/01-members",
    "02-archive",
    "router",
    "seeds",
  ],
};
const state = { phase: "start" };
try {
  check(
    process.argv.length === 3 && process.argv[2] === "--snapshot",
    "explicit rehearsal required",
  );
  report.seal = snapshot();
  await withClone(report, async (c) => {
    const ctx = { ...c, report, state };
    state.phase = "prepare";
    await prepare(ctx);
    check(
      report.increment.length === 2 && report.increment.every((p) => !p.pending && !p.jobs),
      "cold clone",
    );
    state.phase = "access";
    const exclusive = async () => {
      const { others } = await ctx.one(
        "SELECT count(*)::int AS others FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'",
      );
      check(others === 0, "exclusive clone");
      return others;
    };
    report.otherClients = { before: await exclusive() };
    await access(ctx);
    report.otherClients.start = await exclusive();
    state.phase = "boot";
    await services(ctx, async () => {
      await run(ctx, "access");
      await ctx.startWorker();
      await conversation(ctx);
      await training(ctx);
    });
    report.otherClients.after = await exclusive();
    await verifyIsolation(ctx, "afterServices");
    check(
      !report.denied42501 &&
        report.blocked.length === 0 &&
        report.processesStopped &&
        report.processes.every(
          (p) => p.pi && p.ready && p.appConnections > 0 && !p.retry && !p.sql.length,
        ),
      "healthy runtime",
    );
    const posts = report.httpStub.filter((h) => h.method === "POST");
    check(
      posts.every((h) => h.stream && h.sent && h.pid && !h.error),
      "stream and process correlation",
    );
    for (const [kind, n] of [
      ["conversation", 3],
      ["practice-v1", 1],
      ["practice-v2", 1],
      ["catalog-case", 1],
    ]) {
      const rows = posts.filter((h) => h.kind === kind);
      check(rows.length === n && rows.every((h) => h.caller === "worker"), `Worker: ${kind}`);
    }
  });
  assert.deepEqual(snapshot(), report.seal);
  report.passed = report.clone.dropped;
} catch (e) {
  report.passed = false;
  report.failure = {
    phase: state.phase,
    step: e.step ?? e.wave1,
    code: e.code,
    frames: e.stack?.match(/[a-z-]+\.mjs:\d+:\d+/g)?.slice(0, 5),
  };
  process.exitCode = 1;
} finally {
  report.finished = new Date().toISOString();
  if (report.clone) delete report.clone.name;
  for (const hit of report.http) delete hit.reason;
  for (const proc of report.processes ?? []) proc.sql = proc.sql.map((r) => r.sql);
  console.log("result", JSON.stringify(report));
}
