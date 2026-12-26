import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { roleTemplateFields } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { chatDraftService, consumeDraft, nativeTaskAccess } from "@rakazo/db/torchling-bot-drafts";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountProjectDraftRoute } from "../../bot-access/project-draft-route.js";
import { decisionAuthority } from "../../torchling/wave5/work-overview.js";
import { mountHoldRoute } from "./isolated-governance.js";
import { mountPrivatePositions } from "./private-positions.js";
import { mountPublicAppointments } from "./public-appointments.js";

const fromDb = createRequire(createRequire(import.meta.url).resolve("@rakazo/db"));
const fromDev = createRequire(
  createRequire(fromDb.resolve("prisma/package.json")).resolve("@prisma/dev"),
);
type Memory = {
  exec(sql: string): Promise<unknown>;
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; affectedRows: number }>;
  close(): Promise<void>;
};
const { PGlite }: { PGlite: new () => Memory } = fromDev("@electric-sql/pglite");
const dir = new URL("../../../../../yansheng/governance/", import.meta.url);
const sql = (name: string) => readFileSync(new URL(name + ".sql", dir), "utf8");
const r1 = sql("company-workspaces");
const base = readdirSync(new URL("migrations/", dir))
  .filter((f) => /^0(0[1-9]|1[0-3])-.+\.sql$/.test(f))
  .sort()
  .map((f) => sql("migrations/" + f.slice(0, -4)))
  .join("\n");
const admin = "33333333-3333-4333-a333-333333333333";
const owner = "22222222-2222-4222-a222-222222222222";
const emp = "11111111-1111-4111-a111-111111111111";
const subject = "44444444-4444-4444-a444-444444444444";
const position = "55555555-5555-4555-a555-555555555555";
const origin = "https://offline.invalid";
const path = "/api/v1/torchling/governance";
const native = `
CREATE ROLE tlowner NOLOGIN;
CREATE ROLE torchling_workspace_reader NOLOGIN;
CREATE ROLE rakazo_app NOLOGIN;
CREATE TABLE organization(id text PRIMARY KEY);
CREATE TABLE "user"(id text PRIMARY KEY,name text,"deactivatedAt" timestamptz);
CREATE TABLE member("organizationId" text,"userId" text,role text,PRIMARY KEY("organizationId","userId"));
CREATE TABLE spaces(id text PRIMARY KEY,"organizationId" text,name text,"createdByUserId" text,
 "createdAt" timestamptz DEFAULT now(),"pausedAt" timestamptz,"deletingAt" timestamptz,UNIQUE(id,"organizationId"));
CREATE TABLE space_members(id text PRIMARY KEY,"organizationId" text,"spaceId" text,"userId" text,
 role text,"createdAt" timestamptz,UNIQUE("spaceId","userId"));
CREATE TABLE space_setting_overrides("spaceId" text,"userId" text,setting text,PRIMARY KEY("spaceId","userId",setting));
CREATE TABLE bots(id text PRIMARY KEY,"spaceId" text,"userId" text,name text,color text,"updatedAt" timestamptz,
 "createdAt" timestamptz DEFAULT now(),"crossSpaceCommunication" boolean,"archivedAt" timestamptz);
CREATE TABLE threads(id text PRIMARY KEY,"spaceId" text,"userId" text,"botId" text UNIQUE);
CREATE TABLE organization_model_connections(id text PRIMARY KEY);
CREATE TABLE usage_records(id text PRIMARY KEY,"spaceId" text);
CREATE TABLE session(id text PRIMARY KEY,"userId" text,"expiresAt" timestamptz,"activeOrganizationId" text);
CREATE TABLE api_keys(id text PRIMARY KEY,"referenceId" text,enabled boolean,"expiresAt" timestamptz);
CREATE TABLE tasks(id text PRIMARY KEY,"botId" text,"userId" text,"spaceId" text,"threadId" text);
CREATE TABLE runs(id text PRIMARY KEY,"botId" text,"userId" text,"spaceId" text,"threadId" text,"taskId" text,"leaseOwner" text,"leaseFence" bigint,"leaseExpiresAt" timestamptz);
CREATE FUNCTION public.app_rls_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
ALTER TABLE bots ENABLE ROW LEVEL SECURITY;
CREATE POLICY bots_tenant ON bots USING ("spaceId"=current_setting('app.space_id',true));
ALTER TABLE threads ENABLE ROW LEVEL SECURITY;
CREATE POLICY threads_tenant ON threads USING ("spaceId"=current_setting('app.space_id',true));
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO rakazo_app;
INSERT INTO organization VALUES('company'),('other');
INSERT INTO "user"(id) VALUES('admin'),('owner'),('staff'),('guest'),('outsider');
INSERT INTO member VALUES('company','admin','admin'),('company','owner','member'),('company','staff','member'),('company','guest','guest'),('other','outsider','owner');
INSERT INTO spaces(id,"organizationId") VALUES('shared','company'),('foreign','other'),('resource','company');
INSERT INTO session SELECT "userId"||'-session',"userId",now()+interval '1 hour',"organizationId" FROM member;
INSERT INTO space_members SELECT "userId","organizationId",CASE WHEN "organizationId"='company' THEN 'shared' ELSE 'foreign' END,"userId",'member',now() FROM member;
INSERT INTO bots(id,"spaceId","userId",name) VALUES('bot','shared','owner','Local Bot'),('other-bot','foreign','outsider','Foreign Bot');
INSERT INTO threads VALUES('thread','shared','owner','bot');
INSERT INTO api_keys VALUES('service-key','owner',true,NULL);
`;
const seed = `
INSERT INTO torchling_governance.company_workspaces VALUES('company','shared'),('other','foreign');
INSERT INTO torchling_governance.rakazo_organization_binding VALUES('yansheng','company');
INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id,verification_reference)
VALUES ('${admin}','yansheng','human','rakazo','admin','fixture'),('${emp}','yansheng','human','rakazo','staff','fixture'),('${owner}','yansheng','human','rakazo','owner','fixture');
UPDATE torchling_governance.principals SET status='active';
INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id,owner_id,bot_id,verification_reference)
VALUES ('${subject}','yansheng','public_ai','rakazo','service-key','${owner}','bot','fixture');
INSERT INTO torchling_governance.position_versions VALUES('${position}','review',1,'Reviewer','Goal','Review','No writes','${admin}',ARRAY['review'],
 '[{"resource":"project-draft","tool":"drafts","action":"append"},{"resource":"project-draft","tool":"drafts","action":"download"}]','{}',ARRAY['notes'],'${owner}');
`;
// Reuse the deployed state view without loading the unrelated file-space functions.
const overview = sql("file-spaces/04-overview");
const publicState = overview.slice(0, overview.indexOf("CREATE OR REPLACE FUNCTION")) + "COMMIT;";
async function setup(db: Memory) {
  await db.exec(native + base);
  await db.exec(r1);
  await db.exec(sql("private-positions"));
  await db.exec(r1);
  await db.exec(seed);
  await db.exec(sql("torchling-governance-access"));
  await db.exec(publicState);
  for (let pass = 1; pass <= 2; pass++) {
    await db.exec(sql("appointments/torchling-position-writes"));
    await db.exec("SELECT torchling_governance.check_workspace_reader()");
  }
}
async function route(
  db: Memory,
  user = "admin",
  space = "shared",
  sid = user + "-session",
  confirmed = true,
) {
  await db.exec("RESET ROLE;SET ROLE rakazo_app");
  await db.query(
    "SELECT set_config('app.user_id',$1,false),set_config('app.space_id',$2,false),set_config('app.rls_bypass','off',false)",
    [user, space],
  );
  const query = async (text: string, args?: unknown[]) => {
    const result = await db.query(text, args);
    return { ...result, rowCount: result.affectedRows || result.rows.length };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const session = async () =>
    sid
      ? {
          actor: {
            userId: user,
            spaceId: space,
            email: "member@example.test",
            isDeploymentOwner: false,
          },
          sessionId: sid,
        }
      : null;
  const auth = { hasRecentIdentityConfirmation: async () => confirmed };
  const app = new Hono();
  app.onError((e) => {
    throw e;
  });
  mountPublicAppointments(app, pool, origin, auth, session);
  mountHoldRoute(app, pool, origin, auth, session);
  return {
    pool,
    get: (suffix = "/appointments") => app.request(path + suffix),
    post: (payload: unknown, suffix = "/appointments") =>
      app.request(path + suffix, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
  };
}
it("serves actual appointment content to a bound session under rakazo_app", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const result = await (await route(db)).get("/appointments?queue=pending");
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toMatchObject({
      subjects: [{ id: subject, name: "Local Bot", version: 0 }],
      positions: [{ id: position, name: "Reviewer" }],
      requests: [],
      pendingCount: 0,
      expiredCount: 0,
    });
  } finally {
    await db.close();
  }
}, 30000);

const propose = (id = randomUUID()) => ({
  action: "request",
  id,
  target: subject,
  operation: "appoint",
  position,
  baseVersion: 0,
  validUntil: Math.floor(Date.now() / 1000) + 3600,
  reason: "Offline review",
});
it("lets a promoted admin inspect both queues without granting a decision seat", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(`INSERT INTO torchling_governance.appointment_people(principal_id,person_id,mandate,evidence_sha256)
      SELECT principal_id,gen_random_uuid(),'employee',repeat('a',64) FROM torchling_governance.principals WHERE kind='human';
      UPDATE member SET role='owner' WHERE "userId"='admin';`);
    const wave = sql("prod-install/05-appointments");
    await db.exec(
      wave.slice(wave.indexOf("CREATE OR REPLACE FUNCTION"), wave.indexOf("DO $verify$")),
    );
    await db.exec(sql("positions/company-workspaces-decisions"));
    // Load the deployed access and management gates without unrelated DM triggers.
    const gates = sql("prod-install/21-org-identity-and-post-approval");
    const section = (name: string, end: string) =>
      gates.slice(gates.indexOf(`CREATE OR REPLACE FUNCTION ${name}`), gates.indexOf(end));
    await db.exec(
      "SET search_path=torchling_governance,public;" +
        section("workspace_post_access", "-- Patch exactly") +
        section("manage_public_post", "SELECT check_governance_access();") +
        "RESET search_path; SET SESSION AUTHORIZATION rakazo_app;",
    );
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "company");
    const proposal = propose();
    const response = await (await route(db, "staff")).post(proposal);
    expect(response.status).toBe(200);
    const { id } = proposal;
    const { digest } = (await response.json()) as { digest: string };
    const queue = "/appointments?queue=pending";
    expect(await (await (await route(db)).get(queue)).json()).toMatchObject({ canDecide: true });
    const member = await route(db, "owner");
    const denied = async (res: Response) => {
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "ADMIN_REQUIRED" });
    };
    await denied(await member.get(queue));
    await db.exec(`UPDATE member SET role='admin' WHERE "userId"='owner'`);
    const pending = await member.get(queue);
    expect(pending.status).toBe(200);
    expect(await pending.json()).toMatchObject({ canDecide: false, requests: [{ id }] });
    expect(await (await member.get("/appointments?queue=processed")).json()).toMatchObject({
      canDecide: false,
      requests: [],
    });
    for (const action of ["approve", "reject"])
      await denied(await member.post({ action, id, digest, reason: "review" }));
    for (const action of ["suspend", "revoke"])
      await denied(
        await member.post({ action, id, nonce: randomUUID(), version: 1, reason: "review" }),
      );
    await db.exec(`UPDATE "user" SET "deactivatedAt"=now() WHERE id='owner'`);
    await denied(await member.get(queue));
  } finally {
    vi.unstubAllEnvs();
    await db.close();
  }
}, 30000);

it("rejects new requests after suspension but preserves history, replay and withdrawal", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const draft = propose();
    const staff = await route(db, "staff");
    const first = await staff.post(draft);
    expect(first.status).toBe(200);
    const { digest } = (await first.json()) as { digest: string };
    await db.exec(
      "RESET ROLE; UPDATE torchling_governance.principals SET status='suspended' WHERE bot_id='bot'; SET ROLE rakazo_app",
    );
    expect(await (await staff.get()).json()).toMatchObject({
      subjects: [],
      requests: [{ id: draft.id }],
    });
    const denied = await staff.post(propose());
    expect(denied.status).toBe(409);
    expect(await denied.json()).toMatchObject({ error: "SUBJECT_INACTIVE" });
    expect(await (await staff.post(draft)).json()).toMatchObject({ replay: true, digest });
    expect(
      await (await staff.post({ action: "withdraw", id: draft.id, digest })).json(),
    ).toMatchObject({ state: "withdrawn" });
    expect(await (await staff.get("/appointments/" + draft.id)).json()).toMatchObject({
      state: "withdrawn",
    });
    await db.exec("RESET ROLE");
    expect((await db.query("SELECT id FROM torchling_governance.appointments")).rows).toEqual([
      { id: draft.id },
    ]);
    expect(
      (
        await db.query(
          "SELECT request_id FROM torchling_governance.appointment_audit WHERE action='request' AND reason='ACCEPTED'",
        )
      ).rows,
    ).toEqual([{ request_id: draft.id }]);
  } finally {
    await db.close();
  }
}, 30000);
it("counts the entire visible queue and refuses both explicit and deadline expiry", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const digest = "b".repeat(64);
    const { rows } = await db.query(
      `INSERT INTO torchling_governance.appointments
       (id,target,space_id,requested_by,operation,position_id,base_version,valid_until,justification,digest,state)
       SELECT gen_random_uuid(),$1,'shared',$2,'appoint',$3,0,
         floor(extract(epoch FROM clock_timestamp()))::bigint + CASE WHEN i=1 THEN 0 ELSE 3600 END,
         'offline',$4,CASE WHEN i=2 THEN 'expired' ELSE 'requested' END
       FROM generate_series(1,28) i RETURNING id`,
      [subject, emp, position, digest],
    );
    const boss = await route(db);
    const queue = "/appointments?queue=pending";
    const first = await (await boss.get(queue)).json();
    expect(first).toMatchObject({ pendingCount: 26, expiredCount: 2 });
    expect(first.requests).toHaveLength(25);
    const last = await (await boss.get(`${queue}&after=${first.next}`)).json();
    expect(last).toMatchObject({ pendingCount: 26, expiredCount: 2, next: null });
    const afterLast = await boss.get(`${queue}&after=${last.requests.at(-1).id}`);
    expect(await afterLast.json()).toMatchObject({
      requests: [],
      pendingCount: 26,
      expiredCount: 2,
      next: null,
    });
    const all = [...first.requests, ...last.requests];
    expect(
      all
        .filter((r) => r.expired)
        .map((r) => r.id)
        .sort(),
    ).toEqual(
      rows
        .slice(0, 2)
        .map((r) => r.id)
        .sort(),
    );
    for (const { id } of rows.slice(0, 2)) {
      expect(await (await boss.get(`/appointments/${id}`)).json()).toMatchObject({ expired: true });
      const decision = await boss.post({ id, digest, action: "approve" });
      expect(decision.status).toBe(403);
      expect(await decision.json()).toMatchObject({ error: "PROPOSAL_EXPIRED" });
    }
    await db.exec("RESET ROLE");
    expect((await db.query("SELECT * FROM torchling_governance.public_roster")).rows).toEqual([]);
    expect(
      (await db.query("SELECT reason FROM torchling_governance.appointment_audit")).rows,
    ).toEqual([{ reason: "PROPOSAL_EXPIRED" }, { reason: "PROPOSAL_EXPIRED" }]);
  } finally {
    await db.close();
  }
}, 30000);
async function appoint(db: Memory) {
  const request = propose();
  const staff = await route(db, "staff");
  const start = await staff.post(request);
  expect(start.status).toBe(200);
  const { digest } = (await start.json()) as { digest: string };
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  expect(await (await staff.post(request)).json()).toMatchObject({
    state: "requested",
    replay: true,
    digest,
  });
  const approve = { action: "approve", id: request.id, digest };
  expect((await staff.post(approve)).status).toBe(403);
  const unconfirmed = await route(db, "admin", "shared", "admin-session", false);
  expect((await unconfirmed.post(approve)).status).toBe(403);
  const boss = await route(db);
  expect(await (await boss.get("/appointments?queue=pending")).json()).toMatchObject({
    requests: [{ id: request.id, bot: "Local Bot", position: "Reviewer", digest }],
  });
  expect(await (await boss.get("/appointments/" + request.id)).json()).toMatchObject({
    timeline: [{ action: "request" }],
    target: subject,
  });
  expect((await boss.post({ ...approve, digest: "a".repeat(64) })).status).toBe(409);
  expect(await (await boss.post(approve)).json()).toMatchObject({
    state: "applied",
    replay: false,
  });
  expect(await (await boss.post(approve)).json()).toMatchObject({ state: "applied", replay: true });
  expect(await (await boss.get("/appointments?botId=bot")).json()).toEqual({
    botId: "bot",
    position: { name: "Reviewer", revision: 1 },
  });
  expect(await (await boss.get("/appointments?queue=processed")).json()).toMatchObject({
    requests: [{ id: request.id, state: "applied" }],
  });
  return request;
}
it("checks organization pins, current roles, expiry, registration and actual Space on every connection", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    for (const [user, space, sid, status] of [
      ["admin", "shared", "", 401],
      ["guest", "shared", "guest-session", 403],
      ["outsider", "foreign", "outsider-session", 403],
      ["admin", "foreign", "admin-session", 403],
      ["admin", "shared", "staff-session", 403],
      ["staff", "shared", "staff-session", 403],
    ] as const) {
      const r = await (await route(db, user, space, sid)).get("/appointments?queue=pending");
      expect(r.status).toBe(status);
      expect(await r.text()).not.toContain("Local Bot");
    }
    const current = await route(db);
    await db.exec(
      `RESET ROLE;INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,owner_id,bot_id) VALUES('yansheng','public_ai','rakazo','wrong-key','${owner}','other-bot');SET ROLE rakazo_app`,
    );
    expect(await (await current.get("/appointments?botId=other-bot")).json()).toEqual({
      botId: "other-bot",
      position: null,
    });
    expect(JSON.stringify(await (await current.get()).json())).not.toContain("Foreign Bot");
    for (const table of ["project_sources", "principals", "rakazo_organization_binding"]) {
      await expect(db.query("SELECT * FROM torchling_governance." + table)).rejects.toMatchObject({
        code: "42501",
      });
    }
    await expect(
      db.query("SELECT * FROM torchling_governance.gov_actor('admin-session')"),
    ).rejects.toMatchObject({ code: "42501" });
    await db.exec("UPDATE session SET \"activeOrganizationId\"='other' WHERE id='admin-session'");
    expect((await current.get()).status).toBe(403);
    await db.exec(
      "UPDATE session SET \"activeOrganizationId\"='company',\"expiresAt\"=now() WHERE id='admin-session'",
    );
    expect((await current.get()).status).toBe(403);
    await db.exec(
      "UPDATE session SET \"expiresAt\"=now()+interval '1 hour'; UPDATE spaces SET \"pausedAt\"=now() WHERE id='shared'",
    );
    expect((await current.get()).status).toBe(403);
    await db.exec("UPDATE spaces SET \"pausedAt\"=NULL; SET app.rls_bypass='on'");
    expect((await current.get()).status).toBe(403);
    await db.exec(
      "SET app.rls_bypass='off'; RESET ROLE;UPDATE torchling_governance.principals SET status='suspended' WHERE platform_account_id='admin'; SET ROLE rakazo_app",
    );
    expect((await current.get()).status).toBe(403);
  } finally {
    await db.close();
  }
}, 30000);
it("serializes proposals, admission and replay, recording real audit and preserving denial status", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const draft = propose();
    const staff = await route(db, "staff");
    const receipt = await staff.post(draft);
    expect(receipt.status).toBe(200);
    const withdraw = {
      action: "withdraw",
      id: draft.id,
      digest: ((await receipt.json()) as { digest: string }).digest,
    };
    expect((await (await route(db)).post(withdraw)).status).toBe(403);
    await route(db, "staff");
    const removed = await staff.post(withdraw);
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ state: "withdrawn", replay: false });
    expect(await (await staff.post(withdraw)).json()).toMatchObject({
      state: "withdrawn",
      replay: true,
    });
    const admin = await route(db);
    expect((await admin.post({ ...withdraw, action: "approve" })).status).toBe(409);
    expect(await (await admin.get("/appointments?queue=processed")).json()).toMatchObject({
      requests: [{ state: "withdrawn" }],
    });
  } finally {
    await db.close();
  }
}, 30000);
it("approves a new appointment and its retirement", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const request = await appoint(db);
    const employee = await route(db, "owner");
    expect((await employee.get("/appointments/" + request.id)).status).toBe(404);
    const next = { ...propose(), operation: "retire", position: null, baseVersion: 1 };
    const { digest } = (await (await employee.post(next)).json()) as { digest: string };
    const boss = await route(db);
    const decision = { action: "approve", id: next.id, digest };
    expect(await (await boss.post(decision)).json()).toMatchObject({ state: "applied" });
    expect(await (await boss.get()).json()).toMatchObject({ subjects: [] });
    expect((await boss.post({ ...propose(), baseVersion: 2 })).status).toBe(409);
    expect(await (await boss.get("/appointments?botId=bot")).json()).toMatchObject({
      position: null,
    });
    await db.exec("RESET ROLE");
    expect(
      (await db.query("SELECT status FROM torchling_governance.principals WHERE bot_id='bot'"))
        .rows,
    ).toEqual([{ status: "suspended" }]);
    expect(
      (
        await db.query(
          "SELECT reason FROM torchling_governance.appointment_audit WHERE reason='ADMIN_REQUIRED'",
        )
      ).rows,
    ).toHaveLength(1);
  } finally {
    await db.close();
  }
}, 30000);
it("runs the hold invoker and project-authority trigger only for the bound lead", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(`INSERT INTO torchling_governance.project_sources(project_id,public_key_pem,owner_id,state,valid_until)
 VALUES('project','fixture','${admin}','active',now()+interval '1 hour');
 INSERT INTO torchling_governance.hold_authorities VALUES('${admin}','project_lead','project');`);
    const input = {
      scope: "project",
      target: "project",
      version: 0,
      frozen: true,
      reason: "pause",
    };
    expect((await (await route(db, "staff")).post(input, "/holds")).status).toBe(403);
    const boss = await route(db);
    expect((await boss.post({ ...input, scope: "global" }, "/holds")).status).toBe(403);
    expect((await boss.post(input, "/holds")).status).toBe(200);
    expect((await boss.post(input, "/holds")).status).toBe(409);
    await db.exec(
      "RESET ROLE; UPDATE torchling_governance.project_sources SET state='closed'; SET ROLE rakazo_app",
    );
    expect((await boss.post({ ...input, version: 1, frozen: false }, "/holds")).status).toBe(403);
  } finally {
    await db.close();
  }
}, 30000);

const ledger = `
-- Simulate independent, pre-existing service ledger rights, not extra runtime grants.
CREATE ROLE fixture_jobs NOLOGIN IN ROLE rakazo_app;
GRANT SELECT,INSERT,UPDATE ON torchling_governance.bot_draft_jobs TO fixture_jobs;
GRANT SELECT,INSERT ON torchling_governance.bot_draft_audit,torchling_governance.chat_tool_events,
 torchling_governance.chat_dispatch,torchling_governance.project_drafts,torchling_governance.draft_downloads TO fixture_jobs;
GRANT INSERT ON torchling_governance.download_audit,torchling_governance.task_access_events TO fixture_jobs;
GRANT SELECT ON torchling_governance.chat_task_grants,torchling_governance.project_grants TO fixture_jobs;
INSERT INTO torchling_governance.project_sources(project_id,public_key_pem,owner_id,state,valid_until)
 VALUES('project','fixture','${admin}','active',now()+interval '1 hour');
INSERT INTO torchling_governance.project_grants(grant_id,principal_id,project_id,task_id,policy_version,approved_by,approval_id,approved_at,valid_from,expires_at,operations,prohibitions,deliverables,acceptor_id,revocation_conditions)
SELECT '66666666-6666-4666-a666-666666666666','${subject}','project','review','torchling-isolated-draft-v1','${admin}',gen_random_uuid(),now(),now(),now()+interval '1 hour',operations,'[]'::jsonb,ARRAY['notes'],'${admin}','expiry'
 FROM torchling_governance.position_versions;
INSERT INTO torchling_governance.chat_task_grants VALUES ('task','66666666-6666-4666-a666-666666666666',1,0);
INSERT INTO tasks VALUES ('task','bot','owner','shared','thread');
INSERT INTO runs VALUES ('run','bot','owner','shared','thread','task','lease',2,now()+interval '1 hour');
SELECT torchling_governance.check_workspace_reader();
SET ROLE fixture_jobs;
`;
const draft = {
  grantId: "66666666-6666-4666-a666-666666666666",
  project: "project",
  task: "review",
  botId: "bot",
  body: "fixture body",
};
it("checks the independent service identity, all four draft endpoints, audit and reauthorization on write", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await appoint(db);
    const { pool } = await route(db, "owner");
    const projections = sql("prod-install/14-service-scopes");
    const tasks = projections.slice(
      projections.indexOf("CREATE OR REPLACE VIEW torchling_governance.bound_project_tasks"),
      projections.indexOf("GRANT SELECT(native_task_id,grant_id)"),
    );
    await db.exec(`RESET ROLE;${tasks}${ledger}`);
    for (const table of ["principals", "project_sources", "rakazo_organization_binding"]) {
      await expect(db.query("SELECT * FROM torchling_governance." + table)).rejects.toMatchObject({
        code: "42501",
      });
    }
    const app = new Hono();
    const caller = { userId: "owner", keyId: "service-key", email: "owner@example.test" };
    app.onError((e) => {
      throw e;
    });
    mountProjectDraftRoute(
      app,
      pool,
      async (c, next) => (c.req.header("x-fixture-service") ? next(caller) : c.json({}, 401)),
      async () => ({ id: "bot", space: { id: "shared" } }),
    );
    const dpath = "/api/v1/torchling/project-drafts";
    const post = (p = dpath) =>
      app.request(p, {
        method: "POST",
        headers: { "content-type": "application/json", "x-fixture-service": "test" },
        body: JSON.stringify(draft),
      });
    expect((await app.request(dpath, { method: "POST" })).status).toBe(401);
    expect((await post("/api/v1/torchling/project-draft-dispatches")).status).toBe(201);
    await db.exec(
      "RESET ROLE;UPDATE torchling_governance.chat_dispatch SET native_task_id='task';SET ROLE fixture_jobs",
    );
    const taskGuard = nativeTaskAccess(pool);
    expect(await taskGuard("task", "owner", "shared", "service-key", "read")).toMatchObject({
      allowed: false,
    });
    expect(await taskGuard("task", "owner", "shared", null, "read")).toMatchObject({
      allowed: false,
    });
    expect(await taskGuard("unbound", "owner", "shared", null, "read")).toMatchObject({
      allowed: true,
    });
    caller.keyId = "wrong";
    expect((await post()).status).toBe(403);
    caller.keyId = "service-key";
    const response = await post();
    expect(response.status).toBe(202);
    const { traceId } = (await response.json()) as { traceId: string };
    expect(await consumeDraft(pool)).toMatchObject({ traceId, reason: "WRITTEN" });
    const link = await post(dpath + "/" + traceId + "/download-link");
    expect(link.status).toBe(201);
    const { url } = (await link.json()) as { url: string };
    const download = () =>
      app.request(url, { headers: { "x-fixture-service": "test", range: "bytes=0-3" } });
    const read = await download();
    expect(read.status).toBe(206);
    expect(await read.text()).toBe("fixt");
    const call = {
      runId: "run",
      taskId: "task",
      botId: "bot",
      spaceId: "shared",
      userId: "owner",
      leaseOwner: "lease",
      fence: 2,
      executionId: "exec",
      tool: "project_draft_append",
      body: "chat",
    };
    expect(await chatDraftService(pool)({ ...call, fence: 3 })).toMatchObject({
      error: "RUN_NOT_AUTHORIZED",
    });
    expect(await chatDraftService(pool)(call)).toMatchObject({ queued: true });
    await db.exec(
      "RESET ROLE;UPDATE torchling_governance.project_sources SET authority_epoch=authority_epoch+1;SET ROLE fixture_jobs",
    );
    expect(await consumeDraft(pool)).toMatchObject({ reason: "PROJECT_REAPPROVAL_REQUIRED" });
    expect((await download()).status).toBe(404);
    await db.exec(
      "RESET ROLE;UPDATE torchling_governance.project_sources SET authority_epoch=1;SET ROLE fixture_jobs",
    );
    await db.exec(
      "RESET ROLE;UPDATE torchling_governance.project_sources SET valid_until=now();SET ROLE fixture_jobs",
    );
    expect((await post()).status).toBe(403);
    await db.exec(
      "RESET ROLE;UPDATE torchling_governance.project_sources SET valid_until=now()+interval '1 hour';SET ROLE fixture_jobs",
    );
    expect((await post()).status).toBe(202);
    await db.exec(
      "RESET ROLE;UPDATE torchling_governance.project_grants SET status='revoked';SET ROLE fixture_jobs",
    );
    expect(await consumeDraft(pool)).toMatchObject({ reason: "GRANT_REVOKED" });
    expect((await post()).status).toBe(403);
    await db.exec("RESET ROLE;UPDATE api_keys SET enabled=false;SET ROLE fixture_jobs");
    expect((await post()).status).toBe(403);
    expect(
      (
        await db.query(
          "SELECT reason FROM torchling_governance.bot_draft_audit ORDER BY recorded_at DESC LIMIT 1",
        )
      ).rows,
    ).toEqual([{ reason: "PLATFORM_ACCESS_INACTIVE" }]);
    const audit = "/decisions/" + traceId;
    expect((await (await route(db, "staff")).get(audit)).status).toBe(404);
    const review = await (await route(db)).get(audit);
    expect(review.status).toBe(200);
    expect(await review.json()).toMatchObject({
      traceId,
      events: [{ reason: "QUEUED" }, { reason: "WRITTEN" }],
    });
  } finally {
    await db.close();
  }
}, 30000);
it("preserves the reader contract across R1 and increment replays, refusing PUBLIC, inherited or drifted privileges", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const increment = sql("torchling-governance-access");
    const check = "SELECT torchling_governance.check_workspace_reader()";
    const preflight = r1
      .slice(
        r1.indexOf("CREATE OR REPLACE FUNCTION torchling_governance.check_workspace_reader("),
        r1.indexOf("-- Keep this block in sync"),
      )
      .trim();
    expect(increment.replaceAll("\r\n", "\n")).toContain(preflight.replaceAll("\r\n", "\n"));
    await db.exec(increment);
    await db.exec(r1);
    await db.exec(increment);
    await db.exec(check);
    await db.exec("REVOKE UPDATE(id) ON public.session FROM torchling_workspace_reader");
    await expect(db.exec(check)).rejects.toThrow(/Missing governance reader or lock column/);
    await db.exec("GRANT UPDATE(id) ON public.session TO torchling_workspace_reader");
    await db.exec("GRANT EXECUTE ON FUNCTION torchling_governance.gov_actor(text) TO PUBLIC");
    await expect(db.exec(check)).rejects.toThrow(/Unsafe governance function/);
    await db.exec(
      "REVOKE EXECUTE ON FUNCTION torchling_governance.gov_actor(text) FROM PUBLIC;CREATE ROLE fixture_inherited;GRANT SELECT(owner_id) ON torchling_governance.principals TO fixture_inherited;GRANT fixture_inherited TO rakazo_app",
    );
    await expect(db.exec(check)).rejects.toThrow(/Review existing authority grants/);
    await db.exec(
      "REVOKE fixture_inherited FROM rakazo_app;GRANT SELECT(public_key_pem) ON torchling_governance.project_sources TO torchling_workspace_reader",
    );
    await expect(db.exec(check)).rejects.toThrow(/Unexpected workspace reader/);
    await db.exec(
      "REVOKE SELECT(public_key_pem) ON torchling_governance.project_sources FROM torchling_workspace_reader;REVOKE EXECUTE ON FUNCTION torchling_governance.gov_identity(text) FROM rakazo_app",
    );
    await expect(db.exec(check)).rejects.toThrow(/Unsafe governance function/);
    await expect((await route(db)).get()).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
}, 30000);
it("follows a same-organization catalog binding under Space RLS and restores the employee scope", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(`INSERT INTO torchling_governance.public_bot_resource_spaces(bot,org,space) VALUES('bot','company','resource');
 UPDATE public.bots SET "spaceId"='resource' WHERE id='bot';
 UPDATE public.threads SET "spaceId"='resource' WHERE "botId"='bot';`);
    const boss = await route(db);
    expect((await db.query("SELECT id FROM public.bots")).rows).toEqual([]);
    expect(await (await boss.get()).json()).toMatchObject({ subjects: [{ name: "Local Bot" }] });
    await appoint(db);
    expect(
      (
        await db.query(
          "SELECT current_setting('app.space_id') AS space,current_setting('app.rls_bypass') AS bypass",
        )
      ).rows,
    ).toEqual([{ space: "shared", bypass: "off" }]);
    await db.exec(`RESET ROLE;
 INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id)
 VALUES ('${admin}','company','owner','bot','bot','{}','{}','fixture','approved','bot');
 INSERT INTO torchling_governance.representative_posts(bot,request,recipients) VALUES ('bot','${admin}',ARRAY['staff']);
 SET ROLE rakazo_app;`);
    expect(await (await boss.get("/appointments?queue=processed")).json()).toMatchObject({
      subjects: [],
      requests: [],
    });
    expect(await (await (await route(db, "staff")).get()).json()).toMatchObject({
      subjects: [{ name: "Local Bot" }],
    });
    await expect(
      db.query("SELECT * FROM torchling_governance.gov_bots('staff-session','bot',true)"),
    ).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
}, 30000);

it("upgrades an existing R1 as a non-login migration owner without superuser or BYPASSRLS", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE tlowner NOLOGIN;
    CREATE ROLE rakazo_app NOLOGIN;
    CREATE ROLE torchling_workspace_reader NOLOGIN;
    GRANT torchling_workspace_reader TO tlowner;
    GRANT CREATE ON DATABASE postgres TO tlowner;
    GRANT CREATE ON SCHEMA public TO tlowner;
    SET ROLE tlowner;`);
    await db.exec(native.slice(native.indexOf("CREATE TABLE organization")) + base);
    await db.exec(r1);
    await db.exec(sql("private-positions"));
    await db.exec(r1);
    await db.exec(seed);
    await db.exec(
      "GRANT SELECT(organization_id) ON torchling_governance.rakazo_organization_binding TO rakazo_app",
    );
    await expect(db.exec(sql("torchling-governance-access"))).rejects.toThrow(
      /Review existing authority grants/,
    );
    await db.exec("ROLLBACK");
    expect(
      (
        await db.query(
          "SELECT has_column_privilege('rakazo_app','torchling_governance.rakazo_organization_binding','organization_id','SELECT') AS retained",
        )
      ).rows,
    ).toEqual([{ retained: true }]);
    await db.exec(
      "REVOKE SELECT(organization_id) ON torchling_governance.rakazo_organization_binding FROM rakazo_app",
    );
    await db.exec(sql("torchling-governance-access"));
    await db.exec(r1);
    await db.exec(sql("torchling-governance-access"));
    await db.exec(publicState);
    expect((await (await route(db)).get()).status).toBe(200);
  } finally {
    await db.close();
  }
}, 30000);

it("keeps company-native private positions scoped to the owner, with or without independent enrollment", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(`INSERT INTO spaces(id,"organizationId","createdByUserId") VALUES ('home','company','owner');
    INSERT INTO space_members VALUES ('self','company','home','owner','owner',now());
    INSERT INTO torchling_governance.personal_workspaces(org,uid,space) VALUES ('company','owner','home');
    INSERT INTO torchling_governance.bot_role_proposals(id,org,source_bot,applicant,name,duties,status) VALUES
     (gen_random_uuid(),'company','bot','staff','Hidden pending','hidden','pending'),
     (gen_random_uuid(),'other','other-bot','outsider','Foreign','foreign','published'),
     (gen_random_uuid(),'company','bot','staff','Published role','review','published');`);
    const mainBot = (
      await db.query("SELECT main_bot FROM torchling_governance.personal_workspaces")
    ).rows[0]?.main_bot;
    if (typeof mainBot !== "string") throw new Error("Expected a private home Bot");

    await route(db, "owner", "home");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "company");
    let userId = "owner";
    const prisma = {
      async $transaction(run: (client: unknown) => Promise<unknown>) {
        await db.exec("BEGIN");
        try {
          const result = await run({
            async $queryRaw(parts: TemplateStringsArray, ...args: unknown[]) {
              const q = parts.reduce((s, v, i) => s + "$" + i + v);
              return (await db.query(q, args)).rows;
            },
            async $executeRaw(parts: TemplateStringsArray, ...args: unknown[]) {
              return (
                await db.query(
                  parts.reduce((s, v, i) => s + "$" + i + v),
                  args,
                )
              ).affectedRows;
            },
            agentImport: { findFirst: async () => null },
          });
          await db.exec("COMMIT");
          return result;
        } catch (error) {
          await db.exec("ROLLBACK");
          throw error;
        }
      },
    } as unknown as PrismaClient;
    const app = new Hono();
    app.onError((error) => {
      throw error;
    });
    mountPrivatePositions(app, prisma, origin, async () => ({
      actor: {
        userId,
        spaceId: userId === "owner" ? "home" : "shared",
        email: "owner@example.test",
        isDeploymentOwner: false,
      },
      sessionId: userId + "-session",
    }));
    const url = "/api/v1/torchling/positions";
    expect(await (await app.request(url)).json()).toMatchObject({
      canPublish: false,
      proposals: [{ name: "Published role" }],
    });
    const page = () => app.request(`${url}?bot=${mainBot}`);
    expect(await (await page()).json()).toMatchObject({
      kind: "private",
      roles: ["ROLE-001"],
      revision: 0,
    });
    const save = (data: unknown) =>
      app.request(url, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(data),
      });
    const create = { action: "assign", bot: mainBot, roles: ["ROLE-001", "ROLE-002"], revision: 0 };
    expect((await save(create)).status).toBe(200);
    expect(await (await page()).json()).toMatchObject({ roles: create.roles, revision: 1 });
    expect((await save({ ...create, roles: ["ROLE-002"], revision: 1 })).status).toBe(200);
    const assignment = { action: "assign", bot: mainBot, roles: ["ROLE-003"], revision: 2 };
    expect((await save(assignment)).status).toBe(200);
    expect(await (await page()).json()).toMatchObject({ roles: ["ROLE-003"], revision: 3 });
    expect((await save({ ...assignment, roles: ["ROLE-005"] })).status).toBe(409);
    expect((await save({ ...assignment, roles: ["ROLE-002"], revision: 3 })).status).toBe(200);
    const proposal = {
      action: "propose",
      bot: mainBot,
      name: "Test role",
      duties: "Verify changes",
      definition: {
        ...Object.fromEntries(roleTemplateFields.map(({ key }) => [key, "demo"])),
        version: "V1.0",
        recommendedSkills: [],
        requiredSkills: [],
      },
    };
    expect((await save(proposal)).status).toBe(200);
    expect((await save(proposal)).status).toBe(409);
    const pending = (await (await app.request(url)).json()) as {
      proposals: { name: string; id: string }[];
    };
    const decision = {
      action: "decide",
      publish: true,
      id: pending.proposals.find((p) => p.name === proposal.name)?.id,
    };
    expect((await save(decision)).status).toBe(403);
    userId = "admin";
    await route(db, userId);
    expect((await save(decision)).status).toBe(200);
    expect((await save(decision)).status).toBe(409);
    expect((await save(assignment)).status).toBe(403);
    userId = "owner";
    await route(db, userId, "home");
    expect(await (await page()).json()).toMatchObject({ roles: ["ROLE-002"], revision: 4 });
    await db.exec("RESET ROLE");
    expect(
      (
        await db.query(
          "SELECT role_id FROM torchling_governance.private_position_records WHERE bot=$1 AND active",
          [mainBot],
        )
      ).rows,
    ).toEqual([{ role_id: "ROLE-002" }]);
    await db.exec(
      "DELETE FROM torchling_governance.rakazo_organization_binding; SET ROLE rakazo_app",
    );
    expect(await (await page()).json()).toMatchObject({ kind: "private", revision: 4 });
    await db.exec('UPDATE session SET "expiresAt"=now()');
    expect((await page()).status).toBe(403);
  } finally {
    vi.unstubAllEnvs();
    await db.close();
  }
}, 30000);

it("allows only an explicit decision target, with owner fallback for unassigned decisions", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE SCHEMA torchling_governance;
 CREATE TABLE torchling_governance.ai_organizations(org text,space_id text,owner_id text);
 CREATE TABLE space_members("organizationId" text,"spaceId" text,"userId" text,role text);
 INSERT INTO space_members VALUES('org','project','owner','owner'),('org','team','owner','owner');
 INSERT INTO torchling_governance.ai_organizations VALUES('org','team','lead');`);
    const allowed = async (space: string, user: string, target: string | null) =>
      (
        await db.query(
          `SELECT ${decisionAuthority} AS ok FROM (SELECT $1::text org_id,$2::text space_id,$4::text target_user_id) wd`,
          ["org", space, user, target],
        )
      ).rows[0]?.ok;
    for (const [space, user] of [
      ["project", "owner"],
      ["team", "lead"],
    ] as const) {
      expect(await allowed(space, user, "member")).toBe(false);
      expect(await allowed(space, "member", "member")).toBe(true);
      expect(await allowed(space, user, null)).toBe(true);
      expect(await allowed(space, "member", null)).toBe(false);
    }
    expect(await allowed("team", "owner", null)).toBe(false);
  } finally {
    await db.close();
  }
}, 30000);

it("registers exactly one active appointment for an approved dedicated post without exposing the writer", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(sql("file-spaces/05-posts"));
    const id = randomUUID();
    await db.exec(`ALTER TABLE public.bots ADD COLUMN "parentBotId" text;
 INSERT INTO torchling_governance.public_bot_resource_spaces(org,space,bot) VALUES('company','resource','copy');
 INSERT INTO public.bots(id,"userId","spaceId",name) VALUES('copy','owner','resource','Service');
 INSERT INTO public.threads VALUES('copy-thread','resource','owner','copy');
 INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id,decided_by,decided_at)
 VALUES ('${id}','company','owner','bot','private','{}','{}','reason','approved','copy','admin',now());
 INSERT INTO torchling_governance.representative_posts(bot,request,brief,skills) VALUES('copy','${id}','notes','');
 SELECT torchling_governance.register_public_post('${id}');
 SELECT torchling_governance.register_public_post('${id}');`);
    const result =
      await db.query(`SELECT p.organization_id,p.status,p.owner_id,r.version,a.operation,a.state,a.space_id,
 has_function_privilege('rakazo_app','torchling_governance.register_public_post(uuid)','EXECUTE') AS exposed
 FROM torchling_governance.principals p JOIN torchling_governance.public_roster r USING(principal_id)
 JOIN torchling_governance.appointments a ON a.target=p.principal_id AND a.position_id=r.position_id AND a.id=r.request_id
 WHERE p.bot_id='copy' AND p.kind='public_ai'`);
    expect(result.rows).toEqual([
      {
        organization_id: "yansheng",
        status: "active",
        owner_id: owner,
        version: 1,
        operation: "appoint",
        state: "applied",
        space_id: "shared",
        exposed: false,
      },
    ]);
    const response = await (await route(db)).get("/appointments");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      subjects: expect.arrayContaining([expect.objectContaining({ name: "Service", version: 1 })]),
    });
  } finally {
    await db.close();
  }
}, 30000);
