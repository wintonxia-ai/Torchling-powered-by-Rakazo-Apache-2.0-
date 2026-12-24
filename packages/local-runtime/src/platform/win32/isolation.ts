import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import type { Installation } from "../../discovery/installation.js";
import { bundle, launchSpec } from "../../discovery/installation.js";
import { agentProbe, runtimeVersion } from "../../discovery/probe-agents.js";
import { driverRegistry, drivers } from "../../harness/driver.js";
import { headless } from "../../harness/dsh.js";
import type { WriteAuthorityV1 } from "../../harness/inspection.js";
import { checkRoot, exactFile, readonlyRoot, snapshotReadonly } from "../../workspace/readonly.js";
import { createWriteWorktree } from "../../workspace/write-worktree.js";
import { launchJob } from "./job.js";
import { loopbackProxy } from "./loopback-proxy.js";
import { launchWriteIsolation } from "./write-isolation.js";

export type Configuration = {
  signal?: AbortSignal;
  installation?: Installation;
  version?: string;
  failure?: (code: string, modelCount?: number, phase?: "models" | "protocol") => void;
  root: string;
  host: string;
  binary: string;
  binaryDigest: string;
  hostDigest: string;
  codeModeHostDigest?: string;
  agentId?: AgentProbe["agentId"];
  authFile?: string;
  internetClient?: boolean;
};
// Only the independently matched Windows x64 build needs this path.
// A different interpreter, unknown update or failure never downgrades by retry.
function bunCompatibility(config: Configuration) {
  return (
    config.agentId === "xiaomi" &&
    config.version === "0.1.18" &&
    config.installation?.kind === "native" &&
    config.binaryDigest === "53cc4d10271c20def6084a3cbddf8628ec70ad5e65609a70aa816389385f9362"
  );
}
function environment(dir: string, config?: Configuration): NodeJS.ProcessEnv {
  if (config?.authFile) {
    readonlyRoot(dirname(config.authFile));
    if (basename(config.authFile) !== "auth.json") throw Error("invalid credential file");
  }
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw Error("invalid system directory");
  const extra: NodeJS.ProcessEnv = {};
  if (config && bunCompatibility(config)) {
    extra.MIMOCODE_DISABLE_LSP_DOWNLOAD = "1";
    extra.MIMOCODE_DISABLE_MODELS_FETCH = "1";
    extra.MIMOCODE_DISABLE_AUTOUPDATE = "1";
    if (!config.internetClient || !config.installation?.pinned) {
      extra.HTTP_PROXY = extra.HTTPS_PROXY = "http://localhost:1";
    }
  }
  const entry = config?.installation;
  if (entry) {
    Object.assign(extra, launchSpec(entry).env);
    if (entry.kind === "cursor-node") extra.PATH = dirname(dir);
    if (entry.kind === "dsh-electron") extra.DSH_HOME = join(dir, ".dsh");
    if (entry.pinned && config?.internetClient) {
      const variable =
        config.agentId === "xiaomi"
          ? "MIMO_API_KEY"
          : config.agentId === "cursor"
            ? "CURSOR_API_KEY"
            : entry.kind === "dsh-electron"
              ? "DEEPSEEK_API_KEY"
              : undefined;
      if (variable && process.env["TORCHLING_" + variable])
        extra[variable] = process.env["TORCHLING_" + variable];
    }
  }
  return {
    ...extra,
    SystemRoot: system,
    WINDIR: system,
    TL_AUTH_SOURCE: config?.authFile,
    TL_INTERNET_CLIENT: config?.internetClient && !extra.HTTPS_PROXY ? "1" : "0",
    APPDATA: dir,
    LOCALAPPDATA: dir,
    USERPROFILE: dir,
    HOME: dir,
    CODEX_HOME: dir,
    TMP: dir,
    TEMP: dir,
  };
}
function file(path: string, hash: string) {
  const bytes = exactFile(path, 512 * 1024 * 1024);
  if (createHash("sha256").update(bytes).digest("hex") !== hash)
    throw Error("unapproved executable");
  return bytes;
}
export async function verifyIsolation(config: Configuration) {
  if (process.platform !== "win32" || process.arch !== "x64") return;
  let stage = "root_rejected";
  let count: number | undefined;
  try {
    const root = readonlyRoot(config.root);
    const id = config.agentId ?? "codex";
    if (!driverRegistry.isAdmitted(id) || (config.authFile && id !== "codex")) return;
    const entry = config.installation;
    const restricted = bunCompatibility(config);
    const driver =
      entry?.kind === "dsh-electron"
        ? headless(config.version ?? "", !!environment(root.path, config).DEEPSEEK_API_KEY)
        : drivers[id];
    const { host, binary, binaryDigest, hostDigest } = config;
    // The CLI always supplies agentId. Legacy single-file test peers omit it.
    stage = "companion_missing";
    const install =
      id === "codex" &&
      (config.agentId !== undefined ||
        basename(binary).toLowerCase() === "codex.exe" ||
        config.codeModeHostDigest !== undefined)
        ? readonlyRoot(dirname(binary))
        : undefined;
    function inspect(path: string) {
      execFileSync(host, ["inspect"], {
        input: `${path}\n`,
        encoding: "utf8",
        timeout: 8000,
        windowsHide: true,
        env: environment(root.path),
        stdio: ["pipe", "ignore", "ignore"],
      });
    }
    function snapshotFor(empty: boolean, sha256?: string) {
      // Inspect also rejects Windows reparse tags that lstat may not classify as links.
      stage = "companion_missing";
      if (install) inspect(install.path);
      stage = "binary_digest_mismatch";
      const engine = file(binary, binaryDigest);
      stage = "companion_missing";
      const privateStage = restricted
        ? {
            base: parse(process.env.SystemRoot ?? "").root,
            reserve(job: string) {
              execFileSync(host, ["reserve", job], {
                timeout: 8000,
                windowsHide: true,
                env: environment(root.path),
                stdio: "ignore",
              });
            },
          }
        : undefined;
      const result = snapshotReadonly(
        root,
        engine,
        empty,
        install && { install, sha256 },
        privateStage,
      );
      try {
        stage = "binary_digest_mismatch";
        if (entry) {
          if (entry.binary !== binary || entry.binaryDigest !== binaryDigest)
            throw Error("binary_digest_mismatch");
          bundle(entry, result.folder);
        }
        file(result.exe, binaryDigest);
        const prefix = entry ? launchSpec(entry, result.folder).prefix : [];
        // The sealed snapshot contains no links. Avoid Node traversing inaccessible volume ancestors.
        if (prefix.length) prefix.unshift("--preserve-symlinks", "--preserve-symlinks-main");
        // Windows lowbox pipes can block Node's child_process.spawn before
        // initialize (Cursor queries the system code page). Keep native addons
        // under the OS token, but deny subprocesses in Node itself as well.
        if (entry?.kind === "cursor-node")
          prefix.unshift(
            "--permission",
            "--allow-fs-read=" + result.folder,
            "--allow-fs-write=" + result.state,
            "--allow-addons",
          );
        return {
          ...result,
          args: [...prefix, ...(empty ? (driver.probeArgs ?? driver.args) : driver.args)],
        };
      } catch (error) {
        result.release();
        throw error;
      }
    }
    const check = () => {
      checkRoot(root);
      stage = "host_digest_mismatch";
      readonlyRoot(dirname(host));
      file(host, hostDigest);
      stage = "root_rejected";
      inspect(root.path);
    };
    environment(root.path, config);
    check();
    const probe = snapshotFor(true, config.codeModeHostDigest);
    stage = "job_failed";
    const job = await launchJob(
      host,
      probe.exe,
      probe.args,
      probe.work,
      environment(probe.state, config),
      { job: probe.job, restricted, signal: config.signal, until: () => Date.now() + 4000 },
    ).catch(() => {
      probe.release();
      throw Error("isolation failed");
    });
    const deadline = Date.now() + (driver.protocols.includes("acp-v1") ? 36000 : 15000);
    const renew = setInterval(() => {
      try {
        if (Date.now() < deadline) job.permit(Math.min(Date.now() + 4000, deadline));
      } catch {
        clearInterval(renew);
      }
    }, 1000);
    stage = "probe_failed";
    let stoppedAfterInventory = false;
    const wire =
      id === "cursor"
        ? {
            ...job,
            async terminate() {
              await job.terminate();
              stoppedAfterInventory = true;
            },
          }
        : job;
    const info = await driver.probe(wire, probe.work).finally(async () => {
      clearInterval(renew);
      if ((await job.stop(job.processRef, async () => {}, 0)) !== "exited")
        throw Error("job_failed");
      probe.release();
    });
    const exit = await job.exit;
    if (exit.verified && exit.code === 124 && Date.now() >= deadline) throw Error("probe_timeout");
    if (!exit.verified || (exit.code !== 0 && !(stoppedAfterInventory && exit.code === 124)))
      throw Error("job_failed");
    if (info.loggedIn || info.models.length) count = info.models.length;
    if (!info.loggedIn) throw Error("sandbox_login_required");
    if (!info.models.length) throw Error("sandbox_no_models");
    if (!driver.protocols.includes(info.protocolVersion)) throw Error("protocol_incompatible");
    const version = config.version ?? info.userAgent.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0];
    if (!version) throw Error("version_invalid");
    const admission = {
      rootRef: root.ref,
      binaryDigest,
      hostDigest,
      ...(entry?.bundleDigest ? { bundleDigest: entry.bundleDigest } : {}),
    };
    const agent = {
      ...agentProbe(id, version, info, {
        job: true,
        readOnly: true,
        worktree: true,
        fileApproval: false,
        commandApproval: false,
      }),
      admission,
    };
    const canWrite =
      id === "codex" && !!entry?.pinned && entry.kind === "native" && runtimeVersion === "3.0.9";
    return {
      root,
      agent,
      canWrite,
      verifier: Object.freeze({ path: host, sha256: hostDigest }),
      driver,
      runtimeVersion,
      isolationLevel: restricted ? "restricted_job_low" : "appcontainer",
      check,
      async launchWrite(options: {
        runId: string;
        baseCommit: string;
        expiresAt: number;
        service: WriteAuthorityV1;
        until(): number;
        signal: AbortSignal;
        revoke(): void;
      }) {
        const { runId, baseCommit, expiresAt, service, until, signal, revoke } = options;
        if (!canWrite || service.version !== 1) throw Error("write_engine_unavailable");
        check();
        const tree = createWriteWorktree(
          root,
          baseCommit,
          service.git,
          undefined,
          service.trustedRules,
        );
        try {
          service.recover(runId, { recoveryId: tree.recoveryId, cleanupId: tree.cleanupId });
        } catch (error) {
          tree.release(tree.cleanupId);
          throw error;
        }
        const proxy = await loopbackProxy({ runId, origins: service.origins, expiresAt }, revoke);
        try {
          const isolation = await launchWriteIsolation({
            tree,
            source: root,
            host: { path: host, sha256: hostDigest },
            engine: { path: binary, sha256: binaryDigest },
            args: driver.args,
            proxy,
            until,
            signal,
            revoke,
          });
          return {
            task: isolation.task,
            isolation,
            snapshot: {
              ...tree,
              release() {
                proxy.close();
              },
            },
          };
        } catch (error) {
          proxy.close();
          throw error;
        }
      },
      async launch(until: () => number, treeFixture = false) {
        checkRoot(root);
        file(host, hostDigest);
        await new Promise<void>((resolve, reject) => {
          const test = execFile(
            host,
            ["inspect"],
            { windowsHide: true, timeout: 10000, env: environment(root.path) },
            (error) => (error ? reject(Error("root check failed")) : resolve()),
          );
          test.stdin?.on("error", () => reject(Error("inspection closed")));
          test.stdin?.end(`${root.path}\n`);
        });
        checkRoot(root);
        // Bind every launch to the companion admitted with this engine, even without a user pin.
        const snapshot = snapshotFor(false, probe.companionDigest);
        try {
          const env = environment(snapshot.state, config);
          if (id === "codex") {
            writeFileSync(
              join(snapshot.state, "config.toml"),
              "[features]\nshell_tool = false\nunified_exec = false\n",
              { flag: "wx" },
            );
          }
          if (until() <= Date.now()) throw Error("expired permit");
          const task = await launchJob(host, snapshot.exe, snapshot.args, snapshot.work, env, {
            job: snapshot.job,
            restricted,
            until,
            treeFixture,
          });
          return { task, snapshot };
        } catch (error) {
          snapshot.release();
          throw error;
        }
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const failure =
      message === "cursor_inventory_missing"
        ? "models_unavailable"
        : message === "login_required"
          ? "sandbox_login_required"
          : /deadline|timeout/i.test(message)
            ? "probe_timeout"
            : [
                  "protocol_incompatible",
                  "models_unavailable",
                  "sandbox_login_required",
                  "sandbox_no_models",
                  "job_failed",
                  "version_invalid",
                ].includes(message)
              ? message
              : message === "ACP disconnected"
                ? "sandbox_start_failed"
                : stage;
    config.failure?.(
      failure,
      count,
      message === "models_timeout"
        ? "models"
        : stage === "probe_failed" && (failure === "probe_timeout" || failure === "probe_failed")
          ? "protocol"
          : undefined,
    );
    return;
  }
}
