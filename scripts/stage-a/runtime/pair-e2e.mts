// Offline Windows integration. Build the standalone client first. Run with
// node --conditions=development --import tsx scripts/stage-a/runtime/pair-e2e.mts
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo, Socket } from "node:net";
import { createServer as reserve } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { setDefaultCACertificates } from "node:tls";
import { mountUserDeviceRoutes } from "../../../apps/api/src/auth/user-devices.js";
import { mountRuntime } from "../../../apps/api/src/torchling/stage-a-gateway/bind.js";
import {
  runtimeHooks,
  runtimeService,
} from "../../../apps/api/src/torchling/stage-a-gateway/runtime.js";
import {
  UserDeviceHub,
  UserDevices,
} from "../../../packages/adapters/src/computers/host/user-device-gateway.js";
import { runtimePolicy } from "../../../packages/contracts/src/stage-a/local-runtime.js";
import { PrismaClient } from "../../../packages/db/src/database/client.js";
import { acquire } from "../../../packages/local-runtime/src/cli/lock.js";
import { enroll } from "../../../packages/local-runtime/src/cli/pair-store.js";
import { clockMatrix } from "./clock-matrix.mjs";

const api = createRequire(resolve("apps/api/package.json")),
  db = createRequire(resolve("packages/db/package.json"));
const { Hono } = api("hono"),
  { getRequestListener } = api("@hono/node-server"),
  { WebSocket: Client } = api("ws");
const { Pool } = db("pg"),
  { PrismaPg } = db("@prisma/adapter-pg");
const system = process.env;
const cli = resolve(system.A5B_CLI ?? "packages/local-runtime/dist/main.mjs");
assert(
  process.platform === "win32" && existsSync(cli) && system.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
);
const dir = mkdtempSync(join(realpathSync(tmpdir()), "pair-e2e-"));
const cert = join(dir, "test.crt"),
  key = join(dir, "test.key"),
  data = join(dir, "pg");
const bin = system.A5B_PG_BIN ?? "D:/Program Files/pg15/bin";
const env = {
  SystemRoot: system.SystemRoot,
  WINDIR: system.SystemRoot,
  ComSpec: system.ComSpec,
  USERNAME: system.USERNAME,
  USERDOMAIN: system.USERDOMAIN,
  PATH: bin + ";" + join(system.SystemRoot ?? "", "System32"),
  APPDATA: dir,
  LOCALAPPDATA: dir,
  USERPROFILE: dir,
  TEMP: dir,
  TMP: dir,
  PGPASSFILE: join(dir, "none"),
};
function pg(tool: string, args: string[]) {
  execFileSync(join(bin, tool + ".exe"), args, {
    env,
    windowsHide: true,
    timeout: 45000,
    stdio: "ignore",
  });
}
const children = new Set<ChildProcess>(),
  observed: string[] = [],
  secrets = new Set<string>();
const controller = new AbortController();
const testBoot = {
  env: {},
  profile: "development",
  provenance: {
    sources: ["development-config", "development-keystore"],
    keyTrustDomain: "development-keys",
  },
  resolved: {
    dataSource: "development:data-source",
    storage: "development:storage",
    queue: "development:queue",
    modelConnector: "development:model",
    keyTrustDomain: "development-keys",
    AGENT_RUNTIME: "pi",
    modelAdapter: "pi",
    modelEndpoint: "development:pi",
    signingMaterial: "development:signer",
    flags: {},
    webFlags: { flags: { VITE_TORCHLING_V3: "1" }, testFlags: [] },
  },
};
const app = new Hono();
const server = createServer();
const connections = new Set<Duplex>();
server.on("connection", (s) => {
  connections.add(s);
  s.once("close", () => connections.delete(s));
});
const portOf = (s: { address(): unknown }) => {
  const port = (s.address() as AddressInfo).port;
  assert(port > 0 && ![53134, 54134, 55434, 56134].includes(port));
  return port;
};
const pools: { end(): Promise<void> }[] = [];
let hub: UserDeviceHub | undefined, prisma: PrismaClient | undefined;
let step = "temporary TLS and PostgreSQL";
function assertClean(value: string | Buffer) {
  for (const secret of secrets) assert(!value.includes(secret), "secret disclosure");
}
async function waitUntil(callback: () => boolean) {
  const end = Date.now() + 75000;
  while (!callback()) {
    assert(Date.now() < end, "timeout");
    await delay(50);
  }
}
function command(
  args: string[],
  input = "",
  trusted = true,
  probe?: { version: string; skew: number; mode: string; engine?: string },
) {
  const binary = probe?.version === "3.0.6" ? resolve(system.A5B_CLOCK_LEGACY!) : cli;
  const init = probe ? ["--require", join(import.meta.dirname, "clock-client.cjs")] : [];
  const p = spawn(process.execPath, [...init, binary, ...args], {
    cwd: dir,
    windowsHide: true,
    env: {
      ...env,
      PATH: dir,
      NODE_EXTRA_CA_CERTS: trusted ? cert : undefined,
      ...(probe
        ? { CLOCK_SKEW: String(probe.skew), CLOCK_CASE: probe.mode, TORCHLING_CODEX: probe.engine }
        : {}),
    },
  });
  children.add(p);
  observed.push(...p.spawnargs);
  let log = "";
  const capture = (chunk: Buffer) => {
    log += chunk.toString();
  };
  p.stdout.on("data", capture);
  p.stderr.on("data", capture);
  p.stdin.on("error", () => p.stdin.destroy());
  p.stdin.end(input);
  const done = once(p, "close").then(([result]) => {
    observed.push(log);
    children.delete(p);
    return result;
  });
  return {
    async end(code: number) {
      await waitUntil(() => !children.has(p));
      const result = await done;
      if (result !== code) {
        const reason = [
          "撤权",
          "远端已撤销",
          "凭据库",
          "版本不兼容",
          "手动撤销",
          "重连",
          "已有进程",
          "未完成",
        ].find((s) => log.includes(s));
        step += " exit=" + String(result) + " " + (reason ?? "unknown");
      }
      assert.equal(result, code);
      assertClean(log);
      return log;
    },
    log: () => log,
    stop: async () => {
      p.kill();
      await done;
      assertClean(log);
    },
  };
}
const base = "/api/v1/torchling/stage-a/runtime/nodes/";
let evidence: unknown;
try {
  execFileSync(
    system.OPENSSL_BIN ?? "C:/Program Files/Git/usr/bin/openssl.exe",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-days",
      "1",
    ],
    { cwd: dir, windowsHide: true, stdio: "ignore", timeout: 20000 },
  );
  setDefaultCACertificates([readFileSync(cert, "utf8")]);
  server.setSecureContext({ key: readFileSync(key), cert: readFileSync(cert) });
  server.on("request", getRequestListener(app.fetch));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "https://127.0.0.1:" + portOf(server);
  const placeholder = reserve().listen(0, "127.0.0.1");
  await once(placeholder, "listening");
  const port = portOf(placeholder);
  placeholder.close();
  await once(placeholder, "close");
  const owner = "test" + randomUUID().replaceAll("-", "");
  pg("initdb", ["-D", data, "-U", owner, "-A", "trust", "--locale=C", "-E", "UTF8"]);
  pg("pg_ctl", [
    "-D",
    data,
    "-l",
    join(dir, "pg.log"),
    "-o",
    "-p " +
      port +
      " -h 127.0.0.1 -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0",
    "-w",
    "start",
  ]);
  const options = (user: string) => ({
    user,
    host: "127.0.0.1",
    port,
    database: "postgres",
    max: 2,
  });
  function pool(user: string) {
    const p = new Pool(options(user));
    pools.push(p);
    return p;
  }
  const admin = pool(owner);
  step = "role and migration fixtures";
  await admin.query(`CREATE ROLE rakazo_app LOGIN NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE tl_runtime_binding LOGIN NOSUPERUSER NOBYPASSRLS;
 CREATE SCHEMA torchling_governance;
 GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app,tl_runtime_binding;
 CREATE TABLE torchling_governance.personal_workspaces(org text,uid text,space text);
 INSERT INTO torchling_governance.personal_workspaces VALUES('o','u','s');
 CREATE TABLE torchling_governance.work_orders(org text,space_id text,id uuid,PRIMARY KEY(org,space_id,id));
 CREATE TABLE torchling_governance.bot_device_binding(org text,space_id text,user_id text,bot_id text,id uuid,device_id text,binding_version bigint,ends_at timestamptz,harness_host_id text,harness_bot_id text,instance_key text,orca_bot_key text,PRIMARY KEY(org,space_id,user_id,bot_id,id));
 CREATE TABLE public.session(id text PRIMARY KEY,"userId" text,"expiresAt" timestamp);
 INSERT INTO public.session VALUES('session','u',timezone('UTC',now())+interval '1 hour');
 CREATE TABLE public.user_device_connections("deviceId" text PRIMARY KEY,"connectionId" text UNIQUE,address text,"connectedAt" timestamp,"heartbeatAt" timestamp);
 CREATE TABLE public.user_devices(id text PRIMARY KEY,"userId" text,name text,platform text,kind text,"tokenHash" text UNIQUE,"sessionId" text,"revokedAt" timestamp,"revokedBy" text);
 GRANT SELECT ON public.session,public.user_devices,torchling_governance.personal_workspaces TO rakazo_app,tl_runtime_binding;
 GRANT UPDATE("revokedAt","revokedBy"),INSERT ON public.user_devices TO tl_runtime_binding;`);
  for (const name of ["01-run", "03-runtime-harness-profiles"])
    await admin.query(
      readFileSync("yansheng/governance/stage-a/50-runtime/" + name + ".sql", "utf8"),
    );
  const business = pool("rakazo_app"),
    nativeDb = pool("tl_runtime_binding");
  prisma = new PrismaClient({ adapter: new PrismaPg(options(owner)) });
  hub = new UserDeviceHub({ prisma, address: origin });
  const native = runtimeService(
    business,
    "o",
    prisma,
    hub,
    controller.signal,
    testBoot as Parameters<typeof runtimeService>[5],
    undefined,
    nativeDb,
    runtimePolicy(["3.9.0"]),
  );
  let lost = false;
  app.use("/api/devices/pair-exchange", async (c: { res: Response }, next: () => Promise<void>) => {
    await next();
    if (c.res.status === 201) {
      const body = (await c.res.clone().json()) as { token: string };
      assert(/^[0-9a-f]{64}$/.test(body.token));
      secrets.add(body.token);
      if (lost) c.res = new Response("{", { status: 201 });
    }
  });
  const forwardSecret = randomUUID();
  mountUserDeviceRoutes(app, {
    prisma,
    hub,
    devices: new UserDevices({
      prisma,
      hub,
      forwardSecret,
      fetch: async () => {
        throw Error("unexpected forwarding");
      },
    }),
    forwardSecret,
    pairingSecret: randomUUID(),
    trustedOrigin: () => false,
    session: async () => null,
    ...runtimeHooks(() => ({ native, nativeDb })),
  });
  mountRuntime(app, {
    origin,
    org: "o",
    pool: business,
    live: { native, nativeDb },
    session: async (req: Request) =>
      req.headers.get("cookie") === "sid=test"
        ? { sessionId: "session", actor: { spaceId: "s", userId: "u" } }
        : null,
  } as unknown as Parameters<typeof mountRuntime>[1]);
  let live: Socket | undefined;
  const ids = new Set<string>();
  let upgrades = 0;
  let limitedAt = 0,
    waitedMs = 0;
  let limitNext = true;
  const accepted = new Set<string>();
  server.on("upgrade", (req, socket, head) => {
    if (req.headers["user-agent"] === "node") {
      if (limitNext) {
        limitNext = false;
        limitedAt = Date.now();
        socket.end(
          "HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nRetry-After: 2\r\nContent-Length: 0\r\n\r\n",
        );
        return;
      }
      if (!waitedMs) waitedMs = Date.now() - limitedAt;
      live = req.socket;
      ids.add(String(req.headers["x-runtime-connection"]));
      upgrades++;
    }
    void native.accept(req, socket, head).catch(() => socket.destroy());
  });
  async function post(path: string, body: object) {
    const result = await fetch(origin + base + path, {
      method: "POST",
      headers: {
        cookie: "sid=test",
        origin,
        "x-rakazo-space-id": "s",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    return result.json() as Promise<{ pairCode: string; command: string; expiresAt: string }>;
  }
  async function issue() {
    const t = await post("pair-token", { nodeKind: "local", label: "Test" });
    assert(
      t.command === "torchling-runtime pair --server " + origin &&
        !!t.pairCode &&
        Date.parse(t.expiresAt) > Date.now(),
    );
    secrets.add(t.pairCode);
    return t.pairCode;
  }
  const count = async () =>
    Number(
      (await admin.query('SELECT count(*) FROM public.user_devices WHERE "revokedAt" IS NULL'))
        .rows[0].count,
    );
  const active = async () =>
    String(
      (await admin.query('SELECT id FROM public.user_devices WHERE "revokedAt" IS NULL')).rows[0]
        .id,
    );
  step = "no vault and save failure";
  const code = await issue();
  const broken = {
    check() {
      throw Error("missing");
    },
    get() {
      return "";
    },
    put() {
      throw Error("write");
    },
    remove() {},
  };
  await assert.rejects(
    enroll(dir, origin, async () => code, false, "Test", broken),
    /凭据库不可用/,
  );
  assert.equal(await count(), 0);
  await assert.rejects(
    enroll(dir, origin, async () => code, false, "Test", { ...broken, check() {} }),
    /新设备已撤销/,
  );
  assert.equal(await count(), 0);
  step = "unknown exchange outcome";
  lost = true;
  await assert.rejects(
    enroll(dir, origin, issue, false, "Test", { ...broken, check() {} }),
    /结果未知/,
  );
  lost = false;
  assert.equal(await count(), 1);
  await post((await active()) + "/revoke", { confirmation: true });
  assert.equal(await count(), 0);
  step = "CLI and DPAPI";
  const pair = ["pair", "--server", origin, "--code-stdin", "--no-start"];
  const first = await issue();
  const refusedArgs = await command([
    "pair",
    "--server",
    origin,
    "--code",
    "invalid-placeholder",
  ]).end(1);
  assert(refusedArgs.includes("--code-stdin") && !refusedArgs.includes("invalid-placeholder"));
  await command(pair, first + "\n").end(0);
  const duplicate = await fetch(origin + "/api/devices/pair-exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: first, name: "Test", platform: "win32" }),
  });
  assert.equal(duplicate.status, 404);
  assert.equal(await count(), 1);
  const id = await active();
  const home = join(dir, "Torchling", "runtime");
  const disk = () => readdirSync(home);
  assert.equal(disk().filter((f) => f.endsWith(".dpapi")).length, 1);
  const cipher = disk().find((f) => f.endsWith(".dpapi"));
  assert(cipher);
  const sidOnly = execFileSync(
    join(env.SystemRoot ?? "", "System32/WindowsPowerShell/v1.0/powershell.exe"),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$acl=Get-Acl -LiteralPath $env:VERIFY_FILE; $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]); ($rules.Count -eq 1 -and $rules[0].IdentityReference -eq [Security.Principal.WindowsIdentity]::GetCurrent().User)",
    ],
    { windowsHide: true, encoding: "utf8", env: { ...env, VERIFY_FILE: join(home, cipher) } },
  ).trim();
  assert.equal(sidOnly, "True");
  step = "untrusted TLS hard stop";
  const tls = await command(["start"], "", false).end(1);
  assert(tls.includes("TLS") && !tls.includes("重连"));
  step = "version gate";
  const wss = origin.replace("https:", "wss:") + "/v1/runtime/connect";
  async function reject(
    version: string,
    protocol = "1",
    extra: Record<string, string> = {},
    suffix = "",
  ) {
    const client = new Client(wss + suffix, {
      ca: readFileSync(cert),
      handshakeTimeout: 5000,
      headers: {
        Authorization: "Bearer synthetic",
        "x-runtime-space": "s",
        "x-runtime-connection": randomUUID(),
        "x-runtime-version": version,
        "x-runtime-protocol": protocol,
        ...extra,
      },
    });
    const [, response] = await once(client, "unexpected-response");
    response.resume();
    return [response.statusCode, response.headers["x-runtime-error"]];
  }
  assert.deepEqual(await reject("3.0.0"), [426, "client_too_old"]);
  assert.deepEqual(await reject("3.9.0"), [426, "client_withdrawn"]);
  assert.deepEqual(await reject("3.0.1-stage-a", "2"), [426, "protocol_incompatible"]);
  for (const h of [
    { Origin: origin },
    { Cookie: "sid=test" },
    { "Sec-WebSocket-Protocol": "test" },
  ] as Record<string, string>[])
    assert.equal((await reject("3.0.1-stage-a", "1", h))[0], 401);
  assert.equal((await reject("3.0.1-stage-a", "1", {}, "?q=test"))[0], 401);
  if (system.A5B_CLOCK_LEGACY) {
    step = "inventory clock matrix";
    limitNext = false;
    const token = Array.from(secrets)
      .filter((v) => /^[0-9a-f]{64}$/.test(v))
      .at(-1);
    assert(token);
    const matrix = await clockMatrix({
      native,
      command,
      dir,
      id,
      token,
      wss,
      cert,
      waitUntil,
      pgVersion: (await admin.query("SHOW server_version")).rows[0].server_version,
      snapshot: async () =>
        (
          await admin.query(
            "SELECT last_capabilities_at, capabilities_digest, runtime_version FROM torchling_governance.a_runtime_nodes WHERE device_id=$1",
            [id],
          )
        ).rows[0],
      drop: () => live?.destroy(),
      connections: () => upgrades,
    });
    console.log(JSON.stringify({ matrix }));
    limitNext = true;
    waitedMs = 0;
    upgrades = 0;
    ids.clear();
  }
  step = "101 inventory";
  const client = command(["start"]);
  await waitUntil(() => client.log().includes("已连接并完成对账"));
  assert(native.find(id)?.gateway.readyForDispatch());
  assert(waitedMs >= 2000 && client.log().includes("服务限流"));
  accepted.add(native.find(id)!.peer.connectionId);
  for (const file of disk()) assertClean(readFileSync(join(home, file)));
  const status = JSON.parse(await command(["status"], "").end(0));
  assert(status.devices[0].deviceId === id && status.devices[0].lastState === "已对账");
  assert((await command(["start"]).end(1)).includes("同一设备"));
  step = "forced loss";
  const before = Date.now();
  live?.destroy();
  await waitUntil(() => client.log().split("已连接并完成对账").length === 3);
  const reconnectMs = Date.now() - before;
  assert(native.find(id)?.gateway.readyForDispatch());
  accepted.add(native.find(id)!.peer.connectionId);
  assert.equal(accepted.size, 2);
  assert.equal(ids.size, 2);
  assert.equal(upgrades, 2);
  assert.equal(await count(), 1);
  step = "remote revocation";
  await post(id + "/revoke", { confirmation: true });
  assert((await client.end(1)).includes("撤权"));
  assert(!native.find(id));
  assert.equal(await count(), 0);
  step = "401 hard stop";
  const refused = await command(["start"]).end(1);
  assert(refused.includes("撤权") && !refused.includes("重连"));
  step = "logout and re-pair";
  assert((await command(["logout"]).end(0)).includes("手动撤销"));
  await command(pair, (await issue()) + "\n").end(0);
  const replacement = await issue();
  assert((await command(pair, replacement + "\n").end(1)).includes("--replace"));
  await command([...pair, "--replace"], replacement + "\n").end(0);
  assert.equal(await count(), 1);
  step = "online start after replacement";
  const local = command(["start"]);
  await waitUntil(() => local.log().includes("已连接并完成对账"));
  const finalDevice = await active();
  const finalPeer = native.find(finalDevice);
  assert(finalPeer);
  assert(finalPeer.gateway.readyForDispatch());
  accepted.add(finalPeer.peer.connectionId);
  step = "online logout";
  assert((await command(["logout"]).end(0)).includes("远端已撤销"));
  step = "remote kick on self-revocation";
  assert((await local.end(1)).includes("撤权"));
  assert(!native.find(finalDevice));
  assert.equal(await count(), 0);
  step = "cleanup after logout";
  assert(!disk().some((f) => /\.(profile|dpapi|state)$/.test(f)));
  for (const f of disk()) if (f.endsWith(".lock")) acquire(join(home, f))();
  step = "redaction";
  for (const s of observed) assertClean(s);
  for (const f of disk()) assertClean(readFileSync(join(home, f)));
  assertClean(readFileSync(join(dir, "pg.log")));
  evidence = {
    tls: true,
    wss101: accepted.size,
    uniqueConnections: accepted.size,
    reconnectSessionConnections: 2,
    onlineLogout: true,
    waitedMs,
    reconnectMs,
    admissionRejected: 3,
    accessRejected: 4,
    vault: "DPAPI CurrentUser",
    acl: sidOnly,
    compensatingRevocation: true,
    unknownExchangeManuallyRevoked: true,
    activeDevices: await count(),
    markers: secrets.size,
    secretLeaks: 0,
  };
} catch (error) {
  const code = error instanceof Error && "code" in error ? String(error.code) : "unspecified";
  const source =
    error instanceof Error
      ? error.stack?.match(/(?:pair-e2e|clock-matrix)\.m[jt]s:(\d+)/)?.[1]
      : undefined;
  console.error("Integration failed at " + step + " (" + code + ") line " + (source ?? "unknown"));
  process.exitCode = 1;
} finally {
  controller.abort();
  for (const p of children) {
    const done = once(p, "close");
    p.kill();
    await done;
  }
  for (const s of connections) s.destroy();
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  await hub?.close();
  await prisma?.$disconnect();
  await Promise.all(pools.map((p) => p.end()));
  if (existsSync(join(data, "postmaster.pid")))
    pg("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  assert(
    !existsSync(join(data, "postmaster.pid")) && realpathSync(dir) === dir && children.size === 0,
  );
  rmSync(dir, { recursive: true, maxRetries: 3 });
  assert(!existsSync(dir));
}
if (evidence) console.log(JSON.stringify({ ...evidence, cleaned: true }));
