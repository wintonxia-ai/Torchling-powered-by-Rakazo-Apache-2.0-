// @ts-check
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tsImport } from "tsx/esm/api";
import { hasRuntimeLoopback } from "../../../packages/core/src/node/stage-a-preflight/descriptor.ts";
import { checkLocalServices } from "../../../packages/core/src/node/stage-a-preflight/local-services.ts";
import { exact, sqlInventory } from "./inventory.mjs";
import { cli, ensure, equal, options, regular, sha256, webGate } from "./web-gate.mjs";

const banned =
  /^(?:NODE_TLS_REJECT_UNAUTHORIZED$|RAKAZO_ALLOW_DEV_SECRETS$|RAKAZO_BACKUP_ALLOW_PLAINTEXT$|VITE_|(?:DEMO|TEST|MOCK|FAKE|SCRIPTED)_|TORCHLING_(?:LOCAL_|ISOLATED_|W5_5B_|PUBLIC_LIBRARY_|TEST_|ENGINEERING_TEST_)|TORCHLINK_HOST_ASSERTION_SECRET$)/i;
const apiOnly = [
  "STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH",
  "STAGE_A_RUNTIME_FULL_ACCESS_HOSTS",
  "STAGE_A_RUNTIME_TLS_CERT",
  "STAGE_A_RUNTIME_TLS_KEY",
  "STAGE_A_RUNTIME_DB_URL",
  "STAGE_A_RUNTIME_W5_SEAL_DB_URL",
  "DOCUMENT_PROMOTION_HMAC_SECRET",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "TRUSTED_PROXIES",
  "CLIENT_IP_HEADER",
];
const common = [
  "DATABASE_URL",
  "DATA_DIR",
  "WAKEUP_DRIVER",
  "STAGE_A_MODEL_CONNECTOR",
  "STAGE_A_SIGNER_FINGERPRINT",
  "TORCHLING_COMPANY_WORKSPACE_ORG",
  "WEB_ORIGIN",
  "API_URL",
  "MODEL_ADAPTER",
  "ENCRYPTION_KEY",
];
const torch = [
  "TORCHLINK_BFF_BASE_URL",
  "TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM",
  "TORCHLINK_HOST_ASSERTION_KID",
  "TORCHLINK_HOST_ASSERTION_TTL_SECONDS",
  "TORCHLINK_BOT_MAIL_DOMAIN",
];
const settings =
  /^(?:STAGE_A_(?:MODEL|SIGNER|BILLING|EVOLUTION_|RUNTIME_)|TORCHLINK_|DATABASE_|REALTIME_|DB_|STORAGE_|PUBLIC_KEY|MASTER_KEY_|VAPID_|S3_|MODEL_|QUEUE_|SIGNING_|AUTH_|BETTER_AUTH_|USER_DEVICE|DOCUMENT_|TRUSTED_PROXIES|CLIENT_IP_HEADER|API_|ENCRYPTION_|CONTENT_ENCRYPTION|GRAPHILE_|RUN_DRAIN_|SIGNUP|OIDC_|RAKAZO_EXTRA_AUTH_|TORCHLING_FIRST_ADMIN_EMAIL$|RAKAZO_FIRST_ACCOUNT_SETUP$)/i;
export function checkResources(service, env, plan) {
  ensure(
    ["api", "worker"].includes(service) &&
      env.NODE_ENV === "production" &&
      env.TORCHLING_PRODUCTION_GOVERNANCE === "1" &&
      env.AGENT_RUNTIME === "pi" &&
      env.MODEL_ADAPTER === "pi",
  );
  ensure(
    plan.profile === "production" &&
      plan.resources &&
      typeof plan.resources === "object" &&
      !Array.isArray(plan.resources),
  );
  ensure(!hasRuntimeLoopback(env) && !hasRuntimeLoopback(plan));
  checkLocalServices(service, env, plan.resources);
  const keys = Object.keys(env);
  ensure(!keys.some((k) => banned.test(k)));
  const worker = service === "worker";
  const pool = "TORCHLINK_OUTBOX_DATABASE_URL";
  const required = [
    ...common,
    ...(worker
      ? ["RUN_DRAIN_ENABLED"]
      : [
          "STAGE_A_RUNTIME_TLS_CERT",
          "STAGE_A_RUNTIME_TLS_KEY",
          "BETTER_AUTH_URL",
          "BETTER_AUTH_SECRET",
          "TRUSTED_PROXIES",
        ]),
  ];
  if (env.STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH === "1") {
    ensure(
      !worker &&
        env.USER_DEVICES_ENABLED === "true" &&
        env.STAGE_A_PLAN_SIGNATURE &&
        env.STAGE_A_PLAN_PUBLIC_KEY &&
        new URL(env.STAGE_A_RUNTIME_DB_URL).username === "tl_runtime_binding",
    );
    required.push(
      "STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH",
      "STAGE_A_RUNTIME_FULL_ACCESS_HOSTS",
      "USER_DEVICES_ENABLED",
    );
  }
  if (worker) ensure(apiOnly.every((k) => !(k in env)) && env.RUN_DRAIN_ENABLED === "true");
  else
    ensure(
      !(pool in env) &&
        !("TORCHLINK_OUTBOX_POLL_MS" in env) &&
        env.BETTER_AUTH_URL === env.WEB_ORIGIN,
    );
  for (const key of keys) {
    ensure(!settings.test(key) || Object.hasOwn(plan.resources, key));
    if (/^TORCHLINK_/i.test(key))
      ensure([...torch, pool, "TORCHLINK_OUTBOX_POLL_MS"].includes(key));
  }
  function https(value) {
    const u = new URL(value);
    ensure(u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash);
    return u;
  }
  ensure(https(env.WEB_ORIGIN).origin === env.WEB_ORIGIN);
  https(env.API_URL);
  ensure(new URL(env.DATABASE_URL).username === "rakazo_app");
  if (env.USER_DEVICES_ENABLED === "true" && !worker) required.push("STAGE_A_RUNTIME_DB_URL");
  if ("DOCUMENT_PROMOTION_HMAC_SECRET" in env)
    ensure(
      env.DOCUMENT_PROMOTION_HMAC_SECRET.length >= 32 &&
        ![env.ENCRYPTION_KEY, env.BETTER_AUTH_SECRET].includes(env.DOCUMENT_PROMOTION_HMAC_SECRET),
    );
  if (keys.some((k) => k.startsWith("TORCHLINK_") && k !== "TORCHLINK_BOT_MAIL_DOMAIN")) {
    required.push(...torch.slice(0, 3));
    https(env.TORCHLINK_BFF_BASE_URL);
    ensure(/^([1-9]|[1-5][0-9]|60)$/.test(env.TORCHLINK_HOST_ASSERTION_TTL_SECONDS ?? "45"));
    if (worker) {
      required.push(pool);
      ensure(new URL(env[pool]).username === "tl_torchlink_delivery");
    }
  }
  for (const name of required) ensure(env[name]?.trim() && Object.hasOwn(plan.resources, name));
  for (const [key, hash] of Object.entries(plan.resources)) {
    ensure(
      /^[A-Z][A-Z0-9_]*$/.test(key) && Object.hasOwn(env, key) && equal(sha256(env[key]), hash),
    );
    if (/(?:DATABASE_URL|_DB_URL)$/.test(key)) {
      const url = new URL(env[key]);
      ensure(
        ["postgres:", "postgresql:"].includes(url.protocol) &&
          ![...url.searchParams.keys()].some((k) => k.toLowerCase() === "options"),
      );
    }
  }
}
export async function preflight(service, root) {
  const env = process.env;
  const plan = regular(env.STAGE_A_BOOT_PLAN);
  const web = regular(env.STAGE_A_WEB_INVENTORY);
  ensure(env.STAGE_A_PLAN_PUBLIC_KEY && env.STAGE_A_PLAN_SIGNATURE);
  if (env.STAGE_A_TRUST_SHA256 !== undefined) ensure(equal(env.STAGE_A_TRUST_SHA256, sha256(plan)));
  const dist = join(root, "web");
  ensure(["api", "worker"].includes(service));
  ensure(
    equal(sha256(plan), sha256(regular(join(root, "app", `${service}.json`)))) &&
      equal(sha256(web), sha256(regular(join(dist, "stage-a-web.json")))),
  );
  checkResources(service, env, JSON.parse(plan.toString("utf8")));
  const { checkSnapshot } = await tsImport(
    "../../../packages/core/src/node/stage-a-preflight/snapshot.ts",
    import.meta.url,
  );
  ensure(checkSnapshot(service)?.profile === "production");
  const parsed = JSON.parse(web.toString("utf8"));
  exact(parsed.flags, ["VITE_TORCHLING_V3"]);
  ensure(
    parsed.flags.VITE_TORCHLING_V3 === "1" &&
      Array.isArray(parsed.testFlags) &&
      !parsed.testFlags.length,
  );
  const { files, archive } = webGate(
    dist,
    existsSync(join(root, "archive")) ? join(root, "archive") : undefined,
  );
  const map = new Map(files.map((f) => [f.path, f.sha256]));
  ensure(map.has("index.html") && map.has("sw.js") && Object.keys(parsed.files).length);
  for (const [name, digest] of Object.entries(parsed.files)) ensure(equal(map.get(name), digest));
  return {
    service,
    verified: true,
    sql: sqlInventory(join(root, "stage-a")).sql.length,
    assets: files.length,
    archive: archive.length,
  };
}
if (import.meta.main)
  await cli("preflight", async () => {
    const args = options(["root", "service"]);
    if (typeof args.root !== "string") throw Error("missing release root");
    return preflight(args.service, resolve(args.root));
  });
