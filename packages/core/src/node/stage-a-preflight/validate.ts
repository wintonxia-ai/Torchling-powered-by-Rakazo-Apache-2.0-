import { isProxy } from "node:util/types";
import type { BootPolicy, BootProfile } from "./profile.js";
// These IDs refer to separately provisioned resources. Only the trusted resolver can
// attest the binding of an actual resource to an ID. Never infer it from a URL or default.
export function bootPolicy(profile: BootProfile): BootPolicy {
  return Object.freeze({
    configSource: `${profile}-config`,
    keySource: `${profile}-keystore`,
    dataSource: `${profile}:data-source`,
    storage: `${profile}:storage`,
    queue: `${profile}:queue`,
    modelConnector: `${profile}:model`,
    keyTrustDomain: `${profile}-keys`,
    modelEndpoint: `${profile}:pi`,
    signingMaterial: `${profile}:signer`,
  } as const);
}

const diagnostics = {
  profile: ["Unknown deployment profile.", "deployment/profile"],
  source: ["Missing or unapproved configuration source.", "deployment/config-sources"],
  keyTrustDomain: ["Unverified key trust domain.", "keystore/trust-domain"],
  dataSource: ["Data source belongs to a different or unknown profile.", "deployment/data-source"],
  storage: ["Storage binding cannot be verified.", "deployment/storage"],
  queue: ["Queue binding cannot be verified.", "deployment/queue"],
  modelConnector: ["Model connection cannot be verified.", "models/connector"],
  runtime: ["Unapproved agent runtime.", "models/agent-runtime"],
  model: ["Unapproved model adapter or endpoint.", "models/adapter-and-endpoint"],
  signingMaterial: ["Unverified signing material.", "keystore/signing-key"],
  flags: ["Unapproved or missing server flag inventory.", "deployment/server-flags"],
  webFlags: ["Unapproved or missing web build flag inventory.", "web/build-manifest"],
  config: ["Malformed or undeclared configuration.", "deployment/resolved-config"],
} as const;

type Category = keyof typeof diagnostics;
type ReportProfile = BootProfile | "unknown";

export interface CleanBootViolation {
  readonly category: Category;
  readonly sanitizedReason: string;
  readonly fixEntry: string;
}

export type CleanBootEvaluation =
  | { readonly ok: true; readonly profile: BootProfile; readonly violations: readonly [] }
  | {
      readonly ok: false;
      readonly profile: ReportProfile;
      readonly violations: readonly CleanBootViolation[];
    };

export function violation(category: Category): CleanBootViolation {
  const [sanitizedReason, fixEntry] = diagnostics[category];
  return { category, sanitizedReason, fixEntry };
}

function knownProfile(profile: unknown): ReportProfile {
  return profile === "production" || profile === "demo" || profile === "development"
    ? profile
    : "unknown";
}

export class CleanBootViolationError extends Error {
  readonly code = "CLEAN_BOOT_REJECTED";
  readonly profile: ReportProfile;
  readonly violations: readonly CleanBootViolation[];

  constructor(profile: ReportProfile, violations: readonly CleanBootViolation[]) {
    super("Clean boot rejected. Check the listed configuration entries.");
    this.name = "CleanBootViolationError";
    this.profile = knownProfile(profile);
    this.violations = violations.map(({ category }) =>
      violation(
        typeof category === "string" && Object.hasOwn(diagnostics, category) ? category : "config",
      ),
    );
  }
}

// The boundary accepts plain data only. Reject getters, proxies and inherited fields
// without invoking a resolver, coercion hook or a caller-supplied exception formatter.
function record(input: unknown): Record<string, unknown> | undefined {
  if (input === null || typeof input !== "object" || isProxy(input)) return;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) return;
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== "string" || !field?.enumerable || !("value" in field)) return;
    result[key] = field.value;
  }
  return result;
}

function strings(input: unknown): string[] | undefined {
  if (isProxy(input) || !Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype)
    return;
  // Include the own length property. Sparse arrays and extra metadata must not pass.
  if (Reflect.ownKeys(input).length !== input.length + 1) return;
  const items: string[] = [];
  for (let i = 0; i < input.length; i++) {
    const field = Object.getOwnPropertyDescriptor(input, i);
    if (!field?.enumerable || typeof field.value !== "string") return;
    items.push(field.value);
  }
  return items;
}

function sourceViolations(policy: BootPolicy, input: unknown): CleanBootViolation[] {
  const provenance = record(input);
  const sources = strings(provenance?.sources);
  const violations: CleanBootViolation[] = [];
  if (
    !provenance ||
    Object.keys(provenance).length !== 2 ||
    !sources?.includes(policy.configSource) ||
    !sources.includes(policy.keySource) ||
    sources.some((source) => source !== policy.configSource && source !== policy.keySource)
  ) {
    violations.push(violation("source"));
  }
  if (provenance?.keyTrustDomain !== policy.keyTrustDomain) {
    violations.push(violation("keyTrustDomain"));
  }
  return violations;
}

/** Call this BEFORE opening any configuration source. The final gate repeats it. */
export function assertCleanBootSources(profile: unknown, provenance: unknown): void {
  const selected = knownProfile(profile);
  if (selected === "unknown") throw new CleanBootViolationError(selected, [violation("profile")]);
  const violations = sourceViolations(bootPolicy(selected), provenance);
  if (violations.length) throw new CleanBootViolationError(selected, violations);
}

const serverTestFlags = [
  "TORCHLING_ISOLATED_DRAFTS",
  "TORCHLING_ISOLATED_WORK_BINDING",
  "TORCHLING_LOCAL_ORCA_HOST",
  "TORCHLING_TEST_CUSTOMER_PORTAL",
  "TORCHLING_LOCAL_OPENHANDS_PORTAL",
  "TORCHLING_ENGINEERING_TEST_USER",
];
const webTestFlags = ["VITE_TORCHLING_ISOLATED_GOVERNANCE"];

function validFlags(input: unknown, profile: BootProfile, web: boolean): boolean {
  const map = record(input);
  if (!map) return false;
  const testFlags = web ? webTestFlags : serverTestFlags;
  const releaseFlag = web ? "VITE_TORCHLING_V3" : "TORCHLING_PRODUCTION_GOVERNANCE";
  if (map.TORCHLING_PUBLIC_LIBRARY_WRITE === "1" && map.TORCHLING_PUBLIC_LIBRARY_READ !== "1")
    return false;
  if (
    map.TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES === "1" &&
    map.TORCHLING_PUBLIC_LIBRARY_WRITE !== "1"
  )
    return false;
  return Object.entries(map).every(([name, value]) => {
    if (!web && profile === "development" && name === "TORCHLING_W5_5B_ENABLED")
      return value === "true" || value === "false";
    if (value !== "1" && value !== "0" && typeof value !== "boolean") return false;
    if (
      !web &&
      (name === "TORCHLING_WORK_ONE_HOP_DELEGATION" ||
        name === "TORCHLING_AI_ORG_EVOLUTION_PROPOSALS")
    )
      return value === "1" || value === "0";
    if (!web && profile === "development") {
      if (name === "TORCHLING_PUBLIC_LIBRARY_READ") return value === "1";
      if (
        name === "TORCHLING_PUBLIC_LIBRARY_WRITE" ||
        name === "TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES"
      )
        return value === "0" || value === "1";
    }
    // Presence alone is disallowed in production, including an ostensibly disabled switch.
    return name === releaseFlag || (profile !== "production" && testFlags.includes(name));
  });
}

function validWebBundle(input: unknown, profile: BootProfile): boolean {
  const manifest = record(input);
  if (!manifest) return false;
  if (!("flags" in manifest || "testFlags" in manifest)) return validFlags(manifest, profile, true);
  const tests = strings(manifest.testFlags);
  return (
    Object.keys(manifest).length === 2 &&
    validFlags(manifest.flags, profile, true) &&
    !!tests &&
    tests.every((name) => profile !== "production" && webTestFlags.includes(name))
  );
}

/** Scan the effective flag map or the complete flag inventory emitted with the bundle. */
export function assertCleanWebBundleFlags(envOrManifest: unknown, profile: unknown): void {
  const selected = knownProfile(profile);
  if (selected === "unknown") throw new CleanBootViolationError(selected, [violation("profile")]);
  if (!validWebBundle(envOrManifest, selected)) {
    throw new CleanBootViolationError(selected, [violation("webFlags")]);
  }
}

const dimensions = ["dataSource", "storage", "queue", "modelConnector", "keyTrustDomain"] as const;
const fields = new Set<string>([
  ...dimensions,
  "AGENT_RUNTIME",
  "modelAdapter",
  "modelEndpoint",
  "signingMaterial",
  "flags",
  "webFlags",
]);

export function evaluateCleanBoot(
  profile: unknown,
  resolved: unknown,
  provenance: unknown,
): CleanBootEvaluation {
  const selected = knownProfile(profile);
  if (selected === "unknown")
    return { ok: false, profile: selected, violations: [violation("profile")] };
  const policy = bootPolicy(selected);
  const violations = sourceViolations(policy, provenance);
  if (violations.length) return { ok: false, profile: selected, violations };

  const config = record(resolved);
  if (!config) return { ok: false, profile: selected, violations: [violation("config")] };
  if (Object.keys(config).some((name) => !fields.has(name))) violations.push(violation("config"));
  for (const dimension of dimensions) {
    if (config[dimension] !== policy[dimension]) violations.push(violation(dimension));
  }
  const production = selected === "production";
  if (config.AGENT_RUNTIME !== "pi" && (production || config.AGENT_RUNTIME !== "scripted")) {
    violations.push(violation("runtime"));
  }
  const adapter = config.modelAdapter;
  if (
    (adapter !== "pi" && (production || (adapter !== "mock" && adapter !== "fake"))) ||
    config.modelEndpoint !== policy.modelEndpoint
  ) {
    violations.push(violation("model"));
  }
  if (config.signingMaterial !== policy.signingMaterial)
    violations.push(violation("signingMaterial"));
  if (!validFlags(config.flags, selected, false)) violations.push(violation("flags"));
  if (!validWebBundle(config.webFlags, selected)) violations.push(violation("webFlags"));
  return violations.length
    ? { ok: false, profile: selected, violations }
    : { ok: true, profile: selected, violations: [] };
}

export function assertCleanBoot(profile: unknown, resolved: unknown, provenance: unknown): void {
  const result = evaluateCleanBoot(profile, resolved, provenance);
  if (!result.ok) throw new CleanBootViolationError(result.profile, result.violations);
}
