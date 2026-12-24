import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createPool, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountTorchLink, validTarget } from "./index.js";
import { HostAssertionReplayCache, verifyHostAssertionJwt } from "./verifier.test-support.js";

const secret = randomBytes(32).toString("hex");
const origin = "https://work.invalid";
const endpoint = "/api/v1/torchlink/";
const status = "/api/v1/torchling/torchlink/status";
const session = { cookie: "test=browser" };
const upstream = vi.fn<typeof fetch>();
function fixture(role: string | null = "member", activeOrg = "org", email: string | null = null) {
  const app = new Hono();
  app.use(
    "*",
    cors({ origin, credentials: true, exposeHeaders: ["x-server-build", "x-voice-id"] }),
  );
  const sessionUser = { id: "me", email: "local@example.invalid" };
  const requestSession = vi.fn(async (req: Request) => {
    if (
      req.headers.has("authorization") ||
      req.headers.get("cookie") !== session.cookie ||
      req.headers.get("x-rakazo-space-id") === "denied"
    )
      return null;
    return {
      sessionId: "s",
      actor: {
        spaceId: "home",
        userId: sessionUser.id,
        email: sessionUser.email,
        isDeploymentOwner: false,
      },
    };
  });
  const readSession = async (req: Request) =>
    req.headers.get("cookie") === session.cookie ? { user: sessionUser } : null;
  const query = vi.fn(async (sql: string, params: string[]) => {
    expect(sql).toContain("SELECT m.role, u.email");
    expect(sql).toContain('u.id=ss."userId" AND u."deactivatedAt" IS NULL');
    expect(sql).toContain('ss."activeOrganizationId"=$1');
    expect(sql).toContain("visible_workspaces");
    expect(params).toEqual(["org", "me", "home", "s"]);
    return { rows: role && activeOrg === params[0] ? [{ role, email }] : [] };
  });
  type Args = Parameters<typeof mountTorchLink>;
  mountTorchLink(
    app,
    { requestSession, readSession } as unknown as Args[1],
    { query } as unknown as Args[2],
    "org",
    origin,
  );
  return app;
}
beforeEach(() => {
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://bff.invalid/");
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", secret);
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_TTL_SECONDS", "");
  vi.stubGlobal(
    "fetch",
    upstream.mockReset().mockImplementation(async () =>
      Response.json(
        { ok: true },
        {
          headers: {
            "X-CSRF-Token": "new",
            "Set-Cookie": "other=forbidden",
            "x-user-id": "other",
          },
        },
      ),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([status, endpoint + "session/me"])(
  "requires the canonical browser session for %s",
  async (path) => {
    const app = fixture();
    for (const headers of [
      new Headers(),
      new Headers({ authorization: "Bearer native" }),
      new Headers({ cookie: "expired=1" }),
    ]) {
      expect((await app.request(path, { headers })).status).toBe(401);
    }
    expect(upstream).not.toHaveBeenCalled();
  },
);
it("denies non-members before forwarding even with a claimed email", async () => {
  const headers = { ...session, "x-user-email": "forged@example.invalid" };
  expect((await fixture(null).request(endpoint + "session/me", { headers })).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});
it("denies a foreign org pin, denied or mismatched space, and cross-origin writes", async () => {
  const app = fixture();
  expect(
    (await fixture("owner", "other").request(endpoint + "bots", { headers: session })).status,
  ).toBe(403);
  for (const id of ["denied", "mismatch"])
    expect(
      (await app.request(endpoint + "bots", { headers: { ...session, "x-rakazo-space-id": id } }))
        .status,
    ).toBe(403);
  expect(
    (
      await app.request(endpoint + "bots", {
        method: "POST",
        headers: { ...session, origin: "https://other.invalid" },
      })
    ).status,
  ).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});
it.each([
  ["TORCHLINK_BFF_BASE_URL", "", "MISSING_UPSTREAM_URL"],
  ["TORCHLINK_BFF_BASE_URL", "file:///private", "MISSING_UPSTREAM_URL"],
  ["TORCHLINK_BFF_BASE_URL", "https://user:pw@bff.invalid", "MISSING_UPSTREAM_URL"],
  ["TORCHLINK_HOST_ASSERTION_SECRET", "", "MISSING_SIGNING_KEY"],
  ["TORCHLINK_HOST_ASSERTION_SECRET", "short", "MISSING_SIGNING_KEY"],
  ["TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "bad", "MISSING_SIGNING_KEY"],
])("closed on malformed configuration %s %s", async (key, value, reason) => {
  vi.stubEnv(key, value);
  const app = fixture();
  const probe = await app.request(status, { headers: session });
  expect(probe.status).toBe(200);
  expect(await probe.json()).toEqual({
    configured: false,
    authMode: "host_assertion",
    mode: "unconfigured",
    reason,
  });
  const failed = await app.request(endpoint + "session/me", { headers: session });
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({
    error: "TORCHLINK_NOT_CONFIGURED",
    message: "炬联外部通信服务尚未配置",
  });
  expect(upstream).not.toHaveBeenCalled();
});
it.each(["HS256", "EdDSA"])(
  "issues fresh %s assertions accepted only once by the BFF verifier",
  async (alg) => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const ed = alg === "EdDSA";
    if (ed) {
      vi.stubEnv(
        "TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM",
        privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      );
      vi.stubEnv("TORCHLINK_HOST_ASSERTION_KID", "v1");
      vi.stubEnv("TORCHLINK_HOST_ASSERTION_TTL_SECONDS", "100");
    }
    const config = ed
      ? { hostAssertionPublicKeyPem: publicKey.export({ format: "pem", type: "spki" }).toString() }
      : { hostAssertionSecret: secret };
    const cache = new HostAssertionReplayCache();
    const app = fixture();
    const probe = await app.request(status, { headers: session });
    expect(probe.status).toBe(200);
    expect(await probe.json()).toEqual({
      configured: true,
      mode: "connected",
      authMode: "host_assertion",
    });
    for (const role of ["member", "owner", "admin"]) {
      const response = await fixture(role, "org", "  Stored@Example.Invalid  ").request(
        endpoint + "session/me",
        {
          headers: {
            ...session,
            "x-role": "ops_admin",
            "x-space-manager": "true",
            "x-user-email": "forged@example.invalid",
          },
        },
      );
      expect(response.status).toBe(200);
      const jwt = new Headers(upstream.mock.lastCall?.[1]?.headers).get(
        "x-torchlink-host-assertion",
      )!;
      expect(JSON.parse(Buffer.from(jwt.split(".")[0]!, "base64url").toString())).toEqual({
        typ: "JWT",
        alg,
        ...(ed ? { kid: "v1" } : {}),
      });
      const result = verifyHostAssertionJwt(jwt, config, cache);
      if (!result.ok) throw Error(result.reason);
      expect(result.claims).toMatchObject({
        sub: "me",
        email: "stored@example.invalid",
        tenantId: "org",
        legalEntityId: "le_default_org",
        projectId: "space:home",
        roles: [role === "member" ? "operator" : "manager"],
      });
      expect(result.claims.exp - result.claims.iat).toBe(ed ? 60 : 45);
      expect(result.claims.jti).toMatch(/^[a-f0-9-]{36}$/);
      expect(verifyHostAssertionJwt(jwt, config, cache)).toMatchObject({
        ok: false,
        status: 401,
        reason: "jti_replayed",
      });
    }
    expect(cache.size).toBe(3);
  },
);
it("never fills a missing database email from session, headers, query or body", async () => {
  const response = await fixture().request(
    endpoint + "mail/threads?email=query%40example.invalid",
    {
      method: "POST",
      headers: {
        ...session,
        origin,
        "content-type": "application/json",
        "x-user-email": "forged@example.invalid",
        "x-email": "forged@example.invalid",
      },
      body: JSON.stringify({ email: "body@example.invalid" }),
    },
  );
  expect(response.status).toBe(200);
  const sent = new Headers(upstream.mock.lastCall?.[1]?.headers);
  expect(sent.has("x-user-email")).toBe(false);
  expect(sent.has("x-email")).toBe(false);
  const result = verifyHostAssertionJwt(
    sent.get("x-torchlink-host-assertion")!,
    { hostAssertionSecret: secret },
    new HostAssertionReplayCache(),
  );
  if (!result.ok) throw Error(result.reason);
  expect(result.claims).not.toHaveProperty("email");
});
it("uses an exact header allowlist in both directions and retains the BFF path and body", async () => {
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://bff.invalid/control/api/v1/");
  const headers = new Headers({
    ...session,
    origin,
    accept: "application/json",
    "content-type": "application/json",
    "x-csrf-token": "old",
    "idempotency-key": "once",
  });
  for (const name of [
    "authorization",
    "host",
    "connection",
    "x-torchlink-host-assertion",
    "x-user-id",
    "x-tenant-id",
    "x-project-id",
    "x-legal-entity-id",
    "x-bot-gateway-token",
    "x-forwarded-for",
  ])
    headers.set(name, "fake");
  const res = await fixture().request(endpoint + "mail/threads?q=a%40b", {
    method: "PATCH",
    headers,
    body: "{}",
  });
  expect(res.status).toBe(200);
  const [url, init] = upstream.mock.lastCall!;
  expect(String(url)).toBe("https://bff.invalid/control/api/v1/mail/threads?q=a%40b");
  expect(init?.redirect).toBe("error");
  expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe("{}");
  const sent = new Headers(init?.headers);
  expect(sent.get("x-torchlink-host-assertion")).not.toBe("fake");
  sent.delete("x-torchlink-host-assertion");
  expect(Object.fromEntries(sent)).toEqual({
    accept: "application/json",
    "content-type": "application/json",
    "x-csrf-token": "old",
    "idempotency-key": "once",
  });
  expect(res.headers.get("x-csrf-token")).toBe("new");
  expect(res.headers.get("access-control-expose-headers")).toBe("X-CSRF-Token");
  expect(res.headers.has("set-cookie")).toBe(false);
  expect(res.headers.has("x-user-id")).toBe(false);
});
it.each([
  "../bots",
  "%2e%2e/bots",
  "%252e%252e/bots",
  "//evil",
  "@host",
  "%40host",
  "a%2fb",
  "a%5Cb",
  "broken%",
])("rejects original target %s", async (path) => {
  expect(validTarget(endpoint + path)).toBe(false);
  const response = await fixture().request(
    endpoint + "session/me",
    { headers: session },
    { incoming: { url: endpoint + path } },
  );
  expect(response.status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});
it.each([502, 504])("returns sanitized %i without a stack", async (status) => {
  if (status === 504) vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  upstream.mockRejectedValueOnce(Error("secret upstream info"));
  const res = await fixture().request(endpoint + "session/me", { headers: session });
  expect(res.status).toBe(status);
  expect(await res.json()).toEqual({
    error: status === 502 ? "TORCHLINK_UPSTREAM_UNAVAILABLE" : "TORCHLINK_UPSTREAM_TIMEOUT",
  });
});

const mailbox = "/api/v1/torchling/torchlink/bots/b/provision";
it("checks the session, origin, media type, manager role and worker configuration before provisioning", async () => {
  const post = (role: string, extra: Record<string, string> = {}) =>
    fixture(role).request(mailbox, {
      method: "POST",
      headers: { ...session, origin, "content-type": "application/json", ...extra },
      body: "{}",
    });
  const memberRequest = await post("member");
  expect(memberRequest.status).toBe(403);
  expect(await memberRequest.json()).toEqual({ error: "MANAGER_REQUIRED" });
  expect((await post("admin", { "x-rakazo-space-id": "foreign" })).status).toBe(403);
  expect((await post("admin", { origin: "https://other.invalid" })).status).toBe(403);
  expect((await post("owner", { "content-type": "text/plain" })).status).toBe(415);
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", undefined);
  expect((await post("owner")).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
});

const pgUrl = process.env.TORCHLINK_TEST_PG_URL;
it.runIf(pgUrl && process.env.TORCHLINK_TEST_CATALOG === "1")(
  "resolves a public bot on its resource Space and serializes simultaneous manager requests",
  async () => {
    const url = new URL(pgUrl!);
    expect(url.hostname).toBe("127.0.0.1");
    expect(Number(url.port)).toBeGreaterThan(49152);
    expect(url.pathname).toBe("/p2");
    expect(url.username).toMatch(/^p2owner_/);
    const admin = createPool(url.href);
    url.username = "rakazo_app";
    const pool = createPool(url.href);
    const org = randomUUID(),
      spaceId = randomUUID(),
      resource = randomUUID(),
      bot = randomUUID(),
      userId = randomUUID(),
      sessionId = randomUUID();
    const query = (sql: string, args: string[] = []) => admin.query(sql, args);
    const actor = { userId, spaceId };
    const app = new Hono();
    app.onError((e) => {
      throw e;
    });
    const sessions = {
      requestSession: async () => ({ actor, sessionId }),
      readSession: async () => null,
    } as unknown as Parameters<typeof mountTorchLink>[1];
    mountTorchLink(app, sessions, pool, org, origin);
    const endpoint = "/api/v1/torchling/torchlink/bots/" + bot;
    const get = () => app.request(endpoint + "/binding", { headers: session });
    const post = (space = spaceId) =>
      app.request(endpoint + "/provision", {
        method: "POST",
        headers: {
          ...session,
          origin,
          "content-type": "application/json",
          "x-rakazo-space-id": space,
        },
        body: "{}",
      });
    vi.stubEnv(
      "TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM",
      generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    );
    try {
      await query(
        `insert into public.organization(id,name,slug,"createdAt") values($1,'Test',$1,now())`,
        [org],
      );
      await query(
        `insert into public."user"(id,email,name,"updatedAt") values($1,$2,'Test',now())`,
        [userId, userId + "@example.invalid"],
      );
      await query(
        `insert into public.member(id,"userId","organizationId",role,"createdAt") values($1,$1,$2,'owner',now())`,
        [userId, org],
      );
      await query(
        `insert into public.session(id,"userId","activeOrganizationId",token,"updatedAt","expiresAt") values($1,$2,$3,$1,now(),timezone('UTC',now())+interval '1 day')`,
        [sessionId, userId, org],
      );
      for (const id of [spaceId, resource])
        await query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
          id,
          org,
        ]);
      await query(
        'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$1,now())',
        [userId, spaceId, org],
      );
      await query("insert into torchling_governance.company_workspaces(org,shared) values($1,$2)", [
        org,
        spaceId,
      ]);
      await query(
        `insert into public.bots(id,"spaceId","userId",name,color,"updatedAt") values($1,$2,$3,'Bot','red',now())`,
        [bot, resource, userId],
      );
      await query('insert into public.threads(id,"spaceId","userId","botId") values($1,$2,$3,$1)', [
        bot,
        resource,
        userId,
      ]);
      await query(
        "insert into torchling_governance.public_bot_resource_spaces(bot,org,space) values($1,$2,$3)",
        [bot, org, resource],
      );
      await query(
        `insert into torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id)
   values($1::uuid,$2,$3,'bot','fixture','{}','{}','test','approved',$4)`,
        [randomUUID(), org, userId, bot],
      );
      await query(
        `insert into torchling_governance.representative_posts(bot,request) select result_id,id from torchling_governance.workspace_requests where org=$1`,
        [org],
      );
      await query(
        "insert into torchling_governance.organizations(organization_id) values('yansheng') on conflict do nothing",
      );
      await query(
        "insert into torchling_governance.rakazo_organization_binding(organization_id,platform_organization_id) values('yansheng',$1) on conflict (organization_id) do nothing",
        [randomUUID()],
      );
      const foreign = await query(
        "select platform_organization_id from torchling_governance.rakazo_organization_binding where organization_id='yansheng'",
      );
      const human = randomUUID();
      await query(
        `insert into torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id)
      values($1,'yansheng','human','rakazo',$2)`,
        [human, randomUUID()],
      );
      await query(
        `insert into torchling_governance.principals(organization_id,kind,platform,platform_account_id,bot_id,owner_id)
      values('yansheng','public_ai','rakazo',$1,$1,$2)`,
        [bot, human],
      );
      const verify = () =>
        runAsTenant(actor, () =>
          pool.query(
            `select
       torchling_governance.bot_principal_active($1,$2) as local,
       torchling_governance.bot_principal_active($3,$2) as inactive,
       has_any_column_privilege('rakazo_app','torchling_governance.principals','SELECT,INSERT,UPDATE,REFERENCES') as cols,
       has_table_privilege('rakazo_app','torchling_governance.principals','DELETE,TRUNCATE,TRIGGER') as tbl,
       pg_get_userbyid(proowner) as owner
       from pg_proc where oid='torchling_governance.bot_principal_active(text,text)'::regprocedure`,
            [org, bot, foreign.rows[0].platform_organization_id],
          ),
        );
      const expected = { local: true, inactive: false, cols: false, tbl: false, owner: "tlowner" };
      expect((await verify()).rows[0]).toEqual(expected);
      await query("update torchling_governance.principals set status='suspended' where bot_id=$1", [
        bot,
      ]);
      expect((await verify()).rows[0]).toEqual(expected);
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
      const { mountTorchlingPlatform } = await import("../../torchling/mount.js");
      const directory = new Hono();
      directory.onError((e) => {
        throw e;
      });
      mountTorchlingPlatform(directory, {
        pool,
        isolatedDrafts: true,
        routerDeps: { auth: {}, prisma: {}, env: { webOrigin: origin } },
        sessions: { ...sessions, readSession: async () => ({ user: { id: userId } }) },
      } as unknown as Parameters<typeof mountTorchlingPlatform>[1]);
      const navigation = await directory.request("/api/v1/torchling/workspaces?view=navigation", {
        headers: session,
      });
      expect(navigation.status).toBe(200);
      expect(await navigation.json()).toMatchObject({
        publicBots: [{ id: bot, name: "Bot", allMembers: true, canOpenProfile: true }],
      });
      const detail = await runAsTenant(actor, () =>
        pool.query(
          `select torchling_governance.org_studio($1,$2,jsonb_build_object('action','detail','bot',$3::text)) as item,
    torchling_governance.enterprise_bot_profile($2,$3,'{"action":"read"}'::jsonb) as profile`,
          [org, sessionId, bot],
        ),
      );
      expect(detail.rows[0]).toMatchObject({
        item: { kind: "public", id: bot },
        profile: { name: "Bot" },
      });
      expect((await post(resource)).status).toBe(403);
      expect(await (await get()).json()).toMatchObject({
        canManage: true,
        syncState: null,
        configured: true,
      });
      const results = await Promise.all([post(), post()]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(await Promise.all(results.map((r) => r.json()))).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ idempotent: false, queuedActions: ["provision", "approve"] }),
          expect.objectContaining({ idempotent: true, queuedActions: [] }),
        ]),
      );
      await query(`update public.member set role='admin' where id=$1`, [userId]);
      expect(await (await post()).json()).toMatchObject({ idempotent: true });
      expect(
        (
          await query(
            "select space_id,max_attempts from torchling_governance.a_bot_external_outbox where org_id=$1 order by seq",
            [org],
          )
        ).rows,
      ).toEqual(Array(2).fill({ space_id: resource, max_attempts: 12 }));
      const state = await (await get()).json();
      expect(state).toMatchObject({ status: "pending", syncState: "pending_provision" });
      expect(JSON.stringify(state)).not.toMatch(/oneTimeBindingToken|payload|privateKey/);
      await query(`update public.member set role='member' where id=$1`, [userId]);
      expect((await get()).status).toBe(404);
      expect((await post()).status).toBe(403);
    } finally {
      await Promise.all([admin.end(), pool.end()]);
    }
  },
  180000,
);

it.each([
  "calendar/invitations/preview",
  "calendar/%69nvitations/confirm",
  "calendar/invitations/calin_v1",
])("reserves %s for native schedule", async (path) => {
  const response = await fixture().request(endpoint + path, {
    method: path.endsWith("v1") ? "GET" : "POST",
    headers: { ...session, origin },
  });
  expect(response.status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

it("checks the browser session, space and origin before resolving a preview locator", async () => {
  const app = fixture();
  const path =
    "/api/v1/torchling/torchlink/attachment-preview?threadId=t&messageId=m&attachmentId=a";
  for (const headers of [
    { "x-rakazo-space-id": "home" },
    { ...session, "x-rakazo-space-id": "other" },
    { ...session, "x-rakazo-space-id": "home", origin: "https://other.invalid" },
  ]) {
    expect([401, 403]).toContain((await app.request(path, { headers })).status);
  }
  expect(upstream).not.toHaveBeenCalled();
});
