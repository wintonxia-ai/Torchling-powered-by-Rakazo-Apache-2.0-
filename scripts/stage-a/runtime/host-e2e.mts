import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { createServer as reserve } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { setDefaultCACertificates } from "node:tls";
import { transact } from "../../../apps/api/src/torchling/stage-a-composition/status.js";
import { runtimeService } from "../../../apps/api/src/torchling/stage-a-gateway/runtime.js";
import {
  hashUserDeviceToken,
  UserDeviceHub,
} from "../../../packages/adapters/src/computers/host/user-device-gateway.js";
import { runtimePolicy } from "../../../packages/contracts/src/stage-a/local-runtime.js";
import { PrismaClient } from "../../../packages/db/src/database/client.js";
import { persistEvent } from "../../../packages/db/src/stage-a/runtime/receipts.js";
import { readonlyHost } from "../../../packages/local-runtime/src/bootstrap/host.js";
import { boot } from "../../../packages/local-runtime/src/bootstrap/index.js";
import { runtimeVersion } from "../../../packages/local-runtime/src/discovery/probe-agents.js";
import { verifyIsolation } from "../../../packages/local-runtime/src/platform/win32/isolation.js";
import {
  command,
  event,
  identity,
  live,
} from "../../../packages/local-runtime/src/queue/fixtures.js";
import { Queue } from "../../../packages/local-runtime/src/queue/store.js";
import { digest, dispatchDigest } from "../../../packages/local-runtime/src/transport/protocol.js";
import { inside } from "../../../packages/local-runtime/src/workspace/attempt.js";
import {
  readonlyRoot,
  snapshotReadonly,
} from "../../../packages/local-runtime/src/workspace/readonly.js";

const db = createRequire(resolve("packages/db/package.json"));
const { Pool } = db("pg"),
  { PrismaPg } = db("@prisma/adapter-pg");
const system = process.env;
assert(
  process.platform === "win32" &&
    process.arch === "x64" &&
    system.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
);
const dir = mkdtempSync(join(realpathSync(tmpdir()), "host-e2e-"));
const fixture = String.raw`using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
class Fixture{
 static void Start(string mode){
 var info=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,mode);
 info.UseShellExecute=false;info.RedirectStandardOutput=true;
 var child=Process.Start(info);if(child.StandardOutput.ReadLine()!="ready")Environment.Exit(49);
 }
 static void Main(string[] args){
 if(args[0]=="child"||args[0]=="grandchild"){
 if(args[0]=="child")Start("grandchild");
 Console.WriteLine("ready");Thread.Sleep(45000);return;
 }
 bool complete=false;
 string line;int denied=0;
 while((line=Console.ReadLine())!=null){
 string response="{}";
 if(line.Contains("\"initialized\""))continue;
 if(line.Contains("\"initialize\""))response="{\"userAgent\":\"codex/1.2.3\"}";
 else if(line.Contains("\"account/read\""))response="{\"account\":{}}";
 else if(line.Contains("\"model/list\""))response="{\"data\":[{\"id\":\"mock\",\"supportedReasoningEfforts\":[\"high\"],\"defaultReasoningEffort\":\"high\"}]}";
 else if(line.Contains("\"thread/start\"")){
 if(!line.Contains("\"sandbox\":\"read-only\"")||!line.Contains("\"features.shell_tool\":false")||!line.Contains("\"features.unified_exec\":false")||Environment.GetEnvironmentVariable("TL_TEST_SECRET")!=null)Environment.Exit(41);
 if(File.ReadAllText("read.txt")!="ok")Environment.Exit(42);
 try{File.WriteAllText("evil","bad");Environment.Exit(43);}catch(UnauthorizedAccessException){}
 response="{\"model\":\"mock\",\"thread\":{\"id\":\"session\"}}";
 }
 else if(line.Contains("\"turn/start\"")){
 complete=line.Contains("complete-fixture");
 if(complete){
 try{Start("child");Environment.Exit(44);}catch(System.ComponentModel.Win32Exception){}
 }else Start("child");
 Console.WriteLine("{\"id\":5,\"result\":{\"turn\":{\"id\":\"turn\"}}}");
 Console.WriteLine("{\"method\":\"item/fileChange/requestApproval\",\"id\":91,\"params\":{\"threadId\":\"session\",\"turnId\":\"turn\",\"itemId\":\"write\"}}");
 Console.WriteLine("{\"method\":\"item/commandExecution/requestApproval\",\"id\":92,\"params\":{\"threadId\":\"session\",\"turnId\":\"turn\",\"itemId\":\"cmd\"}}");
 continue;
 }
 else if(line.Contains("\"decline\"")){
 if(++denied==2&&complete)Console.WriteLine("{\"method\":\"turn/completed\",\"params\":{\"threadId\":\"session\",\"turn\":{\"id\":\"turn\",\"status\":\"completed\"}}}");
 continue;
 }
 else Environment.Exit(45);
 int index=line.IndexOf("\"id\":")+5;
 Console.WriteLine("{\"id\":"+line[index]+",\"result\":"+response+"}");
 }
 }
}`;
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
const secrets = new Set<string>();
let runtime: ReturnType<typeof boot> | undefined;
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
  const end = Date.now() + 30000;
  while (!callback()) {
    assert(Date.now() < end, "timeout");
    await delay(50);
  }
}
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
  assert.match(
    execFileSync(join(bin, "initdb.exe"), ["--version"], {
      encoding: "utf8",
      env,
      windowsHide: true,
    }),
    /15\./,
  );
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
 SET search_path= torchling_governance;
 CREATE TABLE personal_workspaces(org text,uid text,space text);
 INSERT INTO personal_workspaces VALUES('o','u','s');
 CREATE TABLE ai_organizations(org text,owner_id text,space_id text,name text);
 INSERT INTO ai_organizations VALUES('o','u','team','org');
 CREATE TABLE work_orders(org text,space_id text,id uuid,lead_bot_id text,state text,showcase_archived_at timestamptz,PRIMARY KEY(org,space_id,id));
 CREATE TABLE bot_device_binding(org text,space_id text,user_id text,bot_id text,id uuid,device_id text,binding_version bigint,ends_at timestamptz,harness_host_id text,harness_bot_id text,instance_key text,orca_bot_key text,proof_ref text,starts_at timestamptz DEFAULT now(),PRIMARY KEY(org,space_id,user_id,bot_id,id));
 CREATE TABLE public.member("organizationId" text,"userId" text, role text);
 INSERT INTO public.member VALUES('o','u','owner');
 CREATE TABLE public."user"(id text,"deactivatedAt" timestamp);
 INSERT INTO public."user" VALUES('u',NULL);
 CREATE TABLE public.spaces(id text,"organizationId" text,"pausedAt" timestamp,"deletingAt" timestamp);
 INSERT INTO public.spaces VALUES('s','o'),('team','o');
 CREATE TABLE public.space_members("organizationId" text,"spaceId" text,"userId" text);
 INSERT INTO public.space_members VALUES('o','s','u'),('o','team','u');
 GRANT SELECT ON public.member,public."user",public.spaces,public.space_members TO rakazo_app;
 CREATE TABLE public.session(id text PRIMARY KEY,"userId" text,"expiresAt" timestamp);
 INSERT INTO public.session VALUES('session','u',timezone('UTC',now())+interval '1 hour');
 CREATE TABLE public.user_device_connections("deviceId" text PRIMARY KEY,"connectionId" text UNIQUE,address text,"connectedAt" timestamp,"heartbeatAt" timestamp);
 CREATE TABLE public.user_devices(id text PRIMARY KEY,"userId" text,name text,platform text,kind text,"tokenHash" text UNIQUE,"sessionId" text,"revokedAt" timestamp,"revokedBy" text,"createdAt" timestamp default now());
 CREATE TABLE public.bots(id text primary key,"userId" text,"spaceId" text,"parentBotId" text,"spawnKey" text,"archivedAt" timestamp,name text,description text,color text,"avatarSet" text);
 INSERT INTO public.bots(id,"userId","spaceId") VALUES('bs','u','s'),('bteam','u','team');
 CREATE TABLE representative_posts(bot text);
 CREATE TABLE public_bot_resource_spaces(bot text);
 CREATE TABLE principals(bot_id text,platform text,kind text,status text);
 GRANT SELECT ON public.session,public.user_devices,personal_workspaces,ai_organizations TO rakazo_app,tl_runtime_binding;
 GRANT SELECT ON work_orders,bot_device_binding,public.bots,representative_posts,public_bot_resource_spaces,principals TO tl_runtime_binding;
 GRANT UPDATE(ends_at) ON bot_device_binding TO tl_runtime_binding;
 GRANT UPDATE("revokedAt","revokedBy"),INSERT ON public.user_devices TO tl_runtime_binding;`);
  for (const name of ["01-run", "02-events", "03-runtime-harness-profiles"])
    await admin.query(
      readFileSync("yansheng/governance/stage-a/50-runtime/" + name + ".sql", "utf8"),
    );
  const business = pool("rakazo_app"),
    nativeDb = pool("tl_runtime_binding");
  const token = randomBytes(32).toString("hex"),
    deviceId = randomUUID();
  await admin.query(
    `INSERT INTO public.user_devices(id,"userId",name,platform,kind,"tokenHash","sessionId") VALUES($1,'u','test','win32','computer',$2,'session')`,
    [deviceId, hashUserDeviceToken(token)],
  );
  await admin.query(
    "INSERT INTO torchling_governance.a_runtime_nodes(org,space_id,user_id,device_id,node_kind,os_platform) VALUES('o','s','u',$1,'local','win32')",
    [deviceId],
  );
  prisma = new PrismaClient({ adapter: new PrismaPg(options(owner)) });
  hub = new UserDeviceHub({ prisma, address: origin });
  step = "native sandbox";
  const host = join(dir, "JobHost.exe"),
    binary = join(dir, "mock.exe"),
    root = join(dir, "root-" + randomUUID());
  mkdirSync(root);
  writeFileSync(join(root, "read.txt"), "ok");
  const markers = [
    token,
    root,
    "stdout-" + randomUUID(),
    "env-" + randomUUID(),
    "command-" + randomUUID(),
    "cookie-" + randomUUID(),
    "private-" + randomUUID(),
    "bearer-" + randomUUID(),
    "code-" + randomUUID(),
    "path-" + randomUUID(),
  ];
  for (const marker of markers) secrets.add(marker);
  process.env.TL_TEST_SECRET = markers[3];
  writeFileSync(
    join(dir, "mock.cs"),
    fixture.replace(
      "string line;",
      'Console.WriteLine("{\\"method\\":\\"noise\\",\\"params\\":{\\"text\\":\\"' +
        markers[2] +
        '\\"}}");string line;',
    ),
  );
  const csc = join(
    system.SystemRoot ?? "",
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  for (const [source, out] of [
    [resolve("packages/local-runtime/src/platform/win32/JobHost.cs"), host],
    [join(dir, "mock.cs"), binary],
  ])
    execFileSync(csc, ["/nologo", "/platform:x64", "/out:" + out, source], {
      cwd: dir,
      windowsHide: true,
      timeout: 20000,
    });
  const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
  const pins = {
    binaryDigest: hash(binary),
    hostDigest: hash(host),
    rootRef: readonlyRoot(root).ref,
  };
  const config = { root, host, binary, ...pins };
  assert.equal(await verifyIsolation({ ...config, hostDigest: "0".repeat(64) }), undefined);
  assert.throws(() => inside(root, dir));
  assert.throws(() => inside(root, "..\\outside"));
  const link = join(root, "link");
  symlinkSync(dir, link, "junction");
  try {
    assert.throws(() => snapshotReadonly(readonlyRoot(root), Buffer.from("")));
    assert.equal(await verifyIsolation(config), undefined);
  } finally {
    unlinkSync(link);
  }
  linkSync(join(root, "read.txt"), link);
  try {
    assert.throws(() => snapshotReadonly(readonlyRoot(root), Buffer.from("")));
  } finally {
    unlinkSync(link);
  }
  const sandbox = await verifyIsolation(config);
  assert(sandbox, "probe failed");
  const native = runtimeService(
    business,
    "o",
    prisma,
    hub,
    controller.signal,
    testBoot as Parameters<typeof runtimeService>[5],
    undefined,
    nativeDb,
    runtimePolicy(),
    { enabled: true, hosts: [{ ...pins, deviceId, version: runtimeVersion }] },
  );
  const ops = native.operations;
  assert(ops);
  server.on(
    "upgrade",
    (req, socket, head) => void native.accept(req, socket, head).catch(() => socket.destroy()),
  );
  const profile = {
    deviceId,
    agentId: "codex" as const,
    modelId: "mock",
    reasoningEffort: "high" as const,
    permissionMode: "read_only" as const,
  };
  const bindings = new Map<string, string>();
  for (const space of ["s", "team"]) {
    const binding = randomUUID();
    bindings.set(space, binding);
    await admin.query(
      `INSERT INTO torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id,device_id,binding_version,proof_ref)
 SELECT 'o',$1,'u',$2,$3,id,1,'user_devices/'||id||'/'||extract(epoch FROM "createdAt")::text FROM public.user_devices WHERE id=$4`,
      [space, "b" + space, binding, deviceId],
    );
    await admin.query(
      `INSERT INTO torchling_governance.a_bot_harness_profiles(binding_id,org,space_id,user_id,bot_id,binding_version,device_id,agent_id,model_id,reasoning_effort,permission_mode,profile_digest)
 VALUES($1,'o',$2,'u',$3,1,$4,'codex','mock','high','read_only',$5)`,
      [binding, space, "b" + space, deviceId, digest(profile)],
    );
  }
  const connectionId = randomUUID(),
    sqlite = join(dir, "queue.sqlite");
  let partition = false,
    dispatches = 0;
  const metrics = new Map<string, Record<string, number>>();
  const events: string[] = [];
  const observe = (run: string, code: string, value: number) => {
    const measure = metrics.get(run) ?? {};
    measure[code] = performance.now();
    measure[code + "Count"] = (measure[code + "Count"] ?? 0) + 1;
    measure[code + "Value"] = value;
    metrics.set(run, measure);
  };
  const normal = readonlyHost(sandbox, observe);
  const tree = readonlyHost(sandbox, observe, true);
  const ports = { ...normal };
  step = "WSS admission";
  runtime = boot(
    sqlite,
    origin.replace("https", "wss"),
    { deviceId, connectionId, installationId: deviceId },
    ports,
    (url, id) => {
      const socket = new WebSocket(url, {
        headers: {
          Authorization: "Bearer " + token,
          "x-runtime-version": runtimeVersion,
          "x-runtime-protocol": "1",
          "x-runtime-space": "s",
          "x-runtime-connection": id,
        },
      });
      socket.addEventListener("message", (e) => {
        const frame = JSON.parse(e.data);
        if (frame.kind === "dispatch") dispatches++;
        if (partition) e.stopImmediatePropagation();
      });
      const send = socket.send.bind(socket);
      socket.send = (raw) => {
        const frame = JSON.parse(String(raw));
        if (frame.kind === "event" || frame.kind === "accepted") events.push(String(raw));
        if (!partition) send(raw);
      };
      return socket;
    },
  );
  await waitUntil(() => !!runtime?.online() && native.admitted(deviceId));
  const livePeer = native.find(deviceId);
  assert(livePeer);
  assert.equal(ops.admitted(deviceId, undefined, "0".repeat(64)), false);
  const discoveryOnly = runtimeService(
    business,
    "o",
    prisma,
    hub,
    controller.signal,
    testBoot as Parameters<typeof runtimeService>[5],
    undefined,
    nativeDb,
  );
  assert(!discoveryOnly.operations && !discoveryOnly.admitted(deviceId));
  const newWork = async (spaceId = "s", complete = false, ttl = 90000) => {
    const botId = "b" + spaceId;
    const scope = {
      orgId: "o",
      spaceId,
      userId: "u",
      botId,
      channel: "native" as const,
      threadId: "fixture",
    };
    const workId = randomUUID(),
      bindingId = bindings.get(spaceId);
    assert(bindingId);
    await admin.query("INSERT INTO torchling_governance.work_orders VALUES('o',$1,$2,$3,'open')", [
      spaceId,
      workId,
      botId,
    ]);
    const expiresAt = new Date(Date.now() + ttl).toISOString();
    const grant = {
      orgId: "o",
      spaceId,
      userId: "u",
      botId,
      rootRef: pins.rootRef,
      runtimeVersion,
      expiresAt,
      mode: "read_only" as const,
    };
    const who = {
      orgId: "o",
      spaceId,
      userId: "u",
      botId,
      workspace: pins.rootRef,
      engine: "codex",
      version: runtimeVersion,
      accountRef: "u",
      deviceId,
      installationId: deviceId,
      bindingId,
      bindingRevision: "1",
    };
    const lease = {
      bindingId,
      bindingRevision: "1",
      accountRef: "u",
      deviceId,
      installationId: deviceId,
      scopeDigest: digest(who),
      fence: String(Date.now()),
      expiresAt,
    };
    const stepData = structuredClone(command().step);
    Object.assign(stepData.layers[7][0], {
      body: complete ? "complete-fixture" : markers.slice(4).join(" "),
    });
    const dispatch = command({
      profile,
      grant,
      workId,
      runId: randomUUID(),
      commandId: randomUUID(),
      operationId: randomUUID(),
      dispatchId: randomUUID(),
      deviceId,
      connectionId,
      lease,
      step: stepData,
    });
    assert.equal(dispatchDigest(dispatch), dispatch.digest);
    return { scope, dispatch };
  };
  const row = async (run: string) =>
    (
      await admin.query(
        "SELECT state,lock_released_at,turn_ref,receipt_cursor FROM torchling_governance.a_local_run WHERE run_id=$1",
        [run],
      )
    ).rows[0];
  async function released(run: string) {
    const deadline = Date.now() + 9000;
    for (;;) {
      const r = await row(run);
      if (r?.lock_released_at) {
        assert.equal(r.receipt_cursor, "2");
        return r;
      }
      if (Date.now() > deadline)
        throw Error("release timeout " + r?.turn_ref + " " + r?.receipt_cursor);
      await delay(10);
    }
  }
  step = "rollback";
  const failed = await newWork();
  await assert.rejects(
    ops.register(failed, async () => {
      throw Error("abort");
    }),
    /abort/,
  );
  assert.equal(await row(failed.dispatch.runId), undefined);
  assert.equal(dispatches, 0);
  step = "committed recovery";
  const retry = await newWork("s", true);
  await ops.register(retry);
  assert.equal(dispatches, 0);
  assert.equal(await ops.delivery.committed(retry), true);
  assert.equal(await ops.delivery.committed(retry), false);
  step = "read only completion";
  const first = retry.dispatch.runId;
  assert(retry.dispatch.grant);
  assert.equal((await released(first)).state, "completed");
  assert.equal(dispatches, 1);
  assert.equal(metrics.get(first)?.deniedCount, 2);
  assert(!existsSync(join(root, "evil")));
  step = "expired / revoked";
  const stale = await newWork("s", false, 3200);
  await ops.register(stale);
  await delay(3300);
  await assert.rejects(ops.delivery.committed(stale));
  const removed = await newWork();
  await ops.register(removed);
  await admin.query("DELETE FROM public.space_members WHERE \"spaceId\"='s'");
  await assert.rejects(ops.delivery.committed(removed));
  await admin.query("INSERT INTO public.space_members VALUES('o','s','u')");
  const revoked = await newWork();
  await ops.register(revoked);
  await admin.query(
    "UPDATE torchling_governance.bot_device_binding SET ends_at=now() WHERE space_id='s'",
  );
  await assert.rejects(ops.delivery.committed(revoked));
  assert.equal(dispatches, 1);
  Object.assign(ports, tree);
  const samples: {
    scenario: string;
    freezeMs: number;
    exitMs: number;
    releasedMs: number;
    peak: number;
  }[] = [];
  for (const scenario of ["disable", "revoke", "partition"]) {
    for (let i = 0; i < (scenario === "partition" ? 1 : 30); i++) {
      step = scenario + " " + i;
      const work = await newWork("team");
      const id = work.dispatch.runId;
      await ops.execute(work);
      await waitUntil(() => metrics.get(id)?.deniedCount === 2 || !!metrics.get(id)?.exit);
      await delay(40);
      const m = metrics.get(id);
      assert(m?.permit && m.started && !m.frozen && m.deniedCount === 2);
      assert.equal((await row(id)).lock_released_at, null);
      if (scenario === "partition") partition = true;
      else if (scenario === "disable")
        await admin.query("UPDATE torchling_governance.a_runtime_nodes SET enabled=false");
      const from = partition
        ? m.permit
        : scenario === "revoke"
          ? await ops.revoke(work.scope, id)
          : performance.now();
      if (scenario === "disable") native.disable(deviceId);
      if (partition) {
        await waitUntil(() => !!m.released);
        const pending = await row(id);
        assert.equal(pending.lock_released_at, null);
        assert.equal(pending.receipt_cursor, "1");
        partition = false;
        await native
          .find(deviceId)
          ?.gateway.deliver({ kind: "gap", v: 1, deviceId, connectionId, runId: id, fromSeq: "2" });
      }
      const r = await released(id);
      const end = performance.now();
      assert.equal(r.state, "stopped");
      assert(m.exitValue >= 3 && m.released >= m.exit && m.exit >= m.frozen && m.frozen >= from);
      samples.push({
        scenario,
        freezeMs: m.frozen - from,
        exitMs: m.exit - from,
        releasedMs: end - from,
        peak: m.exitValue,
      });
      partition = false;
      if (scenario === "disable")
        await admin.query("UPDATE torchling_governance.a_runtime_nodes SET enabled=true");
    }
  }
  const timings = ["disable", "revoke", "partition"].map((scenario) => {
    const rows = samples.filter((s) => s.scenario === scenario);
    const values = rows.map((v) => v.freezeMs).sort((a, b) => a - b);
    const p95 = values[Math.ceil(rows.length * 0.95) - 1],
      worst = Math.max(...rows.map((v) => v.exitMs));
    assert(p95 <= (scenario === "partition" ? 5000 : 2000) && worst <= 5000);
    return {
      scenario,
      n: rows.length,
      freezeP95Ms: p95,
      worstExitMs: worst,
      worstReleaseMs: Math.max(...rows.map((v) => v.releasedMs)),
    };
  });
  step = "reconciliation";
  const gap = await newWork("team");
  await ops.register(gap);
  const { runId, commandId, operationId } = gap.dispatch;
  const persist = (n: number, bad = false) =>
    persistEvent(
      (fn) => transact(business, gap.scope, fn),
      async () => ({ org: "o", spaceId: "team", userId: "u", commandId, operationId }),
      { ...event(n), runId, eventId: runId + String(n), code: bad ? "different" : "reference" },
    );
  const order = [];
  for (const n of [1, 3, 2, 3]) {
    const result = await persist(n);
    assert(!result.conflict);
    order.push(result.throughSeq);
  }
  assert.deepEqual(order, ["1", "1", "3", "3"]);
  assert((await persist(2, true)).conflict);
  assert.equal((await row(runId)).state, "frozen");
  const restart = join(dir, "recovery.sqlite");
  const q = new Queue(restart);
  q.accept(command(), live, identity);
  assert(q.claim("r"));
  q.append(event(1));
  q.append(event(2));
  q.finish("r", true);
  q.close();
  const recovered = spawnSync(
    process.execPath,
    [
      "--conditions=development",
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
 import assert from "node:assert/strict";
 import {Queue} from "./packages/local-runtime/src/queue/store.ts";
 import {command,live,identity} from "./packages/local-runtime/src/queue/fixtures.ts";
 const q=new Queue(process.argv[1]);
 const header={runId:"r",deviceId:"dev",connectionId:"next",v:1};
 assert(q.accept({...command(),connectionId:"next"},live,identity).replay);
 assert(!q.claim("r"));
 q.replay({...header,kind:"ack",throughSeq:"1"});
 assert.deepEqual(q.replay({...header,kind:"gap",fromSeq:"2"}).map(x=>x.seq),["2"]);
 assert.throws(()=>q.control({...header,kind:"renew",lease:live},live,identity));
 q.close();`,
      restart,
    ],
    { timeout: 60000, windowsHide: true },
  );
  assert.equal(recovered.status, 0);
  step = "disclosure";
  const dbEvidence = await admin.query("SELECT * FROM torchling_governance.a_local_event");
  const scans = [
    ...events,
    JSON.stringify((await admin.query("SELECT * FROM torchling_governance.a_local_run")).rows),
    JSON.stringify(dbEvidence.rows),
    JSON.stringify(samples),
    readFileSync(join(dir, "pg.log")),
  ];
  for (const name of readdirSync(dir))
    if (name.includes("sqlite")) scans.push(readFileSync(join(dir, name)));
  assert(scans.length > events.length + 4);
  assert(readdirSync(dir).includes("queue.sqlite-wal"));
  for (const part of scans) {
    assertClean(part);
    if (Buffer.isBuffer(part))
      for (const marker of markers) assert(!part.includes(Buffer.from(marker, "utf16le")));
  }
  evidence = {
    pg15: true,
    unadmittedDenied: true,
    membershipBlocked: true,
    partitionReceiptReplayed: true,
    tls: true,
    wss: true,
    dispatch: { rollback: 0, recovered: 1, expired: 0, duplicate: 0, revoked: 0 },
    unauthorizedWrites: 0,
    unauthorizedCommands: 0,
    pathEscapes: 0,
    markers: secrets.size,
    scans: scans.length,
    leaks: 0,
    receipts: dbEvidence.rowCount,
    restart: true,
    conflictFrozen: true,
    order,
    timings,
    samples,
  };
} catch (error) {
  console.error(
    "host-e2e",
    step,
    error instanceof Error ? error.name : "unknown",
    error instanceof Error ? error.stack?.match(/host-e2e\.mts:(\d+)/)?.[1] : "",
  );
  process.exitCode = 1;
} finally {
  await runtime?.disconnect();
  runtime?.queue.close();
  controller.abort();
  for (const s of connections) s.destroy();
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  await hub?.close();
  await prisma?.$disconnect();
  await Promise.all(pools.map((p) => p.end()));
  if (existsSync(join(data, "postmaster.pid")))
    pg("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  assert(!existsSync(join(data, "postmaster.pid")) && realpathSync(dir) === dir);
  rmSync(dir, { recursive: true, maxRetries: 3 });
  assert(!existsSync(dir));
}
if (evidence) console.log(JSON.stringify({ ...evidence, cleaned: true }));
