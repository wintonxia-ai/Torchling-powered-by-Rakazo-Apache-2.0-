import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { BootProfile, BootProvenance, ResolvedBootConfig } from "./index.js";
import {
  assertCleanBoot,
  assertCleanBootSources,
  assertCleanWebBundleFlags,
  CleanBootViolationError,
  evaluateCleanBoot,
} from "./index.js";

const profiles = ["production", "development", "demo"] as const;
const dimensions = ["dataSource", "storage", "queue", "modelConnector", "keyTrustDomain"] as const;
const marker = "FAKE_SECRET_MARKER_9981";

function sample(profile: BootProfile = "production") {
  const provenance: BootProvenance = {
    sources: [`${profile}-config`, `${profile}-keystore`],
    keyTrustDomain: `${profile}-keys`,
  };
  const resolved: ResolvedBootConfig = {
    dataSource: `${profile}:data-source`,
    storage: `${profile}:storage`,
    queue: `${profile}:queue`,
    modelConnector: `${profile}:model`,
    keyTrustDomain: `${profile}-keys`,
    AGENT_RUNTIME: "pi",
    modelAdapter: "pi",
    modelEndpoint: `${profile}:pi`,
    signingMaterial: `${profile}:signer`,
    flags: {},
    webFlags: { flags: { VITE_TORCHLING_V3: "1" }, testFlags: [] },
  };
  return { profile, resolved, provenance };
}

const { resolved, provenance } = sample();

describe("development library and Wave 5B", () => {
  const read = "TORCHLING_PUBLIC_LIBRARY_READ",
    write = "TORCHLING_PUBLIC_LIBRARY_WRITE",
    review = "TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES",
    five = "TORCHLING_W5_5B_ENABLED";
  function accepts(profile: BootProfile, flags: unknown) {
    const plan = sample(profile);
    return evaluateCleanBoot(profile, { ...plan.resolved, flags }, plan.provenance).ok;
  }
  it("allows signed server combinations only in development", () => {
    for (const [w, g] of [
      ["0", "0"],
      ["1", "0"],
      ["1", "1"],
    ] as const) {
      const flags = { [read]: "1", [write]: w, [review]: g, [five]: "true" };
      expect(accepts("development", flags)).toBe(true);
      for (const p of ["demo", "production"] as const) expect(accepts(p, flags)).toBe(false);
      for (const [key, value] of Object.entries(flags))
        expect(() => assertCleanWebBundleFlags({ [key]: value }, "development")).toThrow();
    }
  });
  it("rejects disconnected gates and switch aliases", () => {
    for (const flags of [
      { [review]: "1", [read]: "1" },
      { [write]: "1" },
      { [read]: "1", [write]: true },
      { [five]: "1" },
      { [five]: true },
    ])
      expect(accepts("development", flags)).toBe(false);
  });
});
describe("signed one-hop flag", () => {
  const name = "TORCHLING_WORK_ONE_HOP_DELEGATION";
  it("allows explicit string states on the server", () => {
    for (const value of ["0", "1"])
      assertCleanBoot("production", { ...resolved, flags: { [name]: value } }, provenance);
  });
  it("rejects boolean aliases and lookalikes", () => {
    for (const flags of [
      { [name]: true },
      { [name]: false },
      { [name]: "true" },
      { [name + "S"]: "1" },
    ]) {
      expect(evaluateCleanBoot("production", { ...resolved, flags }, provenance).ok).toBe(false);
    }
  });
  it("does not expose delegation control to a web build", () => {
    expect(
      evaluateCleanBoot(
        "development",
        { ...sample("development").resolved, webFlags: { flags: { [name]: "1" }, testFlags: [] } },
        sample("development").provenance,
      ).ok,
    ).toBe(false);
  });
});

describe("source gate and closed configuration schema", () => {
  it.each(profiles)("accepts matching %s bindings without mutating the input", (profile) => {
    const input = sample(profile);
    assertCleanBootSources(profile, input.provenance);
    assertCleanBoot(profile, input.resolved, input.provenance);
    expect(evaluateCleanBoot(profile, input.resolved, input.provenance)).toEqual({
      ok: true,
      profile,
      violations: [],
    });
    expect(input).toEqual(sample(profile));
  });

  it("refuses a bad source before inspecting any resolved value", () => {
    let inspected = false;
    const untrusted = { ...provenance, sources: [...provenance.sources, "unknown"] };
    const config = new Proxy(resolved, {
      ownKeys() {
        inspected = true;
        throw new Error(marker);
      },
    });
    expect(() => assertCleanBootSources("production", untrusted)).toThrow(CleanBootViolationError);
    const result = evaluateCleanBoot("production", config, untrusted);
    expect(result.violations.map((v) => v.category)).toEqual(["source"]);
    expect(inspected).toBe(false);
  });

  it("refuses missing, sparse, mixed, unregistered or incomplete source evidence", () => {
    for (const sources of [
      undefined,
      null,
      [],
      Array(1),
      "production-config",
      ["production-keystore"],
      ["production-config"],
      ["production-config", "demo-config"],
      ["production-config", "local-env"],
      ["production-config", null],
    ]) {
      expect(() => assertCleanBootSources("production", { ...provenance, sources })).toThrow(
        CleanBootViolationError,
      );
    }
    for (const input of [
      null,
      {},
      { sources: provenance.sources },
      { ...provenance, fallback: "development" },
    ]) {
      expect(evaluateCleanBoot("production", resolved, input).ok).toBe(false);
    }
  });

  it("requires the entire final inventory and rejects fallback metadata", () => {
    for (const field of Object.keys(resolved)) {
      const partial = { ...resolved };
      Reflect.deleteProperty(partial, field);
      expect(evaluateCleanBoot("production", partial, provenance).ok, field).toBe(false);
    }
    expect(evaluateCleanBoot("production", { ...resolved, fallback: "demo" }, provenance).ok).toBe(
      false,
    );
  });

  it("never executes accessors or accepts inherited, hidden or symbolic configuration", () => {
    let reads = 0;
    const flags = Object.defineProperty({}, "X", {
      enumerable: true,
      get() {
        reads++;
        throw new Error(marker);
      },
    });
    for (const value of [
      flags,
      Object.create({ TORCHLING_ISOLATED_DRAFTS: true }),
      Object.defineProperty({}, "hidden", { value: true }),
      { [Symbol()]: true },
      new Proxy({}, {}),
      [],
      false,
      null,
    ]) {
      expect(evaluateCleanBoot("production", { ...resolved, flags: value }, provenance).ok).toBe(
        false,
      );
    }
    expect(reads).toBe(0);
  });

  it("never echoes attacker-controlled names, values, errors or credentials", () => {
    const bad = {
      ...resolved,
      [marker]: marker,
      dataSource: `postgres://user:${marker}@invalid/db`,
      flags: { [marker]: marker },
      modelEndpoint: `https://invalid/?token=${marker}`,
      signingMaterial: marker,
      webFlags: { testFlags: [marker] },
    };
    for (const [profile, source] of [
      ["production", provenance],
      [marker, provenance],
      ["production", { sources: [marker], keyTrustDomain: marker }],
    ] as const) {
      const result = evaluateCleanBoot(profile, bad, source);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain(marker);
      let thrown: unknown;
      try {
        assertCleanBoot(profile, bad, source);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(CleanBootViolationError);
      if (!(thrown instanceof CleanBootViolationError)) throw new Error("Expected refusal.");
      expect(thrown.code).toBe("CLEAN_BOOT_REJECTED");
      expect(thrown.profile).toBe(profile === marker ? "unknown" : profile);
      expect(thrown.violations).toEqual(result.violations);
      expect([thrown.message, thrown.stack, JSON.stringify(thrown)].join(" ")).not.toContain(
        marker,
      );
    }
  });
});

describe("five independent bindings", () => {
  for (const profile of profiles) {
    for (const other of profiles) {
      if (other === profile) continue;
      it(`rejects each ${other} binding or source in ${profile}`, () => {
        const home = sample(profile);
        const foreign = sample(other);
        for (const dimension of dimensions) {
          const mixed = { ...home.resolved, [dimension]: foreign.resolved[dimension] };
          const result = evaluateCleanBoot(profile, mixed, home.provenance);
          expect(result.violations.map((v) => v.category)).toEqual([dimension]);
        }
        expect(evaluateCleanBoot(profile, home.resolved, foreign.provenance).ok).toBe(false);
      });
    }
  }
});

describe("web build inventory", () => {
  it("distinguishes declared release flags from any test switch or unknown input", () => {
    assertCleanWebBundleFlags({ VITE_TORCHLING_V3: "1" }, "production");
    assertCleanWebBundleFlags({ VITE_TORCHLING_ISOLATED_GOVERNANCE: "1" }, "demo");
    for (const value of ["0", "false", false, "", undefined, 1, true]) {
      expect(() =>
        assertCleanWebBundleFlags({ VITE_TORCHLING_ISOLATED_GOVERNANCE: value }, "production"),
      ).toThrow(CleanBootViolationError);
    }
    for (const input of [
      undefined,
      null,
      [],
      { flags: {} },
      { testFlags: [] },
      { VITE_NEW_TEST: "1" },
      { flags: {}, testFlags: [marker] },
      { flags: {}, testFlags: [], fallback: true },
    ]) {
      expect(() => assertCleanWebBundleFlags(input, "production")).toThrow(CleanBootViolationError);
    }
    expect(() => assertCleanWebBundleFlags({}, marker)).toThrow(CleanBootViolationError);
  });

  it("allows only registered nonproduction test selectors in the matching profile", () => {
    const demo = sample("demo");
    assertCleanBoot(
      "demo",
      {
        ...demo.resolved,
        AGENT_RUNTIME: "scripted",
        modelAdapter: "fake",
        flags: { TORCHLING_ISOLATED_DRAFTS: "1" },
      },
      demo.provenance,
    );
  });
});

const probe = fileURLToPath(
  new URL("../../../../../scripts/stage-a/runtime/check-clean-boot.mts", import.meta.url),
);
const idle = {
  startupImports: 0,
  logExports: 0,
  pools: 0,
  queueConnections: 0,
  consumers: 0,
  listening: 0,
  modelClients: 0,
  externalCalls: 0,
};

function runProbe(input: string) {
  const result = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", probe], {
    env: { NODE_ENV: "production" },
    input,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.stdout + result.stderr).not.toContain(marker);
  return result;
}

function refused(input: unknown, category: string) {
  const child = runProbe(JSON.stringify(input));
  expect(child.status).toBe(1);
  expect(child.stdout).toBe("");
  expect(JSON.parse(child.stderr)).toMatchObject({
    ...idle,
    ok: false,
    code: "CLEAN_BOOT_REJECTED",
    violations: [
      {
        category,
        sanitizedReason: expect.stringMatching(/\S/),
        fixEntry: expect.stringMatching(/\S/),
      },
    ],
  });
}

describe("RT-27 isolated startup processes", () => {
  it.each([
    "TORCHLING_ISOLATED_DRAFTS",
    "TORCHLING_ISOLATED_WORK_BINDING",
    "TORCHLING_LOCAL_ORCA_HOST",
    "TORCHLING_TEST_CUSTOMER_PORTAL",
    "TORCHLING_UNREGISTERED_TEST",
  ])("blocks %s before startup", (name) => {
    refused({ ...sample(), resolved: { ...resolved, flags: { [name]: "1" } } }, "flags");
  });

  it.each([
    ["web switch", { webFlags: { VITE_TORCHLING_ISOLATED_GOVERNANCE: "1" } }, "webFlags"],
    [
      "compiled test manifest",
      { webFlags: { flags: {}, testFlags: ["VITE_TORCHLING_ISOLATED_GOVERNANCE"] } },
      "webFlags",
    ],
    ["scripted", { AGENT_RUNTIME: "scripted" }, "runtime"],
    ["mock adapter", { modelAdapter: "mock" }, "model"],
    ["fake adapter", { modelAdapter: "fake" }, "model"],
    ["stub endpoint", { modelEndpoint: `https://stub.invalid/?token=${marker}` }, "model"],
    ["demo endpoint", { modelEndpoint: "demo:pi" }, "model"],
    ["temporary demo public key", { signingMaterial: "demo:signer" }, "signingMaterial"],
    ["test signing material", { signingMaterial: `TEST-KEY-${marker}` }, "signingMaterial"],
    ["wrong resolved trust domain", { keyTrustDomain: "development-keys" }, "keyTrustDomain"],
    [
      "fallback data source",
      { dataSource: `postgres://test:${marker}@demo.invalid/db` },
      "dataSource",
    ],
    ["fallback storage", { storage: "demo:storage" }, "storage"],
  ] as const)("rejects %s with zero observed startup effects", (_name, patch, category) => {
    refused({ ...sample(), resolved: { ...resolved, ...patch } }, category);
  });

  it.each(["unknown", "unregistered", "development-config", "demo-keystore"])(
    "blocks source %s",
    (source) => {
      refused(
        { ...sample(), provenance: { ...provenance, sources: [...provenance.sources, source] } },
        "source",
      );
    },
  );

  it("rejects undeclared sources", () => {
    refused({ ...sample(), provenance: { keyTrustDomain: provenance.keyTrustDomain } }, "source");
  });

  it("rejects an untrusted signing origin even with a clean final signer", () => {
    refused(
      { ...sample(), provenance: { ...provenance, keyTrustDomain: "demo-keys" } },
      "keyTrustDomain",
    );
  });

  it.each(["development", "demo"] as const)("blocks a foreign queue in %s", (profile) => {
    const home = sample(profile);
    const other = sample(profile === "demo" ? "development" : "demo");
    refused({ ...home, resolved: { ...home.resolved, queue: other.resolved.queue } }, "queue");
  });

  it("suppresses parser excerpts on malformed input", () => {
    const child = runProbe(`{"profile":"${marker}`);
    expect(child.status).toBe(2);
    expect(child.stdout).toBe("");
    expect(JSON.parse(child.stderr)).toMatchObject({ ...idle, code: "PROBE_FAILED" });
  });

  it("executes the deferred module exactly once for clean production", () => {
    const child = runProbe(JSON.stringify(sample()));
    expect(child.status).toBe(0);
    expect(child.stderr).toBe("");
    expect(JSON.parse(child.stdout)).toEqual({
      ok: true,
      startupImports: 1,
      logExports: 1,
      pools: 1,
      queueConnections: 1,
      consumers: 1,
      listening: 1,
      modelClients: 1,
      externalCalls: 1,
    });
  });
});

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { checkSnapshot, signedLocalServices } from "./snapshot.js";

describe("Signed integration and document resources", () => {
  it.each(["development", "production"] as const)(
    "binds TorchLink and document keys without logging values in %s",
    (profile) => {
      const plan = sample(profile);
      const folder = mkdtempSync(join(tmpdir(), "torchlink-boot-"));
      const file = join(folder, "plan");
      const web = join(folder, "web");
      const original = process.env;
      const exit = process.exitCode;
      const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
      const hash = (s: string) => createHash("sha256").update(s).digest("hex");
      const resources = {
        DATABASE_URL: "postgresql://rakazo_app@localhost/db",
        DATA_DIR: folder,
        WAKEUP_DRIVER: "local",
        STAGE_A_MODEL_CONNECTOR: "local",
        STAGE_A_SIGNER_FINGERPRINT: "local",
        WEB_ORIGIN: profile === "development" ? "http://127.0.0.1:53134" : "https://web.invalid",
      };
      const rawWeb = JSON.stringify(plan.resolved.webFlags);
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      function configure(inputs: Record<string, string>, extra: object = {}) {
        const raw = JSON.stringify({
          ...plan,
          ...extra,
          resources: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, hash(v)])),
          webManifestDigest: hash(rawWeb),
        });
        writeFileSync(file, raw);
        process.env = {
          ...inputs,
          NODE_ENV: profile,
          AGENT_RUNTIME: "pi",
          STAGE_A_BOOT_PLAN: file,
          STAGE_A_WEB_INVENTORY: web,
          ...(profile === "production" && {
            STAGE_A_PLAN_PUBLIC_KEY: publicKey
              .export({ format: "der", type: "spki" })
              .toString("base64"),
            STAGE_A_PLAN_SIGNATURE: sign(null, Buffer.from(raw), privateKey).toString("base64"),
          }),
        };
      }
      try {
        writeFileSync(web, rawWeb);
        if (profile === "production") {
          const stt = {
            origin: "http://127.0.0.1:18181",
            model: "sensevoice-small-int8",
            version: "1",
            credential: "company-stt",
          };
          configure(
            {
              ...resources,
              TORCHLING_COMPANY_WORKSPACE_ORG: "isolated",
              MODEL_LOCAL_SERVICES: JSON.stringify({ stt }),
            },
            { resolved: { ...plan.resolved, flags: { TORCHLING_PRODUCTION_GOVERNANCE: "1" } } },
          );
          process.env.TORCHLING_PRODUCTION_GOVERNANCE = "1";
          const verified = checkSnapshot("api")!;
          expect(signedLocalServices(verified.env)?.voice?.stt).toEqual(stt);
          expect(signedLocalServices({ ...verified.env })).toBeUndefined();
          expect(signedLocalServices(process.env)).toBeUndefined();
          expect(checkSnapshot("worker")).toBeUndefined();
          process.env.MODEL_LOCAL_SERVICES += " ";
          expect(checkSnapshot("api")).toBeUndefined();
        }
        configure(resources);
        expect(checkSnapshot()?.profile).toBe(profile);
        const full = {
          ...resources,
          STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH: "1",
          STAGE_A_RUNTIME_FULL_ACCESS_HOSTS: JSON.stringify([
            {
              orgId: "org",
              homeSpaceId: "home",
              userId: "user",
              deviceId: "computer",
              nodeKind: "local",
              agentId: "xiaomi",
              protocolVersion: "acp-v1",
              version: "3.0.4",
              installationKind: "native",
              rootRef: "1".repeat(64),
              binaryDigest: "2".repeat(64),
              hostDigest: "3".repeat(64),
              policyRevision: "rev1",
              expiresAt: "2099-01-01T00:00:00.000Z",
            },
          ]),
          STAGE_A_RUNTIME_DB_URL: "postgresql://tl_runtime_binding@localhost/db",
          STAGE_A_RUNTIME_TLS_CERT: "cert",
          STAGE_A_RUNTIME_TLS_KEY: "key",
          USER_DEVICES_ENABLED: "true",
        };
        configure(full);
        expect(checkSnapshot("api")?.profile).toBe(profile === "production" ? profile : undefined);
        expect(checkSnapshot("worker")).toBeUndefined();
        process.env.STAGE_A_RUNTIME_FULL_ACCESS_HOSTS += " ";
        expect(checkSnapshot()).toBeUndefined();
        configure({ ...full, STAGE_A_RUNTIME_FULL_ACCESS_HOSTS: "[]" });
        expect(checkSnapshot()).toBeUndefined();
        configure({ ...full, STAGE_A_RUNTIME_DB_URL: resources.DATABASE_URL });
        expect(checkSnapshot()).toBeUndefined();
        for (const value of ["", "0", "1"]) {
          configure({ ...resources, STAGE_A_RUNTIME_LOOPBACK: value });
          if (profile === "production") {
            expect(checkSnapshot()).toBeUndefined();
            expect(process.exitCode).toBe(1);
          } else {
            expect(checkSnapshot()?.profile).toBe(profile);
          }
        }
        if (profile === "production") {
          configure(resources, { STAGE_A_RUNTIME_LOOPBACK: false });
          expect(checkSnapshot()).toBeUndefined();
          configure(resources);
          process.env.stage_a_runtime_loopback = "";
          expect(checkSnapshot()).toBeUndefined();
        }
        configure(resources);
        process.env.DOCUMENT_PROMOTION_HMAC_SECRET = marker;
        expect(checkSnapshot()).toBeUndefined();
        configure({ ...resources, DOCUMENT_PROMOTION_HMAC_SECRET: marker });
        expect(checkSnapshot()?.profile).toBe(profile);
        process.env.DOCUMENT_PROMOTION_HMAC_SECRET = marker + "changed";
        expect(checkSnapshot()).toBeUndefined();
        delete process.env.DOCUMENT_PROMOTION_HMAC_SECRET;
        expect(checkSnapshot()).toBeUndefined();
        configure(resources);
        process.env.document_promotion_hmac_secret = "";
        expect(checkSnapshot()).toBeUndefined();
        delete process.env.document_promotion_hmac_secret;
        process.env.TORCHLINK_BFF_BASE_URL = "https://bff.invalid";
        expect(checkSnapshot()).toBeUndefined();
        configure({ ...resources, TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM: marker });
        expect(checkSnapshot()?.profile).toBe(profile);
        process.env.torchlink_future = "";
        expect(checkSnapshot()).toBeUndefined();
        delete process.env.torchlink_future;
        process.env.TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM = `${marker}changed`;
        expect(checkSnapshot()).toBeUndefined();
        delete process.env.TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM;
        expect(checkSnapshot()).toBeUndefined();
        expect(JSON.stringify(stderr.mock.calls)).not.toContain(marker);
      } finally {
        process.env = original;
        process.exitCode = exit;
        stderr.mockRestore();
        unlinkSync(file);
        unlinkSync(web);
        rmdirSync(folder);
      }
    },
  );
});

describe("evolution deployment", () => {
  const flag = "TORCHLING_AI_ORG_EVOLUTION_PROPOSALS";
  it("defaults to no enrollment", () =>
    expect(evaluateCleanBoot("production", resolved, provenance).ok).toBe(true));
  it("rejects aliases, booleans and web enrollment", () => {
    for (const value of [true, "yes", "2"])
      expect(
        evaluateCleanBoot("production", { ...resolved, flags: { [flag]: value } }, provenance).ok,
      ).toBe(false);
    for (const key of [flag, "VITE_" + flag])
      expect(() => assertCleanWebBundleFlags({ [key]: "1" }, "development")).toThrow();
  });
  it("pins the signed confirmation pool, rejects tampering and forces UTC", () => {
    const folder = mkdtempSync(join(tmpdir(), "ep-boot-")),
      file = join(folder, "plan"),
      web = join(folder, "web");
    const original = process.env,
      exit = process.exitCode;
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const hash = (s: string) => createHash("sha256").update(s).digest("hex");
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const resources = {
      DATABASE_URL: "postgresql://rakazo_app@localhost/db",
      DATA_DIR: folder,
      WAKEUP_DRIVER: "local",
      STAGE_A_MODEL_CONNECTOR: "local",
      STAGE_A_SIGNER_FINGERPRINT: "local",
      STAGE_A_EVOLUTION_DB_URL: "postgresql://rakazo_stage_a_evolution@localhost/db",
    };
    const flags = { [flag]: "1" };
    const rawWeb = JSON.stringify(resolved.webFlags);
    const raw = JSON.stringify({
      ...sample(),
      resolved: { ...resolved, flags },
      resources: Object.fromEntries(Object.entries(resources).map(([k, v]) => [k, hash(v)])),
      webManifestDigest: hash(rawWeb),
    });
    try {
      writeFileSync(file, raw);
      writeFileSync(web, rawWeb);
      process.env = {
        ...flags,
        ...resources,
        NODE_ENV: "production",
        AGENT_RUNTIME: "pi",
        STAGE_A_BOOT_PLAN: file,
        STAGE_A_WEB_INVENTORY: web,
        STAGE_A_PLAN_PUBLIC_KEY: publicKey
          .export({ format: "der", type: "spki" })
          .toString("base64"),
        STAGE_A_PLAN_SIGNATURE: sign(null, Buffer.from(raw), privateKey).toString("base64"),
      };
      expect(
        new URL(checkSnapshot()!.env.STAGE_A_EVOLUTION_DB_URL!).searchParams.get("options"),
      ).toBe("-c timezone=UTC");
      process.env.STAGE_A_EVOLUTION_DB_URL += "/other";
      expect(checkSnapshot()).toBeUndefined();
      process.env.STAGE_A_EVOLUTION_DB_URL = resources.STAGE_A_EVOLUTION_DB_URL;
      writeFileSync(file, raw + " ");
      expect(checkSnapshot()).toBeUndefined();
    } finally {
      process.env = original;
      process.exitCode = exit;
      stderr.mockRestore();
      unlinkSync(file);
      unlinkSync(web);
      rmdirSync(folder);
    }
  });
});
