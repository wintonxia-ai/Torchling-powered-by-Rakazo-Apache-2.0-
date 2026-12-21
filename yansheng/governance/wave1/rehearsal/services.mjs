import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { accessFixture } from "./access-fixture.mjs";
import { check, here, local, org, pgPort, root } from "./clone.mjs";
import { windowsEnvironment } from "./environment.cjs";
import { host, listen, modelServer } from "./model.mjs";

const require = createRequire(import.meta.url);
const [user, member] = require(resolve(root, "../.fixture.json"));
export async function until(test, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await test();
    if (value) return value;
    await sleep(100);
  }
  check(false, label);
}
export async function services(ctx, run) {
  const { url, db, report, state } = ctx;
  const tmpRoot = "D:/Codex/Temp/Torchling-3.0/Wave1-C";
  await mkdir(tmpRoot, { recursive: true });
  const tmp = await mkdtemp(join(tmpRoot, "pi-"));
  const stub = modelServer(state, report);
  const stubPort = await listen(stub);
  const reserve = createServer();
  const apiPort = await listen(reserve);
  await new Promise((done) => reserve.close(done));
  const origin = "http://" + host + ":" + apiPort;
  ctx.baseUrl = "http://" + host + ":" + stubPort + "/v1";
  report.ports = { api: apiPort, stub: stubPort };
  const processes = [];
  report.processes = processes;
  const children = new Map();
  const ports = new Map();
  const env = {
    ...windowsEnvironment(process.env),
    Path: process.env.PATH,
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    HOME: tmp,
    USERPROFILE: tmp,
    APPDATA: tmp,
    LOCALAPPDATA: tmp,
    XDG_CACHE_HOME: tmp,
    WAVE_STUB_PORT: String(stubPort),
    WAVE_PG_PORT: String(pgPort),
    RAKAZO_ENV_FILE: "none",
    TSX_DISABLE_CACHE: "1",
    RAKAZO_LIVE_MODEL_CATALOG: "off",
    RAKAZO_OPENAI_COMPAT_ALLOW_PUBLIC: "0",
    MCP_ALLOW_PRIVATE_ENDPOINT: "true",
    NODE_ENV: "test",
    DATABASE_URL: url,
    AGENT_RUNTIME: "pi",
    API_HOST: host,
    API_PORT: String(apiPort),
    API_URL: origin,
    WEB_ORIGIN: origin,
    BETTER_AUTH_URL: origin,
    AUTH_BREACHED_PASSWORD_CHECK_ENABLED: "false",
    SIGNUPS_ENABLED: "false",
    RAKAZO_ADMIN_EMAILS: user.email,
    USER_DEVICES_ENABLED: "false",
    TORCHLING_ISOLATED_DRAFTS: "1",
    TORCHLING_COMPANY_WORKSPACE_ORG: org,
    DATA_DIR: join(tmp, "data"),
    ENCRYPTION_KEY: local.ENCRYPTION_KEY,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  };
  check(
    user.email.endsWith("@example.invalid") && user.role === "admin",
    "synthetic administrator",
  );
  const start = async (kind, setting = "true") => {
    const home = join(tmp, kind + "-" + processes.length);
    await mkdir(home);
    const childEnv = {
      ...env,
      TEMP: home,
      TMP: home,
      TMPDIR: home,
      WAVE_PROCESS: kind,
      MCP_ALLOW_PRIVATE_ENDPOINT: setting,
    };
    if (setting === "unset") delete childEnv.MCP_ALLOW_PRIVATE_ENDPOINT;
    const proc = { kind, sql: [], blocks: [], modelSockets: 0, checks: [], ready: false };
    processes.push(proc);
    const child = spawn(
      process.execPath,
      [
        "--permission",
        "--allow-fs-read=*",
        "--allow-fs-write=" + tmp,
        "--allow-worker",
        "--allow-child-process",
        "--allow-addons",
        "--require",
        join(here, "offline.cjs"),
        "--import",
        "tsx",
        kind === "access" ? join(here, "access.mjs") : "apps/" + kind + "/src/index.ts",
      ],
      { cwd: root, env: childEnv, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true },
    );
    const exit = new Promise((done) =>
      child.once("exit", (code, signal) => {
        proc.exit = { code, signal };
        done();
      }),
    );
    children.set(child, { proc, exit });
    child.on("message", (m) => {
      if (m.accessChecks) report.accessChecks = m.accessChecks;
      if (m.accessFailure) report.accessFailure = m.accessFailure;
      if (m.tsxPipe) proc.tsxLocalIpcRefused = true;
      if (m.draftPoll) proc.draftPolls = (proc.draftPolls ?? 0) + 1;
      if (m.plan) proc.planCalls = (proc.planCalls ?? 0) + 1;
      if (m.socket) {
        proc.modelSockets++;
        ports.set(m.socket, proc);
      }
      if (m.process) {
        check(m.pid === child.pid && m.process === kind, "child identity");
        Object.assign(proc, m);
      }
      if (m.deployment) proc.checks.push(m.deployment);
      if (m.sql) proc.sql.push(m);
      if (m.blocked) proc.blocks.push(m.blocked);
      if (m.receiving) proc.receiving = true;
      if (m.draining) proc.draining = true;
    });
    const observe = (buffer) => {
      const text = buffer.toString();
      if (/worker ready|api listening/.test(text)) proc.ready = true;
      if (/42501|permission denied for (table|schema|function|view|sequence)/i.test(text))
        proc.denied = true;
      if (/worker retry|gateway retry|startup failed|reconciliation failed/i.test(text))
        proc.retry = true;
    };
    child.stderr.on("data", observe);
    child.stdout.on("data", observe);
    if (kind === "access") {
      await until(() => proc.exit, "authorization checks", 60000);
      children.delete(child);
      proc.ready = proc.exit.code === 0 && !!report.accessChecks;
      check(
        proc.ready && proc.observer && !proc.blocks.length && !proc.sql.length,
        "authorization checks",
      );
      return;
    }
    await until(
      async () => {
        check(!proc.exit && !proc.blocks.length, kind + " boot");
        if (!proc.observer || !proc.pi) return false;
        const {
          rows: [row],
        } = await db.query(
          `select count(*)::int n,bool_and(usename='rakazo_app' and client_addr='127.0.0.1') as app from pg_stat_activity where datname=current_database() and application_name=$1`,
          ["rakazo-" + kind],
        );
        if (!row.n || !row.app) return false;
        proc.appConnections = row.n;
        if (kind === "worker") {
          try {
            const data = JSON.parse(
              await readFile(join(home, "rakazo-worker-health.json"), "utf8"),
            );
            proc.ready = !!data.heartbeat && !data.jobsDownSince;
          } catch (e) {
            if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
          }
        }
        if (kind === "api" && !proc.ready)
          try {
            proc.ready = (
              await fetch(origin + "/health", {
                redirect: "error",
                signal: AbortSignal.timeout(2000),
              })
            ).ok;
          } catch (e) {
            if (e.cause?.code !== "ECONNREFUSED") throw e;
          }
        return proc.ready;
      },
      kind + " ready",
      60000,
    );
    return child;
  };
  async function stop(child) {
    const info = children.get(child);
    if (!info) return;
    const { proc, exit } = info;
    if (!proc.draining && child.connected) child.send("stop");
    if (!proc.exit) {
      const ac = new AbortController();
      await Promise.race([
        exit,
        sleep(8000, undefined, { signal: ac.signal }).then(() => child.kill()),
      ]);
      ac.abort();
      await exit;
    }
    children.delete(child);
  }
  let api, worker, cookie, space;
  async function http(path, body, opts = {}) {
    const rpc = path.startsWith("/rpc/");
    const data = body === undefined ? undefined : JSON.stringify(rpc ? { json: body } : body);
    const label = path.split("?")[0].replace(/company-bots\/[^/]+/, "company-bots/:bot");
    const headers = {
      origin,
      ...(cookie ? { cookie } : {}),
      ...(space ? { "x-rakazo-space-id": space } : {}),
      ...(data ? { "content-type": "application/json" } : {}),
    };
    let res;
    if (opts.handoff) {
      // Signal the actual API drain while it has accepted an ordinary request. The API
      // commits the send, hands off the run, and closes normally. No writes to run state.
      const { proc } = children.get(api);
      proc.receiving = false;
      const buf = Buffer.from(data);
      const req = request(origin + path, {
        headers: { ...headers, "content-length": buf.length, connection: "close" },
        agent: false,
        method: "POST",
        signal: AbortSignal.timeout(20000),
      });
      const response = new Promise((resolve, reject) => {
        req.on("response", (r) => {
          let raw = "";
          r.setEncoding("utf8");
          r.on("data", (x) => {
            raw += x;
          });
          r.on("end", () => resolve(new Response(raw, { status: r.statusCode })));
        });
        req.on("error", reject);
      });
      req.write(buf.subarray(0, -1));
      await until(() => proc.receiving, "send request", 3000);
      api.send("stop");
      await until(() => proc.draining, "api drain", 3000);
      req.end(buf.subarray(-1));
      res = await response;
    } else
      res = await fetch(origin + path, {
        headers,
        method: data ? "POST" : "GET",
        body: data,
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
    const raw = await res.text();
    const hit = {
      stage: state.phase,
      method: data ? "POST" : "GET",
      path: label,
      query: [...new URL(path, origin).searchParams.keys()],
      action: body?.action ?? body?.json?.action,
      status: res.status,
    };
    report.http.push(hit);
    if (/42501|permission denied for /i.test(raw)) hit.denied = true;
    const value = raw.startsWith("{") ? JSON.parse(raw) : null;
    if (res.status !== (opts.status ?? 200)) {
      const code = value?.json?.code;
      if (/^[A-Z_]{2,40}$/.test(code)) hit.code = code;
      hit.reason = raw.match(
        /(?:invalid input|unauthorized|access denied|private model endpoints|please sign in|not found|invalid email|review ai data|forbidden|internal server error|model not found|选择模型|当前账号|请先登录|无权|模型连接|授权|不可用|未配置|草稿|版本|组织|岗位|来源无效|参数无效)/i,
      )?.[0];
      check(false, "http " + label + " " + res.status);
    }
    if (path.includes("sign-in"))
      cookie = res.headers
        .getSetCookie()
        .map((x) => x.split(";")[0])
        .join("; ");
    if (opts.handoff) {
      await stop(api);
      api = undefined;
    }
    return rpc ? value?.json : value;
  }
  ctx.http = http;
  ctx.rpc = (name, body = {}, opts) => http("/rpc/" + name.replaceAll(".", "/"), body, opts);
  ctx.asMember = async (fn) => {
    const prior = cookie,
      previous = space;
    try {
      cookie = undefined;
      space = undefined;
      check(
        member.email.endsWith("@example.invalid") && member.role === "member",
        "member fixture",
      );
      await http("/api/auth/sign-in/email", { email: member.email, password: member.password });
      check(cookie && (await http("/api/auth/get-session")).user.id === member.id, "member login");
      const home = await ctx.one(
        "select space from torchling_governance.personal_workspaces where org=$1 and uid=$2",
        [org, member.id],
      );
      space = home.space;
      await fn({ uid: member.id, space });
    } finally {
      space = previous;
      cookie = prior;
    }
  };
  ctx.uid = user.id;
  ctx.startApi = async () => {
    api ??= await start("api");
  };
  ctx.startWorker = async (setting) => {
    check(!worker, "single worker");
    worker = await start("worker", setting);
    ctx.worker = children.get(worker).proc;
  };
  ctx.stopWorker = async () => {
    await stop(worker);
    worker = undefined;
  };
  try {
    const ownership = () =>
      ctx.one(
        `select
 (select count(*)::int from bots b join torchling_governance.personal_workspaces h on h.main_bot=b.id
 join computers c on c.id=b."computerId" and c."spaceId"=b."spaceId" and c."userId"=b."userId"
 where h.uid=$1 and b."userId"=h.uid and h.space=b."spaceId") ready,
 (select md5(string_agg(coalesce(b."computerId",'-'),',' order by b.id)) from bots b where not exists(select from torchling_governance.personal_workspaces h where h.main_bot=b.id and h.uid=$1)) others,
 (select b."computerId" from bots b join torchling_governance.personal_workspaces h on h.main_bot=b.id where h.uid=$1) computer`,
        [user.id],
      );
    const before = await ownership();
    await ctx.startApi();
    await http("/api/auth/sign-in/email", { email: user.email, password: user.password });
    check(cookie && (await http("/api/auth/get-session")).user.id === user.id, "login");
    const {
      rows: [home],
    } = await db.query(
      "select space,main_bot from torchling_governance.personal_workspaces where org=$1 and uid=$2",
      [org, user.id],
    );
    check(home?.space && home.main_bot, "private workspace");
    ctx.useSpace = (id) => {
      space = ctx.space = id;
    };
    ctx.space = space = ctx.home = home.space;
    ctx.leader = home.main_bot;
    await ctx.rpc("threads.head", { botId: ctx.leader });
    const first = await ownership();
    await ctx.rpc("threads.head", { botId: ctx.leader });
    const second = await ownership();
    report.home = {
      before: before.ready,
      repaired: first.ready,
      stable: first.computer === second.computer,
      othersUnchanged: second.others === before.others,
    };
    check(
      first.ready === 1 && report.home.stable && report.home.othersUnchanged,
      "private computer",
    );
    await run(ctx);
    if (["all", "access", "dispatch", "integrated"].includes(report.mode)) {
      for (const child of children.keys()) await stop(child);
      await accessFixture(ctx);
      await start("access", "unset");
    }
  } finally {
    for (const child of children.keys()) await stop(child);
    stub.closeAllConnections();
    await new Promise((done) => stub.close(done));
    for (const hit of report.httpStub) {
      const proc = ports.get(hit.from);
      if (proc) {
        hit.caller = proc.kind;
        hit.pid = proc.pid;
      }
      delete hit.from;
    }
    report.processesStopped = processes.every((p) => p.exit?.code === 0);
    report.denied42501 =
      processes.filter((p) => p.denied).length +
      processes.flatMap((p) => p.sql).filter((x) => x.sql === "42501").length +
      report.http.filter((h) => h.denied).length;
    report.blocked = processes.flatMap((p) => p.blocks);
  }
}
