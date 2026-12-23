import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { createServer as createPipe } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { mountRuntime } from "../../../apps/api/src/torchling/stage-a-gateway/bind.js";
import { installChat, localChat } from "../../../apps/api/src/torchling/stage-a-gateway/chat.js";
import { Gateway } from "../../../apps/api/src/torchling/stage-a-gateway/gateway.js";
import { ReadonlyOperations } from "../../../apps/api/src/torchling/stage-a-gateway/operations.js";
import {
  parseFullAccessHosts,
  runtimePolicy,
} from "../../../packages/contracts/src/stage-a/index.js";
import { fullAccessHost } from "../../../packages/local-runtime/src/bootstrap/host.js";
import { boot } from "../../../packages/local-runtime/src/bootstrap/index.js";
import { resolveInstallation } from "../../../packages/local-runtime/src/discovery/installation.js";
import { scanNative } from "../../../packages/local-runtime/src/platform/win32/full-access.js";
import { launchJob } from "../../../packages/local-runtime/src/platform/win32/job.js";
import { digest } from "../../../packages/local-runtime/src/transport/protocol.js";
import {
  fullAccessRoot,
  lockWorkspace,
} from "../../../packages/local-runtime/src/workspace/full-access.js";

const fromApi = createRequire(new URL("../../../apps/api/package.json", import.meta.url));
const { WebSocketServer, WebSocket } = fromApi("ws"),
  { Hono } = fromApi("hono");
const sha = (name: string) => createHash("sha256").update(readFileSync(name)).digest("hex");
function setup(dir: string) {
  const env = process.env;
  const exe = join(dir, "fixture.exe"),
    host = join(dir, "bin", "JobHost.exe");
  mkdirSync(join(dir, "bin"));
  const build = (src: string, out: string) =>
    execFileSync(join(env.SystemRoot ?? "", "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), [
      "/nologo",
      "/target:exe",
      "/platform:x64",
      "/optimize+",
      "/r:System.Web.Extensions.dll",
      "/out:" + out,
      join(import.meta.dirname, src),
    ]);
  build("native-fixture.cs", exe);
  build("../../../packages/local-runtime/src/platform/win32/JobHost.cs", host);
  vi.stubEnv("TORCHLING_JOB_HOST", host);
  vi.stubEnv("TORCHLING_JOB_HOST_SHA256", sha(host));
  vi.stubEnv("TORCHLING_DEVICE_TOKEN", "canary");
  vi.stubEnv("APP_SECRET", "canary");
  vi.stubEnv("TORCHLING_DEEPSEEK_API_KEY", "disposable-test-only");
  vi.stubEnv("TORCHLING_AGENT_ID", "codex,xiaomi,dsh,cursor");
  for (const [id, name] of Object.entries({
    codex: "codex.exe",
    xiaomi: "mimo.exe",
    cursor: "node.exe",
    dsh: "DeepSeek Harness.exe",
  })) {
    const path = join(dir, id),
      key = "TORCHLING_" + id.toUpperCase();
    mkdirSync(path);
    copyFileSync(exe, join(path, name));
    vi.stubEnv(key, join(path, name));
    vi.stubEnv(key + "_SHA256", sha(exe));
    if (id === "codex") {
      copyFileSync(exe, join(path, "codex-code-mode-host.exe"));
      vi.stubEnv("TORCHLING_CODEX_CODE_MODE_HOST_SHA256", sha(exe));
    }
    if (id === "cursor") writeFileSync(join(path, "index.js"), "// fixture");
    if (id === "dsh") {
      mkdirSync(join(path, "resources"));
      for (const item of ["resources.pak", "ffmpeg.dll", "icudtl.dat"])
        writeFileSync(join(path, item), "fixture");
      let header: object = { offset: "0", size: 1 };
      for (const part of "dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js"
        .split("/")
        .reverse())
        header = { files: { [part]: header } };
      const data = Buffer.from(JSON.stringify(header)),
        asar = Buffer.alloc(17 + data.length);
      asar.writeUInt32LE(data.length + 8, 4);
      asar.writeUInt32LE(data.length, 12);
      data.copy(asar, 16);
      writeFileSync(join(path, "resources/app.asar"), asar);
    }
    if (id === "cursor" || id === "dsh")
      vi.stubEnv(key + "_BUNDLE_SHA256", resolveInstallation(id).bundleDigest);
  }
  const openssl = env.OPENSSL_EXE ?? join(env.ProgramFiles ?? "", "Git/usr/bin/openssl.exe");
  execFileSync(
    openssl,
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-out",
      "cert.pem",
      "-keyout",
      "key.pem",
    ],
    { cwd: dir, stdio: "ignore" },
  );
  return { cert: readFileSync(join(dir, "cert.pem")), key: readFileSync(join(dir, "key.pem")) };
}
// Replace persistence only. Exercise the production binding routes and chat claim.
async function bind(slot, operations, agentId) {
  const { peer, gateway } = slot,
    botId = "bot-" + agentId,
    actor = peer.scope;
  const target = {
    deviceId: "dev",
    agentId,
    modelId: "model",
    reasoningEffort: "default",
    permissionMode: "full_access",
  };
  let confirmation: string | undefined, full_access_ref: string | undefined;
  const db = {
    release() {},
    async query(q: string, args = []) {
      const rows = (...rows) => ({ rows, rowCount: rows.length });
      if (q.includes("INSERT INTO torchling_governance.harness_requests")) {
        confirmation = randomUUID();
        return rows({ confirmation, expires: new Date() });
      }
      if (q.includes("INSERT INTO torchling_governance.bot_device_binding"))
        return rows({ id: "binding" });
      if (q.includes("INSERT INTO torchling_governance.a_bot_harness_profiles"))
        full_access_ref = args.at(-1);
      if (/^(INSERT|UPDATE|DELETE)/.test(q)) return rows({});
      if (q.includes("FROM torchling_governance.harness_requests"))
        return confirmation ? rows({ confirmation, valid: true, matches: true }) : rows();
      if (q.includes("FROM torchling_governance.device_binding_events"))
        return full_access_ref
          ? rows({ id: "binding", version: "1", device_id: "dev" })
          : rows({ revision: "0" });
      if (q.includes("FROM torchling_governance.a_bot_harness_profiles"))
        return q.includes("SELECT full_access_ref")
          ? rows({ full_access_ref })
          : rows({ ...target, profile_digest: digest(target) });
      if (
        /FROM torchling_governance\.(ai_organizations WHERE|bot_device_binding|work_orders|a_local_run)/.test(
          q,
        )
      )
        return rows();
      if (q.includes("FROM public.user_devices"))
        return rows({
          sessionId: "sid",
          platform: "win32",
          name: "test",
          proof: "proof",
          proof_ref: "next",
        });
      if (q.includes("FROM torchling_governance.a_runtime_nodes"))
        return rows({
          enabled: true,
          fresh: true,
          os_platform: "win32",
          node_kind: "local",
          isolation_verified: false,
          capabilities_digest: digest(gateway.facts()),
          capabilities_snapshot: gateway.facts(),
        });
      return rows({ botId });
    },
  };
  const pool = { connect: async () => db };
  const native = {
    operations,
    admitted: (device, id) => !!operations.fullAccess(device, id, actor),
    find: () => slot,
    changed() {},
  };
  const origin = "https://test.invalid",
    app = new Hono();
  mountRuntime(app, {
    origin,
    org: "o",
    pool,
    live: { native, nativeDb: pool },
    session: async () => ({ sessionId: "sid", actor }),
  } as never);
  const post = (op, body) =>
    app.request(origin + "/api/v1/torchling/stage-a/runtime/bindings/" + op, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "sid=test",
        origin,
        "x-rakazo-space-id": "s",
      },
      body: JSON.stringify(body),
    });
  const input = { botId, expectedRevision: 0, requestId: randomUUID(), target };
  const preview = await post("preview", input);
  const ticket = await preview.json();
  expect(ticket).toMatchObject({ riskVersion: 1, fullAccessRef: expect.any(String) });
  const commit = { ...input, confirmationId: ticket.confirmationId };
  expect((await post("commit", commit)).ok).toBe(false);
  expect((await post("commit", { ...commit, confirmFullAccess: true })).status).toBe(200);
  expect(full_access_ref).toBe(ticket.fullAccessRef);
  return { pool, botId };
}

it("binds each WSS engine with two confirmations but blocks unapproved native work before enqueue", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tl-e2e-")),
    root = join(dir, "真实 工作");
  let server: ReturnType<typeof createServer>,
    client: ReturnType<typeof boot>,
    ws: InstanceType<typeof WebSocketServer>;
  try {
    mkdirSync(root);
    writeFileSync(join(root, "marker.txt"), "local proof");
    const tls = setup(dir);
    const scan = await scanNative(root);
    expect(scan.details.map((x) => [x.agentId, x.reasonCode])).toEqual(
      ["codex", "xiaomi", "dsh", "cursor"].map((id) => [id, "native_ready"]),
    );
    expect(readdirSync(root)).toEqual(["marker.txt"]);
    const rules = parseFullAccessHosts(
      JSON.stringify(
        scan.details.map((a) => ({
          orgId: "o",
          homeSpaceId: "s",
          userId: "u",
          deviceId: "dev",
          nodeKind: "local",
          agentId: a.agentId,
          protocolVersion: a.protocolVersion,
          version: scan.discovery.runtimeVersion,
          binaryVersion: a.version,
          installationKind: a.installationKind,
          rootRef: a.rootRef,
          binaryDigest: a.binaryDigest,
          bundleDigest: a.bundleDigest ?? undefined,
          companionDigest: a.companionDigest ?? undefined,
          hostDigest: a.hostDigest,
          policyRevision: "test",
          expiresAt: new Date(Date.now() + 300000).toISOString(),
        })),
      ),
    );
    const peer = {
      deviceId: "dev",
      installationId: "dev",
      connectionId: randomUUID(),
      userId: "u",
      scope: {
        orgId: "o",
        userId: "u",
        spaceId: "s",
        botId: "bot",
        channel: "local",
        threadId: "runtime",
      },
      sessionId: "sid",
      wss: true,
      policy: runtimePolicy(),
      clientVersion: scan.discovery.runtimeVersion,
      capabilities: ["runtime.v1"],
      v: 1,
    };
    let slot: { gateway: Gateway; peer: typeof peer },
      dispatch: Parameters<typeof operations.execute>[0]["dispatch"];
    const operations = new ReadonlyOperations(
      {} as never,
      {} as never,
      [],
      () => slot,
      { revoke() {} } as never,
      rules,
    );
    const transcript = [],
      events = [],
      issues = [];
    const auth = randomUUID();
    server = createServer(tls);
    ws = new WebSocketServer({ server, path: "/v1/runtime/connect" });
    ws.on("connection", (socket, request) => {
      const authority = {
        authenticate: async () =>
          request.headers.authorization === "Bearer " + auth && request.socket.encrypted,
        reconcile: async () => true,
        observe: async (f) =>
          !f.agents ||
          (!f.isolationVerified && f.agents.every((a) => !a.admission && a.fullAccessAdmission)),
        current: async () => dispatch.lease,
        receipt: async () => {},
        update: operations.update,
        commit: async (_, f) => {
          events.push(f.code);
          if (f.seq === "2") operations.replies.finish(f.runId, f.code === "completed");
          return { conflict: false, throughSeq: f.seq, gap: false };
        },
      };
      const gateway = new Gateway(
        peer,
        authority,
        (f) => socket.send(JSON.stringify(f)),
        Date.now,
        () => true,
      );
      slot = { peer, gateway };
      let chain = Promise.resolve();
      socket.on("message", (raw) => {
        chain = chain
          .then(() => gateway.receive(JSON.parse(String(raw))))
          .catch((e) => issues.push(e.message));
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const ports = fullAccessHost(
      scan,
      async () => scan,
      { userId: "u", deviceId: "dev", spaceId: "s" },
      (_, code, value) => transcript.push([code, value]),
    );
    client = boot(
      join(dir, "queue.sqlite"),
      "wss://127.0.0.1:" + server.address().port,
      {
        deviceId: peer.deviceId,
        connectionId: peer.connectionId,
        installationId: peer.installationId,
      },
      ports,
      (url) => new WebSocket(url, { ca: tls.cert, headers: { authorization: "Bearer " + auth } }),
      (phase) => transcript.push([phase]),
    );
    await vi.waitFor(
      () =>
        expect(slot?.gateway.readyForDispatch(true), JSON.stringify({ issues, transcript })).toBe(
          true,
        ),
      { timeout: 4000 },
    );
    for (const id of ["codex", "xiaomi", "dsh", "cursor"]) {
      const { pool, botId } = await bind(slot, operations, id);
      const workId = randomUUID(),
        prisma = {
          session: { findFirst: async () => ({ id: "sid" }) },
          run: { findFirst: async () => ({ id: "run" }) },
        };
      const tx = {
        $queryRaw: async () => [{ id: workId, valid: true }],
        run: {
          findFirst: async () => ({ taskId: "task" }),
          updateMany: async () => ({ count: 1 }),
        },
        task: { update: async () => {} },
        attempt: { create: async () => {} },
      };
      const execute = async (input) => {
        expect(input.dispatch.grant.mode).toBe("full_access");
        dispatch = input.dispatch;
        await slot.gateway.deliver(dispatch);
        return true;
      };
      installChat(
        prisma,
        {
          orgId: "o",
          nativeDb: pool,
          operations: {
            fullAccess: operations.fullAccess.bind(operations),
            replies: operations.replies,
            delivery: operations.delivery,
            execute,
          },
        },
        new AbortController().signal,
      );
      const sendUserMessage = vi.fn(async (req) => {
        const runId = randomUUID();
        await req.claim(tx, { messageId: "msg", runId });
        return { runId, taskId: "task", seq: 1 };
      });
      const api = { sendUserMessage, append: vi.fn(), finalizeRun: vi.fn() };
      for (const text of ["write", "wait"]) {
        await expect(
          localChat(
            { prisma, events: api },
            peer.scope,
            { botId, threadId: "thread" },
            { clientNonce: randomUUID(), text },
            "sid",
          ),
        ).rejects.toThrow("受保护任务未派发");
        expect(sendUserMessage).not.toHaveBeenCalled();
        expect(dispatch).toBeUndefined();
        expect(events).toEqual([]);
        expect(readdirSync(root)).toEqual(["marker.txt"]);
      }
    }
    expect(issues).toEqual([]);
    expect(readFileSync(join(root, "marker.txt"), "utf8")).toBe("local proof");
  } finally {
    await client?.disconnect();
    for (const socket of ws?.clients ?? []) socket.terminate();
    ws?.close();
    server?.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, maxRetries: 5 });
  }
}, 40000);

it("locks a physical root across engines, denies stale permits and terminates on pipe EOF", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tl-lock-")),
    work = join(dir, "work");
  const pipe = createPipe();
  try {
    mkdirSync(work);
    setup(dir);
    const host = join(dir, "bin/JobHost.exe");
    const root = fullAccessRoot(work, host);
    const release = lockWorkspace(root);
    expect(() => lockWorkspace(root)).toThrow("workspace busy");
    release();
    const job = randomUUID(),
      exe = join(dir, "fixture.exe");
    const system = process.env;
    const env = {
      SystemRoot: system.SystemRoot,
      USERPROFILE: system.USERPROFILE,
      LOCALAPPDATA: system.LOCALAPPDATA,
    };
    pipe.listen("\\\\.\\pipe\\tl-" + job);
    await once(pipe, "listening");
    const connection = once(pipe, "connection");
    const first = spawn(host, [job, "full_access", exe, work, root.key, "wait"], {
      env,
      windowsHide: true,
      cwd: join(dir, "bin"),
    });
    const closed = once(first, "close"),
      [control] = await connection;
    let attestation = "";
    first.stderr.on("data", (chunk) => {
      attestation += chunk;
    });
    control.write(String(Date.now() + 3800) + "\n");
    await vi.waitFor(() => expect(attestation).toContain('"mode":"full_access"'));
    const attempt = (until: number) =>
      launchJob(host, exe, ["wait"], work, env, {
        job: randomUUID(),
        fullAccessKey: root.key,
        until: () => until,
      });
    await expect(attempt(Date.now() + 3500)).rejects.toThrow();
    control.end();
    expect((await closed)[0]).toBe(124);
    expect(attestation).toContain('"active":0');
    expect(attestation).toContain('"mainExited":true');
    await expect(attempt(Date.now() - 1)).rejects.toThrow();
    await expect(attempt(Date.now() + 6500)).rejects.toThrow();
    const short = await attempt(Date.now() + 900);
    const exit = await short.exit;
    expect(exit).toMatchObject({ verified: true, code: 124 });
    expect(() => short.permit(Date.now() + 2000)).toThrow();
    expect(readdirSync(work)).toEqual([]);
  } finally {
    pipe.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, maxRetries: 4 });
  }
});

it("verifies Desktop under JobHost and blocks native launch even for a verified second model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tl-account-"));
  const root = join(dir, "work");
  try {
    mkdirSync(root);
    setup(dir);
    vi.stubEnv("TORCHLING_AGENT_ID", "dsh");
    vi.stubEnv("TORCHLING_INTERNET_CLIENT", "1");
    vi.stubEnv("DSH_HOME", join(dir, "blank"));
    mkdirSync(join(dir, "blank"));
    const scenario = join(dir, "dsh", "scenario");
    const patches = () =>
      readFileSync(scenario + ".paths", "utf8")
        .trim()
        .split(/\r?\n/);
    const clean = () => {
      const paths = patches();
      expect(new Set(paths).size).toBe(paths.length);
      for (const path of paths) expect(existsSync(path)).toBe(false);
    };
    for (const [state, reason] of [
      ["empty", "dsh_desktop_signed_out"],
      ["expired", "dsh_desktop_expired"],
      ["local_catalog", "dsh_catalog_unverified"],
      ["unsafe", "protocol_incompatible"],
    ] as const) {
      writeFileSync(scenario, state);
      const offline = await scanNative(root);
      expect(offline.engines.size).toBe(0);
      expect(offline.details[0]).toMatchObject({
        reasonCode: reason,
        status: state === "unsafe" ? "probe_failed" : "not_logged_in",
        nativeAuthVerified: false,
        jobVerified: false,
        apiKeyProbe: { reason: "placeholder_only", acpModelCount: 1 },
        configModelCount: 1,
      });
      clean();
    }
    writeFileSync(scenario, "verified");
    const scan = await scanNative(root);
    const model = "deepseek-v4-pro";
    expect(scan.details[0]).toMatchObject({
      status: "available",
      phase: "ready",
      reasonCode: "native_ready",
      nativeAuthVerified: true,
      jobVerified: true,
      dshRoute: "deepseek-account",
      configModelCount: 1,
      acpModelCount: 2,
      modelCount: 2,
      desktopProbe: { emptyGroups: 1, reason: "verified" },
      modelIds: ["deepseek-flash", model],
    });
    expect(JSON.stringify(scan.details)).not.toMatch(
      /sessionId|disposable-test|account\.yml|[A-Z]:\\\\|@deepseek-ai/,
    );
    clean();
    const engine = scan.engines.get("dsh");
    if (!engine) throw Error("missing account engine");
    const launch = () => engine.launch(() => Date.now() + 3500, model);
    writeFileSync(scenario, "signed_out");
    await expect(launch()).rejects.toThrow("native_approval_unavailable");
    clean();
    writeFileSync(scenario, "verified");
    writeFileSync(join(root, "marker.txt"), "local proof");
    await expect(launch()).rejects.toThrow("native_approval_unavailable");
    expect(readdirSync(root)).toEqual(["marker.txt"]);
    expect(readFileSync(join(root, "marker.txt"), "utf8")).toBe("local proof");
    clean();
    vi.stubEnv("TORCHLING_DSH_SHA256", undefined);
    vi.stubEnv("TORCHLING_DSH_BUNDLE_SHA256", undefined);
    expect((await scanNative(root)).details[0]?.reasonCode).toBe("pin_required");
    vi.stubEnv("TORCHLING_DSH_BUNDLE_SHA256", "0".repeat(64));
    expect((await scanNative(root)).details[0]?.reasonCode).toBe("binary_digest_mismatch");
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, maxRetries: 4 });
  }
}, 40000);
