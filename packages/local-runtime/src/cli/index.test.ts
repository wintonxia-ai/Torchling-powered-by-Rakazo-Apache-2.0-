import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverCodexProtocol, StageAVersionSchema } from "@rakazo/contracts/stage-a";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import runtime from "../../package.json" with { type: "json" };
import { main } from "./index.js";

beforeEach(() => {
  vi.stubEnv("APPDATA", undefined);
  vi.stubEnv("LOCALAPPDATA", undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it("uses the package version for CLI output and the standalone initialize call", async () => {
  const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  await main(["version"]);
  const report = JSON.parse(String(output.mock.calls[0]?.[0]));
  expect(report).toEqual({
    runtimeVersion: runtime.version,
    node: process.versions.node,
    protocolVersion: StageAVersionSchema.value,
  });
  const rpc = vi.fn(async () => ({}));
  await discoverCodexProtocol(rpc, () => {}, report.runtimeVersion);
  expect(rpc).toHaveBeenCalledWith("initialize", {
    clientInfo: { name: "torchling", version: runtime.version },
  });
});
it.each([["doctor"], ["doctor", "--json"]])(
  "keeps doctor output private and diagnostic (%s %s)",
  async (...args) => {
    const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    vi.stubEnv("PATH", "private-marker");
    vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", "private-marker");
    await main(args);
    expect(output).toHaveBeenCalledTimes(1);
    const raw = String(output.mock.calls[0]?.[0]);
    expect(raw).not.toContain("private-marker");
    expect(JSON.parse(raw)).toEqual({
      runtimeVersion: runtime.version,
      protocolVersion: StageAVersionSchema.value,
      node: process.versions.node,
      os: { platform: process.platform, arch: process.arch, release: expect.any(String) },
      path: { entries: 1, absolute: 0 },
      agents: ["codex", "claude_code", "gemini_cli", "cursor", "dsh", "xiaomi"].map((agentId) => ({
        agentId,
        status: "not_installed",
        version: null,
        modelCount: null,
        phase: "entry",
        reasonCode: "entry_missing",
        reason: expect.any(String),
      })),
    });
  },
);
it.runIf(process.platform === "win32")(
  "reports an installed agent without echoing its shim output or location",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "runtime shim "));
    try {
      writeFileSync(join(dir, "dsh.cmd"), "@echo dsh 1.2.3 private-marker\r\n");
      vi.stubEnv("PATH", dir);
      const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      await main(["doctor"]);
      const raw = String(output.mock.calls[0]?.[0]);
      expect(raw).not.toContain("private-marker");
      expect(raw).not.toContain("runtime shim");
      expect(JSON.parse(raw).agents).toContainEqual({
        agentId: "dsh",
        status: "probe_failed",
        version: null,
        modelCount: null,
        phase: "entry",
        reasonCode: "shim_only",
        reason: expect.any(String),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
it.each(["doctor", "version"])("rejects unrelated %s options", async (command) => {
  await expect(main([command, "--code", "private-marker"])).rejects.toThrow("invalid options");
});
