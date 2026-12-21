import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";

const helper = new URL("./shutdown-signals.ts", import.meta.url).href;

// Registered after ours, like Composio's telemetry or graphile-worker: clean up, then re-raise.
const program = `
import { stopOnShutdownSignals } from ${JSON.stringify(helper)};
let stopping = false;
const alive = setInterval(() => {}, 1_000);
stopOnShutdownSignals(() => {
  if (stopping) return;
  stopping = true;
  setTimeout(() => {
    console.log("runs handed back");
    clearInterval(alive);
  }, 200);
});
const reraise = () => {
  process.removeListener("SIGTERM", reraise);
  if (process.platform === "win32") process.emit("SIGTERM");
  else process.kill(process.pid, "SIGTERM");
};
process.on("SIGTERM", reraise);
if (process.platform === "win32") process.emit("SIGTERM");
console.log("ready");
`;

describe("shutdown signals", () => {
  it.each([
    ["uncaughtException", 'queueMicrotask(() => { throw Error("fixture-secret") })', 1],
    ["unhandledRejection", 'process.exitCode = 7; void Promise.reject("fixture-secret")', 7],
    ["shutdown", 'process.emit("SIGINT"); process.emit("SIGTERM")', 1],
  ] as const)("redacts %s and preserves a failure exit", (origin, action, status) => {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--no-warnings",
        "-e",
        `import { stopOnShutdownSignals } from ${JSON.stringify(helper)};
        stopOnShutdownSignals(async () => { throw Error("fixture-secret") });
        ${action}`,
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    expect(child.status).toBe(status);
    expect(child.stderr.trim().split("\n")).toHaveLength(1);
    expect(child.stderr).toContain(origin);
    expect(child.stderr).not.toContain("fixture-secret");
  });

  it("leaves a later worker rejection policy in control", () => {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--no-warnings",
        "-e",
        `import { stopOnShutdownSignals } from ${JSON.stringify(helper)};
      stopOnShutdownSignals(() => {});
      process.on("unhandledRejection", () => { process.exitCode = 9; });
      void Promise.reject("fixture-secret");`,
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    expect(child.status).toBe(9);
    expect(child.stderr).toBe("");
  });

  it("keeps the process alive until stop finishes when a library re-raises SIGTERM", async () => {
    const child = spawn(process.execPath, ["--input-type=module", "--no-warnings", "-e", program], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    const ready = new Promise<void>((resolve) => {
      child.stdout.on("data", (chunk: string) => {
        output += chunk;
        if (output.includes("ready")) resolve();
      });
    });
    const closed = once(child, "close");
    try {
      await ready;
      // Windows kills the child directly for SIGTERM. Emit both signals in-process there.
      if (process.platform !== "win32") child.kill("SIGTERM");
      const [code, signal] = await closed;
      expect({ code, signal }).toEqual({ code: 0, signal: null });
      expect(output).toContain("runs handed back");
    } finally {
      child.kill("SIGKILL");
    }
  });
});
