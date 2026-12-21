// Preload only in this run's API and Worker. Never print URLs, headers, SQL or model input.
const net = require("node:net");
const tls = require("node:tls");
const dns = require("node:dns");
const cp = require("node:child_process");
const dgram = require("node:dgram");
const { createRequire, syncBuiltinESMExports } = require("node:module");
const { join } = require("node:path");
const { isMainThread } = require("node:worker_threads");
const { rehearsalRuntimeFromProcess } = require("./environment.cjs");
const { processKind, api, stub, pg, privateEndpoint, runtime } = rehearsalRuntimeFromProcess(
  process.env,
);
const root = join(__dirname, "../../../..");
const loop = "127.0.0.1";
const ports = new Set([stub, api, pg]);
function emit(event) {
  if (isMainThread && process.connected) process.send(event);
}
function deny(kind) {
  emit({ blocked: kind });
  throw new Error("Rehearsal denied " + kind);
}
function address(args) {
  const first = Array.isArray(args[0]) ? args[0] : args;
  const opts = typeof first[0] === "object" ? first[0] : { port: first[0], host: first[1] };
  return { host: opts.host, port: Number(opts.port), path: opts.path };
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const { host, port, path } = address(args);
  if (path && new Error().stack.includes("tsx")) {
    emit({ tsxPipe: true });
    throw new Error("isolated tsx");
  }
  if (path || host !== loop || !ports.has(port))
    deny(
      "socket " +
        [
          host === loop,
          ports.has(port),
          !!path,
          typeof args[0],
          Array.isArray(args[0]),
          ...new Error().stack
            .split("\n")
            .slice(2, 6)
            .map((s) => s.match(/[a-zA-Z-]+\.(?:js|mjs|cjs|ts):\d+/)?.[0]),
        ].join("-"),
    );
  if (port === stub) this.once("connect", () => emit({ socket: this.localPort }));
  return connect.apply(this, args);
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const { host, port, path } = address(args);
  if (processKind !== "api" || path || host !== loop || port !== api) deny("listener");
  this.on("request", (req) => {
    if (req.url === "/rpc/threads/send") emit({ receiving: true });
  });
  return listen.apply(this, args);
};
tls.connect = () => deny("tls");
dgram.createSocket = () => deny("udp");
for (const obj of [dns, dns.promises]) {
  for (const key of Object.keys(obj).filter((k) => /^(lookup|resolve|reverse)/.test(k))) {
    const original = obj[key];
    obj[key] = function (host, ...args) {
      if (host !== loop) deny("dns");
      return original.call(this, host, ...args);
    };
  }
}
const spawn = cp.ChildProcess.prototype.spawn;
cp.ChildProcess.prototype.spawn = function (opts) {
  if (!/[\\/]esbuild\.exe$/i.test(opts.file) || !opts.args.some((a) => a.startsWith("--service=")))
    deny("subprocess");
  return spawn.call(this, opts);
};
const guard = (fetch) => async (input, init) => {
  const target = new URL(input instanceof Request ? input.url : input);
  if (
    processKind === "api" &&
    target.origin === "https://api.openai.com" &&
    /^\/v1\/(models|responses|chat\/completions)$/.test(target.pathname)
  ) {
    // The deployment settings contract has a pinned provider URL. Send its key and agent
    // checks through the same HTTP fixture. Production response validation remains intact.
    const req = input instanceof Request ? new Request(input, init) : init;
    const local = new URL(target.pathname, "http://" + loop + ":" + stub);
    emit({ deployment: target.pathname });
    return input instanceof Request
      ? fetch(new Request(local, req), { redirect: "error" })
      : fetch(local, { ...req, redirect: "error" });
  }
  if (
    target.protocol !== "http:" ||
    target.hostname !== loop ||
    ![api, stub].includes(Number(target.port))
  )
    deny("fetch");
  return fetch(input, { ...init, redirect: "error" });
};
globalThis.fetch = guard(globalThis.fetch);
const undici = createRequire(join(root, "packages/adapters/package.json"))("undici");
undici.fetch = guard(undici.fetch);
syncBuiltinESMExports();
if (isMainThread) {
  const { Client } = createRequire(join(root, "packages/db/package.json"))("pg");
  // Count completed empty polls, never record SQL text, parameters, results or transaction IDs.
  const ready = Client.prototype._handleReadyForQuery;
  Client.prototype._handleReadyForQuery = function (msg) {
    const q = this._getActiveQuery(),
      sql = q?.text ?? "";
    if (
      sql.includes("WITH candidate AS") &&
      sql.includes("bot_draft_jobs") &&
      q._result?.rowCount === 0
    )
      emit({ draftPoll: true });
    if (sql.includes("pi_route_plan") && q._result?.rowCount === 1) emit({ plan: true });
    return ready.call(this, msg);
  };
  const original = Client.prototype._handleErrorMessage;
  if (!original) deny("pg-observer");
  Client.prototype._handleErrorMessage = function (error) {
    const relation = error.message?.match(
      /(?:table|schema|function|sequence|view|relation) ([a-z_0-9]+)/i,
    )?.[1];
    if (/^[0-9A-Z]{5}$/.test(error.code))
      emit({
        sql: error.code,
        relation,
        reason: error.message?.match(
          /missing trusted execution|inactive assignment|invalid turn claim|invalid turn scope|turn lock not held|live run lease required|private training required|unverified private skill|invalid route proposal|route collision|row-level security/,
        )?.[0],
        r: error.routine,
        fn: error.where?.match(/function [a-z_0-9.]+/)?.[0],
      });
    return original.call(this, error);
  };
  process.on("message", (msg) => {
    if (msg === "stop") {
      process.emit("SIGTERM", "SIGTERM");
      emit({ draining: true });
      process.channel?.unref();
    }
  });
  emit({
    process: processKind,
    pid: process.pid,
    pi: runtime === "pi",
    private: privateEndpoint,
    observer: true,
  });
}
