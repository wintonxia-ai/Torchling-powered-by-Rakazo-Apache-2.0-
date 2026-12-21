import "../../routes/stage-a/intent/review.test-support.js";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { Socket } from "node:net";
import type { Auth } from "@rakazo/auth";
import type { Pool } from "@rakazo/db";
import { createDb } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { requestSessions } from "../../auth/request-session.js";
import { mountRpcRoute } from "../../http/rpc-route.js";
import { createRouter } from "../../router.js";
import { mountTorchlingPlatform } from "../mount.js";
import { companyLogin } from "./company-login.test-support.js";
import { checkDebugAccess, checkDebugCapture } from "./debug.test-support.js";
import {
  admitLead,
  db,
  fileId,
  initialize,
  legacyRequest,
  pg,
  rollbackProbe,
  rows,
  workId,
} from "./fixture.test-support.js";
import { checkReviewScope } from "./review-scope.test-support.js";

beforeAll(initialize, 30000);
afterAll(async () => {
  await db.close();
});

// Keep pg checkout, the session-setting wrapper, PrismaPg and interactive
// transactions intact. Only replace the underlying transport with one reused
// embedded connection and adapt PostgreSQL date/JSON values to pg's wire shape.
let afterPost: (() => Promise<void>) | undefined;
const connection = () =>
  Object.assign(new EventEmitter(), {
    release: () => {},
    async query(
      q: string | { text: string; values?: unknown[]; rowMode?: string },
      args?: unknown[],
      callback?: (error: unknown, result?: unknown) => void,
    ) {
      const sql = typeof q === "string" ? q : q.text;
      const values = typeof q === "string" ? args : q.values;
      const pending = db.query(sql, values ?? [], { rowMode: "array" }).then((result) => ({
        fields: result.fields,
        rows: result.rows.map((row) =>
          typeof q === "string" || q.rowMode !== "array"
            ? Object.fromEntries(result.fields.map(({ name }, i) => [name, row[i]]))
            : row.map((value, i) => {
                if (value instanceof Date) return value.toISOString();
                return result.fields[i]?.dataTypeID === 3802 ? JSON.stringify(value) : value;
              }),
        ),
        rowCount: result.affectedRows || result.rows.length,
      }));
      const response =
        afterPost && sql.includes("SELECT b.id,b.name,w.applicant") && values?.[3] === "local"
          ? pending.then(async (result) => {
              await afterPost?.();
              return result;
            })
          : pending;
      if (callback)
        return response.then(
          (value) => callback(null, value),
          (error) => callback(error),
        );
      return response;
    },
  });

let client: ReturnType<typeof createDb>;

const owner = { userId: "owner", spaceId: "private" };
const admin = { userId: "admin", spaceId: "shared" };
const lead = { userId: "lead", spaceId: "lead-home" };
beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("MASTER_KEY_PROVIDER", "local");
  vi.spyOn(Socket.prototype, "connect").mockImplementation(() => {
    throw new Error("Offline test");
  });
  const conn = connection();
  vi.spyOn(pg.Pool.prototype, "connect").mockImplementation((async (
    callback?: (error: null, connection: typeof conn, release: () => void) => void,
  ) => {
    callback?.(null, conn, conn.release);
    return conn;
  }) as unknown as Pool["connect"]);
  client = createDb("postgresql://rakazo_app@fixture.invalid/fixture", { encryptContent: false });
});
afterEach(async () => {
  try {
    await client.prisma.$disconnect();
    await client.pool.end();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    afterPost = undefined;
  }
});

type Identity = typeof owner & {
  sessionId?: string;
  login?: Awaited<ReturnType<typeof companyLogin>>;
};
async function send(
  identity: Identity | null,
  url: string,
  body?: object,
  status = 200,
  originOverride?: string,
) {
  const origin = originOverride ?? "https://example.test";
  const app = new Hono();
  // Organization tests use a real Better Auth cookie. Other cases inject a
  // login result and keep the same membership, tenant and PG session checks.
  const auth =
    identity?.login?.auth ??
    ({
      api: {
        getSession: async () => ({
          headers: new Headers(),
          response: identity && {
            user: { id: identity.userId, email: "fixture@example.test" },
            session: { id: identity.sessionId ?? `${identity.userId}-session` },
          },
        }),
      },
    } as unknown as Auth);
  type Platform = Parameters<typeof mountTorchlingPlatform>[1];
  mountTorchlingPlatform(app, {
    pool: client.pool,
    isolatedDrafts: true,
    sessions: requestSessions({ auth, prisma: client.prisma }),
    routerDeps: {
      env: { webOrigin: origin, adminEmails: ["audit@example.test"] },
      prisma: client.prisma,
      auth,
    } as Platform["routerDeps"],
  });

  if (url.startsWith("/rpc/")) {
    const env = {
      webOrigin: origin,
      apiUrl: origin,
      authUrl: origin,
      maxUploadSizeBytes: 1024 * 1024,
      minimumClientBuilds: {},
    };
    const router = createRouter({ env, prisma: client.prisma, auth } as unknown as Parameters<
      typeof createRouter
    >[0]);
    mountRpcRoute(
      app,
      router,
      requestSessions({ auth, prisma: client.prisma }).requestSession,
      env,
    );
  }
  const headers = new Headers({ origin, "content-type": "application/json" });
  if (identity) headers.set("cookie", identity.login?.cookie ?? "fixture=isolated");
  if (identity?.spaceId !== "private") headers.set("x-rakazo-space-id", identity?.spaceId ?? "p");
  const res = await app.request(
    url,
    body
      ? {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }
      : { headers },
  );
  expect(res.status, url).toBe(status);
  if (!url.startsWith("/rpc/") && status !== 404)
    expect(res.headers.get("cache-control")).toContain("no-store");
  return res.headers.get("content-type")?.includes("application/json") ? res.json() : res.text();
}

it.each([
  undefined,
  { action: "publish", title: "Test", data: { scope: "project" } },
  { action: "withdraw", id: fileId, version: 1 },
  { action: "reactivate", id: fileId, version: 1 },
])("distinguishes missing project membership from anonymous BotSpecs access (%j)", async (body) => {
  const path = "/api/v1/torchling/company-bots/bot/private-chat/specs";
  const outsider = { ...admin, spaceId: "p" };
  expect(await send(outsider, path, body, 403)).toMatchObject({ code: "FORBIDDEN" });
  expect(await send(null, path, body, 401)).toMatchObject({ code: "UNAUTHORIZED" });
});

const request = (identity: Identity | null, path: string, body?: object, status = 200) =>
  send(identity, `/api/v1/torchling/project-admins${path}`, body, status);

it("limits bot debug to enterprise or verified deployment admins in their own space", () =>
  checkDebugAccess(send));

it("reads only the actor's debug history and serializes live capture under rakazo_app", () =>
  checkDebugCapture(send));

const workspaces = "/api/v1/torchling/workspaces";
const peer = { userId: "peer", spaceId: "peer-home" };
const config = (bot: string, revision: number, recipients: string[] | null) => ({
  action: "configure",
  bot,
  revision,
  recipients,
  instructions: `${bot} settings`,
  skills: `${bot} skills`,
  brief: `${bot} brief`,
});

it("reads approved posts across two resource Spaces and the original shared Space only once", async () => {
  const all = await send(owner, workspaces);
  expect(all.posts).toMatchObject([
    {
      id: "open",
      selected: true,
      applicant: "owner",
      instructions: "open settings",
      recipients: null,
    },
    {
      id: "limited",
      applicant: "peer",
      instructions: null,
      skills: null,
      brief: null,
      recipients: null,
    },
    { id: "local", applicant: "owner", instructions: "local settings" },
  ]);
  expect((await send({ ...owner, spaceId: "shared" }, workspaces)).posts).toEqual(all.posts);
  // A restricted post requires an explicit audience grant, even for company admins.
  expect((await send(admin, workspaces)).posts).toMatchObject([
    { id: "open", instructions: null },
    { id: "local", instructions: null },
  ]);
  await db.exec(
    "UPDATE torchling_governance.representative_posts SET recipients=ARRAY['owner','peer','admin'] WHERE bot='limited'",
  );
  try {
    expect((await send(admin, workspaces)).posts).toMatchObject([
      { id: "open", instructions: null },
      { id: "limited", instructions: null },
      { id: "local", instructions: null },
    ]);
  } finally {
    await db.exec(
      "UPDATE torchling_governance.representative_posts SET recipients=ARRAY['owner','peer'] WHERE bot='limited'",
    );
  }
  expect(
    await rows(`SELECT row_security_active('public.bots'), current_setting('app.space_id'),
     current_setting('app.rls_bypass'),(SELECT count(*)::int FROM public.bots WHERE id IN ('open','limited','foreign'))`),
  ).toEqual([[true, "shared", "off", 0]]);
});

it("keeps post management separate from audience, navigation and foreign sessions", async () => {
  expect((await send(lead, workspaces)).posts).toEqual([]);
  const navigation = await send(admin, `${workspaces}?view=navigation`);
  expect(navigation).not.toHaveProperty("posts");
  expect(navigation.publicBots).toEqual([
    { id: "local", name: "Local", allMembers: true, canOpenProfile: true },
    { id: "open", name: "Open", allMembers: true, canOpenProfile: true },
  ]);
  await send(lead, workspaces, config("open", 1, []), 403);
  await send(owner, workspaces, config("limited", 1, []), 403);
  await send(owner, workspaces, config("open", 1, ["other"]), 403);
  await send(owner, workspaces, config("foreign", 1, []), 403);
  const pinned = { ...owner, sessionId: "foreign-session" };
  await send(pinned, workspaces, undefined, 403);
  await send(pinned, workspaces, config("open", 1, []), 403);
  await send(owner, workspaces, { ...config("open", 1, []), spaceId: "res-x" }, 400);
  expect((await send(lead, `${workspaces}?spaceId=res-x&bot=foreign`)).posts).toEqual([]);
  expect((await send(peer, workspaces)).posts).toMatchObject([
    { id: "limited", applicant: "peer" },
  ]);
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "other-org");
  const outside = { userId: "other", spaceId: "other-private" };
  expect((await send(outside, workspaces)).posts).toMatchObject([
    { id: "foreign", revision: 1, applicant: "other" },
  ]);
  await send(outside, workspaces, config("open", 1, []), 403);
});

it.each([
  { actor: owner, bot: "open", initial: null, viewer: lead },
  { actor: peer, bot: "limited", initial: ["owner", "peer"], viewer: owner },
])(
  "lets only the applicant restore $bot even when excluded from the audience",
  async ({ actor, bot, initial, viewer }) => {
    const read = async () =>
      (await send(actor, workspaces)).posts.find((p: { id: string }) => p.id === bot);
    const visible = async () =>
      (await send(viewer, `${workspaces}?view=navigation`)).publicBots.some(
        (b: { id: string }) => b.id === bot,
      );
    const before = await read();
    expect(before).toMatchObject({
      id: bot,
      revision: 1,
      recipients: initial,
      applicant: actor.userId,
      instructions: `${bot} settings`,
      skills: `${bot} skills`,
      brief: `${bot} brief`,
    });
    expect(await visible()).toBe(true);
    const history = `/api/v1/torchling/company-bots/${bot}/private-chat`;
    const original = await send(viewer, history);
    expect(original).toMatchObject({ canSend: true, turns: [{ text: `${bot} history` }] });
    await send(actor, workspaces, config(bot, 1, []));
    expect(await read()).toEqual({ ...before, revision: 2, recipients: [] });
    expect(await visible()).toBe(false);
    expect(await send(viewer, history, undefined, 403)).not.toHaveProperty("turns");
    await send(actor, workspaces, config(bot, 1, initial), 409);
    await send(actor, workspaces, config(bot, 2, initial));
    expect(await read()).toEqual({ ...before, revision: 3 });
    expect(await visible()).toBe(true);
    expect(await send(viewer, history)).toEqual(original);
  },
);

it("drops a changed post and refuses a session expiring during the resource read", async () => {
  afterPost = async () => {
    await db.exec(
      "UPDATE torchling_governance.representative_posts SET revision=revision+1 WHERE bot='local'",
    );
  };
  expect((await send(owner, workspaces)).posts).toMatchObject([{ id: "open" }, { id: "limited" }]);
  afterPost = async () => {
    await db.exec(`UPDATE public.session SET "expiresAt"=now() WHERE id='expiring-session'`);
  };
  await send({ ...owner, sessionId: "expiring-session" }, workspaces, undefined, 403);
});

it("keeps the three authority tables inaccessible under the R2 runtime ACL", async () => {
  expect(
    await rows(`SELECT current_user,
    has_function_privilege(current_user,'torchling_governance.t47_bind_principal()','EXECUTE'),
    pg_has_role(current_user,'torchling_workspace_reader','MEMBER'),
    has_schema_privilege('torchling_workspace_reader','torchling_governance','CREATE'),
    row_security_active('torchling_governance.project_admin_grant'),
    row_security_active('torchling_governance.project_admin_grant_request')`),
  ).toEqual([["rakazo_app", false, false, false, true, true]]);
  for (const table of ["principals", "project_sources", "rakazo_organization_binding"]) {
    await expect(rows(`SELECT * FROM torchling_governance.${table}`)).rejects.toMatchObject({
      code: "42501",
    });
    expect(
      await rows("SELECT has_any_column_privilege(current_user,$1,'SELECT')", [
        `torchling_governance.${table}`,
      ]),
    ).toEqual([[false]]);
  }
});

it("rejects a dual admin session pinned to the other organization before any T47 lookup", async () => {
  const foreign = { ...owner, sessionId: "foreign-session" };
  const command = { projectId: "p", memberId: "peer", requestId: randomUUID() };
  await request(foreign, "?projectId=p", undefined, 403);
  await request(foreign, "/me?projectId=p", undefined, 403);
  await send(foreign, "/api/v1/torchling/projects", undefined, 403);
  await request(foreign, "/grant", command, 403);
  await request(foreign, "/revoke", { ...command, expectedRevision: 1 }, 403);
  await request({ ...owner, sessionId: "admin-session" }, "/grant", command, 403);
});

it("denies cross-company project and member requests to an authenticated admin", async () => {
  const command = { projectId: "x", memberId: "peer", requestId: randomUUID() };
  await request(owner, "?projectId=x", undefined, 404);
  await request(owner, "/grant", command, 404);
  await request(owner, "/revoke", { ...command, expectedRevision: 1 }, 404);
  await request(owner, "/grant", { ...command, projectId: "p", memberId: "other" }, 404);
});

it("does not attach the dual admin's principal to an unbound enterprise", async () => {
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "other-org");
  const actor = { userId: "other", spaceId: "other-home" };
  const command = { projectId: "x", memberId: "owner", requestId: randomUUID() };
  expect(await request(actor, "/grant", command)).toMatchObject({ changed: true });
  expect(
    await rows(
      "SELECT principal_id FROM torchling_governance.project_admin_grant WHERE project_id='x'",
    ),
  ).toEqual([[null]]);
  await request(actor, "/revoke", { ...command, requestId: randomUUID(), expectedRevision: 1 });
});

it("rejects a supplied principal and leaves a pending registration unlinked", async () => {
  await request(owner, "?projectId=p");
  await expect(
    rows(`INSERT INTO torchling_governance.project_admin_grant
    (org_id, project_id, user_id, granted_by_user_id, request_id, command_hash, principal_id)
    VALUES ('org','p','peer','owner',gen_random_uuid(),'probe','11111111-1111-4111-8111-111111111111')`),
  ).rejects.toMatchObject({ code: "42501" });
  const command = { projectId: "p", memberId: "peer", requestId: randomUUID() };
  expect(await request(owner, "/grant", command)).toMatchObject({ changed: true });
  expect(
    await rows(
      "SELECT principal_id FROM torchling_governance.project_admin_grant WHERE user_id='peer'",
    ),
  ).toEqual([[null]]);
  await request(owner, "/revoke", { ...command, requestId: randomUUID(), expectedRevision: 1 });
});

it("returns the work 401 envelope before replay and hides the receipt after reassignment (D04)", async () => {
  const post = (userId: string | null, action: string, data: object, status = 200) =>
    send(
      userId ? { userId, spaceId: "p" } : null,
      `/api/torchling/work/${workId}/${action}`,
      data,
      status,
    );
  const batch = {
    requestId: randomUUID(),
    expectedRevision: 1,
    criteriaVersion: 1,
    previousDeliveryId: null,
    summary: "first",
    version: "v1",
    evidence: "evidence",
  };
  const first = await post("owner", "submit", batch);
  const review = {
    requestId: randomUUID(),
    expectedRevision: 2,
    criteriaVersion: 1,
    deliveryId: first.deliveryId,
    decision: "return",
    reason: "Revise",
  };
  expect(await post("lead", "review", review)).toMatchObject({ state: "returned", revision: 3 });
  const second = await post("owner", "submit", {
    ...batch,
    version: "v2",
    requestId: randomUUID(),
    expectedRevision: 3,
    previousDeliveryId: first.deliveryId,
  });
  expect(await post(null, "review", review, 401)).toEqual({
    error: "需要登录",
    code: "UNAUTHENTICATED",
  });
  expect(await post("admin", "review", review, 403)).toEqual({
    error: "无权访问该空间",
    code: "FORBIDDEN",
  });
  const hidden = { ok: false, error: "工作单或来源不存在", code: "NOT_FOUND" };
  expect(await post("peer", "review", review, 404)).toEqual(hidden);
  expect(
    await post("owner", "reviewer", {
      requestId: randomUUID(),
      expectedRevision: 4,
      reviewerId: "member",
    }),
  ).toMatchObject({ revision: 5 });
  expect(await post("lead", "review", review, 404)).toEqual(hidden);
  expect(
    await rows(
      `SELECT revision,current_delivery_id,reviewer_id,
     (SELECT count(*)::int FROM torchling_governance.work_reviews WHERE work_id=$1),
     (SELECT count(*)::int FROM torchling_governance.work_events WHERE work_id=$1)
    FROM torchling_governance.work_orders WHERE id=$1`,
      [workId],
    ),
  ).toEqual([[5, second.deliveryId, "member", 1, 4]]);
});

it("keeps the versioned T47 login code unchanged", async () => {
  expect(await request(null, "/me?projectId=p", undefined, 401)).toEqual({
    error: "请先登录炬灵",
    code: "UNAUTHORIZED",
  });
});

it("applies the live tenant before T47 queries and clears the same connection outside a request", async () => {
  expect(await request({ ...owner, spaceId: "lead-home" }, "?projectId=q", undefined, 403)).toEqual(
    {
      error: "无权访问该空间",
      code: "FORBIDDEN",
    },
  );
  await request(owner, "?projectId=q");
  const settings =
    "SELECT current_setting('app.space_id'),current_setting('app.user_id'),current_setting('app.rls_bypass')";
  expect(await rows(settings)).toEqual([["private", "owner", "off"]]);
  await request(admin, "?projectId=q");
  expect(await rows(settings)).toEqual([["shared", "admin", "off"]]);
  const grants = await client.prisma.$transaction(
    (tx) => tx.$queryRaw`SELECT id FROM torchling_governance.project_admin_grant`,
  );
  expect(grants).toEqual([]);
  expect(await rows(settings)).toEqual([["", "", "off"]]);
});

const closedPeriods = `SELECT org,space_id,subject_id FROM torchling_governance.group_participants
    WHERE group_id='tlg_roster' AND end_kind='leader_revoked' AND revoked_by='governance'
      AND revoked_at IS NOT NULL AND left_at IS NOT NULL`;

it("runs all independent role assertions and rolls back grants, receipts and the group hook", async () => {
  const totals = () =>
    rows(`SELECT
    (SELECT count(*)::int FROM torchling_governance.project_admin_grant),
    (SELECT count(*)::int FROM torchling_governance.project_admin_grant_request),
    (SELECT count(*)::int FROM (${closedPeriods}) closed)`);
  await db.exec("SET app.space_id='p'; SET app.user_id='owner'; SET app.rls_bypass='off'");
  const before = await totals();
  await rollbackProbe();
  expect(await totals()).toEqual(before);
});

it("allows an active lead's roster and rejects stale revocation after immutable receipt replay", async () => {
  const grant = { projectId: "alias", memberId: "lead", requestId: randomUUID() };
  const revoke = { ...grant, requestId: randomUUID(), expectedRevision: 1 };
  expect(await request(owner, "/grant", grant)).toMatchObject({
    changed: true,
    grant: { projectId: "p", revision: 1 },
  });
  const noOp = { ...grant, requestId: randomUUID() };
  expect(await request(admin, "/grant", noOp)).toMatchObject({ changed: false, replayed: false });
  expect(await request(lead, "/me?projectId=p")).toMatchObject({
    isProjectAdmin: true,
    canManage: false,
  });
  expect(await request(lead, "?projectId=p&includeHistory=1")).toMatchObject({ history: null });
  for (const actor of [lead, { userId: "peer", spaceId: "peer-home" }]) {
    for (const [path, command] of [
      ["/grant", grant],
      ["/revoke", revoke],
    ] as const) {
      expect(await request(actor, path, command, 403)).toMatchObject({
        code: "ENTERPRISE_ADMIN_REQUIRED",
      });
    }
  }
  await request(lead, "?projectId=q", undefined, 403);
  expect(await request(admin, "/revoke", revoke)).toMatchObject({
    grant: { revision: 2, active: false },
  });
  expect(await request(owner, "?projectId=p&includeHistory=1")).toMatchObject({
    history: expect.arrayContaining([
      expect.objectContaining({ memberId: "lead", active: false, revision: 2, revokedBy: "admin" }),
    ]),
  });
  await request(lead, "?projectId=p", undefined, 403);
  expect(await request(owner, "/grant", noOp)).toMatchObject({
    changed: false,
    replayed: true,
    grant: { revision: 1, active: true },
  });
  expect(await request(lead, "/me?projectId=p")).toMatchObject({ isProjectAdmin: false });
  expect(await request(owner, "/grant", { ...grant, requestId: randomUUID() })).toMatchObject({
    grant: { revision: 3 },
  });
  const projectOwner = { ...owner, spaceId: "p" };
  await request(projectOwner, "?projectId=p");
  expect(await rows(closedPeriods)).toEqual([["org", "p", "lead"]]);
  await admitLead();
  expect(await request(admin, "/revoke", revoke)).toMatchObject({
    changed: false,
    replayed: true,
    grant: { revision: 2 },
  });
  expect(
    await request(admin, "/revoke", { ...revoke, requestId: randomUUID() }, 409),
  ).toMatchObject({ code: "STALE_REVISION" });
  expect(await request(lead, "/me?projectId=p")).toMatchObject({ revision: 3 });
  await request(admin, "/revoke", { ...revoke, requestId: randomUUID(), expectedRevision: 3 });
  await request(projectOwner, "?projectId=p");
  expect(await rows(closedPeriods)).toEqual([
    ["org", "p", "lead"],
    ["org", "p", "lead"],
  ]);
});

it("preserves the principal upgrade and rejects replay of a legacy request without a snapshot", async () => {
  const command = { projectId: "q", memberId: "member", requestId: legacyRequest };
  expect(await request(owner, "/grant", command, 409)).toMatchObject({
    code: "IDEMPOTENCY_RECEIPT_UNAVAILABLE",
  });
  expect(
    await rows(`SELECT g.revision, r.response->>'reason' FROM torchling_governance.project_admin_grant g
      LEFT JOIN torchling_governance.project_admin_grant_request r ON r.grant_id=g.id
      WHERE g.project_id='q' AND g.user_id='member' ORDER BY g.revision`),
  ).toEqual([
    [6, null],
    [8, "LEGACY_RECEIPT_UNAVAILABLE"],
  ]);
  expect(await request(admin, "/grant", { ...command, requestId: randomUUID() })).toMatchObject({
    grant: { revision: 9 },
  });
  expect(
    await rows(
      "SELECT principal_id FROM torchling_governance.project_admin_grant WHERE project_id='q' AND user_id='member' AND revoked_at IS NULL",
    ),
  ).toEqual([["11111111-1111-4111-8111-111111111111"]]);
  expect(
    await request({ userId: "member", spaceId: "member-home" }, "?projectId=q&includeHistory=1"),
  ).toMatchObject({ history: null });
});

it("refuses a second enterprise even for a dual admin and denies missing or bypass-only context", async () => {
  const sql = "SELECT id FROM torchling_governance.project_admin_grant WHERE org_id='org'";
  await db.exec(
    "BEGIN; SET LOCAL app.user_id='owner'; SET LOCAL app.space_id='other-home'; SET LOCAL app.rls_bypass='off'",
  );
  try {
    expect(await rows("SELECT torchling_governance.t47_role('other-org')")).toEqual([["admin"]]);
    expect(await rows(sql)).toEqual([]);
    await db.exec("SET LOCAL app.space_id='private'; SET LOCAL app.rls_bypass='on'");
    expect(await rows(sql)).toEqual([]);
    await db.exec("SET LOCAL app.rls_bypass='off'; SET LOCAL app.user_id=''");
    await expect(
      rows(`INSERT INTO torchling_governance.project_admin_grant
      (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
      VALUES ('org','q','lead','owner',gen_random_uuid(),'probe')`),
    ).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.exec("ROLLBACK");
  }
});

it("denies grants to departed users and still lets an admin close a grant when its holder leaves", async () => {
  const command = { projectId: "p", memberId: "left", requestId: randomUUID() };
  await request({ userId: "left", spaceId: "left-home" }, "?projectId=p", undefined, 403);
  expect(await rows("SELECT id FROM torchling_governance.project_admin_grant")).toEqual([]);
  await request(owner, "/revoke", { ...command, requestId: randomUUID(), expectedRevision: 1 });
  await expect(
    rows(`INSERT INTO torchling_governance.project_admin_grant
      (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
      VALUES ('org','p','left','owner',gen_random_uuid(),'probe')`),
  ).rejects.toMatchObject({ code: "42501" });
});

it("persists a new private selection through the platform and Prisma under the runtime login", async () => {
  const path = "/api/v1/torchling/positions";
  const bot = (
    await rows("SELECT main_bot FROM torchling_governance.personal_workspaces WHERE uid='owner'")
  )[0]?.[0];
  const get = () => send(owner, `${path}?bot=${bot}`);
  expect(await get()).toMatchObject({ roles: ["ROLE-001"], revision: 0 });
  const cmd = { action: "assign", bot, roles: ["ROLE-001", "ROLE-002"], revision: 0 };
  expect(await send(owner, path, cmd)).toMatchObject({ revision: 1, roles: cmd.roles });
  expect(await get()).toMatchObject({ revision: 1, roles: cmd.roles });
  await send(lead, path, cmd, 403);
  await send({ ...owner, sessionId: "foreign-session" }, path, cmd, 403);
  await send(owner, path, { ...cmd, roles: ["ROLE-001"] }, 409);
  await send(owner, path, { ...cmd, revision: 1, roles: ["ROLE-001"] });
  expect(await get()).toMatchObject({ roles: ["ROLE-001"], revision: 2 });
  for (const table of ["project_sources", "principals", "rakazo_organization_binding"]) {
    await expect(rows(`SELECT * FROM torchling_governance.${table}`)).rejects.toMatchObject({
      code: "42501",
    });
  }
});

it("checks six file paths in both namespaces and rechecks reviewer, conversation and grant independently", async () => {
  const file = fileId;
  const root = "/api/v1/torchling/";
  const chat = `${root}company-bots/limited/private-chat`;
  const legacy = `${root}bot-access/bots/limited`;
  const paths = [
    ...["", "?q=Spec", "?view=config", "?view=shared", `/${file}`, `/${file}?legacy=1`].map(
      (part) => `${chat}/files${part}`,
    ),
    ...[
      "/files",
      "/files/search?q=Spec",
      "/file-config",
      "/shared-files",
      `/files/${file}`,
      `/files/${file}/legacy`,
    ].map((part) => legacy + part),
  ];
  const check = async (actor: Identity, mode: "read" | "revoked" | "no-grant") => {
    for (const [i, url] of paths.entries()) {
      const direct = i % 6 >= 4;
      const hidden = i >= 6 && (mode === "revoked" || direct);
      const status = mode === "read" ? 200 : hidden ? 404 : 403;
      const data = await send(actor, url, undefined, status);
      if (mode === "read") {
        if (direct) expect(data).toBe("offline");
        else expect(data).toMatchObject({ files: [{ id: file, name: "Spec.txt" }] });
      } else expect(JSON.stringify(data)).not.toMatch(/Spec.txt|offline/);
    }
  };
  await check(owner, "read");
  await db.exec(
    "UPDATE torchling_governance.representative_posts SET recipients=ARRAY['peer'] WHERE bot='limited'",
  );
  await check(owner, "revoked");
  await db.exec(
    "UPDATE torchling_governance.representative_posts SET recipients=ARRAY['peer','owner'] WHERE bot='limited'",
  );
  await check(owner, "read");
  await db.exec(
    "UPDATE torchling_governance.representative_posts SET recipients=ARRAY['peer','owner','member'] WHERE bot='limited'",
  );
  await check({ userId: "member", spaceId: "member-home" }, "no-grant");
  vi.stubEnv("TORCHLING_AUDIT_READER_EMAIL", "audit@example.test");
  await checkReviewScope(send);
  const flags = { reviewer: true, readOnly: true, canSend: false };
  const bots = await send(lead, `${root}review-bots`);
  expect(bots.bots).toContainEqual({ id: "limited", name: "Limited", ...flags });
  const directory = await send(lead, `${chat}/directory`);
  expect(directory).toMatchObject({ ...flags, conversations: [{ ...flags, name: "Owner" }] });
  const conversation = directory.conversations[0].id;
  const detail = `${chat}/directory/${conversation}`;
  expect(await send(lead, detail)).toMatchObject({
    ...flags,
    conversation: { id: conversation, name: "Owner" },
  });
  const review = { conversation, reason: "核对项目交付" };
  expect(await send(lead, `${chat}/review`, review)).toMatchObject({
    ...flags,
    turns: [{ text: "limited history" }],
  });
  await send(lead, `${chat}/review`, { ...review, reason: "" }, 400);
  await send(lead, chat, { nonce: randomUUID(), text: "denied" }, 403);
  await send(lead, `${chat.replace("limited", "open")}/review`, review, 403);
  await send(admin, `${chat}/directory`, undefined, 403);
  const shared = `${chat}/files?view=shared&conversation=${conversation}`;
  const download = `${chat}/files/${file}?conversation=${conversation}`;
  expect(await send(lead, shared)).toMatchObject({ readOnly: true, files: [{ id: file }] });
  expect(await send(lead, download)).toBe("offline");

  await db.exec(
    "SET app.space_id='res-b';SET app.user_id='peer';UPDATE torchling_governance.bot_file_grants SET revoked_at=now(),revoked_by='peer',revoke_request_id=gen_random_uuid(),revoke_command_hash='revoked' WHERE member_id='lead'",
  );
  await send(lead, shared, undefined, 403);
  await send(lead, download, undefined, 403);
  vi.stubEnv("TORCHLING_AUDIT_READER_EMAIL", "");
  for (const url of [`${root}review-bots`, `${chat}/directory`, detail, shared, download])
    await send(lead, url, undefined, 403);
  await send(lead, `${chat}/review`, review, 403);
});

it("maps enrolled homes without native signup defaults through the tenant organization RPC", async () => {
  await request(owner, "/grant", { projectId: "p", memberId: "lead", requestId: randomUUID() });
  expect(await request(lead, "/me?projectId=p")).toMatchObject({
    isProjectAdmin: true,
    canManage: false,
  });
  const person = { userId: "member", spaceId: "member-home" };
  const orgs = "/rpc/organizations/list",
    roster = "/rpc/organizations/members/list";
  for (const personHome of [{ ...admin, spaceId: "admin-home" }, lead, person]) {
    const actor = { ...personHome, login: await companyLogin(client.prisma, personHome.userId) };
    const role = actor.userId === "admin" ? "admin" : "member";
    const response = await send(actor, orgs, { json: null });
    expect(response.json).toMatchObject({
      activeOrganizationId: "org",
      organizations: [
        {
          id: "org",
          name: "Enterprise org",
          role,
          canManage: false,
          defaultSpaceId: actor.spaceId,
          spaceIds: expect.arrayContaining([actor.spaceId]),
        },
      ],
    });
    const members = await send(actor, roster, { json: { organizationId: "org" } });
    expect(members.json.canManage).toBe(role === "admin");
    expect(members.json.members.map((m: { userId: string }) => m.userId)).not.toContain("other");
    await send(actor, roster, { json: { organizationId: "other-org" } }, 403);
    await send(actor, workspaces);
    await send(actor, "/api/v1/torchling/org/tree");
  }
  await send(null, orgs, { json: null }, 401);
});

it("advances history by exclusive sequence across equal timestamps and participation gaps", async () => {
  const root = "/api/torchling/groups",
    a = { ...owner, spaceId: "p" },
    b = { userId: "member", spaceId: "p" };
  const group = `${root}/${(await send(a, root, { name: "Study", requestId: randomUUID() })).groupId}`;
  const history = `${group}/messages`;
  const post = async () =>
    (await send(a, history, { body: "same time", requestId: randomUUID() })).seq;
  const join = async () => {
    const invite = await send(a, `${group}/invites`, { kind: "human", targetId: b.userId });
    await send(b, `${root}/invites/${invite.inviteId}/accept`, {});
  };
  await post();
  await join();
  const first = [await post(), await post(), await post()];
  await send(b, `${group}/leave`, {});
  await post();
  await join();
  const last = [await post(), await post(), await post(), await post()];
  const visible = [...first, ...last];
  const times = new Set<string>();
  const seen: number[] = [];
  let cursor: number | null = null;
  for (let n = 0; n < 5; n++) {
    const page = await send(
      b,
      `${history}?limit=2${cursor === null ? "" : `&beforeSeq=${cursor}`}`,
    );
    for (const item of page.items) times.add(item.createdAt);
    seen.unshift(...page.items.map((i: { seq: number }) => i.seq));
    if (page.nextBeforeSeq === null) {
      cursor = null;
      break;
    }
    expect(page.nextBeforeSeq).toBe(page.items[0].seq);
    expect(page.nextBeforeSeq).toBeLessThan(cursor ?? Infinity);
    cursor = page.nextBeforeSeq;
  }
  expect(cursor).toBeNull();
  expect(times.size).toBe(1);
  expect(seen).toEqual(visible);
  expect(await send(b, `${history}?beforeSeq=${first[0]}`)).toEqual({
    items: [],
    nextBeforeSeq: null,
  });
  await send(b, `${history}?beforeSeq=3&beforeSeq=4`, undefined, 400);
  await send(b, `${history}?beforeSeq=-1`, undefined, 400);
});

it("filters authorized work and names before slicing including later batches", async () => {
  await db.exec(`SET app.space_id='p'; SET app.user_id='owner'; SET app.rls_bypass='off';
 INSERT INTO torchling_governance.work_orders(id,org,space_id,creator_id,creator_name,confirm_id,preview_revision,preview_digest,
  default_bot_id,command_hash,title,objective,scope,deliverable,criteria,lead_bot_id,lead_bot_name,reviewer_id,reviewer_name,updated_at)
 SELECT gen_random_uuid(),'org','p','owner','Owner',gen_random_uuid(),1,'digest','bot','hash','Report '||i,
 CASE WHEN i>=68 THEN 'Acme 交付' ELSE '日常' END,'s','d','c','bot','Pilot','lead','Lead',now()-i*interval '1 day'
 FROM generate_series(1,70) i;`);
  const url = "/api/torchling/work?",
    actor = { ...owner, spaceId: "p" };
  const page = await send(actor, `${url}q=ACME&state=open&offset=1&limit=1`);
  expect(page).toMatchObject({
    items: [
      {
        title: "Report 69",
        projectName: "Project",
        summary: "Acme 交付",
        creator: { name: "Owner" },
        assignee: { kind: "bot", name: "Pilot" },
        reviewer: { name: "Lead" },
      },
    ],
    total: 3,
    counts: { open: 3 },
    hasMore: true,
  });
  for (const q of ["Pilot", "Report 68", "Owner", "Lead", "Project"])
    expect((await send(actor, `${url}q=${encodeURIComponent(q)}`)).total).toBeGreaterThan(0);
  expect(await send(actor, `${url}q=no-results`)).toMatchObject({
    items: [],
    total: 0,
    hasMore: false,
  });
  expect(await send(actor, `${url}state=open&limit=1`)).toMatchObject({ hasMore: true });
  expect(await send({ ...actor, userId: "member" }, `${url}q=acme`)).toMatchObject({
    items: [],
    total: 0,
  });
  await send({ ...actor, sessionId: "foreign-session" }, `${url}q=acme`, undefined, 403);
  await send(actor, `${url}q=x&q=y`, undefined, 400);
});

it("keeps the catalog empty and serves the engineering guide without a registry", async () => {
  const url = "/rpc/marketplace/catalog",
    guide = "/api/v1/torchling/skill-center?guide=1";
  const catalog = (await send(owner, url, { json: { query: "" } })).json;
  expect(catalog).toEqual({
    entries: [],
    unavailableRegistries: [],
    skippedEntries: 0,
    externalCatalogStatus: "isolated",
  });
  expect((await send(owner, url, { json: { query: "知识库" } })).json.entries).toEqual([]);
  const result = await send(owner, guide);
  expect(result.title).toBe("技能开发与进化");
  for (const term of [
    "skill_create",
    "SKILL.md",
    "manifest.yaml",
    "tests/test-cases.yaml",
    "practiceInput",
    "expectedOutput",
    "回滚",
  ])
    expect(result.content).toContain(term);
  await send(null, guide, undefined, 401);
});

it("serves only the exact inert mailbox and calendar from a verified local deployment", async () => {
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "tl3-local");
  const actor = { userId: "local-user-0", spaceId: "private-local-user-0" },
    other = { userId: "local-user-1", spaceId: "private-local-user-1" };
  const root = "/api/v1/torchling/connected/";
  const read = (path: string, status = 200, who: Identity | null = actor) =>
    send(who, root + path, undefined, status, "http://localhost");
  const mail = "accountId=tl34-local-mail",
    calendar = "accountId=tl34-local-calendar";
  const accounts = "accounts?section=mail";
  expect(await send(actor, root + accounts)).toMatchObject({ content: { available: false } });
  expect((await read(accounts)).content).toMatchObject({
    available: true,
    preview: true,
    readOnly: true,
    canSend: false,
  });
  expect(
    (await read(accounts)).content.actions.map((a: { enabled: boolean }) => a.enabled),
  ).toEqual(Array(7).fill(false));
  expect((await read("accounts?section=calendar")).content.actions).toHaveLength(2);
  expect(await read(accounts, 200, other)).toMatchObject({ content: { available: false } });
  await read(`mail?${mail}`, 404, other);
  await read(`mail?${mail}`, 401, null);
  await read(`mail?${calendar}`, 404);
  for (const folder of ["inbox", "starred", "drafts", "sent", "deleted", "spam"])
    expect((await read(`mail?${mail}&limit=50&folder=${folder}`)).items.length).toBeGreaterThan(0);
  const hit = await read(`mail?${mail}&q=${encodeURIComponent("住宿凭证")}`);
  expect(hit.items).toHaveLength(1);
  expect((await read(`mail/${hit.items[0].id}?${mail}`)).messages).toHaveLength(2);
  const item = await read(`mail/mail-0?${mail}`);
  expect(item.attachments).toMatchObject([{ downloadable: false }]);
  await read(`mail/unknown?${mail}`, 404);
  const preview = `mail/preview?${mail}&action=`;
  const message = "&messageId=mail-0";
  for (const [action, view] of Object.entries({
    compose: { draft: { subject: "", to: [] } },
    delete: { wouldRemove: { id: item.id } },
    block: { wouldBlock: item.from },
    reply: { draft: { to: [item.from] } },
    replyAll: { draft: { to: [item.from, ...item.cc] } },
    forward: { draft: { to: [], attachments: item.attachments } },
    forwardToChat: { chatId: null, card: { title: item.subject } },
  })) {
    const path = preview + action + (action === "compose" ? "" : message);
    expect(await read(path)).toMatchObject({
      action,
      ...view,
      preview: true,
      readOnly: true,
      canSend: false,
      delivered: false,
      mutated: false,
      external: false,
    });
    await read(path, 404, other);
  }
  await read(`${preview}compose`, 401, null);
  await read(`${preview}delete`, 400);
  await read(`${preview}send${message}`, 400);
  await read(`${preview}compose&to=external`, 400);
  await read(`${preview}block&messageId=none`, 404);
  await read(`${preview}compose${message}`, 400);
  await read(`${preview}reply${message}${message}`, 400);
  expect(await read(`mail/mail-0?${mail}`)).toMatchObject({
    id: item.id,
    subject: item.subject,
    body: item.body,
    unread: item.unread,
  });
  await send(actor, `${root + preview}compose`, {}, 404, "http://localhost");
  const day = 86400000,
    start = Math.floor((Date.now() + day / 3) / day) * day - day / 3;
  for (const range of [1, 7, 31]) {
    const events = await read(
      "calendar?" +
        calendar +
        "&from=" +
        new Date(start).toISOString() +
        "&to=" +
        new Date(start + day * range).toISOString(),
    );
    expect(events.calendars).toHaveLength(5);
    expect(events.items.length).toBeGreaterThanOrEqual(6);
    expect((await read(`calendar/${events.items[0].id}?${calendar}`)).readOnly).toBe(true);
  }
  await read(`calendar?${calendar}&from=invalid`, 400);
  const window = (fromHour: number, toHour: number) => {
    const at = (hour: number) => new Date(start + day + hour * 3_600_000).toISOString();
    return read(`calendar?${calendar}&from=${at(fromHour)}&to=${at(toHour)}`);
  };
  const early = await window(1, 2);
  expect(early.items).toMatchObject([
    { id: "event-7", allDay: true },
    {
      id: "event-17",
      allDay: false,
      startsAt: new Date(start + day + 75 * 60_000).toISOString(),
      endsAt: new Date(start + day + 120 * 60_000).toISOString(),
    },
  ]);
  expect((await window(1, 2)).items).toEqual(early.items);
  expect((await window(0, 1)).items).toMatchObject([{ id: "event-5" }, { id: "event-7" }]);
  expect((await window(2, 3)).items).toMatchObject([{ id: "event-7" }]);
  await db.exec("UPDATE public.connections SET status='revoked' WHERE id='tl34-local-mail'");
  expect(await read(accounts)).toMatchObject({ content: { available: false } });
  await read(`mail/mail-0?${mail}`, 404);
  await read(`${preview}compose`, 404);
});
