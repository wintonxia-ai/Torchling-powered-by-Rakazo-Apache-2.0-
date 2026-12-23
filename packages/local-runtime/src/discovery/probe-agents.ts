import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { arch, homedir, release, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { AgentProbe, PermissionMode, RuntimeDiscovery } from "@rakazo/contracts/stage-a";
import {
  discoverCodexProtocol,
  RuntimeClientVersionSchema,
  RuntimeEngineSchema,
  RuntimePlatformSchema,
} from "@rakazo/contracts/stage-a";
import {
  dshInventory,
  dshProbe,
} from "../../../adapters/src/providers/agent-cli/dsh-headless/index.js";
import runtime from "../../package.json" with { type: "json" };
import { driverRegistry, drivers } from "../harness/driver.js";
import { verifyIsolation } from "../platform/win32/isolation.js";
import { probeAcp } from "./acp-probe.js";
import { probeEngines } from "./bounded.js";
import type { Installation } from "./installation.js";
import { launchSpec, resolveInstallation, selected } from "./installation.js";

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
  signal?: AbortSignal;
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
export async function discoverCodex(binary: string, discover = standalone, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const child = spawn(binary, ["app-server", "--listen", "stdio://"], {
    cwd: homedir(),
    env: environment(),
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
    timeout: 8500,
  });
  const cancel = () => child.kill("SIGKILL");
  signal?.addEventListener("abort", cancel, { once: true });
  const exit = once(child, "exit").then(([code, signal]) => ({
    code: code as number | null,
    signal: signal as string | null,
  }));
  try {
    child.stdin.on("error", () => child.kill());
    return await discover({ stdin: child.stdin, stdout: child.stdout, exit });
  } finally {
    signal?.removeEventListener("abort", cancel);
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
      status: "protocol_incompatible",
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

export const reasons = {
  entry_missing: "未找到本机安装入口",
  entry_invalid: "入口或依赖文件未通过本地路径校验",
  shim_only: "只发现命令包装文件，请安装原生程序",
  version_invalid: "无法确认安装版本",
  protocol_incompatible: "已发现入口，未能确认所需协议",
  probe_failed: "未完成探测，请重试",
  cursor_account_ready:
    "已确认 Cursor 登录和 ACP 握手，账号模型由 Cursor 分配。未核实只读隔离，尚不能派发",
  models_unavailable: "已完成协议握手，未能取得有效的模型列表",
  sandbox_start_failed: "引擎在隔离中启动失败，未完成握手。请核对引擎版本与沙箱兼容性",
  login_required: "请先在本机登录或授权本机凭据",
  no_models: "没有可用模型",
  isolation_not_requested: "已发现引擎，本次未验证隔离。请加 --allow-readonly-root 指定只读目录",
  host_digest_mismatch: "隔离程序缺失或摘要不匹配",
  binary_digest_mismatch: "引擎或依赖文件的摘要不匹配",
  companion_missing: "配套程序缺失或校验失败",
  root_rejected: "只读目录未通过安全校验",
  job_failed: "隔离进程未能安全启动或退出",
  sandbox_login_required: "为保护个人凭据，沙箱默认不读取本机个人登录文件。请联系管理员单独授权",
  sandbox_no_models: "隔离环境中没有可用模型",
  probe_timeout: "探测超时，请重试",
  unsupported_platform: "目前只支持 Windows x64",
  isolation_ready: "隔离就绪，服务端准入需在线确认",
} as const;
type Code = keyof typeof reasons;
function known(message: string): Code {
  if (Object.hasOwn(reasons, message)) return message as Code;
  return /timeout|deadline/i.test(message) ? "probe_timeout" : "probe_failed";
}
type Phase = "entry" | "version" | "protocol" | "auth" | "models" | "isolation";
function phaseFor(code: Code, current: Phase) {
  switch (code) {
    case "entry_missing":
    case "entry_invalid":
    case "shim_only":
      return "entry";
    case "version_invalid":
      return "version";
    case "protocol_incompatible":
      return "protocol";
    case "login_required":
    case "sandbox_login_required":
      return "auth";
    case "models_unavailable":
    case "no_models":
    case "sandbox_no_models":
      return "models";
    case "cursor_account_ready":
    case "isolation_ready":
      return null;
    case "probe_failed":
    case "probe_timeout":
    case "companion_missing":
    case "binary_digest_mismatch":
      return current;
    default:
      return "isolation";
  }
}
export function diagnosis(
  agent: AgentProbe,
  issue?: string,
  current: Phase = "protocol",
  count?: number,
) {
  const { agentId, status } = agent;
  const reasonCode: Code = issue
    ? known(issue)
    : status === "not_installed"
      ? "entry_missing"
      : status === "not_logged_in"
        ? "login_required"
        : status === "no_models"
          ? "no_models"
          : status === "unsupported_platform"
            ? "unsupported_platform"
            : status === "available"
              ? "isolation_ready"
              : status === "unavailable"
                ? "isolation_not_requested"
                : status === "probe_failed"
                  ? "probe_failed"
                  : "protocol_incompatible";
  const phase = phaseFor(reasonCode, current);
  const modelCount =
    count ?? (agent.models.length || status === "no_models" ? agent.models.length : null);
  const reason =
    reasonCode === "isolation_not_requested" && agentId === "codex"
      ? "已发现 Codex 并确认登录与模型，本次 doctor 未执行沙箱隔离校验。请加 --allow-readonly-root 验证隔离"
      : reasonCode === "login_required" && agentId === "dsh"
        ? "未确认 DeepSeek 授权。请联系管理员核对程序与依赖摘要，并配置专用凭据"
        : reasonCode === "sandbox_start_failed" && agentId === "xiaomi"
          ? "MiMo 在隔离中握手前退出。请确认该版本支持受限目录，沙箱不会开放盘根或个人目录"
          : reasons[reasonCode];
  return { agentId, status, version: agent.binaryVersion, modelCount, phase, reasonCode, reason };
}
function inspect(
  entry: Installation,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  stdoutOnly = false,
) {
  signal?.throwIfAborted();
  const { prefix, env } = launchSpec(entry);
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      entry.binary,
      [...prefix, ...args],
      {
        env: {
          ...environment(),
          ...env,
          ...(entry.kind === "dsh-electron" ? { DSH_HOME: join(cwd, ".dsh") } : {}),
        },
        cwd,
        encoding: "utf8",
        windowsHide: true,
        timeout: entry.kind === "cursor-node" ? 15000 : 8000,
        maxBuffer: 2 * 1024 * 1024,
        killSignal: "SIGKILL",
      },
      (error, stdout, stderr) => {
        signal?.removeEventListener("abort", cancel);
        if (error)
          reject(
            Error(
              error.killed
                ? "probe_timeout"
                : args[0] === "--version"
                  ? "version_invalid"
                  : "protocol_incompatible",
            ),
          );
        else resolve(stdoutOnly ? stdout : stdout + "\n" + stderr);
      },
    );
    const cancel = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", cancel, { once: true });
    child.stdin?.end();
  });
}
type Sandbox = NonNullable<Awaited<ReturnType<typeof verifyIsolation>>>;
// Only ordinary diagnostics may consult the interactive account. Never
// carry its login, display fields or model claims into a sandbox admission.
async function cursorStatus(entry: Installation, dir: string, signal?: AbortSignal) {
  try {
    const status = JSON.parse(
      await inspect(entry, ["status", "--format", "json"], dir, signal, true),
    );
    if (status.status === "authenticated" && status.isAuthenticated === true) return true;
    if (status.status === "unauthenticated" && status.isAuthenticated === false) return false;
  } catch {
    /* Missing or malformed status proves nothing. */
  }
  return undefined;
}
export async function scanLocal(root?: string, options: ProbeOptions = {}) {
  const platform = RuntimePlatformSchema.parse(process.platform);
  const enabled = selected(process.env);
  const sandboxes = new Map<AgentProbe["agentId"], Sandbox>();
  const hashes = new Map<
    AgentProbe["agentId"],
    Pick<Installation, "binaryDigest" | "bundleDigest">
  >();
  const diagnostics = new Map<AgentProbe["agentId"], ReturnType<typeof diagnosis>>();
  const { signal } = options;
  async function scan(driver: (typeof drivers)[AgentProbe["agentId"]]) {
    let phase: Phase = "entry";
    let count: number | undefined;
    const id = driver.id;
    let version: string | null = null;
    let dir: string | undefined;
    function report(agent: AgentProbe, issue?: string) {
      const detail = diagnosis(agent, issue, phase, count);
      diagnostics.set(id, detail);
      return {
        ...agent,
        reason: agent.status === "available" ? null : reasons[detail.reasonCode],
      };
    }
    try {
      const entry = resolveInstallation(id);
      hashes.set(id, { binaryDigest: entry.binaryDigest, bundleDigest: entry.bundleDigest });
      dir = mkdtempSync(join(tmpdir(), "tl-probe-"));
      phase = "version";
      const output = await inspect(entry, ["--version"], dir, signal);
      version = output.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0] ?? null;
      if (
        !version ||
        version.length > 100 ||
        (id === "codex" && !/^codex(?:-cli)?\s/i.test(output))
      ) {
        version = null;
        throw Error("version_invalid");
      }
      phase = "protocol";
      if (id === "cursor" && !/\bacp\b/i.test(await inspect(entry, ["acp", "--help"], dir, signal)))
        throw Error("protocol_incompatible");
      if (entry.kind === "dsh-electron") {
        const help = await inspect(entry, ["headless", "--help"], dir, signal);
        if (!help.includes("--json") || !help.includes("--approval-policy"))
          throw Error("protocol_incompatible");
      }
      if (
        root &&
        platform === "win32" &&
        enabled.has(id) &&
        RuntimeEngineSchema.safeParse(id).success
      ) {
        phase = "isolation";
        let failure = "job_failed";
        const sandbox = await verifyIsolation({
          signal,
          root,
          agentId: id,
          version,
          installation: entry,
          binary: entry.binary,
          binaryDigest: entry.binaryDigest,
          host: process.env.TORCHLING_JOB_HOST ?? "",
          hostDigest: process.env.TORCHLING_JOB_HOST_SHA256 ?? "",
          codeModeHostDigest:
            id === "codex" ? process.env.TORCHLING_CODEX_CODE_MODE_HOST_SHA256 : undefined,
          authFile:
            id === "codex" && entry.pinned ? process.env.TORCHLING_CODEX_AUTH_FILE : undefined,
          internetClient: process.env.TORCHLING_INTERNET_CLIENT === "1",
          failure: (code, reportedCount, failedPhase) => {
            if (failedPhase) phase = failedPhase;
            count = reportedCount;
            failure = code;
          },
        });
        if (sandbox) {
          sandboxes.set(id, sandbox);
          return report(sandbox.agent);
        }
        const status =
          failure === "sandbox_login_required"
            ? "not_logged_in"
            : failure === "sandbox_no_models"
              ? "no_models"
              : failure === "protocol_incompatible"
                ? "protocol_incompatible"
                : "unavailable";
        return report({ ...agentProbe(id, version), status }, failure);
      }
      const { prefix, env } = launchSpec(entry);
      const info =
        id === "codex"
          ? await discoverCodex(entry.binary, options.discover, signal)
          : entry.kind === "dsh-electron"
            ? dshInventory(
                await inspect(entry, dshProbe, dir, signal),
                version,
                entry.pinned && !!process.env.TORCHLING_DEEPSEEK_API_KEY,
              )
            : await probeAcp(
                entry.binary,
                [...prefix, ...driver.args],
                { ...environment(), ...env },
                dir,
                id === "cursor",
                signal,
              ).catch(async (error) => {
                if (
                  id !== "cursor" ||
                  root ||
                  !dir ||
                  !(error instanceof Error) ||
                  error.message !== "cursor_inventory_missing"
                )
                  throw error;
                const status = await cursorStatus(entry, dir, signal);
                if (status === false) throw Error("login_required");
                if (status === true) throw Error("cursor_account_ready");
                throw Error("models_unavailable");
              });
      const proof =
        platform === "win32" && info.loggedIn
          ? await options.verifyIsolation?.(entry.binary, version, id)
          : undefined;
      return report(agentProbe(id, version, info, proof, platform));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "models_timeout") phase = "models";
      const issue = known(message);
      if (issue === "cursor_account_ready")
        return report({ ...agentProbe(id, version), status: "unavailable" }, issue);
      const status =
        issue === "login_required"
          ? "not_logged_in"
          : issue === "entry_missing"
            ? "not_installed"
            : issue === "protocol_incompatible"
              ? "protocol_incompatible"
              : "probe_failed";
      return report({ ...agentProbe(id, version), status }, issue);
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  const agents = await probeEngines(Object.values(drivers), scan, signal);
  const discovery: RuntimeDiscovery = {
    os: { platform, release: release(), arch: arch() },
    runtimeVersion,
    hostname: "local-runtime",
    nodeKind: options.nodeKind ?? "local",
    agents,
    isolationVerified:
      sandboxes.size > 0 ||
      (!!options.verifyIsolation && agents.some((a) => a.status === "available")),
  };
  return { discovery, sandboxes, diagnostics, hashes };
}
export async function probeLocalAgents(options: ProbeOptions = {}): Promise<RuntimeDiscovery> {
  return (await scanLocal(undefined, options)).discovery;
}
