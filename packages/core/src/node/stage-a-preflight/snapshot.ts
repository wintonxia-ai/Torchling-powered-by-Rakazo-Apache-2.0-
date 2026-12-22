import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { firstAccountEmailSchema } from "@rakazo/contracts";
import { parseFullAccessHosts } from "@rakazo/contracts/stage-a";
import { isMessagingEmail } from "../../account/signup-policy.js";
import { hasRuntimeLoopback, verifyDescriptor } from "./descriptor.js";
import type { BootProfile, BootProvenance, ResolvedBootConfig } from "./index.js";
import { assertCleanBoot, assertCleanBootSources, CleanBootViolationError } from "./index.js";

import { checkLocalServices } from "./local-services.js";
import { violation } from "./validate.js";

export type { LocalEmbedding, LocalVoice } from "./local-services.js";
export { isLocalTarget } from "./local-services.js";

const matches = (value: string, expected: unknown) =>
  typeof expected === "string" &&
  /^[a-f0-9]{64}$/.test(expected) &&
  timingSafeEqual(createHash("sha256").update(value).digest(), Buffer.from(expected, "hex"));
type Plan = {
  policies?: unknown;
  profile: BootProfile;
  provenance: BootProvenance;
  resolved: ResolvedBootConfig;
  resources: Record<string, string>;
  webManifestDigest: string;
};
export type BootSnapshot = Readonly<{
  provenance: BootProvenance;
  policies?: unknown;
  profile: BootProfile;
  env: Readonly<NodeJS.ProcessEnv>;
  resolved: ResolvedBootConfig;
}>;
function immutable<T>(input: T): T {
  if (input && typeof input === "object") {
    for (const child of Object.values(input)) immutable(child);
    Object.freeze(input);
  }
  return input;
}
let preview: string | undefined;
// Only the process that verified the signed descriptor can enroll development.
export function previewOrganization() {
  return process.env.NODE_ENV === "development" &&
    process.env.TORCHLING_COMPANY_WORKSPACE_ORG === preview
    ? preview
    : undefined;
}
// Only the exact frozen environment that passed the signature, resource and
// profile checks can supply a local transport. loadEnv(process.env) cannot.
const localServices = new WeakMap<NodeJS.ProcessEnv, ReturnType<typeof checkLocalServices>>();
export function signedLocalServices(source: NodeJS.ProcessEnv) {
  return localServices.get(source);
}
export function checkSnapshot(service: "api" | "worker" = "api"): BootSnapshot | undefined {
  preview = undefined;
  try {
    const raw = readFileSync(process.env.STAGE_A_BOOT_PLAN ?? "stage-a-boot.json", "utf8");
    const plan: Plan = JSON.parse(raw);
    verifyDescriptor(raw, plan.profile, process.env);
    assertCleanBootSources(plan.profile, plan.provenance);
    if (
      (process.env.NODE_ENV === "production" ||
        process.env.TORCHLING_PRODUCTION_GOVERNANCE === "1") &&
      plan.profile !== "production"
    )
      throw Error();
    if (plan.profile === "production" && process.env.NODE_ENV !== "production") throw Error();
    const env = { ...process.env };
    if (
      (env.NODE_ENV === "production" || plan.profile === "production") &&
      (hasRuntimeLoopback(env) || hasRuntimeLoopback(plan))
    )
      throw Error();
    if (env.RAKAZO_ENV_FILE && env.RAKAZO_ENV_FILE !== "none") throw Error();
    const email = env.TORCHLING_FIRST_ADMIN_EMAIL;
    if (
      plan.profile === "production" &&
      (email !== undefined ||
        (env.TORCHLING_PRODUCTION_GOVERNANCE === "1" && env.RAKAZO_FIRST_ACCOUNT_SETUP === "true"))
    ) {
      if (
        env.TORCHLING_PRODUCTION_GOVERNANCE !== "1" ||
        !env.TORCHLING_COMPANY_WORKSPACE_ORG?.trim() ||
        !email ||
        email.trim() !== email ||
        !firstAccountEmailSchema.safeParse(email).success ||
        isMessagingEmail(email) ||
        !Object.hasOwn(plan.resources, "TORCHLING_FIRST_ADMIN_EMAIL")
      )
        throw Error();
      if (
        env.RAKAZO_FIRST_ACCOUNT_SETUP === "true" &&
        (!Object.hasOwn(plan.resources, "RAKAZO_FIRST_ACCOUNT_SETUP") ||
          !Object.hasOwn(plan.resources, "SIGNUPS_ENABLED") ||
          (env.SIGNUPS_ENABLED !== "false" && env.SIGNUPS_ENABLED !== "0") ||
          (env.AUTH_PASSWORD_ENABLED !== undefined && env.AUTH_PASSWORD_ENABLED !== "true") ||
          env.RAKAZO_DESKTOP_STACK_TOKEN)
      )
        throw Error();
    }
    const flags: Record<string, string> = {};
    for (const [key, value] of Object.entries(env)) {
      if (
        key.startsWith("TORCHLING_") &&
        key !== "TORCHLING_COMPANY_WORKSPACE_ORG" &&
        !(plan.profile === "production" && key === "TORCHLING_FIRST_ADMIN_EMAIL")
      )
        flags[key] = value ?? "";
      if (/^VITE_TORCHLING_|^(?:DEMO|TEST|MOCK|FAKE|SCRIPTED)_/.test(key)) throw Error();
    }
    const rawWeb = readFileSync(env.STAGE_A_WEB_INVENTORY ?? "stage-a-web.json", "utf8");
    if (!matches(rawWeb, plan.webManifestDigest)) throw Error();
    const { flags: web, testFlags } = JSON.parse(rawWeb);
    const resolved = {
      ...plan.resolved,
      AGENT_RUNTIME: env.AGENT_RUNTIME ?? "pi",
      modelAdapter: env.MODEL_ADAPTER ?? plan.resolved.modelAdapter,
      flags,
      webFlags: { flags: web, testFlags },
    };
    assertCleanBoot(plan.profile, resolved, plan.provenance);
    if (
      plan.profile === "production" &&
      ("RAKAZO_ALLOW_DEV_SECRETS" in env || "NODE_TLS_REJECT_UNAUTHORIZED" in env)
    )
      throw Error();
    assertCleanBoot(plan.profile, plan.resolved, plan.provenance);
    const inventory = (map: object) =>
      JSON.stringify(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
    if (inventory(plan.resolved.flags) !== inventory(flags))
      throw new CleanBootViolationError(plan.profile, [violation("flags")]);
    if (JSON.stringify(resolved.webFlags) !== JSON.stringify(plan.resolved.webFlags)) throw Error();
    const fullKeys = ["STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH", "STAGE_A_RUNTIME_FULL_ACCESS_HOSTS"];
    if (service === "worker" && fullKeys.some((k) => k in env)) throw Error();
    if (env.STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH === "1") {
      if (
        hasRuntimeLoopback(env) ||
        hasRuntimeLoopback(plan) ||
        !env.STAGE_A_PLAN_SIGNATURE ||
        env.USER_DEVICES_ENABLED !== "true" ||
        !env.STAGE_A_RUNTIME_DB_URL ||
        new URL(env.STAGE_A_RUNTIME_DB_URL).username !== "tl_runtime_binding" ||
        !env.STAGE_A_RUNTIME_TLS_CERT ||
        !env.STAGE_A_RUNTIME_TLS_KEY ||
        !plan.resources.USER_DEVICES_ENABLED
      )
        throw Error();
      parseFullAccessHosts(env.STAGE_A_RUNTIME_FULL_ACCESS_HOSTS);
    }
    const required = [
      "DATABASE_URL",
      "DATA_DIR",
      "WAKEUP_DRIVER",
      "STAGE_A_MODEL_CONNECTOR",
      "STAGE_A_SIGNER_FINGERPRINT",
    ];
    for (const key of required) if (!plan.resources[key] || !env[key]) throw Error();
    for (const [key, expected] of Object.entries(plan.resources)) {
      if (env[key] === undefined || !matches(env[key], expected)) throw Error();
    }
    for (const key of Object.keys(env)) {
      if (
        (/^TORCHLINK_/i.test(key) ||
          /^DOCUMENT_PROMOTION_HMAC_SECRET$/i.test(key) ||
          /^(?:STAGE_A_(?:MODEL|SIGNER|BILLING|EVOLUTION_|RUNTIME_)|REALTIME_DATABASE_URL|MODEL_|SIGNING_|QUEUE_|STORAGE_|PUBLIC_KEY|VAPID_|S3_|MASTER_KEY_PROVIDER|AUTH_ORIGIN|WEB_ORIGIN|TORCHLING_COMPANY_WORKSPACE_ORG)/.test(
            key,
          )) &&
        !plan.resources[key]
      )
        throw Error();
    }
    if (
      env.AGENT_RUNTIME !== plan.resolved.AGENT_RUNTIME ||
      resolved.modelAdapter !== plan.resolved.modelAdapter
    )
      throw Error();
    // A local timestamp in the Prisma adapter is interpreted in the session zone.
    // Pin both pools to UTC even on a Shanghai database host.
    for (const key of [
      "DATABASE_URL",
      "REALTIME_DATABASE_URL",
      "STAGE_A_BILLING_URL",
      "STAGE_A_RUNTIME_DB_URL",
      "STAGE_A_EVOLUTION_DB_URL",
    ]) {
      const input = env[key];
      if (!input) continue;
      const url = new URL(input);
      if (url.searchParams.has("options") || !["postgresql:", "postgres:"].includes(url.protocol))
        throw Error();
      url.searchParams.set("options", "-c timezone=UTC");
      env[key] = url.href;
    }
    if (
      (flags.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS === "1" ||
        env.STAGE_A_EVOLUTION_DB_URL ||
        flags.TORCHLING_PUBLIC_LIBRARY_WRITE === "1" ||
        flags.TORCHLING_W5_5B_ENABLED === "true" ||
        env.STAGE_A_RUNTIME_INACTIVE_SKILL_IDS !== undefined) &&
      !env.STAGE_A_PLAN_SIGNATURE
    )
      throw Error();
    if (
      env.STAGE_A_EVOLUTION_DB_URL &&
      new URL(env.STAGE_A_EVOLUTION_DB_URL).username !== "rakazo_stage_a_evolution"
    )
      throw Error();
    const accepted = immutable({
      provenance: plan.provenance,
      profile: plan.profile,
      env,
      resolved: { ...plan.resolved, flags },
      policies: plan.policies,
    });
    if (
      plan.profile === "development" &&
      env.NODE_ENV === "development" &&
      env.AGENT_RUNTIME === "pi" &&
      plan.resources.TORCHLING_COMPANY_WORKSPACE_ORG &&
      env.WEB_ORIGIN &&
      ["127.0.0.1", "localhost", "[::1]"].includes(new URL(env.WEB_ORIGIN).hostname)
    ) {
      preview = env.TORCHLING_COMPANY_WORKSPACE_ORG?.trim();
    }
    localServices.set(accepted.env, immutable(checkLocalServices(service, env, plan.resources)));
    return accepted;
  } catch (e) {
    const diagnostic =
      e instanceof CleanBootViolationError
        ? { code: e.code, profile: e.profile, violations: e.violations }
        : { code: "BOOT_INPUT_UNVERIFIED", fixEntry: "deployment/config-sources" };
    process.stderr.write(`${JSON.stringify(diagnostic)}\n`);
    process.exitCode = 1;
    return undefined;
  }
}
