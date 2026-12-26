import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileMime } from "@rakazo/adapters/doc-engine";
import type { DocumentOpenTicket } from "@rakazo/contracts/doc-engine";
import { afterEach, expect, it } from "vitest";
import { signOfficeJwt } from "../../../../../packages/adapters/src/providers/office/onlyoffice/jwt.js";
import type { Docs } from "../../routes/torchling-documents/acl-and-tickets.js";
import { describeTicket } from "../../routes/torchling-documents/collab-session.js";
import { assembleCollab, collabFactories } from "./collab-runtime.js";

const stops: AbortController[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const stop of stops) stop.abort();
  stops.length = 0;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const key = () => randomBytes(32).toString("hex");
const nativeEnv = () => ({
  DOC_COLLAB_ENABLED: "1",
  DOC_NATIVE_RPC_URL: "https://native.example",
  DOC_COLLAB_CONTROL_KEY: key(),
  DOC_NATIVE_RPC_KEY: key(),
});
const officeEnv = () => ({
  DOC_OFFICE_RPC_KEY: key(),
  DOC_OFFICE_KEY_SECRET: key(),
  DOC_OFFICE_PRIVATE_ORIGIN: "https://private.example",
  DOC_OFFICE_SERVER_ORIGIN: "https://editor.example",
  RAKAZO_DOCUMENT_ORIGIN: "https://host.example",
  DOCUMENT_OFFICE_JWT_SECRET: key(),
});

function ticket(ext: string, extra: Partial<DocumentOpenTicket> = {}) {
  return {
    docId: randomUUID(),
    derivedPerm: "edit",
    ext,
    detectedMime: fileMime(`source.${ext}`) ?? "",
    sizeBytes: 42,
    saveUrl: "/legacy-save",
    sourceLabel: "private_disk",
    expiresAt: new Date(Date.now() + 120000).toISOString(),
    ...extra,
  } as DocumentOpenTicket;
}

async function assembled(env: NodeJS.ProcessEnv) {
  const stop = new AbortController();
  stops.push(stop);
  const factories = collabFactories(env, stop.signal);
  expect(factories).toBeTruthy();
  const root = await mkdtemp(join(tmpdir(), "collab-gate-"));
  roots.push(root);
  const gate = join(root, "gate.json");
  await writeFile(gate, JSON.stringify({ at: Date.now(), level: "open" }));
  const d = { org: randomUUID(), origin: "https://app.example.test" } as Docs;
  const { app, ports } = assembleCollab(d, {
    factories: factories!,
    keys: { yjs: env.DOC_NATIVE_RPC_KEY, office: env.DOC_OFFICE_RPC_KEY },
    gate,
    privatePort: 8178,
  });
  return { d, app, ports, factories: factories! };
}

it("keeps both collab tracks off unless DOC_COLLAB_ENABLED is 1", () => {
  const stop = new AbortController();
  expect(collabFactories({}, stop.signal)).toBeUndefined();
  expect(collabFactories({ ...nativeEnv(), DOC_COLLAB_ENABLED: "0" }, stop.signal)).toBeUndefined();
});

it("defaults to the live dual-track factories when Office collab is unset or not 0", () => {
  const stop = new AbortController();
  stops.push(stop);
  const env = { ...nativeEnv(), ...officeEnv() };
  for (const flag of [undefined, "1", "false"]) {
    const factories = collabFactories(
      flag === undefined ? env : { ...env, DOC_OFFICE_COLLAB_ENABLED: flag },
      stop.signal,
    )!;
    expect(factories.createNativePort).toBeTypeOf("function");
    expect(factories.createOfficePort).toBeTypeOf("function");
    expect(factories.officeProvider).toBeTruthy();
    expect(factories.mountOfficePrivate).toBeTypeOf("function");
  }
  expect(() => collabFactories(nativeEnv(), stop.signal)).toThrow();
});

it("opens only native Yjs when DOC_OFFICE_COLLAB_ENABLED is 0", async () => {
  const env = {
    ...nativeEnv(),
    DOC_OFFICE_COLLAB_ENABLED: "0",
    DOC_OFFICE_PRIVATE_ORIGIN: "placeholder",
    DOC_OFFICE_KEY_SECRET: "short",
  };
  const { d, app, ports, factories } = await assembled(env);
  expect(factories.createNativePort).toBeTypeOf("function");
  expect(factories.createOfficePort).toBeUndefined();
  expect(factories.officeProvider).toBeUndefined();
  expect(factories.mountOfficePrivate).toBeUndefined();
  expect(ports.yjs?.engine).toBe("yjs");
  expect(ports.office).toBeUndefined();
  expect(d.collab?.ports.yjs).toBe(ports.yjs);
  expect(d.collab?.ports.office).toBeUndefined();
  expect(d.collab?.officeConfig).toBeUndefined();
  for (const ext of ["native", "torchdoc", "tldoc", "torchling"])
    expect(describeTicket(d, ticket(ext))).toMatchObject({
      saveUrl: undefined,
      collab: { engine: "yjs" },
    });
  for (const ext of ["docx", "xlsx", "pptx"]) {
    const open = ticket(ext);
    expect(describeTicket(d, open)).toBe(open);
    expect(describeTicket(d, open).saveUrl).toBe("/legacy-save");
    expect("collab" in describeTicket(d, open)).toBe(false);
  }
  expect((await app.request("/office-host")).status).toBe(404);
  expect((await app.request("/callback", { method: "POST" })).status).toBe(404);
  expect((await app.request("/DownloadFile/fixture")).status).toBe(404);
});

it("still mounts Office tickets on the default dual-track path", async () => {
  const env = { ...nativeEnv(), ...officeEnv() };
  const { d, ports } = await assembled(env);
  expect(ports.yjs?.engine).toBe("yjs");
  expect(ports.office?.engine).toBe("office");
  expect(describeTicket(d, ticket("native"))).toMatchObject({ collab: { engine: "yjs" } });
  expect(describeTicket(d, ticket("docx"))).toMatchObject({
    saveUrl: undefined,
    collab: { engine: "office" },
  });
});

it("rejects Yjs-only startup when native collab settings are incomplete", () => {
  const stop = new AbortController();
  expect(() =>
    collabFactories(
      { ...nativeEnv(), DOC_OFFICE_COLLAB_ENABLED: "0", DOC_COLLAB_CONTROL_KEY: "short" },
      stop.signal,
    ),
  ).toThrow("BAD_COLLAB_SETTINGS");
});

it("wires Daqing-style internal server + public document origin and keeps /office-host CSP strict", async () => {
  const jwtSecret = key();
  const env = {
    ...nativeEnv(),
    ...officeEnv(),
    DOC_OFFICE_PRIVATE_ORIGIN: "https://collab-private.torchling.internal:13443",
    DOC_OFFICE_SERVER_ORIGIN: "https://docs-internal.torchling.internal:13444",
    RAKAZO_DOCUMENT_ORIGIN: "https://docs.torchling.com",
    DOCUMENT_OFFICE_JWT_SECRET: jwtSecret,
  };
  const { app, factories } = await assembled(env);
  const secrets = {
    browser: Buffer.from(jwtSecret),
    command: Buffer.from(jwtSecret),
    inbox: Buffer.from(jwtSecret),
    outbox: Buffer.from(jwtSecret),
  };
  const signedRequest = async (body: Record<string, unknown>) => {
    const bodyToken = await signOfficeJwt("outbox", { ...body, operation: "callback" }, secrets);
    const raw = { ...body, token: bodyToken };
    const headerToken = await signOfficeJwt("outbox", { payload: raw }, secrets);
    return new Request("https://collab-private.torchling.internal:13443/callback", {
      method: "POST",
      headers: { authorization: `Bearer ${headerToken}`, "content-type": "application/json" },
      body: JSON.stringify(raw),
    });
  };
  await expect(
    factories.officeProvider!.verifyCallback(
      await signedRequest({
        key: "k1",
        status: 2,
        users: ["p1"],
        url: "https://docs.torchling.com/cache/files/data/k1/output.docx/output.docx?md5=1&expires=2",
      }),
    ),
  ).resolves.toMatchObject({ kind: "final", documentKey: "k1" });
  await expect(
    factories.officeProvider!.verifyCallback(
      await signedRequest({
        key: "k1",
        status: 2,
        users: ["p1"],
        url: "https://other.internal:13444/cache/files/data/k1/output.docx",
      }),
    ),
  ).rejects.toThrow("OFFICE_DOWNLOAD_TARGET");

  const hostRes = await app.request("/office-host", {
    headers: { authorization: `Bearer ${env.DOC_OFFICE_RPC_KEY}` },
  });
  expect(hostRes.status).toBe(200);
  const csp = hostRes.headers.get("content-security-policy") ?? "";
  expect(csp).toMatch(/script-src 'nonce-[^']+' 'self'/);
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(csp).toContain("img-src 'self' data:");
  expect(csp).toContain("font-src 'self' data:");
  expect(csp).toContain("form-action 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(hostRes.headers.get("permissions-policy") ?? "").toContain("camera=()");
  expect(hostRes.headers.get("permissions-policy") ?? "").not.toContain("unload");
  const html = await hostRes.text();
  expect(html).toContain('<link rel="icon" href="data:,">');
  expect(html).toContain('onDocumentReady:()=>report("torchling.office.ready")');
  expect(html).toContain('onError:()=>report("torchling.office.disconnect")');
  expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  expect(html).toContain('addEventListener("pagehide"');
  expect(html).not.toContain('addEventListener("unload"');
});
