import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { get } from "node:http";
import { digest } from "../transport/protocol.js";
import { inside } from "../workspace/attempt.js";

export function snapshot(cwd: string) {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", cwd, ...args], { windowsHide: true });
  const base = git("rev-parse", "HEAD").toString().trim();
  const hash = createHash("sha256").update(
    git("diff", "--no-ext-diff", "--no-textconv", "--binary", "HEAD", "--"),
  );
  const paths = git("ls-files", "--others", "--exclude-standard", "-z")
    .toString()
    .split("\0")
    .filter(Boolean)
    .sort();
  for (const file of paths) {
    const path = inside(cwd, file);
    if (!lstatSync(path).isFile()) throw Error("invalid artifact");
    hash.update(digest(file)).update(createHash("sha256").update(readFileSync(path)).digest());
  }
  return { base, diff: hash.digest("hex") };
}
// A successful file wrapper is part of the aggregate summary, even for an
// empty module. Only the isolated child emits a summary for an actual test file.
// Keep stdout from the tested program out of the evidence channel.
const reporter = `export default async function* cases(stream) {
  for await (const {type, data} of stream) {
    if (type === "test:summary" && data.file) {
      yield JSON.stringify([data.file, data.success, data.counts])
    }
  }
}`;
const format = `--test-reporter=data:text/javascript,${encodeURIComponent(reporter)}`;

function caseCounts(output: string, file: string | null) {
  const none = {
    tests: 0,
    count: 0,
    executedTestCases: 0,
    failed: 0,
    skipped: 0,
    todo: 0,
    cancelled: 0,
    complete: false,
  };
  if (!file || !output) return none;
  try {
    const [source, success, stats] = JSON.parse(output);
    if (source !== file || !stats) return none;
    const { tests, passed, failed, skipped, todo, cancelled } = stats;
    const counts = [tests, passed, failed, skipped, todo, cancelled];
    if (
      !counts.every((n) => Number.isSafeInteger(n) && n >= 0) ||
      tests !== passed + failed + skipped + todo + cancelled
    )
      return none;
    return {
      tests: Number(tests),
      count: Number(passed),
      failed: Number(failed),
      skipped: Number(skipped),
      todo: Number(todo),
      cancelled: Number(cancelled),
      executedTestCases: Number(passed) + Number(failed),
      complete: success === true,
    };
  } catch {
    return none;
  }
}

type Plan = {
  cwd: string;
  base: string;
  testFile: string | null;
  testNamePattern?: string;
  env: NodeJS.ProcessEnv;
  port: number;
  expectedBodyDigest: string;
  version: string;
  events: readonly string[];
  screenshot?: Uint8Array;
  conflict: boolean;
  authorized: boolean;
};
// Synchronous Git and test subprocesses can keep the event loop busy past
// the server's idle deadline. Never reuse an earlier probe's keep-alive socket.
function probePreview(plan: Plan): Promise<boolean> {
  if (!Number.isInteger(plan.port) || plan.port < 1 || plan.port > 65535)
    return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const fail = () => resolve(false);
    const request = get(
      {
        hostname: "127.0.0.1",
        port: plan.port,
        path: "/",
        agent: false,
        headers: { connection: "close", "accept-encoding": "identity" },
        signal: AbortSignal.timeout(2500),
      },
      (response) => {
        const status = response.statusCode ?? 0;
        response.once("error", fail);
        response.once("close", fail);
        if (status < 200 || status >= 300) {
          response.destroy();
          return fail();
        }
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.once("end", () => {
          const body = new TextDecoder().decode(Buffer.concat(chunks));
          resolve(response.complete && digest(body) === plan.expectedBodyDigest);
        });
      },
    );
    request.once("error", fail);
  });
}

export async function collect(plan: Plan) {
  if (!plan.authorized) throw Error("artifact access denied");
  const before = snapshot(plan.cwd);
  const file = plan.testFile ? inside(plan.cwd, plan.testFile) : null;
  const filter =
    plan.testNamePattern === undefined ? [] : [`--test-name-pattern=${plan.testNamePattern}`];
  const args = file ? ["--test", format, ...filter, file] : null;
  const test = args
    ? spawnSync(process.execPath, args, {
        cwd: plan.cwd,
        encoding: "utf8",
        windowsHide: true,
        env: plan.env,
        timeout: 20000,
        maxBuffer: 1048576,
      })
    : null;
  const output = test?.stdout ?? "";
  const cases = caseCounts(output, file);
  const cleanExit = test?.status === 0 && !test.error;
  const passed =
    cleanExit && cases.complete && cases.executedTestCases > 0 && cases.count === cases.tests;
  const preview = await probePreview(plan);
  const after = snapshot(plan.cwd);
  const report = {
    ...after,
    command: args
      ? {
          executable: "node",
          args: ["--test", format],
          fileDigest: digest(plan.testFile),
          argvDigest: digest(args),
        }
      : null,
    exit: test?.status ?? null,
    ...cases,
    reportDigest: digest(output),
    preview,
    versionDigest: digest(plan.version),
    runtime: process.version,
    eventDigests: plan.events.map(digest),
    screenshotDigest: plan.screenshot
      ? createHash("sha256").update(plan.screenshot).digest("hex")
      : null,
  };
  const unexecuted = !test || (cleanExit && cases.executedTestCases === 0 && cases.cancelled === 0);
  const reason = !test
    ? "no_test_plan"
    : !cleanExit || cases.failed || cases.cancelled
      ? "test_failed"
      : cases.skipped || cases.todo
        ? "skipped_or_todo"
        : !cases.executedTestCases
          ? "no_test_cases"
          : !passed
            ? "incomplete_report"
            : !preview
              ? "preview_unavailable"
              : plan.conflict
                ? "conflict"
                : after.base !== plan.base || digest(before) !== digest(after)
                  ? "workspace_changed"
                  : null;
  return { ...report, reason, state: unexecuted ? "unexecuted" : reason ? "failed" : "passed" };
}
export function stillValid(report: Awaited<ReturnType<typeof collect>>, cwd: string) {
  const next = snapshot(cwd);
  return (
    report.state === "passed" &&
    report.complete === true &&
    report.executedTestCases > 0 &&
    report.executedTestCases === report.tests &&
    report.count === report.tests &&
    next.diff === report.diff &&
    next.base === report.base
  );
}

export function jobReference(
  runId: string,
  dispatchDigest: string,
  status: "started" | "stopped" | "completed" | "failed",
  receiptDigest?: string,
) {
  const ref =
    status === "started"
      ? { runId, digest: dispatchDigest, status }
      : {
          runId,
          digest: dispatchDigest,
          status,
          active: 0,
          workspaceReleased: true,
          receiptDigest,
        };
  return { id: "job", rev: "1", digest: digest(ref) };
}
