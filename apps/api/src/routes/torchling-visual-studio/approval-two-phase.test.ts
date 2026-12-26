import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dispatchBackgroundJob } from "@rakazo/adapter-kit";
import { createBackgroundJobHandlers } from "@rakazo/adapters";
import { inspectContent } from "@rakazo/adapters/doc-engine";
import { VisualSessionSchema } from "@rakazo/contracts/visual-studio";
import type { Pool, PrismaClient } from "@rakazo/db";
import { visualApprovalKey, withVisualSessionStore } from "@rakazo/db/visual-studio";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountTorchlingPlatform } from "../../torchling/mount.js";
import * as docs from "../torchling-documents/acl-and-tickets.js";
import * as uploads from "../torchling-documents/resumable-uploads.js";
import { createVisualStudioCleanupHandler } from "./cleanup-job.js";
import { groupVisualCards } from "./group-visual-cards.js";
import { MockVisualStudioUpstream } from "./mock-upstream.js";
import { mountVisualStudio } from "./routes.js";

const db = createRequire(createRequire(import.meta.url).resolve("@rakazo/db"));
const dev = createRequire(createRequire(db.resolve("prisma/package.json")).resolve("@prisma/dev"));
type Memory = {
  exec(sql: string): Promise<unknown>;
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; affectedRows: number }>;
  close(): Promise<void>;
};
const { PGlite }: { PGlite: new () => Memory } = dev("@electric-sql/pglite");
const source = (path: string) =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), "utf8");
const disk = randomUUID();
const fixture = `
 CREATE ROLE rakazo_app;
 CREATE ROLE tl_stage_a_migrator;
 CREATE SCHEMA torchling_governance;
 CREATE TABLE torchling_governance.group_participants(org text,space_id text,group_id text,kind text,subject_id text,left_at timestamptz,revoked_at timestamptz,joined_at timestamptz);
 ALTER TABLE torchling_governance.group_participants ADD COLUMN participant_id uuid DEFAULT gen_random_uuid(),ADD COLUMN member_key text DEFAULT 'key',ADD COLUMN role text DEFAULT 'member';
 INSERT INTO torchling_governance.group_participants(org,space_id,group_id,kind,subject_id,joined_at)
 VALUES ('org','space','group','human','alice',now()),('org','space','group','bot','bot',now());
 CREATE SCHEMA torchling_discussion;
 CREATE TABLE torchling_discussion.switches(group_id text,pause_version int,paused_at timestamptz);
 GRANT USAGE ON SCHEMA torchling_discussion TO rakazo_app;
 GRANT SELECT ON torchling_discussion.switches TO rakazo_app;
 CREATE FUNCTION torchling_governance.group_people(text,text,text) RETURNS TABLE(id text,name text,member_key text,space_name text) LANGUAGE sql AS $$ SELECT 'alice','Alice','key','Workspace' $$;
 CREATE FUNCTION torchling_governance.group_management_open(text,text,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
 CREATE TABLE torchling_governance.group_conversations(org text,space_id text,group_id text,thread_id text,name text,next_seq int,lifecycle_version int,dissolved_at timestamp);
 INSERT INTO torchling_governance.group_conversations VALUES ('org','space','group','group-thread','Test',1,1,NULL);
 CREATE TABLE torchling_governance.group_messages(org text,space_id text,group_id text,message_id text,seq int,author_period uuid,author_id text,request_id uuid,digest text,body text,reply_to text);
 CREATE VIEW torchling_governance.group_readable_messages AS SELECT * FROM torchling_governance.group_messages;
 CREATE FUNCTION torchling_governance.project_group_period_valid(text,text,text,timestamptz) RETURNS boolean LANGUAGE sql AS 'SELECT true';
 CREATE FUNCTION torchling_governance.visible_workspaces(text,text) RETURNS TABLE(id text,manager boolean,kind text) LANGUAGE sql AS $$ SELECT 'space',false,'private' $$;
 CREATE TABLE public."user"(id text,name text,"deactivatedAt" timestamp);
 CREATE TABLE member("organizationId" text,"userId" text,role text);
 CREATE TABLE space_members("organizationId" text,"userId" text,"spaceId" text,role text);
 CREATE TABLE spaces("organizationId" text,id text,"pausedAt" timestamp,"deletingAt" timestamp);
 CREATE TABLE bots(id text,"spaceId" text,"userId" text,"archivedAt" timestamp);
 CREATE TABLE threads(id text,"botId" text,"spaceId" text,"userId" text,"groupId" text,"nextEventSeq" int,"nextMessageSeq" int);
 CREATE TABLE messages(id text,"threadId" text,"botId" text,seq int,role text,blocks jsonb,"searchTokens" int[]);
 CREATE TABLE events(id text,"threadId" text,"botId" text,"spaceId" text,seq int,type text,payload jsonb);
 INSERT INTO public."user" VALUES('alice','Alice',NULL);
 INSERT INTO member VALUES('org','alice','member');
 INSERT INTO spaces VALUES('org','space',NULL,NULL);
 INSERT INTO bots VALUES('bot','space','alice',NULL);
 INSERT INTO threads VALUES('thread','bot','space','alice',NULL,0,0);
 CREATE FUNCTION torchling_governance.bot_skill_rows(text,text,text,text) RETURNS TABLE(role_key text,role_name text,skill text,version text,mode text,active boolean,item jsonb,revision int,source_kind text,params jsonb,state text) LANGUAGE sql AS $$
 SELECT 'position','Designer','SK-701','1','required',true,
 '{"slug":"visual","files":{},"findings":[],"manifest":{"dependencies":{"skills":[],"policies":[]},"activation":{"mode":"manual"},"tool_requirements":{"required":[],"suggested":["comfy_generate_2d"]}}}'::jsonb,1,'official','{}'::jsonb,'enabled' WHERE $4='bot' $$;
 CREATE TABLE torchling_governance.space_entries(id uuid,name text);
 CREATE FUNCTION torchling_governance.files(text,text,text,jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE entry uuid:=gen_random_uuid();
 BEGIN
 IF $3='upload' THEN
 INSERT INTO torchling_governance.space_entries VALUES(entry,$4->>'name');
 RETURN jsonb_build_object('id',entry);
 END IF;
 IF current_setting('fixture.project',true)='yes' THEN
 RETURN '{"spaces":[{"kind":"project","authority":true,"permission":"manage","id":"${disk}","native":"space","used":0,"quota":9999999}]}'::jsonb;
 END IF;
 RETURN '{"spaces":[{"kind":"private","authority":true,"permission":"manage","id":"${disk}","native":"space","used":0,"quota":9999999}]}'::jsonb;
 END $$;
 GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
 GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA torchling_governance,public TO rakazo_app;
`;
let pg: Memory;
const pool = {
  connect: async () => ({
    query: async (sql: string, values?: unknown[]) => {
      const result = await pg.query(sql, values);
      return { ...result, rowCount: result.rows.length || result.affectedRows };
    },
    release: () => {},
  }),
} as unknown as Pool;
const login = { actor: { userId: "alice", spaceId: "space" }, sessionId: "login" };
const upstream = new MockVisualStudioUpstream();
const jobs = {
  enqueueIn: vi.fn().mockResolvedValue(undefined),
  cancelIn: vi.fn().mockResolvedValue(undefined),
};
const origin = "https://test.invalid";
const runtime = {
  origin,
  pool,
  prisma: {} as PrismaClient,
  upstream,
  jobs,
  events: { notify: vi.fn().mockResolvedValue(undefined) },
  requestSession: async () => login,
};
let app: Hono;
const prefix = "/api/v1/torchling/visual-studio/sessions";
const post = (path: string, input: object) =>
  app.request(path, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
const read = (id: string) =>
  withVisualSessionStore(pool, { orgId: "org", ...login.actor }, (store) => store.getSession(id));
const rows = async (table: string) => (await pg.query(`SELECT * FROM ${table}`)).rows;
const published: string[] = [];
let failRecipe = false;
let ownerKind = "private_disk";
beforeEach(async () => {
  pg = new PGlite();
  app = new Hono();
  published.length = 0;
  failRecipe = false;
  jobs.enqueueIn.mockClear();
  jobs.cancelIn.mockClear();
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  ownerKind = "private_disk";
  await pg.exec(fixture);
  await pg.exec(source("packages/db/prisma/migrations/20261109120000_audit_events/migration.sql"));
  await pg.exec("GRANT INSERT ON public.audit_events TO rakazo_app");
  await pg.exec(source("yansheng/governance/stage-a/40-live/02-events.sql"));
  await pg.exec(source("yansheng/governance/stage-a/50-runtime/22-visual-studio-sessions.sql"));
  await pg.exec("SET ROLE rakazo_app");
  vi.spyOn(docs, "getDocs").mockReturnValue({ org: "org" } as docs.Docs);
  vi.spyOn(docs, "identify").mockResolvedValue({
    org: "org",
    userId: "alice",
    memberId: "member",
    sessionId: "login",
    actorType: "human",
  });
  vi.spyOn(uploads, "linkedFiles").mockResolvedValue(new Map());
  vi.spyOn(uploads, "publishLinked").mockImplementation(async (_d, _a, source, file, check) => {
    expect(source.ownerKind).toBe(ownerKind);
    await check();
    inspectContent(file.name, file.bytes);
    if (failRecipe && file.name.endsWith("recipe.json")) throw new Error("DOC_ENGINE_UNAVAILABLE");
    published.push(file.name);
    return { docId: randomUUID(), revisionId: randomUUID(), revisionNo: 1, etag: "etag" };
  });
  mountVisualStudio(app, runtime);
}, 30000);
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await pg.close();
});

async function draft() {
  const created = await post(prefix, {
    scopeType: "bot_thread",
    threadId: "thread",
    botId: "bot",
    title: "示例",
  });
  const data = await created.json();
  expect(created.status, JSON.stringify(data)).toBe(201);
  const session = VisualSessionSchema.parse(data);
  const path = `${prefix}/${session.sessionId}`;
  const turn = await post(`${path}/iterate`, { baseRoundNo: 0, prompt: "天空" });
  const response = await turn.json();
  expect(turn.status, JSON.stringify(response)).toBe(200);
  return { path, turn: VisualSessionSchema.parse(response) };
}

describe("VETO-02/03/04/13 on the VS-0 FORCE RLS migration", () => {
  it("checkpoints each asset, retries a failed publication and acknowledges only after local approval", async () => {
    failRecipe = true;
    const approve = vi.spyOn(upstream, "approve"),
      cleanup = vi.spyOn(upstream, "commitCleanup");
    const { path, turn } = await draft();
    const sid = turn.sessionId;
    const request = { baseRoundNo: 1, targetRoundNo: 1 };
    const url = `${path}/approve`;
    expect(await rows("torchling_governance.space_entries")).toHaveLength(0);
    expect(published).toHaveLength(0);
    for (const field of [
      "sketch_groups",
      "sketchGroups",
      "want_elements",
      "avoid_elements",
      "seed",
      "denoise",
      "approvedBy",
      "finalEntryId",
    ]) {
      expect((await post(url, { ...request, [field]: "forged" })).status).toBe(400);
    }
    expect(approve).not.toHaveBeenCalled();
    const failed = await post(url, request);
    expect(failed.status).toBe(503);
    expect(approve).toHaveBeenCalledWith(
      sid,
      { expected_round_no: 1, defer_cleanup: true },
      visualApprovalKey(sid, 1),
    );
    const partial = await read(sid);
    expect(partial).toMatchObject({
      status: "failed_compensation",
      finalEntryId: expect.any(String),
      recipeEntryId: null,
    });
    expect(cleanup).not.toHaveBeenCalled();
    expect((await rows("messages"))[0]?.blocks).toMatchObject([{ status: "draft" }]);
    const preview = await app.request(turn.previewUrl!);
    expect(preview.status).toBe(200);
    for (const [name, value] of Object.entries({
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
      "X-Torchling-Asset-Tier": "draft-720p-watermarked",
    }))
      expect(preview.headers.get(name)).toBe(value);
    const detail = VisualSessionSchema.parse(await (await app.request(path)).json());
    expect(detail.finalEntryId).toBeUndefined();
    const ref = detail.references[0]!.previewUrl!;
    expect((await app.request(ref)).status).toBe(200);
    failRecipe = false;
    upstream.faults.cleanupFailures = 1;
    const retry = await post(url, request);
    expect(retry.status).toBe(200);
    const approved = VisualSessionSchema.parse(await retry.json());
    expect(approved).toMatchObject({
      status: "approved",
      finalEntryId: partial.finalEntryId,
      recipeEntryId: expect.any(String),
      versions: [],
      references: [],
    });
    expect(await rows("torchling_governance.space_entries")).toHaveLength(2);
    expect(published).toHaveLength(2);
    expect(await rows("messages")).toMatchObject([
      { blocks: [{ status: "approved", sessionId: sid }] },
    ]);
    expect((await rows("events")).map((e) => e.type)).toEqual([
      "thread.message.created",
      "thread.message.updated",
      "thread.message.updated",
    ]);
    for (const p of [turn.previewUrl!, ref, turn.previewUrl!.replace("preview", "sketch/clean")])
      expect((await app.request(p)).status).toBe(410);
    expect((await post(`${path}/iterate`, { baseRoundNo: 1 })).status).toBe(409);
    expect((await read(sid)).upstreamCleanupState).toBe("pending");
    expect(jobs.enqueueIn).toHaveBeenCalledTimes(2);
    const job = jobs.enqueueIn.mock.calls.at(-1)![1];
    expect(job).toMatchObject({
      name: "visual_studio.commit_cleanup",
      maxAttempts: 10,
      payload: { sessionId: sid },
    });
    const handler = createVisualStudioCleanupHandler(runtime);
    await expect(handler({ ...job.payload, cleanupToken: "wrong" })).rejects.toThrow();
    expect(cleanup).toHaveBeenCalledOnce();
    await handler(job.payload);
    await handler(job.payload);
    expect((await read(sid)).upstreamCleanupState).toBe("acked");
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(jobs.cancelIn).toHaveBeenCalledOnce();
    expect((await post(url, request)).status).toBe(200);
    expect(approve).toHaveBeenCalledTimes(2);
    expect(published).toHaveLength(2);
    await pg.exec("RESET ROLE");
    const audits = await rows("audit_events");
    expect(audits.map((row) => row.action)).toContain("visual_studio.cleanup_acked");
    expect(await rows("torchling_governance.a_event")).toHaveLength(audits.length);
    expect(JSON.stringify(audits)).not.toContain(job.payload.cleanupToken);
    await pg.exec("SET ROLE rakazo_app");
  }, 30000);
});

it.each(["project_disk", "group_chat"])(
  "approves an earlier group round into %s with one immutable message",
  async (kind) => {
    ownerKind = kind;
    if (kind === "project_disk") await pg.exec("SET fixture.project='yes'");
    const response = await post(prefix, { scopeType: "managed_group", groupId: "group" });
    const data = await response.json();
    expect(response.status, JSON.stringify(data)).toBe(201);
    const { sessionId, cardMessageId } = VisualSessionSchema.parse(data);
    const before = await rows("torchling_governance.group_messages");
    expect(before).toMatchObject([{ message_id: cardMessageId }]);
    const path = `${prefix}/${sessionId}`;
    for (const baseRoundNo of [0, 1])
      expect((await post(`${path}/iterate`, { baseRoundNo })).status).toBe(200);
    const earlier = (await read(sessionId)).latestDraftMeta!.versions[0]!;
    const preview = vi.spyOn(upstream, "preview");
    expect((await app.request(earlier.previewUrl)).status).toBe(200);
    expect(preview.mock.calls.at(-1)).toEqual([sessionId, earlier.draftId, "preview", 1]);
    const approval = await post(`${path}/approve`, { baseRoundNo: 2, targetRoundNo: 1 });
    const result = await approval.json();
    expect(approval.status, JSON.stringify(result)).toBe(200);
    const final = VisualSessionSchema.parse(result);
    expect(final).toMatchObject({ approvedRoundNo: 1, currentRoundNo: 2, status: "approved" });
    expect(kind === "project_disk" ? final.finalEntryId : final.finalDocAssetId).toBeTruthy();
    expect(await rows("torchling_governance.space_entries")).toHaveLength(
      kind === "project_disk" ? 2 : 0,
    );
    expect(await rows("torchling_governance.group_messages")).toEqual(before);
    const joined = await withVisualSessionStore(
      pool,
      { orgId: "org", ...login.actor },
      async (_store, tx) =>
        groupVisualCards(
          {
            tx,
            org: "org",
            spaceId: "space",
            userId: "alice",
            key: "key",
            ring: undefined,
            me: { id: "alice", name: "Alice" },
            space: { id: "space", name: "Workspace" },
          },
          {
            group_id: "group",
            thread_id: "group-thread",
            name: "Test",
            management_frozen: false,
            next_seq: 2,
          },
          [cardMessageId],
        ),
    );
    expect(joined.get(cardMessageId)).toMatchObject({ status: "approved", approvedRoundNo: 1 });
    expect(joined.get(cardMessageId)).not.toHaveProperty("approveIdempotencyKey");
    expect((await read(sessionId)).upstreamCleanupState).toBe("acked");
  },
  30000,
);

it("rolls the terminal card, event and ledger back if the durable cleanup job cannot be recorded", async () => {
  const { path, turn } = await draft();
  const cleanup = vi.spyOn(upstream, "commitCleanup");
  const download = vi.spyOn(upstream, "download");
  const request = { baseRoundNo: 1, targetRoundNo: 1 };
  jobs.enqueueIn.mockRejectedValueOnce(new Error("simulated queue outage"));
  expect((await post(`${path}/approve`, request)).status).toBe(503);
  expect(await read(turn.sessionId)).toMatchObject({
    status: "failed_compensation",
    finalEntryId: expect.any(String),
    recipeEntryId: expect.any(String),
  });
  expect((await rows("messages"))[0]?.blocks).toMatchObject([{ status: "draft" }]);
  expect(await rows("events")).toHaveLength(2);
  expect(cleanup).not.toHaveBeenCalled();
  await pg.exec("RESET ROLE");
  expect((await rows("audit_events")).some((r) => r.action === "visual_studio.approved")).toBe(
    false,
  );
  expect(
    (await rows("torchling_governance.a_event")).some((r) => r.kind === "visual_studio.approved"),
  ).toBe(false);
  await pg.exec("SET ROLE rakazo_app");
  expect((await post(`${path}/approve`, request)).status).toBe(200);
  expect(download).toHaveBeenCalledTimes(2);
  expect(cleanup).toHaveBeenCalledOnce();
  expect(published).toHaveLength(2);
});

it("VS-Final routes a marked revision through the platform and drains the historical approval backup through the worker dispatcher", async () => {
  await pg.exec("RESET ROLE");
  await pg.exec(source("yansheng/governance/stage-a/50-runtime/22-visual-studio-sessions.sql"));
  await pg.exec("SET ROLE rakazo_app");
  const pinned = {
    ...pool,
    query: vi.fn(async (sql: string) => {
      if (sql.includes("visible_workspaces")) return { rows: [{}], rowCount: 1 };
      if (!sql.includes("FROM public.session ss")) throw Error("Unexpected session query");
      return { rows: [{}], rowCount: 1 };
    }),
  };
  const platform = {
    pool: pinned,
    isolatedDrafts: true,
    routerDeps: {
      prisma: runtime.prisma,
      env: { webOrigin: origin, visualStudio: { TORCHLING_VISUAL_STUDIO_MODE: "mock" } },
      jobs,
      events: runtime.events,
    },
    sessions: {
      readSession: async () => null,
      requestSession: async (req: Request, _?: boolean, override?: string | null) =>
        req.headers.has("x-rakazo-space-id")
          ? override === null
            ? { ...login, actor: { ...login.actor, spaceId: "home" } }
            : null
          : login,
    },
  } as unknown as Parameters<typeof mountTorchlingPlatform>[1];
  app = new Hono();
  const cleanup = vi
    .spyOn(MockVisualStudioUpstream.prototype, "commitCleanup")
    .mockRejectedValueOnce(new Error("retry"));
  const create = vi.spyOn(MockVisualStudioUpstream.prototype, "create");
  mountTorchlingPlatform(app, platform);
  const { path, turn } = await draft();
  const preview = await app.request(turn.previewUrl!, {
    headers: { "x-rakazo-space-id": "space" },
  });
  expect(preview.status).toBe(200);
  expect(preview.headers.get("x-torchling-asset-tier")).toBe("draft-720p-watermarked");
  const mock = create.mock.contexts[0];
  if (!(mock instanceof MockVisualStudioUpstream)) throw Error("Mock upstream not mounted");
  const request = {
    baseRoundNo: 1,
    sketchGroups: [
      {
        id: "mark",
        colorSlot: 1,
        strokes: [
          [
            { x: 0.1, y: 0.2 },
            { x: 0.4, y: 0.5 },
          ],
        ],
        note: "调亮",
      },
    ],
  };
  expect((await post(`${path}/iterate`, request)).status).toBe(200);
  expect((await post(`${path}/iterate`, request)).status).toBe(409);
  expect(await rows("torchling_governance.space_entries")).toHaveLength(0);
  const approved = await post(`${path}/approve`, { baseRoundNo: 2, targetRoundNo: 1 });
  expect(approved.status).toBe(200);
  const data = VisualSessionSchema.parse(await approved.json());
  expect(data).toMatchObject({
    status: "approved",
    approvedRoundNo: 1,
    currentRoundNo: 2,
    finalEntryId: expect.any(String),
    recipeEntryId: expect.any(String),
  });
  expect(published).toHaveLength(2);
  expect(await rows("messages")).toHaveLength(1);
  expect((await read(turn.sessionId)).upstreamCleanupState).toBe("pending");
  const job = jobs.enqueueIn.mock.calls.at(-1)![1];
  const handlers = createBackgroundJobHandlers({
    ...runtime,
    visualStudioCleanup: createVisualStudioCleanupHandler({ ...runtime, upstream: mock }),
  } as unknown as Parameters<typeof createBackgroundJobHandlers>[0]);
  await dispatchBackgroundJob(handlers, job.name, job.payload);
  await dispatchBackgroundJob(handlers, job.name, job.payload);
  expect(cleanup).toHaveBeenCalledTimes(2);
  expect((await read(turn.sessionId)).upstreamCleanupState).toBe("acked");
  expect((await app.request(turn.previewUrl!)).status).toBe(410);
  expect(pinned.query).toHaveBeenCalled();
}, 30000);
