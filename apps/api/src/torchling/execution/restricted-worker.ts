// Opt-in local verification transport. It never starts an Orca chat or a general agent.
// Each real directory identity is pinned to a separately approved executable digest.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { ClientError } from "@rakazo/core";
import { z } from "zod";
import type { External, harness } from "./local-orca-adapter.js";
import { allowedRoots, assertAllowedWorkspacePath } from "./local-orca-policy.js";

type Target = z.infer<typeof harness>;
function deny(): never {
  throw new ClientError("FORBIDDEN", "受限执行器未通过身份核验", "RUNNER_DENIED");
}
const config = z
  .array(
    z.strictObject({
      repoId: z.uuidv4(),
      root: z.string(),
      botId: z.uuid(),
      script: z.string(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  )
  .max(24);
function registry() {
  const text = process.env.TORCHLING_RESTRICTED_WORKERS;
  if (!text || process.env.NODE_ENV !== "test") return [];
  const rows = config.parse(JSON.parse(text));
  for (const key of ["repoId", "botId", "root"] as const)
    if (new Set(rows.map((r) => r[key])).size !== rows.length) deny();
  for (const r of rows) {
    if (
      assertAllowedWorkspacePath(r.root) !== r.root ||
      !allowedRoots().includes(r.root) ||
      !lstatSync(path.join(r.root, ".git")).isDirectory() ||
      !path.isAbsolute(r.script) ||
      !lstatSync(r.script).isFile() ||
      realpathSync.native(r.script) !== r.script ||
      allowedRoots().some((root) =>
        r.script.toLowerCase().startsWith(root.toLowerCase() + path.sep),
      ) ||
      createHash("sha256").update(readFileSync(r.script)).digest("hex") !== r.sha256
    )
      deny();
  }
  return rows;
}
export function restrictedProjects() {
  return registry().map(({ root, repoId, botId }) => ({
    root,
    repoId,
    restricted: true,
    worktree: `${repoId}::${root}`,
    botId,
    label: `受限工作树 · ${path.basename(root)}`,
  }));
}
type Status = { kind: "running" | "completed" | "cancelled" | "failed"; summary: string };
type Job = {
  pin: string;
  root: string;
  run: External;
  finished: Promise<Status>;
  result?: Status;
  stop: () => boolean;
};
const jobs = new Map<string, Job>();
export async function restrictedDispatch(
  target: Target,
  root: string,
  attempt: string,
  file: string,
  expires: string,
) {
  const r = registry().find((row) => row.botId === target.id && row.root === root);
  if (!r || jobs.has(attempt) || target.hostId !== "local" || Date.parse(expires) <= Date.now())
    deny();
  const session = randomUUID(),
    localRunId = `restricted_run:${session.replaceAll("-", "")}`;
  const run = {
    workerTaskId: `restricted_task:${attempt.replaceAll("-", "")}`,
    workerDispatchId: localRunId,
    localRunId,
    orcaSessionId: `restricted_session:${session}`,
  };
  let resolve!: (result: Status) => void;
  const promise = new Promise<Status>((done) => {
    resolve = done;
  });
  const child = execFile(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${r.script}`,
      `--allow-fs-read=${file}`,
      `--allow-fs-write=${root}`,
      r.script,
      file,
      session,
    ],
    {
      shell: false,
      windowsHide: true,
      cwd: root,
      env: { SystemRoot: process.env.SystemRoot },
      timeout: Math.max(1, Math.min(90000, Date.parse(expires) - Date.now())),
      maxBuffer: 16384,
      encoding: "utf8",
    },
    (error, stdout) => {
      let result: Status = { kind: "failed", summary: "受限执行器未提交有效回执" };
      if (error?.signal && stopping) result = { kind: "cancelled", summary: "已确认受限进程退出" };
      else if (!error) {
        try {
          const receipt = z
            .strictObject({
              attempt: z.literal(attempt),
              session: z.literal(session),
              botId: z.literal(target.id),
              revision: z.literal(target.revision),
              bindingId: z.literal(target.bindingId),
              summary: z
                .string()
                .min(1)
                .max(300)
                .regex(/^[\p{L}\p{N} ，。·_-]+$/u),
            })
            .parse(JSON.parse(stdout));
          result = { kind: "completed", summary: receipt.summary };
        } catch {
          result = { kind: "failed", summary: "回执与目标 Bot 或绑定版本不符" };
        }
      }
      job.result = result;
      resolve(result);
    },
  );
  let stopping = false;
  const job: Job = {
    pin: JSON.stringify(target),
    root,
    run,
    finished: promise,
    stop: () => {
      stopping = child.kill();
      return stopping;
    },
  };
  jobs.set(attempt, job);
  const expiry = setTimeout(
    () => jobs.delete(attempt),
    Math.max(1000, Date.parse(expires) - Date.now()),
  );
  expiry.unref();
  return run;
}
export async function restrictedStatus(
  target: Target,
  root: string,
  id: string,
  run: External,
  cancel: boolean,
): Promise<Status> {
  const job = jobs.get(id);
  if (
    !job ||
    job.pin !== JSON.stringify(target) ||
    job.root !== root ||
    (Object.keys(job.run) as Array<keyof External>).some((key) => run[key] !== job.run[key])
  )
    deny();
  if (cancel) {
    if (job.result || !job.stop()) deny();
    return job.finished;
  }
  return job.result ?? { kind: "running", summary: "受限执行器正在处理该工作单" };
}
