import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { input, payload, verifyPackage } from "./verify-package.mjs";

const { dir, trust } = input();
const manifest = verifyPackage(dir, trust);
const installed = mkdtempSync(join(tmpdir(), "torchling H0 "));
try {
  for (const name of [...payload, "manifest.json"])
    copyFileSync(join(dir, name), join(installed, name));
  verifyPackage(installed, trust);
  const { SystemRoot } = process.env;
  if (!SystemRoot) throw Error("Windows system directory required");
  const env = {
    SystemRoot,
    USERPROFILE: installed,
    TEMP: installed,
    TMP: installed,
    PATH: join(installed, "private-path-marker"),
    NODE_PATH: "private-module-marker",
    NODE_OPTIONS: "--import=private-module-marker",
    TORCHLINK_HOST_ASSERTION_SECRET: "private-secret-marker",
  };
  const run = (command) => {
    const result = spawnSync(
      join(env.SystemRoot, "System32/cmd.exe"),
      ["/d", "/c", "torchling-runtime.cmd", command],
      {
        cwd: installed,
        env,
        windowsHide: true,
        encoding: "utf8",
        timeout: 15000,
      },
    );
    assert.equal(result.status, 0, "Launcher failed");
    assert.equal(result.stderr.length, 0, "Unexpected diagnostics");
    assert.ok(
      !result.stdout.includes(installed) && !/private-|[\\/]/.test(result.stdout),
      "Unexpected path or secret",
    );
    return JSON.parse(result.stdout);
  };
  const version = run("version");
  assert.deepEqual(version, {
    runtimeVersion: manifest.runtimeVersion,
    protocolVersion: manifest.protocolVersion,
    node: manifest.nodeVersion,
  });
  const doctor = run("doctor");
  assert.deepEqual(doctor, {
    ...version,
    os: { platform: manifest.platform, arch: manifest.arch, release: doctor.os.release },
    path: { entries: 1, absolute: 1 },
    agents: ["codex", "claude_code", "gemini_cli", "cursor", "dsh", "xiaomi"].map((agentId) => ({
      agentId,
      status: "not_installed",
      reasonCode: "entry_missing",
      reason: "未找到本机安装入口",
    })),
  });
  assert.match(doctor.os.release, /^[\d.]+$/);
  verifyPackage(installed, trust);
  console.log(JSON.stringify({ version, doctor }));
} finally {
  rmSync(installed, { recursive: true, force: true, maxRetries: 3 });
}
