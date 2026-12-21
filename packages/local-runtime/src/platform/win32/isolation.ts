import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import { agentProbe, runtimeVersion } from "../../discovery/probe-agents.js";
import { driverRegistry, drivers } from "../../harness/driver.js";
import { checkRoot, exactFile, readonlyRoot, snapshotReadonly } from "../../workspace/readonly.js";
import { launchJob } from "./job.js";

export type Configuration = {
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
function environment(dir: string, config?: Configuration) {
  if (config?.authFile) {
    readonlyRoot(dirname(config.authFile));
    if (basename(config.authFile) !== "auth.json") throw Error("invalid credential file");
  }
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw Error("invalid system directory");
  return {
    SystemRoot: system,
    WINDIR: system,
    TL_AUTH_SOURCE: config?.authFile,
    TL_INTERNET_CLIENT: config?.internetClient ? "1" : "0",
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
  try {
    const root = readonlyRoot(config.root);
    const id = config.agentId ?? "codex";
    if (!driverRegistry.isAdmitted(id) || (config.authFile && id !== "codex")) return;
    const driver = drivers[id];
    const { host, binary, binaryDigest, hostDigest } = config;
    // The CLI always supplies agentId. Legacy single-file test peers omit it.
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
      if (install) inspect(install.path);
      return snapshotReadonly(
        root,
        file(binary, binaryDigest),
        empty,
        install && { install, sha256 },
      );
    }
    const check = () => {
      checkRoot(root);
      file(host, hostDigest);
      inspect(root.path);
    };
    environment(root.path, config);
    check();
    const probe = snapshotFor(true, config.codeModeHostDigest);
    const job = await launchJob(
      host,
      probe.exe,
      driver.args,
      probe.work,
      environment(probe.state, config),
      { job: probe.job, until: () => Date.now() + 4000 },
    ).catch(() => {
      probe.release();
      throw Error("isolation failed");
    });
    const deadline = Date.now() + 15000;
    const renew = setInterval(() => {
      try {
        if (Date.now() < deadline) job.permit(Math.min(Date.now() + 4000, deadline));
      } catch {
        clearInterval(renew);
      }
    }, 1000);
    const info = await driver.probe(job, probe.work).finally(async () => {
      clearInterval(renew);
      if ((await job.stop(job.processRef, async () => {}, 0)) === "exited") probe.release();
    });
    const exit = await job.exit;
    if (!exit.verified || exit.code !== 0 || !info.loggedIn || !info.models.length) return;
    const version = info.userAgent.match(/\b\d+\.\d+\.\d+\b/)?.[0];
    if (!version) return;
    const admission = { rootRef: root.ref, binaryDigest, hostDigest };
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
    return {
      root,
      agent,
      driver,
      runtimeVersion,
      check,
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
          const task = await launchJob(host, snapshot.exe, driver.args, snapshot.work, env, {
            job: snapshot.job,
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
  } catch {
    return;
  }
}
