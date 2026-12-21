// The preload runs before app initialization, including in tsx helper threads.
// Only validated, non-sensitive process settings may leave this boundary.
const { win32 } = require("node:path");

function windowsEnvironment(source) {
  const root = source.SystemRoot;
  if (
    typeof root !== "string" ||
    !/^[a-z]:[\\/]/i.test(root) ||
    root.includes("\0") ||
    win32.normalize(root) !== root
  )
    throw new Error("Invalid local Windows system directory");
  return { SystemRoot: root };
}

function rehearsalRuntimeFromProcess(source) {
  const processKind = source.WAVE_PROCESS;
  const api = Number(source.API_PORT);
  const stub = Number(source.WAVE_STUB_PORT);
  const pg = Number(source.WAVE_PG_PORT);
  const ports = [stub, api, pg];
  const privateEndpoint = source.MCP_ALLOW_PRIVATE_ENDPOINT ?? "unset";
  if (
    !["api", "worker", "access"].includes(processKind) ||
    source.NODE_ENV !== "test" ||
    source.AGENT_RUNTIME !== "pi" ||
    !["unset", "true", "false"].includes(privateEndpoint) ||
    new Set(ports).size !== 3 ||
    ports.some(
      (p) => !Number.isInteger(p) || p < 1024 || p > 65535 || p === 54134 || p === 53134,
    ) ||
    [api, stub].some((p) => p < 44000 || p > 48998)
  ) {
    throw new Error("Invalid isolated runtime");
  }
  const db = URL.parse(source.DATABASE_URL);
  if (
    !db ||
    !["postgres:", "postgresql:"].includes(db.protocol) ||
    !/^\/torchling_wave1_c_[a-f0-9]{20}$/.test(db.pathname) ||
    db.username !== "rakazo_app" ||
    db.hostname !== "127.0.0.1" ||
    Number(db.port) !== pg ||
    db.search ||
    db.hash ||
    source.DATABASE_MIGRATION_URL !== undefined
  )
    throw new Error("Invalid isolated database");
  return Object.freeze({
    processKind,
    api,
    stub,
    pg,
    privateEndpoint,
    runtime: source.AGENT_RUNTIME,
  });
}

module.exports = { windowsEnvironment, rehearsalRuntimeFromProcess };
