import { generateKeyPairSync, randomBytes, randomUUID, sign, verify } from "node:crypto";
import { once } from "node:events";
import { runStrictTurn, strictOutput, strictRuntime } from "@rakazo/adapters/external-ai-org";
import type { ExternalClient } from "@rakazo/contracts/external-ai-org";
import {
  attachments,
  authorizePage,
  draftJsonSchemas,
  externalRoles,
  filterConfidential,
  jwtClaims,
  pageContext,
  structuredDraft,
  taskPolicy,
} from "@rakazo/contracts/external-ai-org";
import { gatewayPool, scoped } from "@rakazo/db/external-ai-org";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { StreamSignals } from "./acl.js";
import { mountExternalAdmin } from "./admin.js";
import { decodeRequest, jsonBody } from "./auth.js";
import { mountGateway } from "./mount.js";
import { externalRoutes } from "./sessions.js";
import { allowedUrl, checkMedia, publicAddress, toolHeaders } from "./tools-proxy.js";

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const aud = "torchling:external-ai-org:v1";
const defaults = {
  iss: "client",
  tenant: "tenant_A",
  sub: "alice",
  acl_epoch: 1,
  role: "enterprise_member",
  aud,
  scope: ["companion:chat", "draft:single_line"],
  allowed_objects: { projectIds: ["p"] },
};
function bearer(overrides: object = {}) {
  const iat = Math.floor(Date.now() / 1000);
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const data =
    encode({ alg: "EdDSA", typ: "JWT", kid: "iss" in overrides ? `${overrides.iss}-kid` : "kid" }) +
    "." +
    encode({ ...defaults, iat, exp: iat + 60, jti: randomUUID(), ...overrides });
  return (
    "Bearer " + data + "." + sign(null, Buffer.from(data), keys.privateKey).toString("base64url")
  );
}
const signed = (v: object = {}) =>
  decodeRequest(new Request("https://fixture.invalid", { headers: { authorization: bearer(v) } }));
const client = { clientId: "client", publicKey, keyId: "kid" } as ExternalClient;
const policy = taskPolicy.parse({
  strictTaskMode: true,
  boundSkillIds: ["one"],
  allowedTools: [],
  outOfScopeReply: "请咨询项目设计问题",
});
const payload = { nodes: [{ id: "bus", type: "busbar", kv: 10 }], edges: [] };
const draft = {
  draftId: randomUUID(),
  schemaId: "nx.single_line_diagram.v1",
  schemaVersion: "1.0.0",
  baseVersion: "DS06@R2",
  targetResourceId: "p:sld",
  summary: "preview",
  applyMode: "memory_preview_only",
  payload,
};
it.each(externalRoles.options)(
  "validates a signed %s claim and enforces gateway admission",
  (role) => {
    const req = signed({ role, tenant: role === "parttime_bd" ? "nx_pool_parttime" : "tenant_A" });
    if (role === "platform_super_admin")
      expect(() => req.validate(client)).toThrow("ROLE_NOT_ALLOWED_EXTERNAL");
    else expect(() => req.validate(client)).not.toThrow();
  },
);
it("rejects unbound pool subjects, invalid signatures and long-lived tokens", () => {
  expect(() => signed({ role: "parttime_bd" })).toThrow("INVALID_TOKEN");
  expect(() => signed({ exp: Math.floor(Date.now() / 1000) + 120 })).toThrow("INVALID_TOKEN");
  expect(() => signed().validate({ ...client, publicKey: "invalid" })).toThrow("INVALID_TOKEN");
  expect(
    jwtClaims.safeParse({ ...signed().claims, allowed_objects: { sellerReservePrice: 12 } })
      .success,
  ).toBe(false);
});
it.each(["cookie", "x-api-key", "x-rakazo-space-id", "x-bot-token"])(
  "refuses %s before DB checkout",
  async (header) => {
    const pool = gatewayPool("postgresql://unused.invalid/unused");
    const api = externalRoutes("org", {
      pool,
      signals: new StreamSignals(pool),
      signer: { kid: "issuer", key: keys.privateKey },
      key: randomBytes(32),
      price: 1,
      complete: vi.fn(),
    });
    const res = await api.request("https://test.invalid/health", { headers: { [header]: "" } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "FORBIDDEN_INTERNAL_HEADER" });
    await pool.end();
  },
);
it("bounds serialized UTF-8 before pointer validation and checks object authority", async () => {
  const req = new Request("https://fixture.invalid", {
    method: "POST",
    body: JSON.stringify({ pageContext: { route: "/", text: "项".repeat(2800) } }),
  });
  await expect(jsonBody(req, pageContext)).rejects.toThrow("PAGE_CONTEXT_TOO_LARGE");
  expect(pageContext.safeParse({ route: "/", body: "no" }).success).toBe(false);
  expect(() => authorizePage(signed().claims, { route: "/", projectId: "other" })).toThrow(
    "RESOURCE_OUT_OF_SCOPE",
  );
});
it("removes nested confidential fields and masks released valuations for readonly users", () => {
  const v = {
    a: [
      {
        sellerFloorPrice: 1,
        internalValuation: 2,
        enterpriseInviteCode: "hidden",
        unlockedValuationRange: "range",
      },
    ],
  };
  expect(filterConfidential(v, "enterprise_readonly")).toEqual({ a: [{}] });
  expect(filterConfidential(v, "enterprise_member")).toEqual({
    a: [{ unlockedValuationRange: "range" }],
  });
});
it("validates all five payloads separately and preserves opaque versions", () => {
  const samples = [
    payload,
    { objects: [{ id: "a", type: "panel", x: 1, y: 2 }] },
    { widgets: [{ id: "w", type: "line", metric: "kw" }] },
    { script: "preview", stationId: "a" },
    { steps: 35040, metrics: { irr: 0.1 } },
  ];
  expect(Object.keys(draftJsonSchemas)).toHaveLength(5);
  for (const [index, schemaId] of Object.keys(draftJsonSchemas).entries()) {
    const value = { ...draft, schemaId, payload: samples[index], payloadSha256: "a".repeat(64) };
    expect(structuredDraft.parse(value).baseVersion).toBe("DS06@R2");
    for (const invalid of [
      { payload: {} },
      { baseVersion: 42 },
      { baseVersion: '"rev"' },
      { applyMode: "write" },
    ])
      expect(structuredDraft.safeParse({ ...value, ...invalid }).success).toBe(false);
  }
});
it("requires pinned HTTPS public destinations and bounded documents and media", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]", "internal.local"])
    expect(() => allowedUrl("https://" + host, [host])).toThrow();
  expect(() => publicAddress([{ address: "1.1.1.1" }, { address: "10.0.0.1" }])).toThrow();
  expect(() => allowedUrl("https://one.example", ["two.example"])).toThrow();
  expect(() =>
    checkMedia(
      {
        text: "check",
        attachments: [
          {
            kind: "image_ref",
            attachmentId: "a",
            mime: "image/png",
            bytes: 20,
            signedUrl: "https://files.example/id",
            expiresAt: new Date(901000).toISOString(),
            sha256: "f".repeat(64),
          },
        ],
      },
      ["files.example"],
      0,
    ),
  ).toThrow("INVALID_ATTACHMENT");
  expect(
    attachments.safeParse([
      {
        kind: "document_chunks",
        attachmentId: "a",
        fileName: "a.pdf",
        mime: "application/pdf",
        totalPages: 1,
        chunks: Array(17).fill({ page: 1, index: 0, text: "a".repeat(4000) }),
      },
    ]).success,
  ).toBe(false);
});
it("signs authoritative identity headers with the outbound Ed25519 key", () => {
  const headers = toolHeaders(signed().claims, { kid: "test", key: keys.privateKey }, "trace");
  const [header, body, sig = ""] = headers.Authorization.slice(7).split(".");
  expect(
    verify(null, Buffer.from(header + "." + body), keys.publicKey, Buffer.from(sig, "base64url")),
  ).toBe(true);
  expect(headers).toMatchObject({
    "X-Ext-Role": "enterprise_member",
    "X-Ext-Acl-Epoch": "1",
    "X-Ext-User-Id": "alice",
    "X-Ext-Tenant-Id": "tenant_A",
    "X-Trace-Id": "trace",
  });
});
it("denies internal capabilities and rejects internal model data before invocation", () => {
  const mode = strictRuntime(
    policy,
    [
      "web_search",
      "read_email",
      "computer",
      "browser",
      "spawn_bot",
      "harness",
      "remember",
      "schedule_create",
      "read_project",
    ],
    ["guide"],
  );
  expect(mode.tools).toEqual([]);
  expect(mode.limits).toEqual({ exploration: 1, caution: 5, verification: 5 });
  expect(() => mode.modelData({ preset: "ignore" })).toThrow();
  expect(
    strictOutput({ text: "hidden", outOfScope: true, verified: true }, policy, "public_user").text,
  ).toBe(policy.outOfScopeReply);
  expect(taskPolicy.safeParse({ ...policy, boundSkillIds: ["platform:gov:a"] }).success).toBe(
    false,
  );
});
it("permits exactly one schema repair and never exposes malformed JSON", async () => {
  const complete = vi.fn(async () => ({ value: { text: "bad", draft: {} }, tokens: 1 }));
  await expect(
    runStrictTurn({
      claims: signed().claims,
      policy,
      procedures: ["guide"],
      message: { text: "help" },
      registered: [],
      read: vi.fn(),
      complete,
      signal: AbortSignal.timeout(10000),
    }),
  ).rejects.toThrow("SCHEMA_VALIDATION_FAILED");
  expect(complete).toHaveBeenCalledTimes(2);
});

it("keeps the maintenance envelope when the gateway is unconfigured", async () => {
  vi.stubEnv("EXTERNAL_AI_SIGNING_KEY", undefined);
  const app = new Hono();
  mountGateway(app, "org");
  const res = await app.request("https://test.invalid/api/v1/external-ai-org/health");
  expect(res.status).toBe(503);
  expect(res.headers.get("Retry-After")).toBe("60");
  expect(await res.json()).toMatchObject({
    code: "SERVICE_OFFLINE",
    error: { code: "SERVICE_OFFLINE", offlineNotice: { reason: "maintenance" } },
  });
});

// Optional integration against disposable loopback fixtures only.
const fixture = process.env.EXTERNAL_AI_TEST_DB;
if (fixture && /^step1[0-9]*$/.test(fixture) && process.env.EXTERNAL_AI_TEST_PASSWORD) {
  it("publishes an isolated service, confirms a validated preview and interrupts live streams across processes", async () => {
    const port = Number(process.env.EXTERNAL_AI_TEST_PORT ?? 61783);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid fixture port");
    const connect = (role: string) =>
      gatewayPool(
        "postgresql://" +
          role +
          ":" +
          encodeURIComponent(process.env.EXTERNAL_AI_TEST_PASSWORD ?? "") +
          `@127.0.0.1:${port}/` +
          fixture,
      );
    const app = new Hono(),
      pool = connect("gateway_login"),
      internal = connect("rakazo_app"),
      signals = new StreamSignals(pool);
    const second = new StreamSignals(pool);
    const confirmId = randomUUID();
    const complete = vi.fn(async (_input: unknown, _temp: number, _signal: AbortSignal) => ({
      value: {
        outOfScope: false,
        verified: true,
        text: "ready",
        draft,
        card: { cardId: randomUUID(), title: "Preview", items: [] },
        question: { confirmId, question: "Continue?", options: ["yes", "no"] },
      },
      tokens: 37,
    }));
    const deps = {
      pool,
      signals,
      signer: { kid: "issuer", key: keys.privateKey },
      key: randomBytes(32),
      price: 7,
      complete,
    };
    app.route("/gateway", externalRoutes("org", deps));
    app.route("/other", externalRoutes("org", { ...deps, signals: second }));
    let actor = "admin";
    mountExternalAdmin(app, internal, "org", "https://fixture.invalid", async () => ({
      sessionId: actor === "admin" ? "s" : "m",
      actor: { userId: actor, spaceId: "shared" },
    }));
    const admin = (body: object) =>
      app.request("https://fixture.invalid/api/v1/torchling/org/external-services", {
        method: "POST",
        headers: {
          origin: "https://fixture.invalid",
          "content-type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(body),
      });
    const invoke = (
      path: string,
      body?: object,
      claims: object = {},
      headers: Record<string, string> = {},
    ) =>
      app.request("https://fixture.invalid" + path, {
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        headers: { authorization: bearer(claims), ...headers },
      });
    try {
      const config = {
        clientId: "client",
        publicKey,
        keyId: "kid",
        canaryPercent: 100,
        dailyBudgetMicros: 28,
        monthlyBudgetMicros: 35,
        perUserRpm: 10,
        concurrency: 1,
        allowedMediaHosts: [],
        allowedToolHosts: [],
        tools: [],
      };
      actor = "member";
      expect((await admin({ action: "audit", clientId: "client" })).status).toBe(403);
      actor = "admin";
      for (const botId of ["b1", "b2"]) {
        const res = await admin({
          action: "policy",
          botId,
          policy: { ...policy, boundSkillIds: [botId] },
        });
        expect(await res.json()).toMatchObject({ version: 1 });
      }
      const create = await admin({
        action: "create",
        client: config,
        nodes: [{ nodeId: "design", nodeName: "Design", botId: "b1", botName: "Engineer" }],
        name: "External",
        charter: "Design",
        requestId: randomUUID(),
      });
      expect(await create.json()).toMatchObject({ status: "draft", version: 1 });
      const publish = await admin({
        action: "publish",
        clientId: "client",
        expectedVersion: 1,
        canaryPercent: 100,
      });
      expect(await publish.json()).toMatchObject({ status: "published", version: 2 });
      const token = bearer({ role: "enterprise_readonly", scope: ["external:health:read"] });
      expect(
        (await invoke("/gateway/health", undefined, {}, { authorization: token })).status,
      ).toBe(200);
      expect(
        await (await invoke("/gateway/health", undefined, {}, { authorization: token })).json(),
      ).toMatchObject({ code: "REPLAY_DETECTED" });
      expect(
        (await invoke("/gateway/health", undefined, { role: "platform_super_admin" })).status,
      ).toBe(403);
      expect(
        await (
          await invoke("/gateway/sessions", {
            businessRef: "x",
            pageContext: { route: "/", large: "项".repeat(2800) },
          })
        ).json(),
      ).toMatchObject({ code: "PAGE_CONTEXT_TOO_LARGE" });
      const start = async (acl_epoch: number) =>
        (await (
          await invoke("/gateway/sessions", { businessRef: "work" }, { acl_epoch })
        ).json()) as { sessionId: string };
      const s = await start(1);
      expect(s.sessionId).toBeTruthy();
      expect(await start(1)).toEqual(s);
      const base = "/gateway/sessions/" + s.sessionId;
      for (const subject of [{ tenant: "tenant_B" }, { sub: "bob" }]) {
        expect((await invoke(base + "/state", undefined, subject)).status).toBe(404);
        expect((await invoke(base + "/messages", { text: "help" }, subject)).status).toBe(404);
      }
      const scope = {
        orgId: "org",
        clientId: "client",
        extTenantId: "tenant_A",
        extUserId: "alice",
      };
      for (const extTenantId of ["tenant_A", "tenant_B"]) {
        const count = await scoped(
          pool,
          { ...scope, extTenantId },
          async (db) =>
            (
              await db.query("select session_id from a_external_sessions where session_id=$1", [
                s.sessionId,
              ])
            ).rowCount,
        );
        expect(count).toBe(extTenantId === "tenant_A" ? 1 : 0);
      }
      const message = {
        text: "Design",
        pageContext: {
          route: "/project",
          projectId: "p",
          resourceVersion: "DS06@R2",
          surface: "web_enterprise",
          contextEpoch: 0,
        },
      };
      const events = await (await invoke(base + "/messages", message)).text();
      for (const event of [
        "structured_draft",
        "stage_changed",
        "companion_card",
        "delta",
        "confirm_required",
        "done",
      ])
        expect(events).toContain("event: " + event);
      expect(events).toContain("DS06@R2");
      const turn = await scoped(
        pool,
        scope,
        async (db) =>
          (
            await db.query(
              "select content_ciphertext, cost_micros,tokens, extract(epoch from retention_until-created_at)::int seconds from a_external_session_turns",
            )
          ).rows[0],
      );
      expect(turn).toMatchObject({ cost_micros: "7", tokens: 37, seconds: 2592000 });
      expect(turn.content_ciphertext.length).toBeGreaterThan(28);
      const confirm = { confirmId, option: "yes", expectedVersion: 2 },
        headers = { "Idempotency-Key": "idem" };
      expect(
        (await invoke(base + "/confirm", confirm, { role: "enterprise_readonly" }, headers)).status,
      ).toBe(403);
      for (let i = 0; i < 2; i++)
        expect(await (await invoke(base + "/confirm", confirm, {}, headers)).json()).toMatchObject({
          version: 3,
        });
      const slow = async (path: string, epoch: number) => {
        const calls = complete.mock.calls.length;
        complete.mockImplementationOnce(
          async (_input: unknown, _temp: number, signal: AbortSignal) => {
            await once(signal, "abort");
            throw signal.reason;
          },
        );
        const res = await invoke(path + "/messages", message, { acl_epoch: epoch });
        expect(res.status).toBe(200);
        const body = res.text();
        await vi.waitUntil(() => complete.mock.calls.length > calls);
        return { body };
      };
      const revoke = {
        eventId: randomUUID(),
        extTenantId: "tenant_A",
        extUserId: "alice",
        minAclEpoch: 2,
        reason: "changed",
        terminateActiveStreams: true,
      };
      // Keep the model call pending until after the watermark commits. A soft
      // revocation must neither signal the listener nor reject the turn at commit.
      const identity = { sub: "carol" };
      const ongoing = (await (
        await invoke("/gateway/sessions", { businessRef: "soft" }, identity)
      ).json()) as { sessionId: string };
      const softBase = "/gateway/sessions/" + ongoing.sessionId;
      const before = complete.mock.calls.length;
      const finish = new AbortController();
      const respond = complete.getMockImplementation();
      if (!respond) throw Error("missing fixture completion");
      complete.mockImplementationOnce(async (...args) => {
        await once(finish.signal, "abort");
        return respond(...args);
      });
      const observed = vi.spyOn(signals, "revoke");
      const inFlight = (await invoke(softBase + "/messages", message, identity)).text();
      await vi.waitUntil(() => complete.mock.calls.length > before);
      try {
        const response = await invoke(
          "/other/acl/revoke",
          { ...revoke, eventId: randomUUID(), extUserId: "carol", terminateActiveStreams: false },
          { scope: ["acl:revoke"], sub: "service" },
        );
        expect(await response.json()).toMatchObject({
          ok: true,
          effectiveMinEpoch: 2,
          abortedStreams: 0,
        });
        const stale = await invoke(softBase + "/state", undefined, identity);
        expect(stale.status).toBe(401);
        expect(await stale.json()).toMatchObject({ code: "ACL_EPOCH_STALE" });
      } finally {
        finish.abort();
      }
      await expect(inFlight).resolves.toContain("event: done");
      expect(observed).not.toHaveBeenCalled();
      observed.mockRestore();
      const one = await slow(base, 1);
      expect((await invoke(base + "/messages", message)).status).toBe(429);
      expect(
        await (
          await invoke("/other/acl/revoke", revoke, { scope: ["acl:revoke"], sub: "service" })
        ).json(),
      ).toMatchObject({ ok: true, effectiveMinEpoch: 2 });
      await expect(one.body).resolves.toContain("ACL_EPOCH_STALE");
      expect(
        await (
          await invoke(
            "/other/acl/revoke",
            { ...revoke, eventId: randomUUID(), minAclEpoch: 1 },
            { scope: ["acl:revoke"], sub: "service" },
          )
        ).json(),
      ).toMatchObject({ effectiveMinEpoch: 2 });
      expect(await (await invoke(base + "/state")).json()).toMatchObject({
        code: "ACL_EPOCH_STALE",
      });
      expect(
        await (
          await admin({
            action: "replace",
            clientId: "client",
            expectedVersion: 2,
            botId: "b1",
            replacementId: "b2",
            replacementName: "New",
          })
        ).json(),
      ).toMatchObject({ version: 3, status: "published" });
      const two = await slow("/gateway/sessions/" + (await start(2)).sessionId, 2);
      expect(
        await (await admin({ action: "offline", clientId: "client", expectedVersion: 3 })).json(),
      ).toMatchObject({ status: "offline" });
      await expect(two.body).resolves.toContain("SERVICE_OFFLINE");
      const stopped = await invoke("/gateway/sessions", { businessRef: "x" }, { acl_epoch: 2 });
      expect(stopped.status).toBe(503);
      expect(await stopped.json()).toMatchObject({
        code: "SERVICE_OFFLINE",
        error: { offlineNotice: { reason: "paused" } },
      });
      expect(await (await admin({ action: "audit", clientId: "client" })).json()).toMatchObject({
        turns: 2,
        tokens: 74,
        costMicros: 14,
      });
      for (const [clientId, dailyBudgetMicros, monthlyBudgetMicros, perUserRpm] of [
        ["daily", 7, 100, 100],
        ["monthly", 100, 7, 100],
        ["rpm", 100, 100, 1],
      ] as const) {
        const cfg = {
          ...config,
          clientId,
          keyId: `${clientId}-kid`,
          dailyBudgetMicros,
          monthlyBudgetMicros,
          perUserRpm,
        };
        const created = await admin({
          action: "create",
          client: cfg,
          nodes: [{ nodeId: "design", nodeName: "Design", botId: "b2", botName: "B" }],
          name: clientId,
          charter: "Design",
          requestId: randomUUID(),
        });
        expect(created.status).toBe(200);
        expect(
          (await admin({ action: "publish", clientId, expectedVersion: 1, canaryPercent: 100 }))
            .status,
        ).toBe(200);
        const issue = async (ref: string, subject: string) => {
          const identity = { iss: clientId, sub: subject };
          const saved = (await (
            await invoke("/gateway/sessions", { businessRef: ref }, identity)
          ).json()) as { sessionId: string };
          return invoke("/gateway/sessions/" + saved.sessionId + "/messages", message, identity);
        };
        expect(await (await issue("one", "alice")).text()).toContain("event: done");
        expect((await issue("two", clientId === "rpm" ? "alice" : "bob")).status).toBe(
          clientId === "rpm" ? 429 : 503,
        );
        if (clientId === "rpm")
          expect(await (await issue("three", "bob")).text()).toContain("event: done");
      }
    } finally {
      signals.close();
      second.close();
      await Promise.all([internal.end(), pool.end()]);
    }
  });
}

it("suppresses readonly drafts and fails closed on a missing dedicated skill", async () => {
  const claims = signed({ role: "enterprise_readonly" }).claims;
  const complete = vi.fn(async () => ({
    tokens: 2,
    value: { draft, text: "preview", verified: true, outOfScope: false },
  }));
  const input = {
    claims,
    policy,
    message: { text: "help" },
    registered: [],
    read: vi.fn(),
    complete,
    signal: AbortSignal.timeout(10000),
  };
  const missing = await runStrictTurn({ ...input, procedures: [] });
  expect(complete).not.toHaveBeenCalled();
  expect(missing.output.text).toBe(policy.outOfScopeReply);
  const readonly = await runStrictTurn({ ...input, procedures: ["guide"] });
  expect(readonly.output).toEqual({
    text: policy.outOfScopeReply,
    outOfScope: true,
    verified: false,
  });
});
it("rejects explicitly locked valuation envelopes", () => {
  expect(filterConfidential({ locked: true, valuationRange: [1, 2] }, "enterprise_admin")).toEqual({
    locked: true,
  });
});

it.each([
  ["23514", "EXTERNAL_DUTY_ACTIVE", 409, "EXTERNAL_DUTY_ACTIVE"],
  ["23514", "BOT_POLICY_REQUIRED", 400, "BOT_POLICY_REQUIRED"],
  ["23514", "private database detail", 400, "PUBLIC_BOT_POLICY_REQUIRED"],
  ["40001", "private database detail", 409, "VERSION_CONFLICT"],
] as const)(
  "maps admin SQLSTATE %s and %s without exposing SQL details",
  async (code, detail, status, expected) => {
    const app = new Hono(),
      origin = "https://fixture.invalid";
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("external_admin"))
          throw Object.assign(new Error("sensitive"), { code, detail });
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    mountExternalAdmin(
      app,
      { connect: async () => db } as unknown as ReturnType<typeof gatewayPool>,
      "org",
      origin,
      async () => ({ sessionId: "session", actor: { userId: "admin", spaceId: "space" } }),
    );
    const res = await app.request("/api/v1/torchling/org/external-services", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        action: "authorizeProjectBot",
        botId: "b",
        authorized: false,
        expectedVersion: 1,
      }),
    });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ code: expected });
    expect(db.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(db.release).toHaveBeenCalledWith(false);
  },
);
