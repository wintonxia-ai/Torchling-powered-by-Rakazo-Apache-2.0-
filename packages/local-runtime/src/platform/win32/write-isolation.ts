import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { digest } from "../../transport/protocol.js";
import type { Root } from "../../workspace/readonly.js";
import { checkRoot, exactFile, readonlyRoot } from "../../workspace/readonly.js";
import type { WriteWorktree } from "../../workspace/write-worktree.js";
import { launchJob } from "./job.js";
import type { EgressProxy } from "./loopback-proxy.js";

export function writeEnvironment(state: string) {
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw Error("system_unverified");
  readonlyRoot(state);
  const env: NodeJS.ProcessEnv = {
    SystemRoot: system,
    WINDIR: system,
    TL_INTERNET_CLIENT: "0",
    HOME: state,
    USERPROFILE: state,
    APPDATA: state,
    LOCALAPPDATA: state,
    CODEX_HOME: state,
  };
  for (const name of [
    "TEMP",
    "DSH_HOME",
    "GEMINI_CLI_HOME",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "CLAUDE_CONFIG_DIR",
    "MIMO_HOME",
  ]) {
    const folder = join(state, name.toLowerCase());
    mkdirSync(folder);
    env[name] = folder;
  }
  env.TMP = env.TEMP;
  return env;
}
type Binary = { path: string; sha256: string };
function verified(binary: Binary) {
  readonlyRoot(dirname(binary.path));
  const bytes = exactFile(binary.path, 512 * 1024 * 1024);
  if (createHash("sha256").update(bytes).digest("hex") !== binary.sha256)
    throw Error("binary_unverified");
  return bytes;
}
export type WriteLaunch = {
  tree: WriteWorktree;
  source: Root;
  host: Binary;
  engine: Binary;
  args: string[];
  proxy: EgressProxy;
  until(): number;
  signal: AbortSignal;
  revoke(): void;
};
// The engine stays RX even during writes. An approval releases a single
// host-mediated file replacement, never an unrestricted engine write handle.
export async function launchWriteIsolation(options: WriteLaunch) {
  const { tree, source, host, engine, proxy, signal, until } = options;
  function authority() {
    signal.throwIfAborted();
    proxy.check();
    checkRoot(source);
    tree.check();
    const end = until();
    if (
      source.ref !== tree.rootRef ||
      !Number.isSafeInteger(end) ||
      end <= Date.now() ||
      end > Date.now() + 4000
    )
      throw Error("write_lease_invalid");
  }
  authority();
  verified(host);
  const env = writeEnvironment(tree.state);
  const key = execFileSync(host.path, ["root", source.path], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 3000,
    env,
  }).trim();
  if (!/^[a-f0-9]{24}$/.test(key)) throw Error("root_unverified");
  const exe = join(tree.folder, "engine.exe");
  writeFileSync(exe, verified(engine), { flag: "wx" });
  verified({ path: exe, sha256: engine.sha256 });
  writeFileSync(
    join(tree.state, "config.toml"),
    "[features]\nshell_tool = false\nunified_exec = false\n",
    { flag: "wx" },
  );
  authority();
  const task = await launchJob(host.path, exe, options.args, tree.work, env, {
    job: tree.job,
    broker: { source: source.path, key },
    signal: AbortSignal.any([signal, proxy.signal]),
    until,
  });
  let exited = false;
  signal.addEventListener("abort", proxy.close, { once: true });
  const monitor = setInterval(() => {
    try {
      authority();
    } catch {
      clearInterval(monitor);
      options.revoke();
    }
  }, 100);
  monitor.unref();
  void task.exit.then((result) => {
    exited = true;
    clearInterval(monitor);
    if (!result.verified || result.code !== 0) options.revoke();
  });
  function check() {
    try {
      authority();
      if (exited || !task.sid || task.mode !== "brokered_write") throw Error("isolation_expired");
    } catch {
      options.revoke();
      throw Error("isolation_expired");
    }
  }
  try {
    check();
  } catch (error) {
    await task.terminate();
    throw error;
  }
  const evidence = Object.freeze({
    version: 1,
    job: digest(task.processRef),
    sid: digest(task.sid),
    rootRef: source.ref,
    workRef: tree.tree.ref,
    baseCommit: tree.baseCommit,
    engineDigest: engine.sha256,
    hostDigest: host.sha256,
    policyDigest: proxy.policyDigest,
    mode: task.mode,
    ruleDigest: digest(tree.policy),
  });
  return {
    task,
    tree,
    evidence,
    isolationDigest: digest(evidence),
    check,
    async relay(target: string, body?: Buffer) {
      check();
      const result = await proxy.relay(target, body);
      check();
      return result;
    },
  };
}
export type WriteIsolation = Awaited<ReturnType<typeof launchWriteIsolation>>;
