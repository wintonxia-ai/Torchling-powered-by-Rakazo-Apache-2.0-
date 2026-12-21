import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { check, here, withClone } from "./clone.mjs";
import { prepare, sha } from "./prepare.mjs";
import { verifyIsolation } from "./quarantine.mjs";
import { services } from "./services.mjs";

const edition = process.argv[2] ?? "all";
const current = ["integrated-current", "usage-current"].includes(edition);
const appointmentReads = current || ["integrated-06", "usage-06"].includes(edition);
const mode = appointmentReads ? edition.split("-")[0] : edition;
check(
  ["all", "access", "r13", "usage-before", "usage", "dispatch", "integrated"].includes(mode),
  "rehearsal mode",
);
const report = {
  mode,
  edition,
  appointmentReads,
  at: new Date().toISOString(),
  http: [],
  stages: [],
};
const state = { phase: "setup" };
try {
  await withClone(report, async (c) => {
    const ctx = { ...c, report, state };
    await prepare(ctx);
    await services(ctx, async () => {
      const { run } = await import("./stages.mjs");
      await run(ctx, mode);
    });
    await verifyIsolation(ctx, "afterServices");
    for (const [path, digest] of Object.entries(report.inputs)) {
      if (path.startsWith("../"))
        check(sha(await readFile(join(here, path))) === digest, "concurrent source change " + path);
    }
    check(
      report.denied42501 === 0 &&
        !report.blocked.length &&
        report.processesStopped &&
        !report.processes.some((p) => p.retry),
      "runtime isolation",
    );
    if (["all", "dispatch", "integrated"].includes(mode)) {
      const calls = report.httpStub.filter((x) => x.method === "POST");
      check(
        calls.every((x) => x.sent && x.stream && x.pid && !x.error),
        "fixture transport correlation",
      );
      for (const kind of ["single", "dm", "worker", "summary", "practice", "workflow"]) {
        const rows = calls.filter((x) => x.kind === kind);
        check(
          rows.length ===
            (kind === "dm" || kind === "practice"
              ? 2
              : mode === "integrated" && ["worker", "summary"].includes(kind)
                ? current
                  ? 5
                  : 3
                : 1) && rows.every((x) => x.caller === "worker"),
          "worker " + kind,
        );
      }
      check(
        calls.filter((x) => ["create", "revise"].includes(x.kind) && x.fullGuide).length === 2,
        "full skill guide",
      );
    }
  });
  report.passed = true;
} catch (e) {
  report.failure = {
    phase: state.phase,
    step: e.step ?? e.wave1,
    code: e.code,
    diagnostic: e.message.match(
      /historical count|linked dispatch|local Wave 1 clone|archive proof|unsafe archive|target identity|queue risk|expected verified|unsafe grant/,
    )?.[0],
    type: e.name,
    frames: e.stack
      ?.split("\n")
      .filter((s) => s.startsWith("    at ") && s.includes("wave1/"))
      .map((s) => s.match(/[a-z-]+\.mjs:\d+:\d+/)?.[0])
      .filter(Boolean)
      .slice(0, 4),
  };
  process.exitCode = 1;
} finally {
  report.finished = new Date().toISOString();
  console.log(JSON.stringify(report));
  if (
    report.passed &&
    (process.argv[3] === "--record" || (current && process.argv[3] === "--record-final"))
  )
    await writeFile(
      join(here, (process.argv[3] === "--record-final" ? mode + "-final" : edition) + ".json"),
      JSON.stringify(report, null, 2) + "\n",
      {
        flag: "wx",
      },
    );
}
