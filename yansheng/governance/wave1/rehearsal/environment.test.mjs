import assert from "node:assert/strict";
import test from "node:test";
import { rehearsalRuntimeFromProcess, windowsEnvironment } from "./environment.cjs";

function input() {
  const db = new URL("postgresql://127.0.0.1");
  db.username = "rakazo_app";
  db.port = "15432";
  db.pathname = "/torchling_wave1_c_0123456789abcdefabcd";
  return {
    NODE_ENV: "test",
    AGENT_RUNTIME: "pi",
    WAVE_PROCESS: "worker",
    API_PORT: "44101",
    WAVE_STUB_PORT: "44102",
    WAVE_PG_PORT: db.port,
    DATABASE_URL: db.href,
  };
}
test("process settings distinguish omitted, disabled and enabled private endpoints", () => {
  for (const value of [undefined, "false", "true"]) {
    const settings = rehearsalRuntimeFromProcess({ ...input(), MCP_ALLOW_PRIVATE_ENDPOINT: value });
    assert.equal(settings.privateEndpoint, value ?? "unset");
    assert.ok(Object.isFrozen(settings));
    assert.deepEqual(Object.keys(settings).sort(), [
      "api",
      "pg",
      "privateEndpoint",
      "processKind",
      "runtime",
      "stub",
    ]);
  }
});
test("rejects unmanaged processes, port collisions, untrusted flags and migration access", () => {
  for (const bad of [
    { NODE_ENV: "production" },
    { AGENT_RUNTIME: "scripted" },
    { WAVE_PROCESS: "other" },
    { WAVE_STUB_PORT: "44101" },
    { API_PORT: "49000" },
    { WAVE_PG_PORT: "15433" },
    { MCP_ALLOW_PRIVATE_ENDPOINT: "yes" },
    { DATABASE_MIGRATION_URL: "" },
    { DATABASE_URL: "invalid" },
  ])
    assert.throws(() => rehearsalRuntimeFromProcess({ ...input(), ...bad }), /Invalid isolated/);
});
test("only a canonical local system directory is carried into Windows subprocesses", () => {
  const SystemRoot = "D:\\test-system";
  assert.deepEqual(windowsEnvironment({ SystemRoot, unrelated: "drop" }), { SystemRoot });
  for (const root of ["", "relative", "D:\\test\\..\\other", "\\\\host\\path"])
    assert.throws(() => windowsEnvironment({ SystemRoot: root }), /Invalid local/);
});
