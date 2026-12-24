import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cadDigest } from "@rakazo/adapters/doc-engine";
import { createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { deferred, flush } from "@rakazo/core/test-async";
import type { Db } from "@rakazo/db";
import type { CadObject, CadStored } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { Docs } from "../../routes/torchling-documents/acl-and-tickets.js";
import { mountCadSlot } from "../../routes/torchling-documents/index.js";
import type { P2Docs } from "../../routes/torchling-documents/resumable-uploads.js";
import { cadFactory, cadReservation, createCadRuntime, sourceFormat } from "./cad-runtime.js";
import {
  attachCad,
  bindLeaseClient,
  configureCad,
  sharedBudget,
  stopCad,
} from "./collab-runtime.js";

it("stays disabled without both managed infrastructure and a live lease client", async () => {
  const runtime = createCadRuntime({ org: "org" } as Docs);
  expect(runtime.available).toBe(false);
  await runtime.stop();
  expect(runtime.available).toBe(false);
});
it("binds intent and extension to the bounded source", () => {
  expect(sourceFormat("stp", "model", 200 * 2 ** 20)).toBe("step");
  expect(sourceFormat("igs", "model", 1)).toBe("iges");
  expect(() => sourceFormat("dwg", "model", 1)).toThrow("unsupported_format");
  expect(() => sourceFormat("ifc", "model", 200 * 2 ** 20 + 1)).toThrow("limit_exceeded");
});

const fixture = createCadPreviewVectors(),
  source = Buffer.from("AC1027fixture");
const saved = new Map<string, { object: CadObject; product: CadStored }>();
let schema = true;
const queued = vi.fn(),
  failed = vi.fn();
vi.mock("@rakazo/db/doc-engine", async (load) => {
  const original = await load<typeof import("@rakazo/db/doc-engine")>();
  return {
    ...original,
    hasCadSchema: async () => schema,
    engineTx: async (_pool: unknown, _org: string, f: CallableFunction) => f({}),
    withTicket: async (
      _pool: unknown,
      proof: { token: string; org: string },
      doc: string,
      _perm: string,
      f: CallableFunction,
    ) => {
      const r = {
        id: fixture.request.revisionId,
        etag: "revision-1",
        content_sha256: cadDigest(source),
        size_bytes: String(source.length),
        storage_backend: "local_managed",
      };
      return f(
        { tx: {}, asset: { current_revision_id: r.id, current_etag: r.etag, ext: "dwg" } },
        {
          org: proof.org,
          id: proof.token,
          doc_id: doc,
          bound_global_epoch: "1",
          bound_user_epoch: "1",
          expires_at: new Date(Date.now() + 120000),
        },
        r,
      );
    },
    queueCad: async () => queued(),
    stageCad: async () => {},
    failCad: async () => failed(),
    reconcileCad: async () => {},
    listCad: async () => ({ rows: [], used: 0 }),
    findCad: async (_db: unknown, s: CadObject) => saved.get(s.doc),
    publishCad: async (_db: unknown, object: CadObject, product: CadStored) =>
      saved.set(object.doc, { object, product }),
    refCad: async () => randomUUID(),
    releaseCad: async () => {},
    docLock: async () => {},
    invalidateCad: async (_db: unknown, _org: string, id: string) => saved.delete(id),
  };
});
function runtimeFixture() {
  const started = deferred(),
    finish = deferred();
  let live: AbortSignal | undefined;
  const d = {
    org: "one",
    pool: {},
    store: { backend: "local_managed", read: async () => source },
  } as unknown as Docs;
  const a = { d, doc: randomUUID(), proof: { org: d.org, token: randomUUID() } };
  const b = { ...a, proof: { ...a.proof, token: randomUUID() } };
  const input = { revisionId: fixture.request.revisionId, intent: "dxf" as const };
  const runtime = createCadRuntime(d, {
    tenants: ["one"],
    secret: randomBytes(32),
    version: 1,
    reserve: async (bytes, signal, fn) => {
      expect(bytes).toBe(4 * 2 ** 30);
      return fn(0, signal);
    },
    client: {
      health: async () => ({
        tenantQuota: 2 ** 30,
        capacity: 50 * 2 ** 30,
        available: 45 * 2 ** 30,
        profiles: { dwg: "f".repeat(64) },
        open: true,
        sealed: false,
      }),
      async convert(meta, stream, signal) {
        for await (const b of stream) expect(b).toEqual(source);
        live = signal;
        started.resolve();
        await finish.promise;
        signal.throwIfAborted();
        return {
          manifest: { ...fixture.drawing, generation: meta.loc.generation },
          digests: { dxf: "e".repeat(64) },
        };
      },
      read: async ({ length }) => Buffer.alloc(length),
      remove: async () => {},
    },
  });
  const db = {
    $queryRaw: async () => [{ fence: 1n }],
    $transaction: async (fn: CallableFunction) => fn(db),
  } as unknown as Db;
  runtime.bindLeaseClient(db);
  return { runtime, a, b, input, started, finish, live: () => live };
}
it("merges authorized requests, fences a publication and hides all generations on purge", async () => {
  const { runtime, a, b, input, started, finish } = runtimeFixture();
  try {
    const first = await runtime.open(a, input);
    await started.promise;
    const other = await runtime.open(b, input);
    expect(other.jobId).toBe(first.jobId);
    await runtime.release(a, first.jobId);
    finish.resolve();
    await flush();
    expect((await runtime.get(b, other.jobId)).status).toBe("succeeded");
    expect(
      (await runtime.part(b, other.jobId, "dxf", 2, 3, new AbortController().signal)).length,
    ).toBe(3);
    expect((await runtime.open(a, input)).jobId).toBe(other.jobId);
    await runtime.purgeDerived(a.d.org, a.doc);
    await expect(runtime.get(b, other.jobId)).rejects.toThrow();
  } finally {
    finish.resolve();
    await runtime.stop();
  }
});
it("refuses admission without SQL and aborts a running conversion on last unsubscribe", async () => {
  const { runtime, a, input, started, finish, live } = runtimeFixture();
  try {
    schema = false;
    await expect(runtime.open(a, input)).rejects.toThrow("capability_disabled");
    schema = true;
    const job = await runtime.open(a, input);
    await started.promise;
    await runtime.release(a, job.jobId);
    expect(live()?.aborted).toBe(true);
    finish.resolve();
    await flush();
    expect(saved.has(a.doc)).toBe(false);
  } finally {
    schema = true;
    finish.resolve();
    await runtime.stop();
  }
});

const health = vi.fn(),
  convert = vi.fn();
vi.mock("@rakazo/adapters/doc-engine", async (load) => ({
  ...(await load<typeof import("@rakazo/adapters/doc-engine")>()),
  cadClient: () => ({ health, convert }),
}));
const enabled = {
  DOC_CAD_ENABLED: "1",
  DOC_CAD_TENANTS: "one",
  DOC_CAD_KEY_VERSION: "1",
  DOC_CAD_KEY_HEX: randomBytes(32).toString("hex"),
};
const healthy = {
  tenantQuota: 2 ** 30,
  capacity: 50 * 2 ** 30,
  available: 45 * 2 ** 30,
  profiles: { dwg: "f".repeat(64) },
  open: true,
  sealed: false,
};
const db = {
  $queryRaw: async () => [{ fence: 1n }],
  $transaction: async (fn: CallableFunction) => fn(db),
} as unknown as Db;
const pathFor = (doc: string) => `/api/v1/torchling/doc-stream/${doc}/cad/jobs`;
const submit = (app: Hono, doc: string) =>
  app.request(pathFor(doc), {
    method: "POST",
    headers: { authorization: `Bearer ${"a".repeat(43)}` },
    body: JSON.stringify({ revisionId: fixture.request.revisionId, intent: "dxf" }),
  });

it.each(["schema", "supervisor", "volume"])(
  "keeps the real CAD mount closed without %s",
  async (missing) => {
    expect(cadFactory({ ...enabled, DOC_CAD_ENABLED: undefined }, "gate")).toBeUndefined();
    expect(cadFactory({ ...enabled, DOC_CAD_KEY_HEX: "bad" }, "gate")).toBeUndefined();
    schema = missing !== "schema";
    if (missing === "supervisor") health.mockRejectedValue(Error("unreachable"));
    else health.mockResolvedValue({ ...healthy, sealed: missing === "volume" });
    const app = new Hono(),
      d = { org: "one" } as P2Docs;
    configureCad(cadFactory(enabled, "gate")!, "gate");
    try {
      mountCadSlot(app, d, attachCad(d, new AbortController().signal));
      await bindLeaseClient(db);
      await flush();
      const response = await submit(app, randomUUID());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: "capability_disabled" });
    } finally {
      schema = true;
      await stopCad();
    }
  },
);

it("binds the real runtime and routes, charges the shared budget, purges and stops", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cad-assembly-")),
    gate = join(dir, "guard.json"),
    ledger = `${gate}.reservations`,
    at = Date.now();
  const sample = {
    at,
    available: 40 * 2 ** 30,
    peak: 20 * 2 ** 30,
    psi: 0,
    swap: 0,
    oomKills: 0,
    quota: 50 * 2 ** 30,
  };
  writeFileSync(gate, JSON.stringify({ at, sample, level: "open" }));
  const app = new Hono(),
    doc = randomUUID(),
    previous = vi.fn(async () => {}),
    live = new AbortController();
  const d = {
    org: "one",
    pool: {},
    store: { backend: "local_managed", read: async () => source },
    purgeDerived: previous,
  } as unknown as P2Docs;
  health.mockResolvedValue(healthy);
  convert.mockImplementation(async (meta, stream) => {
    expect(meta.other).toBe(5 * 2 ** 30);
    expect(JSON.parse(readFileSync(ledger, "utf8")).token).toBeTruthy();
    for await (const chunk of stream) expect(chunk).toEqual(source);
    return {
      manifest: { ...fixture.drawing, generation: meta.loc.generation },
      digests: { dxf: "e".repeat(64) },
    };
  });
  configureCad(cadFactory(enabled, gate)!, gate);
  try {
    const slot = attachCad(d, live.signal);
    mountCadSlot(app, d, slot);
    expect((await submit(app, doc)).status).toBe(503);
    await bindLeaseClient(db);
    await vi.waitFor(() => expect(slot?.available).toBe(true));
    expect((await submit(app, doc)).status).toBe(202);
    await vi.waitFor(() => expect(saved.has(doc)).toBe(true));
    expect(JSON.parse(readFileSync(ledger, "utf8")).token).toBeUndefined();
    await d.purgeDerived?.(d.org, doc);
    expect(saved.has(doc)).toBe(false);
    expect(previous).toHaveBeenCalledWith(d.org, doc);
    await stopCad();
    expect((await submit(app, doc)).status).toBe(503);
    const claim = vi.fn(() => vi.fn());
    const reserve = cadReservation(gate, live.signal, claim);
    await expect(
      reserve(4 * 2 ** 30, live.signal, async () => {
        throw Error("failed");
      }),
    ).rejects.toThrow("failed");
    expect(claim.mock.results[0]?.value).toHaveBeenCalledOnce();
    await expect(
      cadReservation(gate, live.signal, sharedBudget(gate).reserveCad)(
        4 * 2 ** 30,
        live.signal,
        vi.fn(),
      ),
    ).rejects.toThrow("resource_pressure");
  } finally {
    await stopCad();
    for (const file of [gate, ledger]) rmSync(file, { force: true });
    rmdirSync(dir);
  }
});
