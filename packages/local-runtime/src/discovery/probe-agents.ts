import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { lstatSync, realpathSync } from "node:fs";
import { arch, homedir, release } from "node:os";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { AgentProbe, PermissionMode, RuntimeDiscovery } from "@rakazo/contracts/stage-a";
import {
  discoverCodexProtocol,
  RuntimeClientVersionSchema,
  RuntimePlatformSchema,
} from "@rakazo/contracts/stage-a";
import runtime from "../../package.json" with { type: "json" };
import { driverRegistry, drivers } from "../harness/driver.js";
import { probeAcp } from "./acp-probe.js";

export const runtimeVersion = RuntimeClientVersionSchema.parse(runtime.version);

type Wire = {
  stdin: Writable;
  stdout: Readable;
  exit: Promise<{ code: number | null; signal: string | null }>;
};
async function standalone(wire: Wire) {
  const reader = createInterface({ input: wire.stdout });
  const lines = reader[Symbol.asyncIterator]();
  let seq = 0;
  const write = (data: unknown) => wire.stdin.write(`${JSON.stringify(data)}\n`);
  try {
    const result = await discoverCodexProtocol(
      async (method, params) => {
        const id = ++seq;
        write({ id, method, params });
        for (let i = 0; i < 32; i++) {
          const line = await lines.next();
          if (line.done || Buffer.byteLength(line.value) > 1048576) throw Error("invalid response");
          const message = JSON.parse(line.value);
          if (message.id === undefined && message.method) continue;
          if (
            message.id !== id ||
            message.error ||
            !message.result ||
            typeof message.result !== "object"
          )
            throw Error("discovery failed");
          return message.result;
        }
        throw Error("too many notifications");
      },
      () => write({ method: "initialized" }),
      runtimeVersion,
    );
    wire.stdin.end();
    const exit = await wire.exit;
    if (exit.code !== 0 || exit.signal) throw Error("unclean exit");
    return result;
  } finally {
    reader.close();
  }
}
type Platform = RuntimeDiscovery["os"]["platform"];
type Verified = {
  readOnly: boolean;
  worktree: boolean;
  job: boolean;
  fileApproval: boolean;
  commandApproval: boolean;
};
export type ProbeOptions = {
  nodeKind?: "local" | "remote";
  discover?: typeof standalone;
  verifyIsolation?: (
    binary: string,
    version: string,
    agentId: AgentProbe["agentId"],
  ) => Promise<Verified>;
};
function environment() {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "LOCALAPPDATA",
    "APPDATA",
    "HOME",
    "USERPROFILE",
    "CODEX_HOME",
    "TMP",
    "TEMP",
    "PATH",
    "LANG",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}
// Only absolute, canonical paths from the local installation are candidates.
// Never try a generic agent, a GUI launcher, or a path supplied by the server.
function entry(names: string[]) {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir) || dir.startsWith("\\\\")) continue;
    for (const name of names) {
      const file = join(dir, name);
      try {
        if (!lstatSync(file).isFile()) continue;
        const real = realpathSync.native(file);
        if (real.toLowerCase() === file.toLowerCase() && basename(real).toLowerCase() === name)
          return real;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw e;
      }
    }
  }
  return null;
}
function inspect(binary: string, flag: "--version" | "--help") {
  const cmd = binary.toLowerCase().endsWith(".cmd");
  if (cmd && (!/^[A-Za-z]:[\\a-zA-Z0-9_ .-]+\.cmd$/i.test(binary) || !process.env.SystemRoot))
    throw Error("unverified command shim");
  const result = spawnSync(
    cmd ? join(process.env.SystemRoot ?? "", "System32", "cmd.exe") : binary,
    cmd ? ["/d", "/s", "/c", `""${binary}" ${flag}"`] : [flag],
    {
      env: environment(),
      cwd: homedir(),
      encoding: "utf8",
      windowsHide: true,
      // cmd /s removes the outer quotes. Preserve the quoted, validated shim path.
      windowsVerbatimArguments: cmd,
      timeout: 2000,
      maxBuffer: 65536,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (result.error || result.status !== 0 || result.signal) throw Error("agent inspection failed");
  return result.stdout;
}
function version(binary: string, product?: RegExp) {
  const output = inspect(binary, "--version");
  if (product && !product.test(output)) throw Error("unexpected launcher");
  const v = output.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0];
  if (!v) throw Error("unverified version");
  return v;
}
export async function discoverCodex(binary: string, discover = standalone) {
  const child = spawn(binary, ["app-server", "--listen", "stdio://"], {
    cwd: homedir(),
    env: environment(),
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
    timeout: 8500,
  });
  const exit = once(child, "exit").then(([code, signal]) => ({
    code: code as number | null,
    signal: signal as string | null,
  }));
  try {
    child.stdin.on("error", () => child.kill());
    return await discover({ stdin: child.stdin, stdout: child.stdout, exit });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}
export function agentProbe(
  agentId: AgentProbe["agentId"],
  binaryVersion: string | null,
  info?: Awaited<ReturnType<typeof discoverCodex>>,
  proof?: Verified,
  platform: Platform = "win32",
): AgentProbe {
  const base = {
    agentId,
    binaryVersion,
    protocolVersion: null,
    models: [],
    supportedPermissionModes: [],
  };
  if (!binaryVersion)
    return { ...base, status: "not_installed", reason: "未检测到经核验的智能体命令行入口" };
  if (info && !driverRegistry.isAdmitted(agentId, info.protocolVersion))
    return {
      ...base,
      protocolVersion: info.protocolVersion,
      status: "experimental_blocked",
      reason: "协议与已登记驱动不一致",
    };
  if (!info) return { ...base, status: "probe_failed", reason: "探测未完成，请重新探测" };
  const probed = { ...base, protocolVersion: info.protocolVersion, models: info.models };
  if (!info.loggedIn) return { ...probed, status: "not_logged_in", reason: "请先在本机登录" };
  if (!info.models.length)
    return { ...probed, status: "no_models", reason: "未发现有权使用的模型" };
  if (platform !== "win32")
    return { ...probed, status: "unsupported_platform", reason: "当前仅支持 Windows 派发" };
  const modes: PermissionMode[] = [];
  if (proof?.readOnly && proof.job) modes.push("read_only");
  if (proof?.readOnly && proof.worktree && proof.job && proof.fileApproval && proof.commandApproval)
    modes.push("approve_writes", "workspace_write_approved");
  return {
    ...probed,
    status: modes.length ? "available" : "unavailable",
    reason: modes.length ? null : "尚未核实沙箱、审批或进程隔离能力",
    supportedPermissionModes: modes,
  };
}
export function readonlyDiscovery(agent: AgentProbe): RuntimeDiscovery {
  return {
    os: { platform: "win32", arch: arch(), release: release() },
    nodeKind: "local",
    hostname: "local-runtime",
    isolationVerified:
      !!agent.admission &&
      agent.status === "available" &&
      process.platform === "win32" &&
      process.arch === "x64",
    runtimeVersion,
    agents: [agent],
  };
}
export async function probeLocalAgents(options: ProbeOptions = {}): Promise<RuntimeDiscovery> {
  const platform = RuntimePlatformSchema.parse(process.platform),
    win = platform === "win32";
  let isolationVerified = false;
  const agents: AgentProbe[] = [];
  for (const driver of Object.values(drivers)) {
    const id = driver.id;
    try {
      const binary =
        entry(driver.names.map((name) => (win ? `${name}.exe` : name))) ??
        (win && id === "dsh" ? entry(["dsh.cmd"]) : null);
      if (!binary) {
        agents.push(agentProbe(id, null));
        continue;
      }
      const v = version(binary, id === "codex" ? /^codex(?:-cli)?\s/i : undefined);
      if (binary.toLowerCase().endsWith(".cmd")) {
        agents.push({
          ...agentProbe(id, v),
          status: "experimental_blocked",
          reason: "只允许核验原生可执行文件",
        });
        continue;
      }
      if (id === "cursor" && !/\bacp\b/i.test(inspect(binary, "--help"))) {
        agents.push(agentProbe(id, null));
        continue;
      }
      const info =
        id === "codex"
          ? await discoverCodex(binary, options.discover)
          : await probeAcp(binary, driver.args, environment(), homedir());
      const proof =
        win && info.loggedIn ? await options.verifyIsolation?.(binary, v, id) : undefined;
      if (proof?.readOnly && proof.job) isolationVerified = true;
      agents.push(agentProbe(id, v, info, proof, platform));
    } catch (error) {
      agents.push({
        ...agentProbe(id, null),
        status:
          error instanceof Error && error.message === "protocol_incompatible"
            ? "protocol_incompatible"
            : "probe_failed",
        reason: "入口、版本或协议未能核验，请重新探测",
      });
    }
  }
  return {
    os: { platform, release: release(), arch: arch() },
    runtimeVersion,
    hostname: "local-runtime",
    nodeKind: options.nodeKind ?? "remote",
    agents,
    isolationVerified,
  };
}
