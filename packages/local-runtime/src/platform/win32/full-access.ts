import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { arch, release, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { AgentProbe, RuntimeDiscovery } from "@rakazo/contracts/stage-a";
import {
  AgentProbeSchema,
  FullAccessAdmissionSchema,
  RuntimeEngineSchema,
} from "@rakazo/contracts/stage-a";
import { discoverAcp } from "../../discovery/acp-probe.js";
import type { Installation } from "../../discovery/installation.js";
import { launchSpec, resolveInstallation, selected } from "../../discovery/installation.js";
import { agentProbe, reasons, runtimeVersion } from "../../discovery/probe-agents.js";
import { drivers } from "../../harness/driver.js";
import { dshAccount, headless } from "../../harness/dsh.js";
import type { NativeRoot } from "../../workspace/full-access.js";
import { fullAccessRoot, lockWorkspace, rejectOverlap } from "../../workspace/full-access.js";
import { checkRoot, exactFile, readonlyRoot } from "../../workspace/readonly.js";
import { launchJob } from "./job.js";

type Id = AgentProbe["agentId"];
type Job = Awaited<ReturnType<typeof launchJob>>;
const messages = {
  ...reasons,
  pin_required: "请独立核对本机引擎、依赖和配套程序摘要并固定后重试。尚未运行该程序",
  native_ready: "已核验本机原生授权与模型，仍需服务端准入及绑定确认",
  native_login_required: "未能确认引擎的本机登录，请在本机完成原生登录后重试",
  dsh_login_required: "未核实 headless 授权。桌面登录不能证明命令行可用，请核对独立授权和权限预设",
  cursor_account_ready: "已确认 Cursor 账号登录，但没有可核验的模型清单，暂不派发",
  job_failed: "原生作业未安全启动或未取得退出证明",
  root_rejected: "真实目录与程序或凭据目录重叠，或目录已变更",
};
type Code = keyof typeof messages;
function hash(file: string) {
  readonlyRoot(dirname(file));
  return createHash("sha256")
    .update(exactFile(file, 512 * 1024 * 1024))
    .digest("hex");
}
function trusted(id: Id, entry: Installation, companion?: string) {
  const pin = process.env.TORCHLING_CODEX_CODE_MODE_HOST_SHA256;
  if (id === "codex" && pin !== undefined && pin !== companion)
    throw Error("binary_digest_mismatch");
  if (entry.pinned && (id !== "codex" || pin === companion)) return true;
  // Reviewed Windows artifacts. Never grant a new PATH binary native login on first sight.
  switch (id) {
    case "codex":
      return (
        entry.binaryDigest === "a6820f2e507da17ca63f7d27b0ab1dae8481895f99f8f3192924c6c0fddd2213" &&
        companion === "99dda69333934211bbe36af14bd281dfd9627f82926bb383dd48d40758217cfa"
      );
    case "xiaomi":
      return (
        entry.binaryDigest === "53cc4d10271c20def6084a3cbddf8628ec70ad5e65609a70aa816389385f9362"
      );
    case "cursor":
      return (
        entry.kind === "cursor-node" &&
        entry.binaryDigest === "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e" &&
        entry.bundleDigest === "f99274727e682ba639de62f92e3d14d526cde3709712dcf659398dac409dbb90"
      );
    case "dsh":
      return (
        entry.kind === "dsh-electron" &&
        entry.binaryDigest === "96062a66a78baa8a4e8ddbf16f21057f9719043c37c8de8c05d04fa062d3029a" &&
        entry.bundleDigest === "99d4ec31b521e355737f63d276160a51b4c931b81ae1c67d66baf22f54a6aef2"
      );
    default:
      return false;
  }
}
export function nativeEnvironment(id: Id, entry: Installation) {
  const system = process.env.SystemRoot;
  if (!system) throw Error("unsupported_platform");
  const env: NodeJS.ProcessEnv = {
    ...launchSpec(entry).env,
    SystemRoot: system,
    WINDIR: system,
    ComSpec: join(system, "System32", "cmd.exe"),
    PATH: [
      dirname(entry.binary),
      join(system, "System32"),
      system,
      join(system, "System32/WindowsPowerShell/v1.0"),
    ].join(";"),
  };
  for (const key of [
    "USERPROFILE",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "TMP",
    "TEMP",
    "HOMEDRIVE",
    "HOMEPATH",
    "ProgramFiles",
    "ProgramData",
  ])
    if (process.env[key]) env[key] = process.env[key];
  if (id === "codex" && process.env.CODEX_HOME) env.CODEX_HOME = process.env.CODEX_HOME;
  if (id === "xiaomi")
    Object.assign(env, {
      MIMOCODE_DISABLE_AUTOUPDATE: "1",
      MIMOCODE_DISABLE_MODELS_FETCH: "1",
      MIMOCODE_DISABLE_LSP_DOWNLOAD: "1",
    });
  if (entry.kind === "dsh-electron") {
    if (process.env.DSH_HOME) env.DSH_HOME = process.env.DSH_HOME;
    if (
      process.env.TORCHLING_DEEPSEEK_API_KEY &&
      entry.pinned &&
      process.env.TORCHLING_INTERNET_CLIENT === "1"
    )
      env.DEEPSEEK_API_KEY = process.env.TORCHLING_DEEPSEEK_API_KEY;
  }
  return env;
}
async function text(job: Job) {
  job.stdin.end();
  job.stdout.setEncoding("utf8");
  let result = "";
  for await (const piece of job.stdout) {
    result += piece;
    if (result.length > 2097152) throw Error("probe_failed");
  }
  return result;
}
async function probeJob<T>(
  host: string,
  entry: Installation,
  env: NodeJS.ProcessEnv,
  root: NativeRoot,
  args: string[],
  read: (job: Job) => Promise<T>,
) {
  const end = Date.now() + 16000;
  const until = () => Math.min(Date.now() + 4000, end);
  const job = await launchJob(
    host,
    entry.binary,
    [...launchSpec(entry).prefix, ...args],
    root.path,
    env,
    { job: randomUUID(), fullAccessKey: root.key, until },
  );
  const timer = setInterval(() => {
    try {
      job.permit(until());
    } catch {
      clearInterval(timer);
    }
  }, 1000);
  try {
    const result = await read(job);
    const exit = await job.exit;
    if (
      !exit.verified ||
      (exit.code !== 0 &&
        !(
          entry.kind === "cursor-node" &&
          args[0] === "acp" &&
          exit.code === 124 &&
          Date.now() < end
        ))
    )
      throw Error(Date.now() >= end ? "probe_timeout" : "job_failed");
    return result;
  } finally {
    clearInterval(timer);
    await job.terminate();
  }
}
function engine(
  root: NativeRoot,
  id: Id,
  entry: Installation,
  host: string,
  hostDigest: string,
  agent: AgentProbe,
  driver: typeof drivers.codex,
  env: NodeJS.ProcessEnv,
) {
  function check() {
    checkRoot(root);
    const again = resolveInstallation(id);
    if (
      hash(host) !== hostDigest ||
      again.binary !== entry.binary ||
      again.binaryDigest !== entry.binaryDigest ||
      again.kind !== entry.kind ||
      again.bundleDigest !== entry.bundleDigest ||
      (id === "codex" &&
        hash(join(dirname(entry.binary), "codex-code-mode-host.exe")) !==
          agent.fullAccessAdmission?.companionDigest)
    )
      throw Error("binary_digest_mismatch");
  }
  return {
    native: true as const,
    root,
    agent,
    driver,
    check,
    async launch(until: () => number) {
      const release = lockWorkspace(root),
        job = randomUUID();
      try {
        check();
        if (until() <= Date.now()) throw Error("expired permit");
        const task = await launchJob(
          host,
          entry.binary,
          [...launchSpec(entry).prefix, ...driver.args],
          root.path,
          env,
          { job, until, fullAccessKey: root.key },
        );
        return { task, realRoot: { job, work: root.path, release } };
      } catch (error) {
        release();
        throw error;
      }
    },
  };
}
export type NativeEngine = ReturnType<typeof engine>;
export type NativeScan = Awaited<ReturnType<typeof scanNative>>;
export async function scanNative(path: string) {
  const host = process.env.TORCHLING_JOB_HOST ?? "";
  const hostDigest = process.env.TORCHLING_JOB_HOST_SHA256 ?? "";
  if (hash(host) !== hostDigest) throw Error("host_digest_mismatch");
  const root = fullAccessRoot(path, host);
  const engines = new Map<Id, NativeEngine>();
  const enabled = Array.from(selected(process.env)).filter(
    (id) => RuntimeEngineSchema.safeParse(id).success,
  );
  if (!enabled.length) throw Error("unsupported engine");
  async function inspect(id: Id) {
    let phase = "installation",
      version: string | null = null,
      protocolVersion: string | null = null,
      modelCount: number | null = null;
    let entry: Installation | undefined, companionDigest: string | undefined;
    function report(code: Code, agent?: AgentProbe) {
      const reason = messages[code];
      const failed: AgentProbe = {
        ...agentProbe(id, version),
        protocolVersion,
        reason,
        status:
          code === "entry_missing"
            ? "not_installed"
            : code === "native_login_required" || code === "dsh_login_required"
              ? "not_logged_in"
              : code === "cursor_account_ready" || code === "no_models"
                ? "no_models"
                : "probe_failed",
      };
      const value = agent ?? failed;
      return {
        agent: value,
        detail: {
          agentId: id,
          version,
          protocolVersion,
          installationKind: entry?.kind ?? null,
          modelCount,
          status: value.status,
          phase,
          reasonCode: code,
          reason,
          rootRef: root.ref,
          binaryDigest: entry?.binaryDigest ?? null,
          bundleDigest: entry?.bundleDigest ?? null,
          companionDigest: companionDigest ?? null,
          hostDigest,
          nativeAuthVerified: !!agent?.fullAccessAdmission || code === "cursor_account_ready",
          jobVerified: !!agent?.fullAccessAdmission,
        },
      };
    }
    try {
      entry = resolveInstallation(id);
      const install = entry;
      rejectOverlap(root.path, dirname(entry.binary));
      if (id === "codex")
        companionDigest = hash(join(dirname(entry.binary), "codex-code-mode-host.exe"));
      if (!trusted(id, entry, companionDigest)) return report("pin_required");
      const env = nativeEnvironment(id, entry);
      for (const dir of [env.CODEX_HOME, env.DSH_HOME]) if (dir) rejectOverlap(root.path, dir);
      const dir = mkdtempSync(join(tmpdir(), "tl-native-"));
      const anchor = readonlyRoot(dir);
      try {
        const probe = fullAccessRoot(dir, host);
        const output = (args: string[]) => probeJob(host, install, env, probe, args, text);
        phase = "version";
        const raw = await output(["--version"]);
        version = raw.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0] ?? null;
        if (
          !version ||
          version.length > 100 ||
          (id === "codex" && !/^codex(?:-cli)?\s/im.test(raw))
        )
          return report("version_invalid");
        phase = "protocol";
        const desktop = entry.kind === "dsh-electron";
        const driver = desktop ? headless(version, false, true) : drivers[id];
        if (desktop) {
          const help = await output(["headless", "--help"]);
          if (
            !["--json", "--permission-mode", "--approval-policy", "never"].every((k) =>
              help.includes(k),
            )
          )
            return report("protocol_incompatible");
        }
        const args = driver.probeArgs ?? driver.args;
        const info = await probeJob(host, install, env, probe, args, (task) =>
          driver.protocols.includes("acp-v1")
            ? discoverAcp(
                task,
                probe.path,
                id === "cursor",
                (value) => {
                  protocolVersion = value;
                },
                id === "dsh",
              )
            : driver.probe(task, probe.path),
        ).catch(async (error) => {
          if (
            id === "cursor" &&
            protocolVersion &&
            error instanceof Error &&
            error.message === "cursor_inventory_missing"
          ) {
            phase = "login";
            const state = JSON.parse(await output(["status", "--format", "json"]));
            if (state.status === "authenticated" && state.isAuthenticated === true)
              throw Error("cursor_account_ready");
            throw Error("login_required");
          }
          throw error;
        });
        protocolVersion = info.protocolVersion;
        modelCount = info.models.length;
        phase = "login";
        if (desktop) {
          const selectedModel = info.models[0]?.modelId;
          if (!selectedModel) return report("no_models");
          info.loggedIn = await probeJob(host, install, env, probe, ["acp"], (job) =>
            dshAccount(job, probe.path, selectedModel),
          );
        } else if (id === "cursor") {
          const state = JSON.parse(await output(["status", "--format", "json"]));
          if (state.status !== "authenticated" || state.isAuthenticated !== true)
            return report("native_login_required");
          if (!modelCount) {
            modelCount = null;
            return report("cursor_account_ready");
          }
        } else if (id === "xiaomi") {
          const who = await output(["auth", "whoami", "--pure"]);
          if (
            /not logged in|login required/i.test(who) ||
            !/(?:logged in as |user id\s*[:：]|signed in as )/i.test(stripVTControlCharacters(who))
          )
            return report("native_login_required");
        }
        if (!info.loggedIn) return report(desktop ? "dsh_login_required" : "native_login_required");
        phase = "models";
        if (!modelCount) return report("no_models");
        const base = agentProbe(id, version, info);
        if (base.status !== "unavailable") return report("protocol_incompatible");
        checkRoot(root);
        const fullAccessAdmission = FullAccessAdmissionSchema.parse({
          rootRef: root.ref,
          installationKind: entry.kind,
          binaryDigest: entry.binaryDigest,
          hostDigest,
          ...(entry.bundleDigest ? { bundleDigest: entry.bundleDigest } : {}),
          ...(companionDigest ? { companionDigest } : {}),
          jobVerified: true,
          nativeAuthVerified: true,
          capabilityVersion: 1,
        });
        const agent = AgentProbeSchema.parse({
          ...base,
          fullAccessAdmission,
          supportedPermissionModes: ["full_access"],
          status: "available",
          reason: null,
        });
        engines.set(id, engine(root, id, entry, host, hostDigest, agent, driver, env));
        phase = "ready";
        return report("native_ready", agent);
      } finally {
        checkRoot(anchor);
        rmSync(dir, { recursive: true, maxRetries: 3 });
      }
    } catch (error) {
      engines.delete(id);
      const code = error instanceof Error ? error.message : "";
      if (code === "login_required") {
        phase = "login";
        return report("native_login_required");
      }
      return report(Object.hasOwn(messages, code) ? (code as Code) : "probe_failed");
    }
  }
  const rows = await Promise.all(enabled.map(inspect));
  const discovery: RuntimeDiscovery = {
    agents: rows.map((x) => x.agent),
    os: { platform: "win32", arch: arch(), release: release() },
    hostname: "local-runtime",
    nodeKind: "local",
    runtimeVersion,
    isolationVerified: false,
  };
  return { discovery, engines, details: rows.map((x) => x.detail) };
}
