import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { os } from "@orpc/server";
import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, currentDbContext, installDbContext, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestSessions } from "../auth/request-session.js";
import { mountCompanyPrivateChat } from "../routes/company-private-chat.js";
import { mountCompanyWorkspaces } from "../routes/company-workspaces.js";
import { mountEngineeringCallback } from "../routes/engineering/engineering-callback.js";
import { mountEngineeringCapabilities } from "../routes/engineering/engineering-capabilities.js";
import { mountEngineeringFiles } from "../routes/engineering/engineering-files.js";
import { mountExecutionRouter } from "../routes/engineering/execution-router.js";
import { mountBotDebug } from "../routes/operations/bot-debug.js";
import { mountBusinessSync } from "../routes/operations/business-sync.js";
import { mountWorkflowDrafts } from "../routes/operations/workflow-drafts.js";
import { mountWorkflowRuns } from "../routes/operations/workflow-runs.js";
import { mountAiOrganizations } from "../routes/organization/ai-organizations.js";
import { mountDirectoryCredentials } from "../routes/organization/directory-credentials.js";
import { mountEnterpriseStandards } from "../routes/organization/enterprise-standards.js";
import { mountHoldRoute } from "../routes/organization/isolated-governance.js";
import { mountPrivatePositions } from "../routes/organization/private-positions.js";
import { mountPublicAppointments } from "../routes/organization/public-appointments.js";
import { mountPersonalSkillTraining } from "../routes/skills/personal-skill-training.js";
import { mountSkillCenter } from "../routes/skills/skill-center.js";
import { mountSkillRoles } from "../routes/skills/skill-role-configuration.js";
import { mountTorchlingConnected } from "../routes/torchling-connected/index.js";
import { mountTorchlingDevices } from "../routes/torchling-devices/index.js";
import { mountDialogues } from "../routes/torchling-dialogues/index.js";
import { mountFileSpaces } from "../routes/torchling-file-spaces/index.js";
import { mountTorchlingGroups } from "../routes/torchling-groups/index.js";
import { mountTorchlingProject } from "../routes/torchling-project/index.js";
import { MockVisualStudioUpstream } from "../routes/torchling-visual-studio/mock-upstream.js";
import { mountTorchlingWork } from "../routes/torchling-work/index.js";
import { mountTorchlingWorkBinding } from "../routes/torchling-work-binding/index.js";
import { mountProjectAuthority } from "../webhooks/project-authority.js";
import { mountTorchlingDirectoryGrants } from "./directory-grants/index.js";
import { mountTorchlingPlatform } from "./mount.js";
import {
  customerRoutes,
  localRoutes,
  publicRoutes,
  v3Routes,
  visualRoutes,
} from "./mount-routes.test-support.js";
import { registerWavePool } from "./wave5/pool-role.js";
import { mountWave5P2 } from "./wave5/routes-p2.js";

vi.hoisted(() => {
  vi.resetModules();
});

// Keep the real Hono routes, key authentication, bot lookup and byte range handling.
// The draft persistence boundary is simulated without a database.
const drafts = vi.hoisted(() => ({
  nativeTaskAccess: vi.fn(),
  chatDraftService: vi.fn(),
  enqueueDraft: vi.fn(async () => ({ queued: true })),
  prepareChatDispatch: vi.fn(async () => ({ allowed: true })),
  accessDraftDownload: vi.fn(async () => ({ allowed: true, token: "sample", body: "abcdef" })),
}));
vi.mock("@rakazo/db/torchling-bot-drafts", () => drafts);

const origin = "https://example.test";
const chat = "/api/v1/torchling/company-bots/main/private-chat";
const workspaces = "/api/v1/torchling/workspaces";
const conversation = randomUUID();
const note = { nonce: randomUUID(), text: "test" };
type Platform = Parameters<typeof mountTorchlingPlatform>[1];

beforeEach(() => {
  vi.stubEnv("TORCHLING_AUDIT_READER_EMAIL", "reviewer@example.test");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "1");
});

function fixture(userId = "member") {
  const state = {
    userId,
    sessionOrg: "org",
    active: true,
    actorSpace: "home",
    atLock: undefined as (() => void) | undefined,
    listed: true,
    openToAll: true,
    expireOnSecondRead: false,
    missingSettings: false,
    sessionPins: 0,
    organizationChecks: 0,
  };
  const bots = [
    { id: "main", space: "resource", org: "org", name: "Beta" },
    { id: "open", space: "second", org: "org", name: "Alpha" },
    { id: "closed", space: "third", org: "org", name: "Excluded" },
    { id: "foreign", space: "other", org: "outside", name: "Private" },
  ];
  const logs: unknown[][] = [];
  const writes: unknown[][] = [];
  const leases: string[] = [];
  const touched: string[] = [];
  const reviewer = "reviewer@example.test";
  const listed = (id: string, uid: string) =>
    id === "open" || (id === "main" && ((state.listed && uid === "member") || uid === "applicant"));
  const result = (...rows: unknown[]) => ({ rows, rowCount: rows.length });
  // The real checkout wrapper must install tenant settings on the physical
  // connection. Simulate bots_tenant from those settings, never from URL params
  // or AsyncLocalStorage at query time. The same connection is reused.
  let space: string | undefined;
  let uid: string | undefined;
  let leased = false;
  const client = {
    release() {
      expect(leased).toBe(true);
      leased = false;
    },
    async query(text: string, args: unknown[] = []) {
      const sql = text.trim().replace(/\s+/g, " ");
      if (sql.startsWith("SELECT set_config('app.space_id'")) {
        expect(args.slice(2)).toEqual(["off", ""]);
        space = state.missingSettings ? "" : String(args[0]);
        uid = String(args[1]);
        leases.push(space);
        return result();
      }
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return result();
      if (sql.startsWith("SELECT 1 FROM public.member WHERE")) {
        state.organizationChecks++;
        expect(args).toEqual(["org", userId, "admin", "owner", "member"]);
        return state.active ? result({}) : result();
      }
      if (sql.startsWith("SELECT 1 FROM public.session ss")) {
        state.sessionPins++;
        expect(args).toEqual(["org", userId, state.actorSpace, "session"]);
        expect(sql).toContain('ss."activeOrganizationId"=$1');
        expect(sql).toContain("current_setting('app.rls_bypass',true)='off'");
        return state.active &&
          space === state.actorSpace &&
          uid === userId &&
          state.sessionOrg === args[0]
          ? result({})
          : result();
      }
      if (
        sql.startsWith("SET LOCAL") ||
        sql.startsWith("SELECT set_config('app.org_id'") ||
        sql.startsWith("SELECT pg_advisory_xact_lock") ||
        (sql.includes("torchling_planner.event_") && !sql.startsWith("SELECT e.*"))
      )
        return result();
      if (
        sql.includes("JOIN torchling_governance.visible_workspaces") &&
        sql.includes("AS space_name")
      )
        return result({ id: userId, name: "测试员工", space_name: "私人空间" });
      if (sql.includes("FROM torchling_planner.native_events e")) {
        expect(args.slice(0, 3)).toEqual(["org", "home", userId]);
        return result({
          id: args[3],
          title: "例会",
          notes: "",
          own: true,
          revision: 1 + writes.length,
          start_at: new Date("2027-01-02T12:00:00Z"),
          end_at: new Date("2027-01-02T13:00:00Z"),
          time_zone: "UTC",
          all_day: false,
          series_id: null,
          occurrence_key: null,
          response: null,
          cancelled_at: writes.length ? new Date() : null,
        });
      }
      if (sql.startsWith("UPDATE torchling_planner.native_events SET")) {
        writes.push(args);
        return result({});
      }
      if (sql.startsWith("SELECT allowed.bot")) {
        expect(sql).toContain('ss."activeOrganizationId"=$1');
        expect(sql).toContain('home."organizationId"=m."organizationId"');
        expect(sql).toContain("current_setting('app.space_id',true)=$3");
        expect(sql).toContain("c.org=$1");
        expect(sql).toContain("p.bot IS NOT NULL AND w.kind='bot' AND p.recipients IS NULL");
        expect(args.slice(0, 4)).toEqual(["org", userId, state.actorSpace, "session"]);
        if (!state.active || space !== "home" || uid !== args[1] || state.sessionOrg !== args[0])
          return result();
        const allowed = bots.filter(
          (b) =>
            b.org === args[0] &&
            (!args[4] || b.id === args[4]) &&
            (listed(b.id, uid!) || (uid === "reviewer" && args[5] === reviewer)),
        );
        if (args[6]) {
          expect(sql).toContain("ORDER BY ($7::jsonb)->>allowed.bot, allowed.bot");
          allowed.sort((a, b) => a.name.localeCompare(b.name));
        }
        return allowed.length
          ? result(
              ...allowed.map(({ id, space }) => ({
                bot: id,
                space,
                allMembers: id === "open" && state.openToAll,
              })),
            )
          : result({ bot: null, space: null });
      }
      const visible = bots.filter((b) => b.space === space && b.org === args[0] && uid === userId);
      if (sql.includes("FOR SHARE OF b,m,u,s,ss")) {
        expect(args.slice(0, 4)).toEqual(["org", "main", userId, "session"]);
        const b = visible.find((b) => b.id === args[1]);
        if (!b) return result();
        state.atLock?.();
        return result({
          space,
          reviewer: uid === "reviewer" && args[4] === reviewer,
          admin: false,
        });
      }
      if (sql.includes("AS can_send")) {
        expect(args).toEqual(["org", "main", userId, "resource"]);
        return result({
          representative: true,
          applicant: uid === "applicant",
          can_send: listed("main", uid!),
        });
      }
      if (sql.startsWith("SELECT b.id,b.name,w.applicant")) return result();
      if (sql.includes("bot_dm") && !sql.startsWith("SELECT b.id,b.name FROM public.bots b")) {
        touched.push(sql);
        expect(space).toBe("resource");
        if (sql.startsWith("SELECT id FROM")) return result({ id: conversation });
        if (sql.startsWith("SELECT seq::text AS id, prompt AS text"))
          return result({ id: "1", text: note.text });
        if (sql.startsWith("SELECT d.id,u.name"))
          return result({ id: conversation, name: "Member" });
        if (sql.startsWith("SELECT 1 FROM"))
          return args[0] === conversation ? result({}) : result();
        if (sql.includes("INSERT INTO torchling_governance.bot_dm_review_log")) {
          logs.push(args);
          return result();
        }
        if (sql.startsWith("INSERT INTO torchling_governance.bot_dm_turn")) {
          writes.push(args);
          return result();
        }
        if (sql.startsWith("INSERT INTO torchling_governance.bot_dm(")) return result();
        if (sql.startsWith("SELECT seq::text AS id,prompt"))
          return result({ id: "1", prompt: note.text });
      }
      if (sql.startsWith('SELECT m."userId",m.role')) {
        return Array.isArray(args[1]) && args[1].includes(userId)
          ? result({ userId, role: "member" })
          : result();
      }
      if (sql.startsWith("SELECT v.*,s.name")) return result({ id: "home", name: "Home" });
      if (sql.startsWith("SELECT h.space, h.main_bot")) {
        expect(space).toBe("home");
        return result({ space: "home", bot: "personal", team: "team" });
      }
      if (sql.includes("FROM torchling_governance.public_bot_catalog cw")) {
        expect(sql).toContain("p.bot IS NOT NULL AND w.kind='bot' AND p.recipients IS NULL");
        return result(...visible.filter((b) => listed(b.id, userId)));
      }
      if (sql.startsWith("SELECT b.id,b.name FROM public.bots b")) {
        expect(sql).toContain("torchling_governance.bot_access_workspace");
        const b = visible.find((row) => row.id === args[2] && row.space === args[3]);
        const snapshot = b && listed(b.id, userId) ? result({ id: b.id, name: b.name }) : result();
        state.atLock?.();
        return snapshot;
      }
      if (sql.startsWith("SELECT p.revision")) {
        const b = visible.find((row) => row.id === args[2]);
        return b && uid === "applicant" ? result({ revision: 1 }) : result();
      }
      if (sql.startsWith("UPDATE public.bots")) return result();
      if (sql.startsWith("UPDATE torchling_governance.representative_posts")) {
        expect(space).toBe("resource");
        state.listed = false;
        return result();
      }
      if (
        sql.startsWith("SELECT authority_epoch FROM torchling_governance.lock_workspace_source")
      ) {
        expect(args).toEqual(["org", uid, args[2], null, null]);
        expect(space).toBe("home");
        return args[2] === "owned" ? result({ authority_epoch: "7" }) : result();
      }
      if (sql.startsWith("SELECT torchling_governance.workspace_submit(")) {
        expect(args.slice(0, 4)).toEqual(["session", expect.any(String), "project", "owned"]);
        expect(args[7]).toBe("7");
        expect(args[8]).toBeNull();
        writes.push(args);
        return result({ ok: true });
      }
      if (sql.startsWith("SELECT project_id AS id")) {
        expect(space).toBe("home");
        expect(sql).toBe(
          "SELECT project_id AS id FROM torchling_governance.workspace_sources($1,$2)",
        );
        expect(args).toEqual(["org", uid]);
        return result({ id: "owned" });
      }
      if (
        sql.startsWith("SELECT b.id,b.name,b.id=h.main_bot") ||
        // The workspace fixture is a member. Its directory must omit email.
        sql.startsWith("SELECT u.id,u.name,u.image FROM public.member") ||
        sql.startsWith("SELECT id,kind,source,snapshot")
      ) {
        expect(space).toBe("home");
        return result();
      }
      throw new Error(`Unexpected statement: ${sql}`);
    },
  };
  const pool = {
    options: {},
    async connect() {
      expect(leased).toBe(false);
      leased = true;
      return client;
    },
    async query(sql: string, args: unknown[]) {
      const connection = await this.connect();
      try {
        return await connection.query(sql, args);
      } finally {
        connection.release();
      }
    },
  };
  installDbContext(pool as unknown as Pool);
  let reads = 0;
  const auth = {
    api: {
      getSession: vi.fn(async () => ({
        headers: new Headers(),
        response:
          !state.active || (++reads > 1 && state.expireOnSecondRead)
            ? null
            : {
                user: { id: state.userId, email: `${state.userId}@example.test` },
                session: { id: "session", activeOrganizationId: state.sessionOrg },
              },
      })),
    },
  } as unknown as Auth;
  const prisma = {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({ $queryRaw: async () => [] }),
    $queryRaw: async (sql: TemplateStringsArray, ...args: unknown[]) => {
      const tenant = currentDbContext();
      if (sql.join("?").includes("torchling_governance.visible_workspaces")) {
        expect(args).toEqual(["org", userId]);
        expect(tenant).toEqual({
          kind: "system",
          reason: "resolve signed-in employee workspaces before tenant selection",
        });
        return [{ id: state.actorSpace, kind: "private", manager: true }];
      }
      if (tenant) expect(tenant).toEqual({ kind: "tenant", userId, spaceId: state.actorSpace });
      return [{ id: state.actorSpace, kind: "private", manager: true }];
    },
  } as unknown as PrismaClient;
  const options: Platform = {
    pool: pool as unknown as Pool,
    routerDeps: { auth, prisma, env: { webOrigin: origin } } as Platform["routerDeps"],
    sessions: requestSessions({ auth, prisma }),
    isolatedDrafts: true,
  };
  const app = new Hono();
  app.onError((err) => {
    throw err;
  });
  mountTorchlingPlatform(app, options);
  const post = (path: string, body: object, source = origin, type = "application/json") =>
    app.request(path, {
      method: "POST",
      headers: { origin: source, "content-type": type },
      body: JSON.stringify(body),
    });
  return { app, options, state, leases, touched, writes, logs, post, auth };
}

it.each(["/api/torchling", "/api/v1/torchling"])(
  "pins tenant and session before owner DELETE at %s",
  async (prefix) => {
    const { app, state, writes } = fixture();
    const seal = {} as Pool;
    registerWavePool(seal, "seal", "tl_w5_base");
    mountWave5P2(app, { pool: seal, signingKey: new Uint8Array(32).fill(2) });
    const id = randomUUID();
    const path = `${prefix}/schedule/events/${id}`;
    const remove = (headers: Record<string, string>) =>
      app.request(path, { method: "DELETE", headers });
    const headers = { origin, "x-rakazo-space-id": "home" };
    expect((await remove({ "x-rakazo-space-id": "home" })).status).toBe(403);
    expect((await remove({ ...headers, "x-rakazo-space-id": "foreign" })).status).toBe(403);
    state.missingSettings = true;
    expect((await remove(headers)).status).toBe(403);
    expect(writes).toHaveLength(0);
    state.missingSettings = false;
    const pins = state.sessionPins,
      checks = state.organizationChecks;
    const response = await remove(headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ cancelled: true, event: { id, revision: 2 } });
    expect(state.sessionPins).toBe(pins + 1);
    expect(state.organizationChecks).toBe(checks + 1);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.slice(0, 5)).toEqual(["org", "home", "member", id, 1]);
  },
);
describe("document chunks through the platform guard", () => {
  const root = "/api/v1/torchling/documents/uploads/";
  const id = "83ffccd9-4321-4567-88ab-0123456789ab";
  const bytes = new Uint8Array([0, 255, 12]);
  const binary = "application/octet-stream";
  it.each(["chunk/1", "chunks/0"])(
    "passes the original bytes for %s to the signed-in handler",
    async (suffix) => {
      const { app } = fixture();
      const path = `${root + id}/${suffix}`;
      app.put(path, async (c) => c.body(await c.req.arrayBuffer()));
      const result = await app.request(path, {
        method: "PUT",
        headers: { origin, "content-type": binary },
        body: bytes,
      });
      expect(result.status).toBe(200);
      expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
    },
  );
  it.each([
    [`${id}/chunks/0`, "application/json", 415, "OCTET_STREAM_REQUIRED"],
    [`${id}/chunk/1`, "text/markdown", 415, "OCTET_STREAM_REQUIRED"],
    ["short/chunks/0", binary, 415, "JSON_REQUIRED"],
    [`${id}/chunks/0/`, binary, 415, "JSON_REQUIRED"],
    [`${id}/chunks/x`, binary, 415, "JSON_REQUIRED"],
    [`${id}/chunks/0`, binary, 403, "INVALID_ORIGIN"],
    [`${id}/chunks/0`, "text/plain", 403, "INVALID_ORIGIN"],
  ] as const)(
    "checks the origin and media before authentication on %s (%s, %i)",
    async (path, media, status, code) => {
      const { app, auth } = fixture();
      const result = await app.request(root + path, {
        method: "PUT",
        headers: { ...(status === 403 ? {} : { origin }), "content-type": media },
        body: bytes,
      });
      expect(result.status).toBe(status);
      const body = await result.json();
      expect(body).toMatchObject({ code });
      if (code === "OCTET_STREAM_REQUIRED") expect(body.error).toContain(binary);
      expect(auth.api.getSession).not.toHaveBeenCalled();
    },
  );
});

it("retires the callback and storage endpoints without reading a session or handling credentials", async () => {
  const app = new Hono();
  const session = vi.fn();
  mountFileSpaces(
    app,
    "org",
    origin,
    {} as PrismaClient,
    {} as Platform["routerDeps"]["secrets"],
    session,
  );
  const base = "/api/v1/torchling/storage/";
  const res = await app.request(
    `${base}oauth/callback?code=ignored&state=ignored&next=https://example.test/`,
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("/w/space/board");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  for (const method of ["GET", "POST"]) {
    const retired = await app.request(`${base}status`, { method });
    expect(retired.status).toBe(410);
    expect(await retired.json()).toMatchObject({ error: "此接口已停用" });
  }
  expect(session).not.toHaveBeenCalled();
});

it("keeps the fixed redirect and retirement response through the authenticated platform", async () => {
  const { app, post, writes } = fixture();
  const base = "/api/v1/torchling/storage/";
  const result = await app.request(`${base}oauth/callback?code=old&state=ignored`);
  expect(result.status).toBe(303);
  expect(result.headers.get("location")).toBe("/w/space/board");
  expect((await app.request(`${base}status`)).status).toBe(410);
  expect((await post(`${base}list`, {})).status).toBe(410);
  expect(writes).toHaveLength(0);
});

describe("company routes through mountTorchlingPlatform", () => {
  it.each(["/api/torchling/groups", "/api/v1/torchling/projects"])(
    "distinguishes an inaccessible space from logout for %s",
    async (path) => {
      const { options, state } = fixture();
      const app = application({
        ...options,
        sessions: { ...options.sessions, requestSession: async () => null },
      });
      const headers = { "x-rakazo-space-id": "local-shared" };
      const denied = await app.request(path, { headers });
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "无权访问该空间", code: "FORBIDDEN" });
      state.active = false;
      expect((await app.request(path, { headers })).status).toBe(401);
    },
  );
  it("explains that a public post already includes its applicant", async () => {
    const f = fixture();
    const response = await f.post(workspaces, {
      action: "bot",
      bot: "source",
      postName: "接待",
      brief: "工作日",
      guide: { responsibilities: "接待", collaboration: "", example: "" },
      reason: "服务",
      recipients: ["member"],
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "受众名单无需重复包含申请人" });
    expect(f.writes).toHaveLength(0);
  });
  it("reproduces the old actor-only checkout filtering out dedicated resource Spaces", async () => {
    const f = fixture();
    const legacy = original(f.options);
    expect((await legacy.request(chat)).status).toBe(403);
    expect(await (await legacy.request(`${workspaces}?view=navigation`)).json()).toMatchObject({
      publicBots: [],
    });
    expect(f.leases).toEqual(["home"]);
  });
  it("uses the signed-in member and catalog resource for an authorized read and write", async () => {
    const f = fixture();
    const res = await f.app.request(chat);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toMatchObject({ canSend: true, turns: [{ text: note.text }] });
    expect((await f.post(chat, note)).status).toBe(202);
    expect(f.writes).toHaveLength(1);
    expect(f.leases).toEqual(["home", "resource", "home", "resource"]);
    expect(currentDbContext()).toBeUndefined();
  });
  it("rejects revocation while waiting for the Bot lock and never opens the old DM", async () => {
    const f = fixture();
    f.state.atLock = () => {
      f.state.listed = false;
    };
    expect((await f.app.request(chat)).status).toBe(403);
    expect(f.leases).toContain("resource");
    expect((await f.app.request(`${chat}?before=2`)).status).toBe(403);
    expect((await f.post(chat, note)).status).toBe(403);
    expect(f.touched).toHaveLength(0);
  });
  it("keeps an unlisted designated reader audit-only with a reason and a scoped conversation", async () => {
    const f = fixture("reviewer");
    const mine = await f.app.request(chat);
    expect(mine.status).toBe(403);
    expect(await mine.json()).toEqual({ error: "无法访问此私聊", reviewer: true });
    expect((await f.post(chat, note)).status).toBe(403);
    expect((await f.app.request(`${chat}/directory`)).status).toBe(200);
    expect((await f.post(`${chat}/review`, { conversation, reason: " " })).status).toBe(400);
    expect(
      (await f.post(`${chat}/review`, { conversation: randomUUID(), reason: "review" })).status,
    ).toBe(403);
    const res = await f.post(`${chat}/review`, { conversation, reason: "review" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ turns: [{ text: note.text }] });
    expect(f.logs).toEqual([["reviewer", conversation, "review"]]);
    expect(f.writes).toHaveLength(0);
    expect(await (await f.app.request(`${workspaces}?view=navigation`)).json()).toMatchObject({
      publicBots: [{ id: "open", name: "Alpha", allMembers: true }],
    });
  });
  it("binds a new project request to the locked assignment epoch", async () => {
    const f = fixture();
    const draft = { action: "project", name: "Project", reason: "assignment", members: [] };
    expect((await f.post(workspaces, { ...draft, project: "foreign" })).status).toBe(403);
    expect(f.writes).toHaveLength(0);
    const res = await f.post(workspaces, { ...draft, project: "owned" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "pending" });
    expect(f.writes).toHaveLength(1);
  });
  it("limits both workspace views to current grants while preserving personal data", async () => {
    const f = fixture();
    const res = await f.app.request(`${workspaces}?view=navigation`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      canReviewBots: true,
      spaces: [{ id: "home", name: "Home" }],
      publicBots: [
        { id: "open", name: "Alpha", allMembers: true },
        { id: "main", name: "Beta", allMembers: false },
      ],
      welcome: { space: "home", bot: "personal", team: "team" },
    });
    f.state.listed = false;
    const full = await f.app.request(workspaces);
    expect(full.status).toBe(200);
    expect(full.headers.get("cache-control")).toBe("no-store");
    expect(await full.json()).toMatchObject({
      uid: "member",
      projects: [{ id: "owned" }],
      publicBots: [{ id: "open", name: "Alpha", allMembers: true }],
    });
    expect(f.leases).not.toContain("third");
    expect(f.leases).not.toContain("other");
  });
  it("rechecks an audience narrowed to the caller without projecting its recipients", async () => {
    const f = fixture("applicant");
    f.state.atLock = () => {
      f.state.openToAll = false;
    };
    const full = await f.app.request(workspaces);
    expect(full.status).toBe(200);
    expect((await full.json()).publicBots).toEqual([
      { id: "open", name: "Alpha", allMembers: false },
      { id: "main", name: "Beta", allMembers: false },
    ]);
  });
  it("drops a Bot from navigation if a waiting lock observes revocation", async () => {
    const f = fixture();
    f.state.atLock = () => {
      f.state.listed = false;
    };
    const res = await f.app.request(`${workspaces}?view=navigation`);
    expect(f.leases).toContain("resource");
    expect(await res.json()).toMatchObject({
      publicBots: [{ id: "open", name: "Alpha", allMembers: true }],
    });
  });
  it("uses the same mapped Bot lock for the approved applicant's configure action", async () => {
    const f = fixture("applicant");
    const res = await f.post(workspaces, {
      action: "configure",
      bot: "main",
      revision: 1,
      instructions: "",
      skills: "",
      brief: "",
      recipients: [],
    });
    expect(res.status).toBe(200);
    expect(f.state.listed).toBe(false);
  });
  it("refuses a different organization, a stale session and missing checkout settings", async () => {
    const f = fixture();
    expect((await f.app.request(chat.replace("main", "foreign"))).status).toBe(403);
    f.state.sessionOrg = "outside";
    expect((await f.app.request(chat)).status).toBe(403);
    expect((await f.app.request(`${workspaces}?view=navigation`)).status).toBe(403);
    f.state.sessionOrg = "org";
    f.state.expireOnSecondRead = true;
    expect((await f.app.request(chat)).status).toBe(401);
    expect(f.leases).not.toContain("resource");
    expect(f.touched).toHaveLength(0);
    const foreignSpace = fixture();
    foreignSpace.state.actorSpace = "foreign-home";
    expect((await foreignSpace.app.request(chat)).status).toBe(403);
    expect(foreignSpace.leases).toEqual(["foreign-home"]);
    const missing = fixture();
    missing.state.missingSettings = true;
    expect((await missing.app.request(chat)).status).toBe(403);
    expect(missing.touched).toHaveLength(0);
  });
  it("keeps lifecycle and composer mutations behind the POST JSON and origin guard", async () => {
    const f = fixture();
    for (const path of [
      "bots/b/plans",
      "bots/b/plans/p/approve",
      "file-spaces/mention-resolve",
      "workbench/threads/t/new-topic",
      "workspaces/members/lifecycle",
    ]) {
      const url = `/api/v1/torchling/${path}`;
      expect((await f.app.request(url, { method: "PATCH" })).status).toBe(405);
      expect((await f.post(url, {}, "https://elsewhere.example.test")).status).toBe(403);
      expect((await f.post(url, {}, origin, "text/plain")).status).toBe(415);
    }
    expect(f.writes).toHaveLength(0);
  });
  it("preserves body limits, origin and media checks before any write", async () => {
    const f = fixture();
    expect((await f.post(chat, { text: "a".repeat(36001) })).status).toBe(413);
    expect(f.leases).toHaveLength(0);
    expect((await f.post(chat, note, "https://elsewhere.example.test")).status).toBe(403);
    expect(
      (await f.post(workspaces, { action: "configure", bot: "main" }, origin, "text/plain")).status,
    ).toBe(403);
    expect(f.leases).toHaveLength(0);
    expect(f.writes).toHaveLength(0);
  });
  it("keeps browser authentication off the three service integrations only", async () => {
    const f = fixture();
    f.state.active = false;
    for (const path of ["bot-directory", "engineering-callback", "business-sync"]) {
      await f.app.request(`/api/v1/torchling/${path}`);
    }
    expect(f.auth.api.getSession).not.toHaveBeenCalled();
    expect((await f.app.request(chat)).status).toBe(401);
    expect((await f.app.request("/api/v1/torchling/business-sync/other")).status).toBe(401);
    expect(f.leases).toHaveLength(0);
  });
  it("mounts extensions after the tenant guard only when the platform is enabled", async () => {
    const f = fixture();
    const app = new Hono();
    const mount = vi.fn((router: Hono) => {
      router.get("/api/v1/torchling/example", (c) => c.json(currentDbContext() ?? null));
    });
    mountTorchlingPlatform(app, { ...f.options, pool: undefined, extensions: [mount] });
    expect(app.routes).toHaveLength(0);
    mountTorchlingPlatform(app, { ...f.options, extensions: [mount] });
    expect(mount).toHaveBeenCalledOnce();
    expect(await (await app.request("/api/v1/torchling/example")).json()).toEqual({
      kind: "tenant",
      spaceId: "home",
      userId: "member",
    });
  });
});

// Registration order in the pre-extraction app.ts, including its feature gates.
function original({ pool: jobPool, isolatedDrafts, routerDeps, sessions }: Platform) {
  const { env, prisma, events, auth, secrets } = routerDeps;
  const { requestSession, readSession } = sessions;
  const app = new Hono();
  if ((isolatedDrafts || companyWorkspaceOrg()) && jobPool) {
    if (isolatedDrafts) mountProjectAuthority(app, jobPool);
    if (companyWorkspaceOrg()) {
      // Keep token-based integrations separate from browser sessions.
      app.use("/api/v1/torchling/*", async (c, next) => {
        const route = c.req.path.slice("/api/v1/torchling/".length);
        if (["bot-directory", "engineering-callback", "business-sync"].includes(route))
          return next();
        const session = await requestSession(c.req.raw);
        if (!session) return c.json({ error: "请先登录炬灵" }, 401);
        return runAsTenant(session.actor, next);
      });
    }
    mountCompanyWorkspaces(app, jobPool, env.webOrigin, prisma, requestSession);
    if (isolatedDrafts) mountDialogues(app, jobPool, env.webOrigin, requestSession, events);
    if (isolatedDrafts) mountTorchlingConnected(app, jobPool, prisma, requestSession);
    if (isolatedDrafts) mountTorchlingDevices(app, jobPool, env.webOrigin, prisma, requestSession);
    if (isolatedDrafts)
      mountTorchlingDirectoryGrants(app, jobPool, env.webOrigin, prisma, requestSession);
    if (isolatedDrafts)
      mountTorchlingGroups(app, jobPool, env.webOrigin, prisma, requestSession, events);
    if (isolatedDrafts && process.env.TORCHLING_ISOLATED_WORK_BINDING === "1")
      mountTorchlingWorkBinding(app, jobPool, env.webOrigin, prisma, requestSession);
    if (isolatedDrafts)
      mountTorchlingWork(app, jobPool, env.webOrigin, prisma, requestSession, async (request) =>
        Boolean((await readSession(request, true))?.user),
      );
    if (isolatedDrafts) mountTorchlingProject(app, jobPool, env.webOrigin, prisma, requestSession);
    mountSkillRoles(app, prisma, env.webOrigin, requestSession);
    mountSkillCenter(app, prisma, env.webOrigin, requestSession);
    mountPersonalSkillTraining(app, prisma, env.webOrigin, requestSession);
    mountAiOrganizations(app, prisma, env.webOrigin, requestSession);
    mountPrivatePositions(app, prisma, env.webOrigin, requestSession);
    mountDirectoryCredentials(app, prisma, env.webOrigin, auth, requestSession);
    mountBotDebug(app, prisma, env.webOrigin, requestSession);
    mountEngineeringFiles(app, prisma, requestSession);
    mountEngineeringCallback(app, prisma);
    mountBusinessSync(app, prisma);
    mountWorkflowRuns(app, prisma, env.webOrigin, requestSession);
    mountWorkflowDrafts(app, prisma, env.webOrigin, requestSession);
    mountEngineeringCapabilities(app, prisma, requestSession);
    mountExecutionRouter(app, prisma, secrets, env.webOrigin, requestSession);
    mountEnterpriseStandards(app, prisma, env.webOrigin, requestSession);
    if (companyWorkspaceOrg()) app.get("/api/v1/torchling/review-bots", (c) => c.notFound());
    mountCompanyPrivateChat(app, jobPool, env.webOrigin, requestSession, routerDeps);
    mountHoldRoute(app, jobPool, env.webOrigin, auth, requestSession);
    mountPublicAppointments(app, jobPool, env.webOrigin, auth, requestSession);
  }
  return app;
}

const prefix = "/api/v1/torchling/";
const guard = `ALL ${prefix}*`;
const draftPath = `${prefix}project-drafts`;
const dispatchPath = `${prefix}project-draft-dispatches`;
const draftRoutes = [
  `POST ${draftPath}/:id/download-link`,
  `GET ${draftPath}/downloads/:token`,
  `ALL ${draftPath}`,
  `POST ${draftPath}`,
  `ALL ${dispatchPath}`,
  `POST ${dispatchPath}`,
];
function application(options: Platform, router: unknown = {}) {
  const app = new Hono();
  const jobs = { enqueue: vi.fn(), enqueueIn: vi.fn() };
  const deps = { ...options.routerDeps, router, jobs, encryptionKey: "test" };
  type PublicApi = NonNullable<Parameters<typeof mountTorchlingPlatform>[2]>;
  mountTorchlingPlatform(app, options, { deps: deps as PublicApi["deps"], oauth: undefined });
  return app;
}

it("wires the guarded public API once at its original position in app.ts", () => {
  const source = readFileSync(new URL("../app.ts", import.meta.url), "utf8").replace(/\s+/g, "");
  expect(source).not.toContain("mountBotAccess(");
  expect(source.match(/mountTorchlingPlatform\(/g)).toHaveLength(1);
  expect(source).toContain(
    "mountRpcRoute(app,router,requestSession,env);" +
      "constworkbench={runtime,resolveModel:executor.resolveModel};" +
      "constliveMeetings=mountTorchlingPlatform(app,{pool:jobPool,isolatedDrafts,sessions,routerDeps,liveMeetingEnv:env,workbench,localBrowser:localBrowserRelay,}," +
      "{deps:{...routerDeps,router,encryptionKey:env.encryptionKey},oauth:mcpAuth},);" +
      "if(liveMeetings&&jobPool){constcontrol=mountLiveMeetingInternal(app,liveMeetings);",
  );
});

function mockVisualPlatform(options: Platform) {
  return {
    ...options,
    routerDeps: {
      ...options.routerDeps,
      jobs: { enqueueIn: vi.fn(), cancelIn: vi.fn() },
      env: { ...options.routerDeps.env, visualStudio: { TORCHLING_VISUAL_STUDIO_MODE: "mock" } },
    },
  } as unknown as Platform;
}

it("mounts the visual whitelist only for enabled V3 and rejects raw and speech endpoints", async () => {
  vi.stubEnv("TORCHLING_VISUAL_STUDIO_MODE", "off");
  const { options } = fixture();
  const paths = (app: Hono) => [
    ...new Set(
      app.routes
        .filter((r) => r.path.includes("/visual-studio/"))
        .map((r) => `${r.method} ${r.path}`),
    ),
  ];
  expect(paths(application(options))).toEqual([]);
  vi.stubEnv("TORCHLING_VISUAL_STUDIO_MODE", "mock");
  expect(paths(application(options))).toEqual([]);
  for (const mode of ["live", "hybrid"]) {
    const partial = mockVisualPlatform(options);
    partial.routerDeps.env.visualStudio = { TORCHLING_VISUAL_STUDIO_MODE: mode };
    expect(paths(application(partial))).toEqual([]);
  }
  const config = mockVisualPlatform(options);
  expect(paths(application({ ...config, pool: undefined }))).toEqual([]);
  const app = application(config);
  expect(paths(app)).toEqual(visualRoutes);
  for (const path of ["raw", "stt", "sessions/session_01/drafts/draft_01/raw"])
    expect((await app.request(`${prefix}visual-studio/${path}`)).status).toBe(404);
  expect(
    (
      await app.request(`${prefix}visual-studio/sessions`, {
        method: "POST",
        headers: { origin: "https://other.invalid", "content-type": "application/json" },
        body: "{}",
      })
    ).status,
  ).toBe(403);
});
it("allows shared non-managers to search references only for visible workspaces and the exact mounted endpoint", async () => {
  const { options } = fixture();
  const sid = "session_001";
  // Exercise both session resolutions and the route's real group read checks.
  const query = vi.fn(async (sql: string, args: unknown[] = []) => {
    const rows: object[] = [];
    if (sql.includes("SELECT 1 FROM torchling_governance.visible_workspaces")) {
      expect(sql).toContain("v.kind='shared' AND NOT v.manager");
      expect(args.slice(0, 2)).toEqual(["org", "member"]);
      if (args[2] === "shared") rows.push({});
    } else if (sql.includes("FROM public.session ss")) {
      expect(args).toEqual(["org", "member", "shared", "session"]);
      rows.push({});
    } else if (sql.includes("FROM torchling_governance.visual_studio_sessions")) {
      expect(args).toEqual(["org", "shared", sid]);
      rows.push({
        sessionId: sid,
        scopeType: "managed_group",
        groupId: "group",
        creatorUserId: "creator",
        boundBotId: "bot",
        approverUserIds: [],
        status: "draft",
        currentRoundNo: 0,
        latestDraftMeta: null,
      });
    } else if (sql.includes("FROM public.member m")) rows.push({ name: "Reader", manager: false });
    else if (sql.includes("group_people("))
      rows.push({ id: "member", member_key: "active", name: "Reader" });
    else if (sql.includes("WITH locked AS") && args[2] === "group")
      rows.push({ group_id: "group", thread_id: "thread", management_frozen: false });
    else if (sql.includes("CASE WHEN role='admin'"))
      rows.push({ role: "member", kind: "human", subject_id: "member" });
    return { rows, rowCount: rows.length };
  });
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const app = application({ ...mockVisualPlatform(options), pool });
  const path = `${prefix}visual-studio/references/search`;
  const request = (space: string, url = path) =>
    app.request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json", "x-rakazo-space-id": space },
      body: JSON.stringify({ sessionId: sid, query: "山景" }),
    });
  const search = vi
    .spyOn(MockVisualStudioUpstream.prototype, "references")
    .mockResolvedValue({ session_id: sid, references: [] });
  try {
    const ok = await request("shared");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ references: [] });
    expect(search).toHaveBeenCalledWith(sid, "山景");
    expect((await request("unlisted")).status).toBe(403);
    expect((await request("shared", `${path}/extra`)).status).toBe(403);
    expect((await request("home", `${path}/extra`)).status).toBe(404);
    expect(search).toHaveBeenCalledOnce();
  } finally {
    search.mockRestore();
  }
});

it("mounts only the browser surface in the pinned platform, with an explicit enable switch", () => {
  const { options } = fixture();
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  const workbench = {} as NonNullable<Platform["workbench"]>;
  const list = (liveMeetingEnv?: Platform["liveMeetingEnv"]) =>
    application({ ...options, isolatedDrafts: true, workbench, liveMeetingEnv })
      .routes.filter((r) => r.path.includes("live-meetings"))
      .map((r) => `${r.method} ${r.path}`);
  expect(list()).toEqual([]);
  const base = `${prefix}live-meetings`;
  const room = `${base}/:meetingId/`;
  expect(
    list({
      livekitUrl: "wss://rtc.example.test",
      livekitPublicUrl: "wss://rtc.example.test",
      livekitApiKey: "fixture",
      livekitApiSecret: randomUUID(),
      liveMeetingBridgeUrl: "https://bridge.example.test",
      liveMeetingBridgeSecret: randomUUID(),
    }),
  ).toEqual([
    `POST ${base}`,
    `POST ${base}/resolve-number`,
    `GET ${room}pre-join`,
    ...[
      "join",
      "bots",
      "token/renew",
      "speak",
      "publish-preview",
      "stop",
      "evict-bot",
      "end",
      "leave",
    ].map((path) => `POST ${room}${path}`),
    `GET ${room}transcripts`,
    `GET ${base}/history`,
    `GET ${room}decisions`,
  ]);
});

// In tests the environment enables companyWorkspaceOrg(). Vary the injected
// isolatedDrafts flag independently, including the company-only configuration.
it.each([
  { isolatedDrafts: true, org: "org" },
  { isolatedDrafts: true, org: "" },
  { isolatedDrafts: false, org: "org" },
  { isolatedDrafts: false, org: "" },
])(
  "preserves all legacy registrations and orders gated additions for %o",
  ({ isolatedDrafts, org }) => {
    const { options } = fixture();
    const manifest = (app: Hono) => app.routes.map((r) => `${r.method} ${r.path}`);
    vi.stubEnv("EXTERNAL_AI_DATABASE_URL", undefined);
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    expect(companyWorkspaceOrg()).toBe(org);
    const switches = ["1", "0", ""].flatMap((binding) =>
      ["1", ""].map((delivery) => ({ binding, delivery })),
    );
    for (const { binding, delivery } of switches) {
      vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", binding);
      vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", delivery);
      for (const pool of [options.pool, undefined]) {
        const deps = {
          ...options,
          isolatedDrafts,
          pool,
          workbench: {} as NonNullable<Platform["workbench"]>,
        };
        const legacy = manifest(original(deps));
        if (pool && isolatedDrafts)
          expect(legacy.slice(0, 2)).toEqual([
            `ALL ${prefix}events/nexusone-project`,
            `POST ${prefix}events/nexusone-project`,
          ]);
        if (pool && org) expect(legacy.splice(isolatedDrafts ? 2 : 0, 1)).toEqual([guard]);
        if (pool && org && isolatedDrafts) {
          const serviceStart = legacy.indexOf(
            "ALL /api/v1/torchling/ai-organizations/member-confirmations",
          );
          expect(serviceStart).toBeGreaterThan(0);
          legacy.splice(
            serviceStart,
            0,
            "ALL /api/v1/external-ai-org/*",
            "POST /api/v1/torchling/org/external-services",
            "GET /api/v1/dual-mode/file-pointers/:token",
            "POST /api/v1/dual-mode/events/inbound",
            "GET /api/v1/dual-mode/bindings/:bindingId/snapshot",
            "GET /api/v1/torchling/local-browser/status",
            "POST /api/v1/torchling/local-browser/pair",
            "POST /api/v1/torchling/local-browser/pair/exchange",
            "POST /api/v1/torchling/local-browser/revoke",
            "POST /api/v1/torchling/local-browser/revoke-self",
          );
          const before = legacy.indexOf("GET /api/v1/torchling/workspaces");
          expect(before).toBeGreaterThanOrEqual(0);
          const path = "/api/v1/torchling/workbench";
          const posts = (sub: string) => Array<string>(2).fill(`POST ${path}/${sub}`);
          const insert = legacy.findIndex((item) => item.endsWith(" /api/v1/torchling/workspaces"));
          legacy.splice(
            insert,
            0,
            "GET /api/v1/torchling/public-bots/:botId/ledger",
            "POST /api/v1/torchling/public-bots/:botId/ledger",
            "GET /api/v1/torchling/ai-orgs/:team/linked-public-bots",
            "POST /api/v1/torchling/ai-orgs/:team/linked-public-bots",
            "POST /api/v1/torchling/governance-evidence/citations",
            "POST /api/v1/torchling/governance-evidence/citations/count",
            "POST /api/v1/torchling/governance-evidence/receipts",
            "POST /api/v1/torchling/governance-evidence/receipts/freshness",
            "POST /api/v1/torchling/governance-evidence/components/validate",
            "POST /api/v1/torchling/governance-evidence/attributions",
            "POST /api/v1/torchling/governance-evidence/experiences",
            "POST /api/v1/torchling/governance-evidence/experiences/query",
            "ALL /api/v1/torchling/work-decisions/:decisionId/answer",
            "POST /api/v1/torchling/ai-meetings/preflight",
            "POST /api/v1/torchling/ai-meetings/preflight",
            "POST /api/v1/torchling/ai-meetings",
            "POST /api/v1/torchling/ai-meetings",
            "GET /api/v1/torchling/ai-meetings",
            "GET /api/v1/torchling/ai-meetings/:id",
            "POST /api/v1/torchling/ai-meetings/:id/start",
            "POST /api/v1/torchling/ai-meetings/:id/start",
            "POST /api/v1/torchling/ai-meetings/:id/entries",
            "POST /api/v1/torchling/ai-meetings/:id/entries",
            "POST /api/v1/torchling/ai-meetings/:id/control",
            "POST /api/v1/torchling/ai-meetings/:id/control",
            "POST /api/v1/torchling/ai-meetings/:id/decisions/:no/escalate",
            "POST /api/v1/torchling/ai-meetings/:id/decisions/:no/escalate",
            "GET /api/v1/torchling/storage/oauth/callback",
            "GET /api/v1/torchling/file-spaces/:op",
            "POST /api/v1/torchling/file-spaces/:op",
            "GET /api/v1/torchling/storage/:op",
            "POST /api/v1/torchling/storage/:op",
            "GET /api/v1/torchling/spaces/:spaceId/permissions",
            "PUT /api/v1/torchling/spaces/:spaceId/permissions",
            "PUT /api/v1/torchling/spaces/:spaceId/permissions",
            "GET /api/v1/torchling/bots/:botId/composer",
            "GET /api/v1/torchling/bots/:botId/harness-auth",
            "PUT /api/v1/torchling/bots/:botId/harness-auth",
            "PUT /api/v1/torchling/bots/:botId/harness-auth",
            "POST /api/v1/torchling/bots/:botId/teach-task",
            "POST /api/v1/torchling/bots/:botId/teach-task",
            "POST /api/v1/torchling/bots/:botId/teach-task/:draftId/confirm",
            "POST /api/v1/torchling/bots/:botId/teach-task/:draftId/confirm",
            "GET /api/v1/torchling/conversations/:conversationId/context-status",
            "POST /api/v1/torchling/conversations/:conversationId/compact",
            "POST /api/v1/torchling/conversations/:conversationId/compact",
            `GET ${path}`,
            ...posts("threads/:threadId/new-topic"),
            ...posts("skill-reads"),
            `GET ${path}/service-previews`,
            `GET ${path}/insights/:section`,
            ...posts("insights/:section"),
            `GET ${path}/supervision/:assignmentId`,
            ...posts("supervision/:assignmentId"),
            ...Array<string>(2).fill("POST /api/v1/torchling/workspaces/members/lifecycle"),
          );
          const after = legacy.indexOf(
            "POST /api/torchling/devices/bindings/:bindingId/directories/revoke",
          );
          expect(after).toBeGreaterThan(0);
          legacy.splice(after + 1, 0, ...localRoutes);
          const workEnd = legacy.indexOf("POST /api/torchling/work/:workId/review");
          expect(workEnd).toBeGreaterThan(0);
          const limited = (route: string) => [route, route];
          legacy.splice(
            workEnd + 1,
            0,
            "GET /api/torchling/work-overview",
            "GET /api/torchling/work-cards",
            ...limited("POST /api/torchling/work-intents"),
            ...limited("PATCH /api/torchling/work-intents/:intentId/requirements"),
            ...limited("POST /api/torchling/work/:workId/supplements"),
            ...limited("POST /api/torchling/object-grants"),
            ...limited("POST /api/torchling/routines/:id/confirm"),
            ...limited("POST /api/torchling/routines/:id/runs"),
            ...limited("POST /api/torchling/work/:workId/collab/seal"),
            ...limited("POST /api/torchling/work/:workId/collab/unseal"),
            ...limited("POST /api/torchling/work/:workId/collab/board/:slotKey/claim"),
            ...limited("POST /api/torchling/work/:workId/collab/retry"),
          );
        }
        // Composer registers both plans under its existing guard. File mentions use the same :op handler.
        if (pool && isolatedDrafts && org) {
          const routes = manifest(application({ ...deps }));
          const planPaths = [
            "POST /api/v1/torchling/bots/:botId/plans",
            "POST /api/v1/torchling/bots/:botId/plans/:planId/approve",
          ];
          const plans = routes.filter((r) => planPaths.includes(r));
          if (plans.length) {
            expect([...new Set(plans)]).toEqual(planPaths);
            const start = routes.indexOf("GET /api/v1/torchling/bots/:botId/composer");
            const end = routes.indexOf("GET /api/v1/torchling/workbench");
            expect(start).toBeGreaterThanOrEqual(0);
            for (const path of planPaths) {
              const i = routes.indexOf(path);
              const count = plans.filter((p) => p === path).length;
              expect(i).toBeGreaterThan(start);
              expect(i + count).toBeLessThanOrEqual(end);
              expect([1, 2]).toContain(count);
              const anchor = legacy.lastIndexOf(routes[i - 1] ?? "");
              expect(anchor).toBeGreaterThanOrEqual(0);
              legacy.splice(anchor + 1, 0, ...Array<string>(count).fill(path));
            }
          }
          expect(routes).toContain("POST /api/v1/torchling/file-spaces/:op");
          expect(routes).toContain("POST /api/torchling/groups/:groupId/lifecycle");
        }
        const first = pool && (isolatedDrafts || org) ? [guard] : [];
        const service = pool && isolatedDrafts ? draftRoutes : [];
        const v3 = pool && isolatedDrafts && org;
        if (v3)
          first.push(
            "ALL /api/torchling/work/*",
            "ALL /api/torchling/work-overview/*",
            "ALL /api/torchling/work-cards/*",
            "ALL /api/torchling/work-intents/*",
            "ALL /api/torchling/object-grants/*",
            "ALL /api/torchling/routines/*",
            "ALL /api/torchling/schedule/*",
            "ALL /api/torchling/reschedules/*",
            "ALL /api/torchling/replans/*",
            "ALL /api/torchling/attempts/*",
            "ALL /api/torchling/goals/*",
            "ALL /api/torchling/space-budget/*",
            "ALL /api/torchling/groups/*",
            "ALL /api/torchling/devices/*",
          );
        for (const flags of [undefined, { customerPortal: true }, { customerPortal: false }]) {
          const config = { ...deps, flags };
          const expected = [
            ...legacy,
            ...(v3 ? v3Routes : []),
            ...(v3 && flags?.customerPortal ? customerRoutes : []),
          ];
          const platform = new Hono();
          mountTorchlingPlatform(platform, config);
          expect(manifest(platform)).toEqual([...first, ...expected]);
          expect(manifest(application(config))).toEqual([
            ...first,
            ...service,
            ...publicRoutes,
            ...expected,
          ]);
        }
      }
    }
  },
);

const draftId = randomUUID();
const link = `${draftPath}/${draftId}/download-link`;
const download = `${draftPath}/downloads/sample`;
const draftRequests = [
  ["POST", draftPath],
  ["POST", dispatchPath],
  ["POST", link],
  ["GET", download],
] as const;
const json = { "content-type": "application/json" };
const keyed = { ...json, authorization: "Bearer sample-key" };

function services(overrides: Partial<Platform> = {}) {
  vi.clearAllMocks();
  const requestSession = vi.fn(async () => null);
  const verifyApiKey = vi.fn(async (key: string) =>
    key === "sample-key"
      ? { ok: true, userId: "key-user", keyId: "key-id" }
      : { ok: false, reason: "invalid" },
  );
  const prisma = {
    user: { findUnique: async () => ({ email: "key@example.test", deactivatedAt: null }) },
    spaceMember: {
      findMany: vi.fn(async () => [
        { spaceId: "project", space: { name: "Project", pausedAt: null } },
      ]),
    },
  };
  const router = os.$context<{ actor: Actor }>().router({
    bots: {
      list: os.$context<{ actor: Actor }>().handler(({ context }) => {
        expect(context.actor).toMatchObject({ spaceId: "project", userId: "key-user" });
        return [{ id: "bot-a", name: "Example" }];
      }),
    },
  });
  const options: Platform = {
    pool: {} as Pool,
    isolatedDrafts: true,
    sessions: { requestSession, readSession: async () => null },
    routerDeps: {
      auth: { verifyApiKey },
      prisma,
      env: { webOrigin: origin },
    } as unknown as Platform["routerDeps"],
    ...overrides,
  };
  return {
    app: application(options, router),
    requestSession,
    verifyApiKey,
    prisma,
    pool: options.pool,
  };
}

it.each(["org", ""])(
  "checks every draft endpoint before key lookup and body limits with org '%s'",
  async (org) => {
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const { app, requestSession, verifyApiKey } = services();
    for (const [method, path] of draftRequests) {
      const foreign = await app.request(path, {
        method,
        headers: { ...keyed, origin: "https://elsewhere.example.test" },
        body: method === "POST" ? "x".repeat(65537) : undefined,
      });
      expect(foreign.status, path).toBe(403);
      expect(await foreign.json()).toMatchObject({ code: "INVALID_ORIGIN" });
      expect(foreign.headers.get("cache-control")).toBe("no-store");
      if (method === "POST") {
        const wrong = await app.request(path, {
          method,
          headers: { ...keyed, "content-type": "text/plain" },
          body: "x".repeat(65537),
        });
        expect(wrong.status, path).toBe(415);
        expect(wrong.headers.get("cache-control")).toBe("no-store");
        if (path !== link) {
          const large = await app.request(path, {
            method,
            headers: keyed,
            body: "x".repeat(65537),
          });
          expect(large.status, path).toBe(413);
          expect(large.headers.get("cache-control")).toBe("no-store");
        }
      }
      const cookie = await app.request(path, {
        method,
        headers: { ...json, cookie: "session=user" },
      });
      expect(cookie.status, path).toBe(401);
      expect(cookie.headers.get("www-authenticate")).toBe('Bearer realm="rakazo"');
      expect(cookie.headers.get("cache-control")).toBe("no-store");
    }
    expect(requestSession).not.toHaveBeenCalled();
    expect(verifyApiKey).not.toHaveBeenCalled();
    for (const [method, path] of draftRequests) {
      const rejected = await app.request(path, {
        method,
        headers: { ...json, "x-api-key": "invalid" },
      });
      expect(rejected.status, path).toBe(401);
      expect(rejected.headers.get("www-authenticate")).toBe('Bearer realm="rakazo"');
    }
    expect(verifyApiKey).toHaveBeenCalledTimes(4);
    expect(requestSession).not.toHaveBeenCalled();
    expect(drafts.enqueueDraft).not.toHaveBeenCalled();
    expect(drafts.prepareChatDispatch).not.toHaveBeenCalled();
    expect(drafts.accessDraftDownload).not.toHaveBeenCalled();
  },
);

it.each(["org", ""])(
  "uses the key's own membership and preserves draft downloads with org '%s'",
  async (org) => {
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const { app, requestSession, prisma, pool } = services();
    const data = { grantId: randomUUID(), botId: "bot-a", project: "p", task: "t", body: "draft" };
    const caller = { userId: "key-user", keyId: "key-id" };
    const body = JSON.stringify(data);
    for (const [path, status, write] of [
      [draftPath, 202, drafts.enqueueDraft],
      [dispatchPath, 201, drafts.prepareChatDispatch],
    ] as const) {
      const response = await app.request(path, { method: "POST", headers: keyed, body });
      expect(response.status, path).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(write).toHaveBeenCalledExactlyOnceWith(pool, {
        ...data,
        ...caller,
        spaceId: "project",
      });
    }
    expect(prisma.spaceMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: caller.userId, space: { deletingAt: null } } }),
    );
    const issued = await app.request(link, { method: "POST", headers: keyed });
    expect(issued.status).toBe(201);
    expect(await issued.json()).toEqual({ url: download });
    expect(drafts.accessDraftDownload).toHaveBeenCalledWith(
      pool,
      expect.objectContaining(caller),
      draftId,
      "issue",
    );
    const headers = { "x-api-key": "sample-key" };
    const full = await app.request(download, { headers });
    expect(full.status).toBe(200);
    expect(await full.text()).toBe("abcdef");
    expect(full.headers.get("content-type")).toBe("application/octet-stream");
    expect(full.headers.get("content-disposition")).toBe('attachment; filename="draft.txt"');
    const partial = await app.request(download, { headers: { ...headers, range: "bytes=1-3" } });
    expect(partial.status).toBe(206);
    expect(await partial.text()).toBe("bcd");
    expect(partial.headers.get("content-range")).toBe("bytes 1-3/6");
    const invalid = await app.request(download, { headers: { ...headers, range: "bytes=20-" } });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get("content-range")).toBe("bytes */6");
    expect(drafts.accessDraftDownload).toHaveBeenCalledWith(
      pool,
      expect.objectContaining(caller),
      "sample",
      "read",
    );
    expect(drafts.accessDraftDownload).toHaveBeenCalledTimes(4);
    for (const result of [issued, full, partial, invalid])
      expect(result.headers.get("cache-control")).toBe("no-store");
    expect(requestSession).not.toHaveBeenCalled();
  },
);

it("does not extend service authentication to a method, body limit or sibling path", async () => {
  const { app, requestSession, verifyApiKey } = services();
  for (const [method, path] of [
    ["GET", draftPath],
    ["GET", dispatchPath],
    ["GET", link],
    ["POST", download],
    ["POST", `${draftPath}/other`],
    ["GET", `${download}/other`],
    ["GET", `${prefix}events/nexusone-project/other`],
    ["GET", `${prefix}org/tree`],
  ] as const) {
    const denied = await app.request(path, { method, headers: { ...keyed, origin } });
    expect(denied.status, path).toBe(401);
    expect(await denied.json()).toMatchObject({ code: "UNAUTHORIZED" });
    expect(denied.headers.get("www-authenticate")).toBeNull();
  }
  expect(requestSession).toHaveBeenCalledTimes(8);
  expect(verifyApiKey).not.toHaveBeenCalled();
});

it("keeps the public API while disabling all four draft services without isolation or a pool", async () => {
  for (const config of [{ isolatedDrafts: false }, { pool: undefined }]) {
    const { app, verifyApiKey } = services(config);
    for (const [method, path] of draftRequests) {
      const response = await app.request(path, { method, headers: { ...keyed, origin } });
      expect(response.status, path).toBe(config.isolatedDrafts === false ? 401 : 404);
    }
    expect(verifyApiKey).not.toHaveBeenCalled();
    expect((await app.request("/api/v1/openapi.json")).status).toBe(200);
    expect((await app.request("/api/v1/models")).status).toBe(401);
  }
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "");
  const { app, requestSession, verifyApiKey } = services({ isolatedDrafts: false });
  for (const [method, path] of draftRequests)
    expect((await app.request(path, { method, headers: keyed })).status).toBe(404);
  expect((await app.request("/api/mcp")).status).toBe(401);
  expect(requestSession).not.toHaveBeenCalled();
  expect(verifyApiKey).not.toHaveBeenCalled();
});

it("keeps the two D2 body limits behind the tenant guard and the MCP limit before authentication", async () => {
  const { options } = fixture();
  const requestSession = vi.fn(options.sessions.requestSession);
  const app = application({ ...options, sessions: { ...options.sessions, requestSession } });
  for (const path of ["projects/p/bots/b/conversation", "bots/b/conversation"]) {
    const response = await app.request(`${prefix}bot-access/${path}`, {
      method: "POST",
      headers: { origin, ...json },
      body: "x".repeat(16385),
    });
    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(requestSession).toHaveBeenCalledTimes(2);
  const mcp = await app.request("/api/mcp", {
    method: "POST",
    headers: { "content-length": "1048577" },
    body: "x",
  });
  expect(mcp.status).toBe(413);
});

it("checks project signatures over the original body without borrowing an employee or draft key", async () => {
  const path = `${prefix}events/nexusone-project`;
  const body = JSON.stringify({
    source: "NexusOne",
    project: "p",
    owner: "u",
    version: 1,
    state: "active",
    id: randomUUID(),
    trace: randomUUID(),
    issuedAt: 1000,
    validUntil: 1100,
  });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const bytes = Buffer.from(`POST ${path}\n${body}`);
  const headers = {
    ...json,
    "x-torchling-signature": sign(null, bytes, privateKey).toString("base64url"),
  };
  const source = {
    enabled: true,
    now: 1000,
    public_key_pem: publicKey.export({ type: "spki", format: "pem" }),
  };
  const prior = { digest: createHash("sha256").update(bytes).digest("hex") };
  const query = vi.fn(async (text: string) => {
    if (text.includes("torchling_governance.service_sources")) return { rows: [source] };
    if (text.includes("project_events")) return { rows: [prior] };
    expect(["BEGIN", "SET LOCAL lock_timeout='1s'", "ROLLBACK"]).toContain(text);
    return { rows: [] };
  });
  const connect = vi.fn(async () => ({ query, release: vi.fn() }));
  const { app, requestSession, verifyApiKey } = services({ pool: { connect } as unknown as Pool });
  const send = (raw: string, extra = {}) =>
    app.request(path, { method: "POST", headers: { ...headers, ...extra }, body: raw });
  expect((await send(body, { origin: "https://elsewhere.example.test" })).status).toBe(403);
  expect((await send(body, { "content-type": "text/plain" })).status).toBe(415);
  expect(connect).not.toHaveBeenCalled();
  expect((await send(`${body} `)).status).toBe(401);
  const valid = await send(body);
  expect(valid.status).toBe(200);
  expect(await valid.json()).toMatchObject({ state: "duplicate" });
  expect(valid.headers.get("cache-control")).toBe("no-store");
  expect(requestSession).not.toHaveBeenCalled();
  expect(verifyApiKey).not.toHaveBeenCalled();
});

it("enforces local-browser extension guard rules without borrowing browser cookies", async () => {
  const { app, auth } = fixture();
  const extOrigin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

  // Web /pair rejects bad Origin
  const badPairOrigin = await app.request(`${prefix}local-browser/pair`, {
    method: "POST",
    headers: { origin: "https://evil.example.test", "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(badPairOrigin.status).toBe(403);
  expect(await badPairOrigin.json()).toMatchObject({ code: "INVALID_ORIGIN" });

  // Extension /pair/exchange rejects non-extension Origin
  const badExtOrigin = await app.request(`${prefix}local-browser/pair/exchange`, {
    method: "POST",
    headers: { origin: "https://evil.example.test", "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(badExtOrigin.status).toBe(403);
  expect(await badExtOrigin.json()).toMatchObject({ code: "INVALID_ORIGIN" });

  // Extension /pair/exchange rejects Cookie header
  const cookieExchange = await app.request(`${prefix}local-browser/pair/exchange`, {
    method: "POST",
    headers: { origin: extOrigin, cookie: "session=abc", "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(cookieExchange.status).toBe(400);

  // Extension /pair/exchange with valid chrome-extension:// origin bypasses tenant cookie check
  const allowedExchange = await app.request(`${prefix}local-browser/pair/exchange`, {
    method: "POST",
    headers: { origin: extOrigin, "content-type": "application/json" },
    body: JSON.stringify({ code: "000000" }),
  });
  expect(allowedExchange.status).toBe(400);
  expect(await allowedExchange.json()).toMatchObject({ code: "E_PAIR_INVALID_OR_EXPIRED" });
  expect(auth.api.getSession).not.toHaveBeenCalled();
});
