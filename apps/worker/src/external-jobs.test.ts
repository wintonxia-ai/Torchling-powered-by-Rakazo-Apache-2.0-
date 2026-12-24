import { createHash, generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { publicAddress } from "@rakazo/adapters/external-ai-org";
import type { Pool, PoolClient } from "@rakazo/db";
import type { Delivery, LeasedJob } from "@rakazo/db/external-ai-org";
import { callbackDrain, claimDelivery, settleDelivery } from "@rakazo/db/external-ai-org";
import { expect, it, vi } from "vitest";
import { executeJob } from "./external-async-jobs.js";
import {
  deliver,
  deliveryResult,
  processDelivery,
  signedDelivery,
} from "./external-callback-outbox.js";

const keys = generateKeyPairSync("ed25519"),
  signer = { key: keys.privateKey, kid: "torch" };
const signal = new AbortController().signal;
const entry: Delivery = {
  orgId: "org",
  clientId: "client",
  kind: "decision_writeback",
  seq: "1",
  key: randomUUID(),
  version: "DS06@R2",
  url: "https://cb.example/api/callbacks/decisions/apply",
  hosts: ["cb.example"],
  payload: { decision: "accept" },
  attempts: 1,
};
const job: LeasedJob = {
  orgId: "org",
  clientId: "client",
  sessionId: randomUUID(),
  projectId: "p",
  extTenantId: "t",
  extUserId: "u",
  jobId: randomUUID(),
  schemeId: null,
  leaseToken: randomUUID(),
  jobType: "simulation",
  baseVersion: "v3",
  engine: { url: "https://engine.example/sim", hosts: ["engine.example"] },
  input: { role: "enterprise_member", epoch: 4, attachmentId: null },
};
const report = {
  schemaId: "nx.simulation_report.v1",
  schemaVersion: "1.0.0",
  applyMode: "memory_preview_only",
  draftId: randomUUID(),
  summary: "done",
  data: { steps: 35040, metrics: { irr: 0.142 } },
};
it("signs exact POST path, timestamp, decision idempotency key and body hash and quotes opaque If-Match once", () => {
  const { body, headers } = signedDelivery(entry, signer);
  const key = `decision:${entry.key}`;
  expect(headers["Idempotency-Key"]).toBe(key);
  expect(headers["If-Match"]).toBe('"DS06@R2"');
  const data = [
    "POST",
    "/api/callbacks/decisions/apply",
    headers["X-Torchling-Timestamp"],
    key,
    createHash("sha256").update(body).digest("hex"),
  ].join("\n");
  expect(
    verify(
      null,
      Buffer.from(data),
      keys.publicKey,
      Buffer.from(headers["X-Torchling-Signature"].slice(8), "base64url"),
    ),
  ).toBe(true);
});
it("keeps the completion digest stable across retries and rejects pre-checked flags at any depth", () => {
  const payload = {
    jobId: job.jobId,
    clientId: "client",
    extTenantId: "t",
    extUserId: "u",
    projectId: "p",
    sessionId: job.sessionId,
    baseVersion: "v3",
    status: "succeeded",
    resultType: "structured_draft",
    payload: report,
    error: null,
    completedAt: new Date().toISOString(),
  };
  const receipt: Delivery = {
    ...entry,
    kind: "job_complete",
    key: job.jobId,
    url: "https://cb.example/ai-jobs/complete",
    version: null,
    payload,
  };
  const first = signedDelivery(receipt, signer),
    retry = signedDelivery({ ...receipt, attempts: 2 }, signer);
  expect(first.headers["Idempotency-Key"]).toBe(
    `${job.jobId}:${createHash("sha256").update(first.body).digest("hex")}`,
  );
  expect(retry.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
  expect(() =>
    signedDelivery({ ...entry, payload: { details: [{ disclaimerPreChecked: true }] } }, signer),
  ).toThrow();
});
it("stores a 412 as a terminal conflict before alerting and does not retry", async () => {
  const calls: string[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.startsWith("UPDATE")) {
      expect(params).toEqual(["1", 1, "conflict_412", 412, "VERSION_CONFLICT", 0]);
      calls.push("stored");
    }
    if (sql === "COMMIT") calls.push("commit");
    return { rowCount: 1 };
  };
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  await processDelivery(
    pool,
    { ...entry, exhausted: false },
    signer,
    signal,
    (notice) => {
      expect(notice.status).toBe("conflict_412");
      calls.push("alert");
    },
    async (_url, _stop, _max, headers, _body, status) => {
      expect(headers["If-Match"]).toBe('"DS06@R2"');
      calls.push("post");
      status?.(412);
      return Buffer.alloc(0);
    },
  );
  expect(calls).toEqual(["post", "stored", "commit", "alert"]);
});
it("backs off transient failures on the frozen schedule and stops after eight attempts", async () => {
  expect([1, 2, 3, 4, 5, 6, 7].map((n) => deliveryResult(n, 503).delay)).toEqual([
    1, 3, 10, 30, 120, 600, 600,
  ]);
  expect(deliveryResult(8, 503).status).toBe("dead_letter");
  expect(deliveryResult(2, 429).status).toBe("pending");
  expect(deliveryResult(1, 401).status).toBe("dead_letter");
  expect(deliveryResult(1, 204).status).toBe("succeeded");
  expect(
    (
      await deliver(entry, signer, signal, async () => {
        throw Error("timeout");
      })
    ).status,
  ).toBe("pending");
});
it("blocks unregistered destinations, metadata, mixed private DNS and redirects", async () => {
  const send = vi.fn(async () => Buffer.alloc(0));
  for (const host of ["127.0.0.1", "169.254.169.254", "localhost", "evil.example"]) {
    const blocked = await deliver(
      {
        ...entry,
        url: `https://${host}/decisions/apply`,
        hosts: host === "evil.example" ? entry.hosts : [host],
      },
      signer,
      signal,
      send,
    );
    expect(blocked.status).toBe("dead_letter");
  }
  expect(send).not.toHaveBeenCalled();
  expect(() => publicAddress([{ address: "8.8.8.8" }, { address: "10.0.0.1" }])).toThrow();
  expect(deliveryResult(1, 307).status).toBe("dead_letter");
});
it("passes the ACL epoch and abort signal to the simulation engine and validates the result", async () => {
  const result = await executeJob(job, signer, signal, async (_url, s, _max, h, body) => {
    expect(h["X-Ext-Acl-Epoch"]).toBe("4");
    expect(h["X-Ext-Tenant-Id"]).toBe("t");
    expect(h["X-Ext-User-Id"]).toBe("u");
    expect(JSON.parse(body ?? "{}").steps).toBe(35040);
    expect(s.aborted).toBe(false);
    return Buffer.from(JSON.stringify(report));
  });
  expect(result).toEqual(report);
  const ac = new AbortController();
  await expect(
    executeJob(job, signer, ac.signal, async (_url, s) => {
      ac.abort();
      s.throwIfAborted();
      return Buffer.alloc(0);
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
});
it("accepts a complete multi-page document only for the authorized attachment", async () => {
  const pdf: LeasedJob = {
    ...job,
    jobType: "pdf_parse",
    input: { ...job.input, attachmentId: "doc" },
  };
  const value = {
    attachmentId: "doc",
    totalPages: 2,
    summary: "pdf",
    pages: [
      { page: 1, text: "a" },
      { page: 2, text: "b" },
    ],
  };
  const send = async () => Buffer.from(JSON.stringify(value));
  expect(await executeJob(pdf, signer, signal, send)).toEqual(value);
  value.attachmentId = "wrong";
  await expect(executeJob(pdf, signer, signal, send)).rejects.toThrow("SCHEMA_VALIDATION_FAILED");
});

it("marks leases and retries by kid and prevents a false drain on unknown deliveries", async () => {
  const stamps: string[] = [];
  const stats = { pending: 1, delivering: 0, unclassified: 0, unsigned: 2, microgrid: 0 };
  const db = {
    release: vi.fn(),
    query: async (sql: string, args: unknown[] = []) => {
      if (sql.startsWith("WITH due")) stamps.push(String(args[0]));
      if (sql.startsWith("UPDATE")) stamps.push(String(args[4]));
      if (sql.startsWith("WITH outstanding")) {
        expect(args).toEqual(["org", "old"]);
        expect(sql).toContain("transaction_read_only");
        return { rows: [stats] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const pool = { connect: async () => db } as unknown as Pool;
  await claimDelivery(pool, "org", "old");
  await settleDelivery(pool, entry, deliveryResult(1, 503), "old");
  expect(stamps).toEqual(["kid=old", "HTTP_503|kid=old"]);
  const read = () => callbackDrain(db as unknown as PoolClient, "org", "old");
  expect((await read()).drained).toBe(false);
  stats.pending = 0;
  stats.unclassified = 1;
  expect((await read()).drained).toBe(false);
  stats.unclassified = 0;
  stats.microgrid = 1;
  expect(await read()).toMatchObject({ drained: true, firstSwitchReady: false });
  stats.microgrid = 0;
  expect((await read()).firstSwitchReady).toBe(true);
});
