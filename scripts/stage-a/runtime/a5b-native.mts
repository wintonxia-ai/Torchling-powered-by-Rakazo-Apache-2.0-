import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchJob } from "@rakazo/local-runtime";

const repo = mkdtempSync(join(tmpdir(), "m1-native-"));
const home = mkdtempSync(join(tmpdir(), "m1-blank-"));
const bin = resolve(process.argv[2] ?? "codex.exe"),
  host = resolve(process.argv[3] ?? "JobHost.exe");
const system = process.env;
const env = {
  SystemRoot: system.SystemRoot,
  Path: system.Path,
  USERPROFILE: home,
  HOME: home,
  CODEX_HOME: home,
  LOCALAPPDATA: home,
  APPDATA: home,
  TEMP: home,
  TMP: home,
};
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, windowsHide: true, encoding: "utf8" }).trim();
git("init", "-q");
writeFileSync(join(repo, "login.txt"), "Login");
git("add", "login.txt");
git("-c", "user.name=M1", "-c", "user.email=m1@localhost", "commit", "-qm", "initial");
const version = execFileSync(bin, ["--version"], {
  env,
  cwd: repo,
  encoding: "utf8",
  windowsHide: true,
}).trim();
const login = spawnSync(bin, ["login", "status"], {
  env,
  cwd: repo,
  windowsHide: true,
  stdio: "ignore",
  timeout: 10000,
}).status;
const job = await launchJob(host, bin, ["app-server", "--listen", "stdio://"], repo, env);
const client = spawn(
  process.execPath,
  ["--import", "tsx", "packages/adapters/src/providers/agent-cli/codex-app-server/probe.mts"],
  { env, windowsHide: true },
);
job.stdout.pipe(client.stdin);
client.stdout.pipe(job.stdin);
try {
  const [result] = await once(client.stderr, "data", { signal: AbortSignal.timeout(35000) });
  const feature = JSON.parse(result.toString());
  console.log(
    JSON.stringify({
      version,
      login,
      feature,
      base: git("rev-parse", "HEAD"),
      unchanged: readFileSync(join(repo, "login.txt"), "utf8") === "Login",
    }),
  );
} finally {
  const status = await job.stop(
    job.processRef,
    async () => {
      job.stdin.end();
    },
    7000,
  );
  console.log(status, await job.exit);
  if (client.exitCode === null) {
    client.stdin.end();
    await once(client, "exit");
  }
}
