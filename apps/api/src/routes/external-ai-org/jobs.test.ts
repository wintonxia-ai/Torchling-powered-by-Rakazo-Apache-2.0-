import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { clientVerification } from "@rakazo/adapters/external-ai-org";
import { inboundEventType, noticeDetail } from "@rakazo/contracts/external-ai-org";
import type { Pool } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { StreamSignals } from "./acl.js";
import { externalRoutes } from "./sessions.js";

const keys = generateKeyPairSync("ed25519");
const next = generateKeyPairSync("ed25519");
const proposed = {
  clientId: "client",
  activeKid: "nx",
  nextKid: "next",
  keys: [keys, next].map((pair, index) => ({
    kid: index ? "next" : "nx",
    publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
  })),
};
const sig = (data: string, pair = keys) =>
  sign(null, Buffer.from(data), pair.privateKey).toString("base64url");
const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const url = "https://torchling.example/api/v1/external-ai-org";
const jobId = randomUUID(),
  sessionId = randomUUID();
const submission = { sessionId, jobType: "simulation", projectId: "p", baseVersion: "DS06@R2" };
function bearer(changes: object, kid = "nx", pair = keys, alg = "EdDSA") {
  const iat = Math.floor(Date.now() / 1000);
  const header = encode({ alg, typ: "JWT", kid });
  const payload = encode({
    iss: "client",
    sub: "user_A",
    tenant: "tenant_A",
    acl_epoch: 3,
    role: "enterprise_member",
    allowed_objects: { projectIds: ["p"] },
    scope: ["companion:chat", "draft:simulation_report"],
    aud: "torchling:external-ai-org:v1",
    iat,
    exp: iat + 60,
    jti: randomUUID(),
    ...changes,
  });
  const raw = `${header}.${payload}`;
  return `Bearer ${raw}.${sig(raw, pair)}`;
}
function fixture(overrides: object = {}, rings?: object[]) {
  const dispatch = vi.fn(async () => undefined);
  const client = {
    clientId: "client",
    keyId: "nx",
    publicKey: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    runtime: {},
    status: "published",
    version: 1,
    edition: 1,
    canaryPercent: 100,
    ...overrides,
  };
  let self = false,
    stored = false,
    canceled = false;
  const events = new Map<string, string>();
  const query = async (sql: string, args: unknown[] = []) => {
    const rows = (...list: unknown[]) => ({ rows: list, rowCount: list.length });
    if (sql.includes("FROM pg_roles")) {
      self = args[2] === "tenant_A" && args[3] === "user_A";
      return rows({});
    }
    if (sql.includes("SELECT client_id AS")) return rows(client);
    if (sql.includes("FROM a_external_acl_watermarks")) return rows({ min_acl_epoch: 3 });
    if (sql.includes("FROM a_external_sessions")) return rows({ sessionId });
    if (sql.includes("SELECT callback_base"))
      return rows({
        callback_base: "https://cb.example",
        allowed_callback_hosts: ["cb.example"],
        allowed_tool_hosts: ["cb.example"],
        engine: { endpointUrl: "https://cb.example/run", allowedRoles: ["enterprise_member"] },
      });
    if (sql.includes("INSERT INTO a_external_async_jobs")) {
      stored = true;
      return rows({
        jobId,
        status: "queued",
        estimatedSec: 90,
        sessionId,
        targetResourceId: "p",
        baseVersion: "DS06@R2",
      });
    }
    if (sql.includes("a_external_async_jobs")) {
      if (!self || !stored) return rows();
      if (sql.startsWith("UPDATE")) {
        if (canceled) return rows();
        canceled = true;
      }
      return rows({
        status: canceled ? "canceled" : "queued",
        jobId,
        estimatedSec: 90,
        progressPercent: 0,
        error: null,
      });
    }
    if (sql.includes("external_event_client")) return rows({ id: "client" });
    if (sql.includes("review_routes")) return rows({ bot: "reviewer" });
    if (sql.includes("SELECT dispatch_run_id")) {
      const id = events.get(String(args[0]));
      return id ? rows({ id, same: true }) : rows();
    }
    if (sql.includes("INSERT INTO a_external_inbound_events")) {
      const id = randomUUID();
      events.set(String(args[2]), id);
      return rows({ id });
    }
    return rows();
  };
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const app = externalRoutes(
    "org",
    {
      pool,
      signals: new StreamSignals(pool),
      complete: vi.fn(),
      key: randomBytes(32),
      signer: { key: keys.privateKey, kid: "torch" },
      price: 1,
      verification: clientVerification(JSON.stringify(rings)),
    },
    dispatch,
  );
  const request = (path: string, body?: object, changes: object = {}) =>
    app.request(`https://torchling.example${path}`, {
      method: body || path.endsWith("/cancel") ? "POST" : "GET",
      headers: { authorization: bearer(changes) },
      body: body ? JSON.stringify(body) : undefined,
    });
  return { request, app, dispatch };
}
it("accepts a job immediately, checks ownership on status and reports an idempotent cancellation", async () => {
  const { request } = fixture();
  const receipt = await request("/jobs", submission);
  expect(receipt.status).toBe(202);
  expect(await receipt.json()).toEqual({
    jobId,
    sessionId,
    status: "queued",
    estimatedSec: 90,
    targetResourceId: "p",
    baseVersion: "DS06@R2",
  });
  const path = `/jobs/${jobId}`;
  for (const changes of [{ tenant: "tenant_B" }, { sub: "user_B" }]) {
    expect((await request(path, undefined, changes)).status).toBe(404);
    expect((await request(`${path}/cancel`, {}, changes)).status).toBe(404);
  }
  expect(await (await request(path)).json()).toMatchObject({
    status: "queued",
    progressPercent: 0,
  });
  expect((await request(`${path}/cancel`, { reason: "x".repeat(201) })).status).toBe(400);
  expect(await (await request(`${path}/cancel`)).json()).toEqual({
    jobId,
    status: "canceled",
    canceled: true,
  });
  expect(await (await request(`${path}/cancel`, { reason: "retry" })).json()).toMatchObject({
    canceled: false,
  });
});
it("checks the epoch, role, resource scope and UTF-8 context before queuing", async () => {
  const { request } = fixture();
  expect((await request("/jobs", submission, { acl_epoch: 2 })).status).toBe(401);
  expect((await request("/jobs", submission, { role: "enterprise_readonly" })).status).toBe(403);
  expect((await request("/jobs", { ...submission, projectId: "other" })).status).toBe(403);
  const res = await request("/jobs", {
    ...submission,
    pageContext: { route: "/", tab: "测".repeat(3000) },
  });
  expect(await res.json()).toEqual({ code: "PAGE_CONTEXT_TOO_LARGE" });
});
function webhook(type: string, age = 0, kid = "nx", pair = keys) {
  const eventId = randomUUID(),
    timestamp = String(Math.floor(Date.now() / 1000) - age);
  const body = JSON.stringify({
    eventId,
    eventType: type,
    extTenantId: "nx_pool_parttime",
    extUserId: "bd",
    resourceId: "lead",
    resourceVersion: "v3",
    occurredAt: new Date().toISOString(),
    summary: "提报",
    payload: { leadId: "lead" },
  });
  const path = "/events/inbound";
  const data = [
    "POST",
    path,
    timestamp,
    eventId,
    createHash("sha256").update(body).digest("hex"),
  ].join("\n");
  const headers = {
    "Idempotency-Key": eventId,
    "X-Nexus-Key-Id": kid,
    "X-Nexus-Timestamp": timestamp,
    "X-Nexus-Signature": `ed25519=${sig(data, pair)}`,
  };
  return { path, body, headers, method: "POST", eventId };
}
it.each(inboundEventType.options)(
  "verifies %s and reuses its receipt without dispatching twice",
  async (type) => {
    const { app, dispatch } = fixture(),
      r = webhook(type);
    const first = await app.request(r.path, r),
      second = await app.request(r.path, r);
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    const a = await first.json();
    expect(await second.json()).toEqual({
      ...a,
      deduped: true,
      deduplicated: true,
      eventId: r.eventId,
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ targetBotId: "reviewer" }),
    );
  },
);
it("rejects altered bytes, changed paths, expired signatures, internal credentials and oversized events", async () => {
  const { app, dispatch } = fixture(),
    r = webhook("asset.pack.submitted");
  expect((await app.request(r.path, { ...r, body: `${r.body} ` })).status).toBe(401);
  expect((await app.request(r.path, webhook("asset.pack.submitted", 62))).status).toBe(401);
  expect((await app.request(r.path, { ...r, headers: { ...r.headers, Cookie: "" } })).status).toBe(
    403,
  );
  expect((await app.request(r.path, { ...r, body: "x".repeat(65537) })).status).toBe(413);
  const changed = sig(
    [
      "POST",
      new URL(url + r.path).pathname,
      r.headers["X-Nexus-Timestamp"],
      r.eventId,
      createHash("sha256").update(r.body).digest("hex"),
    ].join("\n"),
  );
  expect(
    (
      await app.request(r.path, {
        ...r,
        headers: { ...r.headers, "X-Nexus-Signature": `ed25519=${changed}` },
      })
    ).status,
  ).toBe(401);
  expect(dispatch).not.toHaveBeenCalled();
});

const probe = { role: "enterprise_readonly", scope: ["external:health:read"], allowed_objects: {} };
const detail = {
  reason: "maintenance",
  displayMessage: "计划维护，请稍后再试。",
  contactHint: "请联系值班人员",
  retryAfterSeconds: 120,
};
it("preserves both offline codes and projects the same public detail on health", async () => {
  const { request } = fixture({ status: "offline", offlineNotice: JSON.stringify(detail) }, [
    proposed,
  ]);
  const response = await request("/jobs", submission);
  expect(response.status).toBe(503);
  expect(response.headers.get("Retry-After")).toBe("120");
  expect(await response.json()).toEqual({
    code: "SERVICE_OFFLINE",
    error: { code: "SERVICE_OFFLINE", message: detail.displayMessage, offlineNotice: detail },
  });
  const health = await request("/health", undefined, probe);
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({
    status: "offline",
    publishedEdition: "1",
    canaryEnabled: false,
    offlineNotice: detail.displayMessage,
    offlineNoticeDetail: detail,
    contractVersion: "1.1",
    clientId: "client",
    activeKids: ["nx", "next"],
  });
});
it("rejects markup, platform names and invalid text on both fields and sanitizes old notices", async () => {
  for (const unsafe of [
    "<b>pause</b>",
    "**down**",
    "[help](https://example.invalid)",
    "1. item",
    "Torchling",
    "Ｒａｋａｚｏ",
    "yan sheng",
    "炬灵",
    "焱盛",
    "a\u0000b",
    "\ud800",
  ]) {
    for (const field of ["displayMessage", "contactHint"])
      expect(noticeDetail.safeParse({ ...detail, [field]: unsafe }).success).toBe(false);
  }
  expect(noticeDetail.safeParse({ ...detail, contactHint: "x".repeat(121) }).success).toBe(false);
  expect(noticeDetail.safeParse({ ...detail, displayMessage: "x".repeat(201) }).success).toBe(
    false,
  );
  const { request } = fixture({ status: "offline", offlineNotice: "<b>Torchling</b>" });
  const res = await request("/jobs", submission);
  expect(res.headers.get("Retry-After")).toBe("60");
  expect(await res.json()).toMatchObject({
    error: { offlineNotice: { reason: "paused", displayMessage: "服务已暂停，请稍后再试。" } },
  });
  expect(await (await request("/health", undefined, probe)).text()).not.toMatch(/<b>|Torchling/);
});
it("returns online on the legacy single-key registration and reports explicit revocation on webhooks", async () => {
  const online = await fixture().request("/health", undefined, probe);
  expect(await online.json()).toEqual({
    status: "online",
    publishedEdition: "1",
    canaryEnabled: false,
    offlineNotice: null,
    contractVersion: "1.1",
    clientId: "client",
    activeKids: ["nx"],
  });
  const revoked = { reason: "revoked", displayMessage: "授权已撤销。" };
  const { app } = fixture({ status: "offline", offlineNotice: JSON.stringify(revoked) });
  const event = webhook("microgrid.control.requested");
  const result = await app.request(event.path, event);
  expect(result.status).toBe(503);
  expect(await result.json()).toMatchObject({
    code: "SERVICE_OFFLINE",
    error: { offlineNotice: revoked },
  });
});
it("reports exhausted budgets separately from per-user throttling", async () => {
  const { request } = fixture({ dailyBudgetMicros: 0 });
  const res = await request("/jobs", submission);
  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({
    error: { offlineNotice: { reason: "quota_exhausted" } },
  });
  expect(await (await request("/health", undefined, probe)).json()).toMatchObject({
    status: "offline",
    offlineNoticeDetail: { reason: "quota_exhausted" },
  });
});
it("exposes only the public allowlist to a 60 second probe, never granting chat", async () => {
  const { request } = fixture({
    canaryPercent: 25,
    orgId: "private",
    spaceId: "private",
    nodes: [{ botId: "private" }],
  });
  const iat = Math.floor(Date.now() / 1000);
  const res = await request("/health", undefined, { ...probe, iat, exp: iat + 60 });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    status: "degraded",
    publishedEdition: "1",
    canaryEnabled: true,
    offlineNotice: null,
    contractVersion: "1.1",
    clientId: "client",
    activeKids: ["nx"],
  });
  for (const bad of [
    { role: "platform_super_admin" },
    { role: "enterprise_admin" },
    { scope: ["companion:chat"] },
    { scope: [...probe.scope, "companion:chat"] },
  ])
    expect((await request("/health", undefined, { ...probe, ...bad })).status).toBe(403);
  for (const bad of [
    { scope: "external:health:read" },
    { iat, exp: iat + 61 },
    { iat: iat - 60, exp: iat },
  ])
    expect((await request("/health", undefined, { ...probe, ...bad })).status).toBe(401);
  expect((await request("/jobs", submission, probe)).status).toBe(403);
});
it("uses the key id and client binding on JWT and inbound events through promotion and retirement", async () => {
  for (const config of [proposed, { ...proposed, activeKid: "next", nextKid: undefined }]) {
    const { app } = fixture({}, [config]);
    for (const [kid, pair] of [
      ["nx", keys],
      ["next", next],
    ] as const) {
      const jwt = bearer({}, kid, pair);
      expect(
        (
          await app.request("https://test.invalid/jobs", {
            method: "POST",
            body: JSON.stringify(submission),
            headers: { authorization: jwt },
          })
        ).status,
      ).toBe(202);
      const event = webhook("asset.pack.submitted", 0, kid, pair);
      expect((await app.request(event.path, event)).status).toBe(202);
    }
    expect(
      (
        await app.request("https://test.invalid/health", {
          headers: { authorization: bearer(probe, "next", keys) },
        })
      ).status,
    ).toBe(401);
  }
  const { request, app } = fixture({}, [
    { clientId: "client", activeKid: "next", keys: proposed.keys.slice(1) },
  ]);
  expect((await request("/health", undefined, probe)).status).toBe(401);
  const event = webhook("asset.pack.submitted");
  expect((await app.request(event.path, event)).status).toBe(401);
  expect(() =>
    clientVerification(JSON.stringify([proposed, { ...proposed, clientId: "other" }])),
  ).toThrow();
});
it("refuses algorithm downgrades even when the Ed25519 signature bytes are genuine", async () => {
  const { app } = fixture();
  for (const alg of ["none", "HS256", "HMAC-SHA256"]) {
    const authorization = bearer(probe, "nx", keys, alg);
    expect(
      (await app.request("https://test.invalid/health", { headers: { authorization } })).status,
    ).toBe(401);
    const event = webhook("asset.pack.submitted");
    event.headers["X-Nexus-Signature"] = event.headers["X-Nexus-Signature"].replace("ed25519", alg);
    expect((await app.request(event.path, event)).status).toBe(401);
  }
});
