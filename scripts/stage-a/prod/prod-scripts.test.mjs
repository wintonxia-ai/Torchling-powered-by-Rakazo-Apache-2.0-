// @ts-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { edgeSmoke, loopback } from "./edge-smoke.mjs";
import { buildInventory, entries } from "./inventory.mjs";
import { checkResources } from "./preflight.mjs";
import { drill } from "./restore-drill.mjs";
import { rollback } from "./rollback.mjs";
import { verifyRelease } from "./verify-release.mjs";
import { sha256, webGate } from "./web-gate.mjs";

const stage = resolve(import.meta.dirname, "../../../yansheng/governance/stage-a");
const marker = "SYNTHETIC_ONLY_no_customer_data_0000000000";
const system = Object.fromEntries(
  [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "PATH",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
  ].map((k) => [k, process.env[k]]),
);
function invoke(script, args, env = system) {
  return spawnSync(process.execPath, [join(import.meta.dirname, `${script}.mjs`), ...args], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 90000,
  });
}
function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "tl-prod-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function write(path, data) {
  writeFileSync(
    path,
    typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data),
  );
}
function pair(folder, name) {
  const key = generateKeyPairSync("ed25519");
  write(join(folder, `${name}.pub`), key.publicKey.export({ type: "spki", format: "pem" }));
  return key;
}
/** @returns {Record<string, string>} */
function inputs(root, service, web, key, extra = {}) {
  const resources = {
    ...extra,
    DATABASE_URL: "postgresql://rakazo_app@db.invalid/example",
    DATA_DIR: "/var/empty",
    WAKEUP_DRIVER: "graphile",
    STAGE_A_MODEL_CONNECTOR: "unit",
    STAGE_A_SIGNER_FINGERPRINT: "test",
    TORCHLING_COMPANY_WORKSPACE_ORG: "isolated",
    WEB_ORIGIN: "https://example.invalid",
    API_URL: "https://api:3100",
    MODEL_ADAPTER: "pi",
    ENCRYPTION_KEY: "test-key",
    ...(service === "worker"
      ? { RUN_DRAIN_ENABLED: "true" }
      : {
          DOCUMENT_PROMOTION_HMAC_SECRET: marker,
          TRUSTED_PROXIES: "caddy",
          BETTER_AUTH_SECRET: "auth-test",
          BETTER_AUTH_URL: "https://example.invalid",
          STAGE_A_RUNTIME_TLS_CERT: "test-cert",
          STAGE_A_RUNTIME_TLS_KEY: "test-key",
        }),
  };
  const plan = {
    profile: "production",
    provenance: {
      sources: ["production-config", "production-keystore"],
      keyTrustDomain: "production-keys",
    },
    resolved: {
      dataSource: "production:data-source",
      storage: "production:storage",
      queue: "production:queue",
      modelConnector: "production:model",
      keyTrustDomain: "production-keys",
      AGENT_RUNTIME: "pi",
      modelAdapter: "pi",
      modelEndpoint: "production:pi",
      signingMaterial: "production:signer",
      flags: { TORCHLING_PRODUCTION_GOVERNANCE: "1" },
      webFlags: { flags: { VITE_TORCHLING_V3: "1" }, testFlags: [] },
    },
    resources: Object.fromEntries(Object.entries(resources).map(([k, v]) => [k, sha256(v)])),
    webManifestDigest: sha256(web),
  };
  const raw = JSON.stringify(plan);
  const file = join(root, "app", `${service}.json`);
  write(file, raw);
  return {
    ...system,
    ...resources,
    STAGE_A_BOOT_PLAN: file,
    STAGE_A_WEB_INVENTORY: join(root, "web/stage-a-web.json"),
    NODE_ENV: "production",
    TORCHLING_PRODUCTION_GOVERNANCE: "1",
    AGENT_RUNTIME: "pi",
    STAGE_A_PLAN_PUBLIC_KEY: key.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
    STAGE_A_PLAN_SIGNATURE: sign(null, Buffer.from(raw), key.privateKey).toString("base64"),
  };
}
function fixture(control) {
  const key = pair(control, "release"),
    change = pair(control, "change");
  const env = { ...system, TL_TARGET: "lab", TL_CONTROL_DIR: control };
  const adapter = join(control, "application-switch.mjs");
  write(
    adapter,
    "const [step,target,from,release,ticket,sha256]=process.argv.slice(2);console.log(JSON.stringify({ok:true,step,target,ticket,sha256}))",
  );
  for (const dir of ["tickets", "state", "releases"]) mkdirSync(join(control, dir));
  const release = (id, previous) => {
    const dir = join(control, "releases", id),
      root = join(dir, "bundle"),
      app = join(root, "app"),
      web = join(root, "web");
    mkdirSync(app, { recursive: true });
    mkdirSync(join(web, "assets"), { recursive: true });
    for (const file of ["index.html", "sw.js", "assets/main.js", "assets/main.css"])
      write(join(web, file), "test");
    write(join(web, "build-id"), "unit");
    write(join(web, "stage-a-web.json"), {
      buildId: "unit",
      files: { "assets/main.js": sha256("test") },
      flags: { VITE_TORCHLING_V3: "1" },
      testFlags: [],
    });
    cpSync(stage, join(root, "stage-a"), { recursive: true });
    for (const file of entries) if (!file.endsWith(".json")) write(join(app, file), file);
    const data = readFileSync(join(web, "stage-a-web.json"));
    const api = inputs(root, "api", data, key),
      worker = inputs(root, "worker", data, key);
    const images = Object.fromEntries(
      ["api", "worker", "web", "edge"].map((x) => [x, `sha256:${sha256(x)}`]),
    );
    write(join(root, "metadata.json"), {
      releaseId: id,
      target: "lab",
      configVersion: "cfg1",
      gitSha: "a".repeat(40),
      previous,
      images,
    });
    const manifest = join(dir, "manifest.json"),
      signature = join(dir, "manifest.sig");
    const built = invoke("inventory", ["--root", root, "--out", manifest]);
    assert.equal(built.status, 0, built.stderr);
    const digest = JSON.parse(built.stdout).sha256;
    write(signature, sign(null, readFileSync(manifest), key.privateKey));
    return {
      root,
      manifest,
      digest,
      api,
      worker,
      trust: { "public-key": join(control, "release.pub"), signature },
    };
  };
  const previous = release("blue", { releaseId: "earlier", sha256: sha256("earlier") });
  const live = release("green", { releaseId: "blue", sha256: previous.digest });
  write(join(control, "current"), "green");
  const ticket = {
    ticket: "C1",
    target: "lab",
    from: "green",
    release: "blue",
    currentSha256: live.digest,
    releaseSha256: previous.digest,
    compatible: true,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    adapterSha256: sha256(readFileSync(adapter)),
  };
  write(join(control, "tickets/C1.json"), ticket);
  write(
    join(control, "tickets/C1.sig"),
    sign(null, Buffer.from(JSON.stringify(ticket)), change.privateKey),
  );
  return { ...live, env, previous };
}

for (const [name, content] of [
  ["old.JS.MAP", "x"],
  ["style.css.map.gz", "x"],
  ["app.js", "//# sourceMappingURL=data:"],
  ["a.js", "@univerjs/telemetry"],
  ["a.css", "@grpc/grpc-js"],
  ["c.mjs.gz", gzipSync("node:http2")],
])
  test(`blocks archived ${name} and current copies`, (t) => {
    const dir = temp(t),
      archive = temp(t);
    write(join(dir, "index.html"), "ok");
    assert(typeof name === "string");
    write(join(archive, name), content);
    assert.throws(() => webGate(dir, archive));
    assert.throws(() => webGate(archive));
  });
test("requires independent trust and detects even re-signed manifest drift", (t) => {
  const { root, manifest, trust, digest } = fixture(temp(t));
  assert.equal(verifyRelease(root, manifest, trust).sql, 35);
  assert.equal(verifyRelease(root, manifest, { sha256: digest }).assets, 6);
  for (const bad of [{}, { sha256: "a" }, { ...trust, sha256: digest }, { sha256: "0".repeat(64) }])
    assert.throws(() => verifyRelease(root, manifest, bad));
  const css = join(root, "web/assets/main.css");
  for (const action of [
    () => write(css, "tampered"),
    () => unlinkSync(css),
    () => {
      write(css, "test");
      write(join(root, "web/surplus.js"), "test");
    },
  ]) {
    action();
    assert.throws(() => verifyRelease(root, manifest, trust));
  }
  unlinkSync(join(root, "web/surplus.js"));
  const data = JSON.parse(readFileSync(manifest, "utf8"));
  data.undeclared = true;
  write(manifest, data);
  assert.throws(() => verifyRelease(root, manifest, trust));
  assert.throws(() => verifyRelease(root, manifest, { sha256: sha256(readFileSync(manifest)) }));
  write(join(root, "release.json"), "self");
  assert.throws(() => buildInventory(root));
});
test("signed production preflight uses the real boot snapshot and never prints input values", (t) => {
  const { root, api, worker } = fixture(temp(t));
  const args = (service) => ["--root", root, "--service", service];
  for (const [name, env] of Object.entries({ api, worker })) {
    const result = invoke("preflight", args(name), env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).sql, 35);
  }
  for (const patch of [
    { STAGE_A_PLAN_SIGNATURE: "" },
    { STAGE_A_PLAN_SIGNATURE: "AAAA" },
    { DOCUMENT_PROMOTION_HMAC_SECRET: `${marker}!` },
    { DOCUMENT_PROMOTION_HMAC_SECRET: undefined },
    { TORCHLINK_EXTRA: marker },
    { STAGE_A_RUNTIME_LOOPBACK: "" },
  ]) {
    const result = invoke("preflight", args("api"), { ...api, ...patch });
    assert.equal(result.status, 1);
    assert.ok(!JSON.stringify([result.stdout, result.stderr]).includes(marker));
  }
  for (const name of [
    "STAGE_A_RUNTIME_LOOPBACK",
    "NODE_TLS_REJECT_UNAUTHORIZED",
    "RAKAZO_ALLOW_DEV_SECRETS",
    "TORCHLING_LOCAL_ORCA_HOST",
    "TORCHLING_PUBLIC_LIBRARY_READ",
    "VITE_TORCHLING_V3",
    "DEMO_X",
    "TEST_X",
    "FAKE_X",
    "SCRIPTED_X",
    "MOCK_X",
    "TORCHLING_W5_5B_ENABLED",
  ])
    assert.throws(() =>
      checkResources(
        "api",
        { ...api, [name]: "0" },
        JSON.parse(readFileSync(api.STAGE_A_BOOT_PLAN, "utf8")),
      ),
    );
  for (const service of ["api", "worker"]) {
    const key = generateKeyPairSync("ed25519");
    const web = readFileSync(api.STAGE_A_WEB_INVENTORY);
    for (const value of ["", "0", "1"]) {
      const env = inputs(root, service, web, key, { STAGE_A_RUNTIME_LOOPBACK: value });
      const plan = JSON.parse(readFileSync(env.STAGE_A_BOOT_PLAN, "utf8"));
      assert.throws(() => checkResources(service, env, plan));
      assert.equal(invoke("preflight", args(service), env).status, 1);
      delete env.STAGE_A_RUNTIME_LOOPBACK;
      assert.throws(() => checkResources(service, env, plan));
    }
  }
  assert.throws(() =>
    checkResources(
      "worker",
      { ...worker, STAGE_A_RUNTIME_TLS_KEY: marker },
      JSON.parse(readFileSync(worker.STAGE_A_BOOT_PLAN, "utf8")),
    ),
  );
});
test("local services require separate signed API and worker inventories", (t) => {
  const { root, api } = fixture(temp(t));
  const key = generateKeyPairSync("ed25519");
  const web = readFileSync(api.STAGE_A_WEB_INVENTORY);
  const stt = {
    origin: "http://127.0.0.1:18181",
    model: "sensevoice-small-int8",
    version: "1",
    credential: "company-stt",
  };
  const tts = {
    origin: "http://127.0.0.1:18183",
    model: "kokoro-zh",
    version: "1",
    credential: "company-tts",
  };
  const embed = {
    origin: "http://127.0.0.1:18182",
    model: "bge-small-zh-v1.5",
    version: "1",
    credential: "MODEL_LOCAL_EMBED_TOKEN",
  };
  const plan = (service, services, extra = {}) =>
    inputs(root, service, web, key, { MODEL_LOCAL_SERVICES: JSON.stringify(services), ...extra });
  const check = (service, env, status) => {
    const result = invoke("preflight", ["--root", root, "--service", service], env);
    assert.equal(result.status, status, result.stderr);
    assert.ok(!(result.stdout + result.stderr).includes("b".repeat(64)));
  };
  const token = { MODEL_LOCAL_EMBED_TOKEN: "b".repeat(64) };
  check("api", plan("api", { stt }), 0);
  const both = plan("api", { stt, tts });
  check("api", both, 0);
  check("api", { ...both, STAGE_A_PLAN_SIGNATURE: "" }, 1);
  check("api", { ...both, MODEL_LOCAL_SERVICES: JSON.stringify({ stt }) }, 1);
  const unsigned = inputs(root, "api", web, key);
  check("api", { ...unsigned, MODEL_LOCAL_SERVICES: JSON.stringify({ stt }) }, 1);
  check("api", plan("api", { stt }, { RAKAZO_LOOPBACK_HOST: "localhost" }), 1);
  check("api", plan("api", { stt }, { MODEL_LOCAL_EMBED_TOKEN: "b".repeat(64) }), 1);
  check("api", plan("api", { stt, token: "not-a-reference" }), 1);
  const worker = plan("worker", { embed }, token);
  check("worker", worker, 0);
  check("worker", { ...worker, MODEL_LOCAL_EMBED_TOKEN: "c".repeat(64) }, 1);
  check("worker", plan("worker", { stt }), 1);
  check("api", plan("api", { embed }, token), 1);
  check("api", plan("api", { stt }, { MCP_ALLOW_PRIVATE_ENDPOINT: "true" }), 1);
  for (const origin of [
    "http://0.0.0.0:18181",
    "http://example.invalid",
    "https://127.0.0.1:18181",
    "http://127.1:18181",
    tts.origin,
    `${stt.origin}/../`,
    `${stt.origin}?x`,
    "http://user@127.0.0.1:18181",
    "http://8.8.8.8:18181",
  ]) {
    const env = plan("api", { stt: { ...stt, origin } });
    assert.throws(() =>
      checkResources("api", env, JSON.parse(readFileSync(env.STAGE_A_BOOT_PLAN, "utf8"))),
    );
  }
});
test("first admin is a signed production resource, never a server flag", (t) => {
  const { root, api } = fixture(temp(t));
  const key = generateKeyPairSync("ed25519");
  const web = readFileSync(api.STAGE_A_WEB_INVENTORY);
  const email = "admin@example.invalid";
  const setup = { RAKAZO_FIRST_ACCOUNT_SETUP: "true", SIGNUPS_ENABLED: "false" };
  const check = (service, env, expected) => {
    const result = invoke("preflight", ["--root", root, "--service", service], env);
    assert.equal(result.status, expected, result.stderr);
    assert.ok(!(result.stdout + result.stderr).includes(email));
    if (!expected) assert.equal(JSON.parse(result.stdout).verified, true);
  };
  for (const service of ["api", "worker"]) {
    const extra = service === "api" ? setup : {};
    const env = inputs(root, service, web, key, { ...extra, TORCHLING_FIRST_ADMIN_EMAIL: email });
    check(service, env, 0);
    check(service, { ...env, TORCHLING_FIRST_ADMIN_EMAIL: "other@example.invalid" }, 1);
    check(service, { ...env, TORCHLING_UNDECLARED_TEST: "0" }, 1);
  }
  for (const patch of [
    {},
    { TORCHLING_FIRST_ADMIN_EMAIL: "invalid" },
    { TORCHLING_FIRST_ADMIN_EMAIL: "admin@messaging.invalid" },
    { TORCHLING_FIRST_ADMIN_EMAIL: email, SIGNUPS_ENABLED: "true" },
    { TORCHLING_FIRST_ADMIN_EMAIL: email, AUTH_PASSWORD_ENABLED: "false" },
    { TORCHLING_FIRST_ADMIN_EMAIL: email, TORCHLING_ISOLATED_DRAFTS: "0" },
  ])
    check("api", inputs(root, "api", web, key, { ...setup, ...patch }), 1);
  const unsigned = inputs(root, "api", web, key, setup);
  check("api", { ...unsigned, TORCHLING_FIRST_ADMIN_EMAIL: email }, 1);
});
test("rollback binds a signed predecessor and ticket to the environment, with lock and replay protection", (t) => {
  const dir = temp(t),
    { env, previous } = fixture(dir);
  const apply = { release: "blue", apply: true, target: "lab", "change-ticket": "C1" };
  for (const args of [[], ["--dry-run"]]) {
    const result = invoke("rollback", ["--release", "blue", ...args], env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).dryRun, true);
  }
  assert.deepEqual(readdirSync(join(dir, "state")), []);
  assert.equal(
    invoke("rollback", ["--release", "blue", "--apply", "--target", "lab"], env).status,
    1,
  );
  for (const patch of [
    { target: "different" },
    { release: "../blue" },
    { "dry-run": true },
    { "change-ticket": "wrong" },
  ])
    assert.throws(() => rollback({ ...apply, ...patch }, env));
  const lock = join(dir, "rollback.lock");
  write(lock, "held");
  assert.throws(() => rollback(apply, env));
  assert.equal(readFileSync(lock, "utf8"), "held");
  unlinkSync(lock);
  const file = join(previous.root, "app/api.js");
  write(file, "invalid");
  assert.throws(() => rollback(apply, env));
  write(file, "api.js");
  const applied = rollback(apply, env);
  assert("completed" in applied);
  assert.equal(applied.completed, 6);
  const state = join(dir, "state/C1.json");
  const first = readFileSync(state);
  const repeated = rollback(apply, env);
  assert("completed" in repeated);
  assert.equal(repeated.completed, 6);
  assert.deepEqual(first, readFileSync(state));
  assert.ok(!existsSync(lock));
  write(join(dir, "tickets/C1.json"), "{}");
  assert.throws(() => rollback(apply, env));
});
test("restore rejects URLs, missing instance proof and reserved service ports before dispatch", async (t) => {
  const data = temp(t);
  const args = { "pg-bin": data, "data-dir": data, source: "lab", user: "test" };
  await assert.rejects(drill(args));
  await assert.rejects(drill({ ...args, source: "postgres://example.invalid/db" }));
  write(
    join(data, "postmaster.pid"),
    ["0", data, "0", "55434", "", "127.0.0.1", "", "ready"].join("\n"),
  );
  await assert.rejects(drill(args), /invalid release input/);
});
test("HTTPS probes reject insecure origins and a SPA that serves missing maps", async () => {
  await assert.rejects(edgeSmoke("http://example.invalid"));
  await assert.rejects(loopback(true));
  const checks = await loopback();
  assert.ok(
    checks.some((c) => c.status === 401) &&
      checks.some((c) => c.method === "HEAD" && c.status === 404),
  );
});
test("compose binds the API to verified TLS and isolates worker credentials", () => {
  const file = (name) =>
    readFileSync(resolve(import.meta.dirname, "../../../infra/compose", name), "utf8");
  const config = file("docker-compose.prod.yml"),
    edge = file("Caddyfile.prod");
  const worker = config.split("\n  worker:")[1].split("\n  web:")[0];
  assert.doesNotMatch(
    worker,
    /STAGE_A_RUNTIME_TLS_KEY|DOCUMENT_PROMOTION_HMAC_SECRET|BETTER_AUTH_SECRET/,
  );
  assert.match(worker, /TORCHLINK_OUTBOX_DATABASE_URL/);
  assert.match(config, /API_PROXY_TARGET: https:\/\/api:3100/);
  assert.match(edge, /tls_trust_pool file/);
  assert.doesNotMatch(edge, /tls_insecure_skip_verify/);
  for (const path of [
    "/v1/runtime/connect",
    "/api/devices/pair-exchange",
    "/api/devices/connect",
    "/api/v1/torchling/stage-a/status",
    "/api/v1/torchling/documents/ws",
    "/api/v1/torchling/local-browser/ws",
    "/api/v1/torchling/stage-a/runtime*",
    "/internal/",
    "/health",
    "/rpc/*",
  ])
    assert.ok(edge.includes(path));
});
