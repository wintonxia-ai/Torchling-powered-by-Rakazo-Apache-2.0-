import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mountPhaseOne, nativeInputs, nativePath, phaseOneRuntime } from "@rakazo/adapters/stage-a";
import { createDb, createPool } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mountAiMeetings } from "../../torchling/ai-meetings.js";
import { registerWavePool, workTransaction } from "../../torchling/wave5/pool-role.js";
import { workItems } from "../../torchling/wave5/schedule-projection.js";
import { activateWave5, authorizeReadOnly } from "./access.js";
import { mountTorchlingWork } from "./index.js";
import type { Context } from "./model.js";
import { changeQuick, deleteQuick, quickCreate, quickRows, updateQuick } from "./quick-work.js";

// Fresh disposable PG15 cluster, login tlowner, never an existing application database.
// The tables outside the feature are minimal fixtures. Install the production policies
// for quick work and goals, and run all business queries as the non-owner login.
const url = process.env.TL1180_PG15_URL;
const sql = (file: string) =>
  readFileSync(new URL("../../../../../yansheng/governance/" + file, import.meta.url), "utf8");
const expand = sql("prod-install/58-unified-task-live-engine.sql");
it("keeps schedule endpoints mandatory when tasks have no deadline", () => {
  expect(nativeInputs.torchling_task_create.safeParse({ title: "核对" }).success).toBe(true);
  expect(nativeInputs.torchling_schedule_create.safeParse({ title: "会议" }).success).toBe(false);
});
const base = `
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app') THEN CREATE ROLE rakazo_app LOGIN NOSUPERUSER NOBYPASSRLS; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl_w5_base') THEN CREATE ROLE tl_w5_base; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_w5_schedule') THEN CREATE ROLE rakazo_w5_schedule; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl1180_reader') THEN CREATE ROLE tl1180_reader LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS; END IF;
END $$;
GRANT tl_w5_base,rakazo_w5_schedule TO tl1180_reader;
CREATE SCHEMA torchling_governance;
SET search_path=public;
CREATE TABLE "user"(id text primary key,name text,timezone text default 'UTC',"deactivatedAt" timestamp);
CREATE TABLE member("organizationId" text,"userId" text,role text);
CREATE TABLE spaces(id text primary key,"organizationId" text,name text,"pausedAt" timestamp,"deletingAt" timestamp,unique(id,"organizationId"));
CREATE TABLE space_members("organizationId" text,"spaceId" text,"userId" text,role text);
CREATE TABLE session(id text,"userId" text,"expiresAt" timestamptz,"activeOrganizationId" text);
CREATE TABLE bots(id text primary key,name text,"spaceId" text,"userId" text,"archivedAt" timestamp,"parentBotId" text,"spawnKey" text,"disabledBuiltinTools" text[] default '{}');
CREATE TABLE threads(id text primary key,"spaceId" text,"userId" text,"botId" text,"groupId" text,"externalConversationId" text,"helperBotId" text,"isHome" boolean NOT NULL DEFAULT true);
CREATE TABLE runs(id text primary key,"userId" text,"spaceId" text,"botId" text,"threadId" text,status text,"leaseFence" int,"leaseExpiresAt" timestamp,trigger text,"delegatedFromRunId" text);
CREATE TABLE external_effects(id text primary key,"runId" text,"spaceId" text,kind text,status text,request jsonb);
CREATE TABLE routines(id text primary key,"spaceId" text,"userId" text,"botId" text,crons text[],active boolean default true,"nextRunAt" timestamp,"updatedAt" timestamp,name text,timezone text);
INSERT INTO "user"(id,name) VALUES ('owner','本人'),('peer','同事'),('other','其他');
INSERT INTO member VALUES ('org','owner','owner'),('org','peer','member'),('org','other','member');
INSERT INTO spaces VALUES ('home','org','私人'),('project','org','项目'),('other','org','不可见'),('foreign','outside','外部');
INSERT INTO space_members VALUES ('org','home','owner','owner'),('org','project','owner','owner'),('org','project','peer','member'),('org','project','other','member');
INSERT INTO session VALUES ('session','owner',now()+interval '1 hour','org');
INSERT INTO bots VALUES ('main','主助手','home','owner'),('second','其他助手','home','owner'),('projectBot','项目','project','owner');
INSERT INTO threads VALUES ('thread','home','owner','main');
INSERT INTO runs VALUES ('run','owner','home','main','thread','running',1,now()+interval '1 hour','user');
SET search_path=torchling_governance,public;
CREATE TABLE personal_workspaces(org text,space text,uid text,main_bot text);
INSERT INTO personal_workspaces VALUES ('org','home','owner','main');
CREATE VIEW private_skill_workspaces AS SELECT * FROM personal_workspaces;
CREATE TABLE public_bot_catalog(org text,bot text,space text,catalog text);
CREATE TABLE representative_posts(bot text,request text,recipients text[]);
CREATE TABLE workspace_requests(id text,org text,kind text,state text,result_id text);
CREATE TABLE public_chat_state(org text,bot text,reason text);
CREATE FUNCTION meeting_actor() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('app.user_id',true) $$;
CREATE FUNCTION bot_access_workspace(text,text,text,text) RETURNS text LANGUAGE sql AS $$ SELECT $4 $$;
-- Model the private main assistant only. Keep the six-argument 55 lookup tenant-bound.
CREATE FUNCTION personal_bot_home(o text,s text,u text,agent text,tid text,rid text)
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT h.space FROM torchling_governance.personal_workspaces h
 WHERE h.org=o AND h.space=s AND h.uid=u AND h.main_bot=agent
 AND s=current_setting('app.space_id',true) AND u=current_setting('app.user_id',true)
 AND coalesce(nullif(current_setting('app.org_id',true),''),o)=o
 AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=agent)
 AND (tid IS NULL AND rid IS NULL OR EXISTS (
   SELECT FROM public.threads t WHERE t."spaceId"=s AND t."userId"=u AND t."botId"=agent
   AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
   AND (tid IS NULL OR t.id=tid) AND (rid IS NULL OR EXISTS (
     SELECT FROM public.runs r WHERE r.id=rid AND r."threadId"=t.id AND r."spaceId"=s
     AND r."botId"=agent AND r."userId"=u AND r.status='running'))))
$$;
CREATE FUNCTION visible_workspaces(text,text) RETURNS TABLE(id text,kind text,manager boolean)
LANGUAGE sql STABLE AS $$ SELECT "spaceId",CASE WHEN "spaceId"='home' THEN 'private' ELSE 'project' END,true FROM public.space_members WHERE "organizationId"=$1 AND "userId"=$2 $$;
CREATE FUNCTION work_bot_choices(text,text,text) RETURNS TABLE(id text,name text,authority text,ai_org_id text,leader_revision int)
LANGUAGE sql STABLE AS $$ SELECT b.id,b.name,CASE WHEN $2='home' THEN 'private' ELSE 'project' END,NULL::text,NULL::int FROM public.bots b WHERE b."spaceId"=$2 $$;
CREATE TABLE work_orders(id uuid primary key,org text,space_id text,creator_id text,lead_bot_id text,reviewer_id text,state text,title text,showcase_archived_at timestamp,unique(org,space_id,id));
CREATE TABLE a_ai_meetings(meeting_id uuid primary key,org_id text,space_id text,created_at timestamptz,title text,host_user_id text,status text,decision_owner_user_id text,template_kind text,current_round int,source_thread_id text,linked_work_id uuid,linked_doc_ref_jsonb jsonb);
CREATE TABLE a_ai_meeting_decisions(meeting_decision_id uuid primary key,org_id text,space_id text,meeting_id uuid,status text,decision_no int,summary text);
CREATE TABLE a_ai_meeting_participants(meeting_id uuid,participant_kind text,participant_id text,role text,status text);
CREATE TABLE a_ai_meeting_entries(meeting_id uuid,author_kind text,author_id text,round_no int);
CREATE TABLE a_doc_assets(org text,space_id text,id uuid,current_revision_no int);
ALTER TABLE a_ai_meetings ENABLE ROW LEVEL SECURITY;
CREATE POLICY visible ON a_ai_meetings FOR SELECT TO rakazo_app USING (space_id=current_setting('app.space_id') AND org_id=current_setting('app.org_id') AND host_user_id=meeting_actor());
CREATE TABLE ai_organizations(space_id text primary key,org text,id uuid,revision int,charter text,owner_id text);
CREATE TABLE project_admin_grant(org_id text,user_id text,project_id text,revoked_at timestamp);
CREATE FUNCTION org_action_policy(text,text,text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE TABLE enterprise_standard_versions(org text,revision int,content text,version text,title text,scope text,enabled boolean,published_at timestamp);
CREATE TABLE a_event(org text,space_id text,stream_id text,seq bigint,event_id text,operation_id text,kind text,actor text,object_ref text,rev_after text,digest text,detail_ref text,recipient_ref text,part int);
CREATE TABLE a_intent_review(org text,space_id text,actor text,subject_kind text,subject_id text,subject_rev text,basis_digest text,delta_digest text,id text,parent_ref jsonb,trigger_ids text[],findings_ref jsonb,status text,constraints_ref jsonb,decision_ref jsonb,preview_digest text);
CREATE TABLE a_w5_serial_counters(org text,object_type text,next_serial int default 1,updated_at timestamp,primary key(org,object_type));
CREATE TABLE a_w5_serial_registry(id uuid,org text,space_id text,object_type text,serial_no int,display_code text,object_id uuid,intent_id uuid,status text,allocated_by text);
CREATE TABLE a_w5_goal_extensions(org text,space_id text,goal_id uuid primary key,owner_id text,serial_no int,goal_no text,assigned_user_id text,goal_status text default 'active',criteria_version int default 1,due_local_date date,due_space_tz text,date_version int);
CREATE TABLE a_w5_goal_criteria(id uuid,org text,space_id text,goal_id uuid,criteria_version int,criterion_key text,title text,evidence_requirement text,required_work_ids uuid[]);
CREATE TABLE a_w5_goal_milestones(id uuid,goal_id uuid,title text,planned_local_date date,space_tz text,date_version int);
CREATE TABLE a_w5_object_grants(org text,space_id text,object_type text,object_id uuid,grantee_user_id text,revoked_at timestamp,permission text);
ALTER TABLE work_orders ADD COLUMN lead_bot_name text, ADD COLUMN updated_at timestamptz;
ALTER TABLE a_event ADD COLUMN occurred_at timestamptz;
ALTER TABLE a_w5_goal_extensions ADD COLUMN updated_at timestamptz,ADD COLUMN assignment_version int DEFAULT 1;
CREATE TABLE a_w5_reminder_schedules(id uuid,org text,space_id text,object_type text,object_id uuid,owner_user_id text,date_kind text,date_version int,assignment_version int,recipient_user_id text,fire_at_utc timestamptz,space_tz text,state text,invalidation_reason text,updated_at timestamptz);
CREATE TABLE a_w5_reminder_dispatch_intents(org text,space_id text,current_schedule_id uuid,delivery_commit_state text);
GRANT INSERT,UPDATE(state,invalidation_reason,updated_at) ON a_w5_reminder_schedules TO rakazo_app;
CREATE TABLE a_w5_work_extensions(work_id uuid,task_no text,org text,space_id text,step_done int,step_total int,blocked_reason text,next_action text,origin_kind text,origin_external_source text,collab_mechanism text,origin_thread_id text,origin_message_id text,parent_work_id uuid,goal_id uuid);
CREATE TABLE a_w5_work_intents(org text,space_id text,creator_id text,state text);
CREATE TABLE a_w5_work_decisions(org_id text,space_id text,work_item_id uuid,status text,target_user_id text,decision_id uuid,question text,recommended_index int,options_jsonb jsonb,created_at timestamp,version int);
CREATE TABLE a_w5_work_dynamic_cards(id uuid,org text,space_id text,host_kind text,thread_id text,message_id text,work_id uuid,updated_at timestamp);
CREATE TABLE a_work_delegations(org text,space_id text,work_id uuid,member_bot_id text);
CREATE TABLE group_conversations(org text,space_id text,thread_id text,group_id text);
CREATE TABLE group_readable_messages(org text,space_id text,group_id text,message_id text);
CREATE TABLE public.chat_groups(id text,"userId" text,"archivedAt" timestamp);
CREATE TABLE public.messages(id text,"threadId" text);
CREATE TABLE bot_dm(id uuid,org text,member_id text,bot text);
CREATE TABLE bot_dm_turn(conversation uuid,seq int,state text);
CREATE FUNCTION workbench_hidden(text,text,text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION workbench_targets(text,text) RETURNS TABLE(assignment text,mode text,bot text,space text) LANGUAGE sql AS $$ SELECT NULL::text,NULL::text,NULL::text,NULL::text WHERE false $$;
CREATE FUNCTION workbench_conversation(text,text,text,text,text,text,text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$;
CREATE TABLE a_w5_work_schedules(work_id uuid,creator_id text,display_title text,task_no text,date_version int,work_status text,due_local_date date,due_space_tz text,planned_local_date date,exec_start_utc timestamp,exec_end_utc timestamp,exec_tz text,risk_flags text[]);
CREATE TABLE work_reviews(org text,space_id text,work_id uuid,decision text);
CREATE TABLE a_w5_routine_confirmations(routine_id text,space_id text,status text,confirmed_rule_updated_at timestamp);
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app,rakazo_w5_schedule,tl_w5_base;
GRANT SELECT ON ALL TABLES IN SCHEMA public,torchling_governance TO rakazo_app,rakazo_w5_schedule,tl_w5_base;
GRANT UPDATE(active,"nextRunAt","updatedAt") ON public.routines TO rakazo_app;
GRANT UPDATE(id) ON public.bots,public.threads,public.spaces,public."user" TO rakazo_app;
GRANT UPDATE(role) ON public.member TO rakazo_app;
GRANT INSERT,UPDATE ON a_w5_serial_counters,a_w5_serial_registry,a_w5_goal_extensions,a_w5_goal_criteria,a_event,a_intent_review TO rakazo_app;
RESET search_path;
`;
if (url)
  describe("disposable PG15 unified tasks and private goals", () => {
    if (!/^postgres:\/\/tlowner@127\.0\.0\.1:5[5-9]\d{3}\/tl1180_b1$/.test(url))
      throw Error("Require an isolated local test cluster");
    const owner = createPool(url);
    const schedulePool = createPool(url.replace("tlowner@", "tl1180_reader@"));
    registerWavePool(schedulePool, "seal", "tl_w5_base");
    const origin = "https://example.invalid";
    const key = "fixture-only".repeat(5);
    const app = new Hono();
    const scope = {
      orgId: "org",
      spaceId: "home",
      botId: "main",
      threadId: "thread",
      userId: "owner",
      channel: "native",
    };
    const session = async () => ({
      actor: {
        spaceId: "home",
        userId: "owner",
        email: "owner@example.invalid",
        isDeploymentOwner: false,
      },
      sessionId: "session",
    });
    let db: ReturnType<typeof createDb>;
    let heap: string;
    const bind = phaseOneRuntime({
      pool: owner,
      org: "org",
      key,
      signal: new AbortController().signal,
    });
    beforeAll(async () => {
      const {
        rows: [info],
      } = await owner.query(
        "SELECT current_database() db,current_user AS actor,current_setting('server_version_num')::int/10000 AS version,to_regnamespace('torchling_planner') AS existing",
      );
      expect(info).toMatchObject({
        db: "tl1180_b1",
        actor: "tlowner",
        version: 15,
        existing: null,
      });
      await owner.query(base);
      await owner.query(sql("goals/torchling-goals.sql"));
      await owner.query(sql("prod-install/24-quick-work.sql"));
      await owner.query(sql("prod-install/52-quick-work-delete.sql"));
      heap = (
        await owner.query("SELECT pg_relation_filenode('torchling_planner.quick_work') AS heap")
      ).rows[0].heap;
      await owner.query(expand);
      await owner.query(expand);
      db = createDb(url.replace("tlowner@", "rakazo_app@"), { encryptContent: true });
      const keys = new Map(
        ["home", "project"].map((id) => [
          id,
          { id, spaceId: id, version: 1, key: randomBytes(32) },
        ]),
      );
      db.contentKeys.current = async (space) => {
        const found = keys.get(space);
        if (!found) throw Error("wrong space");
        return found;
      };
      db.contentKeys.byId = async (id) => db.contentKeys.current(id);
      activateWave5(db.pool, "org");
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
      mountPhaseOne(db.pool);
      mountTorchlingWork(app, db.pool, origin, db.prisma, session);
      mountAiMeetings(app, { pool: db.pool, session, org: "org", origin });
    });
    afterAll(async () => {
      if (db) {
        await db.prisma.$disconnect();
        await db.pool.end();
      }
      await schedulePool.end();
      await owner.end();
    });
    const run = <T>(fn: (ctx: Context) => Promise<T>, spaceId = "home", userId = "owner") =>
      workTransaction(db.pool, async (tx) =>
        fn(await authorizeReadOnly(tx, { org: "org", userId, spaceId }, db.contentKeys)),
      );
    const task = (extra: object = {}) => ({
      requestId: randomUUID(),
      title: "交付清单",
      assigneeId: "owner",
      timeZone: "UTC",
      botId: "main",
      ...extra,
    });
    const signed = async (
      name: string,
      args: object,
      botId = "main",
      status = "executing",
      effectId = randomUUID(),
    ) => {
      vi.stubEnv("ENCRYPTION_KEY", key);
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
      await owner.query(
        "INSERT INTO public.external_effects VALUES ($1,'run','home',$2,$3,$4) ON CONFLICT DO NOTHING",
        [effectId, name, status, args],
      );
      const body = JSON.stringify({
        scope: { ...scope, botId },
        runId: "run",
        fence: 1,
        name,
        args,
        at: Date.now(),
        effectId: name === "torchling_task_list" ? undefined : effectId,
      });
      const mac = createHmac("sha256", key)
        .update("torchling:personal-tools:v1\n")
        .update(body)
        .digest("hex");
      return bind(
        async () =>
          app.request(nativePath, {
            method: "POST",
            headers: { "X-Torchling-Signature": mac, "content-type": "application/json" },
            body,
          }),
        session,
      );
    };
    const send = async (name: string, args: object, effectId = randomUUID()) => {
      const response = await signed(name, args, "main", "executing", effectId);
      const data = await response.json();
      expect(response.status, JSON.stringify(data)).toBe(200);
      return data;
    };
    it("reapplies 58 without rewriting the heap or relaxing RLS", async () => {
      const {
        rows: [row],
      } = await owner.query(
        "SELECT pg_relation_filenode(oid) heap,relforcerowsecurity,relrowsecurity,to_regclass('torchling_planner.quick_work_bot_live_idx') idx FROM pg_class WHERE oid='torchling_planner.quick_work'::regclass",
      );
      expect(row).toMatchObject({
        heap,
        relforcerowsecurity: true,
        relrowsecurity: true,
        idx: "torchling_planner.quick_work_bot_live_idx",
      });
    });
    it("keeps null deadlines out of the real schedule projection and can reopen", async () => {
      const { workId } = await run((ctx) => quickCreate(ctx, task({ statusNote: "等回复" })));
      expect(await run((ctx) => quickRows(ctx, workId))).toMatchObject([
        { dueAt: null, dueLocalDate: null, statusNote: "等回复", isPersonalLightweight: true },
      ]);
      const schedule = () =>
        workTransaction(
          schedulePool,
          async (tx) =>
            workItems(
              await authorizeReadOnly(
                tx,
                { org: "org", userId: "owner", spaceId: "home" },
                db.contentKeys,
              ),
              { viewerTz: "UTC" },
            ),
          "read-only",
        );
      expect((await schedule()).layers.taskDue).toEqual([]);
      await run((ctx) =>
        updateQuick(ctx, workId, { dueAt: "2031-01-01T12:30", timeZone: "Asia/Shanghai" }),
      );
      expect((await schedule()).layers.taskDue).toMatchObject([
        { workId, dueAt: "2031-01-01T04:30:00.000Z" },
      ]);
      await run((ctx) => updateQuick(ctx, workId, { dueAt: null, parked: true }));
      await run((ctx) => changeQuick(ctx, workId, "complete"));
      await run((ctx) => changeQuick(ctx, workId, "reopen"));
      expect(await run((ctx) => quickRows(ctx, workId))).toMatchObject([
        { businessState: "open", dueAt: null, parked: true },
      ]);
    });
    it("rejects direct approval, reviewer edits and hidden reads, then requires both reviewers", async () => {
      const { workId } = await run(
        (ctx) => quickCreate(ctx, task({ assigneeId: "peer", reviewerId: "owner", botId: null })),
        "project",
      );
      const change = (set: string, as: string) =>
        run(
          (ctx) =>
            ctx.tx.query("UPDATE torchling_planner.quick_work SET " + set + " WHERE id=$1", [
              workId,
            ]),
          "project",
          as,
        );
      await expect(change("state='approved'", "peer")).rejects.toMatchObject({ code: "42501" });
      await expect(change("state='approved'", "owner")).rejects.toMatchObject({ code: "42501" });
      await expect(change("state='pending_review',time_zone='UTC2'", "peer")).rejects.toMatchObject(
        { code: "42501" },
      );
      expect(await run((ctx) => quickRows(ctx, workId), "project", "other")).toEqual([]);
      expect(await run((ctx) => quickRows(ctx, workId))).toEqual([]);
      await run((ctx) => changeQuick(ctx, workId, "submit"), "project", "peer");
      await expect(change("state='approved',status_note='changed'", "owner")).rejects.toMatchObject(
        { code: "42501" },
      );
      await run((ctx) => changeQuick(ctx, workId, "return"), "project");
      await run((ctx) => changeQuick(ctx, workId, "submit"), "project", "peer");
      await run((ctx) => changeQuick(ctx, workId, "approve"), "project");
      expect(await run((ctx) => quickRows(ctx, workId), "project")).toMatchObject([
        { businessState: "approved", isPersonalLightweight: false },
      ]);
    });
    it("checks immutable columns inside the trigger and both binding and state branches", async () => {
      const { workId } = await run((ctx) => quickCreate(ctx, task()));
      const order = randomUUID();
      await owner.query(
        "INSERT INTO torchling_governance.work_orders VALUES ($1,'org','home','owner','main','owner','open','order')",
        [order],
      );
      // Exercise the guard independently of the application's column grants.
      for (const set of [
        "id=gen_random_uuid()",
        "org='x'",
        "space_id='x'",
        "bot_id=NULL",
        "creator_id='x'",
        "assignee_id='x'",
        "reviewer_id='x'",
        "request_id=gen_random_uuid()",
        "request_hash='x'",
        "decision_id=gen_random_uuid()",
        "created_at=now()",
        "specification='{}x'",
        "title='x'",
      ]) {
        await expect(
          workTransaction(owner, async (tx) => {
            await authorizeReadOnly(tx, { org: "org", spaceId: "home", userId: "owner" });
            await tx.query("UPDATE torchling_planner.quick_work SET " + set + " WHERE id=$1", [
              workId,
            ]);
          }),
        ).rejects.toMatchObject({ code: "42501" });
      }
      for (const set of [
        "state='approved'",
        "status_note='x'",
        "followup_routine_id='x'",
        "parked_at=now()",
        "due_at=now()",
        "time_zone='Asia/Shanghai'",
      ]) {
        await expect(
          run((ctx) =>
            ctx.tx.query(
              "UPDATE torchling_planner.quick_work SET ai_work_id=$2," + set + " WHERE id=$1",
              [workId, order],
            ),
          ),
        ).rejects.toMatchObject({ code: "42501" });
      }
      await expect(
        run((ctx) =>
          ctx.tx.query(
            "UPDATE torchling_planner.quick_work SET state='approved',parked_at=now() WHERE id=$1",
            [workId],
          ),
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await run((ctx) =>
        ctx.tx.query("UPDATE torchling_planner.quick_work SET ai_work_id=$2 WHERE id=$1", [
          workId,
          order,
        ]),
      );
      await expect(
        run((ctx) =>
          ctx.tx.query("UPDATE torchling_planner.quick_work SET state='approved' WHERE id=$1", [
            workId,
          ]),
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });
    it("rechecks owner, org, bot and exact @once on bind, approval, conversion to recurring and deletion", async () => {
      await owner.query(`INSERT INTO public.routines VALUES
      ('once','home','owner','main','{@once}'),('remove','home','owner','main','{@once}'),('changed','home','owner','main','{@once}'),
      ('foreign','foreign','owner','main','{@once}'),('peer','home','peer','main','{@once}'),('otherBot','home','owner','second','{@once}'),
      ('daily','home','owner','main','{"0 9 * * *"}'),('mixed','home','owner','main','{"@once","0 9 * * *"}')`);
      const { workId } = await run((ctx) => quickCreate(ctx, task()));
      for (const followupRoutineId of [
        "foreign",
        "peer",
        "otherBot",
        "daily",
        "mixed",
        "missing",
      ]) {
        await expect(
          run((ctx) => updateQuick(ctx, workId, { followupRoutineId })),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          run((ctx) => quickCreate(ctx, task({ followupRoutineId }))),
        ).rejects.toMatchObject({ code: "42501" });
      }
      await run((ctx) => updateQuick(ctx, workId, { followupRoutineId: "once" }));
      await run((ctx) => changeQuick(ctx, workId, "complete"));
      expect(await run((ctx) => quickRows(ctx, workId))).toMatchObject([
        { followupRoutineId: null },
      ]);
      const changed = await run((ctx) => quickCreate(ctx, task({ followupRoutineId: "changed" })));
      await owner.query("UPDATE public.routines SET crons=ARRAY['0 9 * * *'] WHERE id='changed'");
      await run((ctx) => changeQuick(ctx, changed.workId, "complete"));
      const removed = await run((ctx) => quickCreate(ctx, task({ followupRoutineId: "remove" })));
      await run((ctx) => deleteQuick(ctx, removed.workId));
      expect(
        (await owner.query("SELECT id FROM public.routines WHERE NOT active ORDER BY id")).rows,
      ).toEqual([{ id: "once" }, { id: "remove" }]);
    });
    it("cancels the one-time reminder on two-stage acceptance, never on submission", async () => {
      await owner.query(
        "INSERT INTO public.routines VALUES ('review','project','owner','projectBot','{@once}')",
      );
      const { workId } = await run(
        (ctx) =>
          quickCreate(
            ctx,
            task({ botId: "projectBot", assigneeId: "peer", followupRoutineId: "review" }),
          ),
        "project",
      );
      const active = async () =>
        (await owner.query("SELECT active FROM public.routines WHERE id='review'")).rows[0].active;
      await run((ctx) => changeQuick(ctx, workId, "submit"), "project", "peer");
      expect(await active()).toBe(true);
      await run((ctx) => changeQuick(ctx, workId, "approve"), "project");
      expect(await active()).toBe(false);
      expect(await run((ctx) => quickRows(ctx, workId), "project")).toMatchObject([
        { followupRoutineId: null },
      ]);
    });
    it("runs signed task tools with real tenant, bot, lease, encrypted content and effect checks", async () => {
      const { workId } = await send("torchling_task_create", {
        title: "跟进项目",
        statusNote: "等待验收",
      });
      const listed = await send("torchling_task_list", { botId: "main", keyword: "跟进项目" });
      expect(listed.items).toMatchObject([
        { id: workId, dueAt: null, statusNote: "等待验收", isPersonalLightweight: true },
      ]);
      expect((await send("torchling_task_list", { botId: "second" })).items).toEqual([]);
      const project = await send("torchling_task_create", {
        title: "项目清单",
        spaceId: "project",
      });
      const record = await owner.query(
        "SELECT id,bot_id,title,status_note,due_at FROM torchling_planner.quick_work WHERE id=ANY($1::uuid[])",
        [[workId, project.workId]],
      );
      expect(record.rows.find((r) => r.id === workId)).toMatchObject({
        bot_id: "main",
        title: expect.stringMatching(/^rkz1:/),
        status_note: expect.stringMatching(/^rkz1:/),
        due_at: null,
      });
      expect(record.rows.find((r) => r.id === project.workId)?.bot_id).toBeNull();
      await owner.query(
        "INSERT INTO public.routines VALUES ('ai','home','owner','main','{@once}')",
      );
      await send("torchling_task_update", {
        workId,
        statusNote: "等待回访",
        followupRoutineId: "ai",
      });
      expect(await run((ctx) => quickRows(ctx, workId, "main"))).toMatchObject([
        { statusNote: "等待回访", followupRoutineId: "ai" },
      ]);
      await send("torchling_task_complete", { workId, summaryNote: "已交付" });
      expect(await run((ctx) => quickRows(ctx, workId))).toMatchObject([
        { businessState: "approved", statusNote: "已交付", followupRoutineId: null },
      ]);
      expect(
        (await owner.query("SELECT active FROM public.routines WHERE id='ai'")).rows[0].active,
      ).toBe(false);
      const shared = await run(
        (ctx) => quickCreate(ctx, task({ assigneeId: "peer", botId: null })),
        "project",
      );
      const blocked = await signed("torchling_task_complete", {
        spaceId: "project",
        workId: shared.workId,
      });
      expect(blocked.status).toBe(403);
      expect((await blocked.json()).error).toContain("验收");
    });
    it("reviews and seals goals, checks owner and revision and filters cross-space reads", async () => {
      const input = {
        title: "目标标题",
        outcomeSummary: "本月交付阶段成果",
        keyMetric: "验收 2 项",
      };
      const effect = randomUUID();
      const { goalId } = await send("torchling_goal_create", input, effect);
      expect(await send("torchling_goal_create", input, effect)).toMatchObject({
        goalId,
        replayed: true,
      });
      const update = { goalId, revision: 1, title: "新目标", progressNote: "只差联调" };
      expect(await send("torchling_goal_update", update)).toMatchObject({ revision: 2 });
      expect((await signed("torchling_goal_update", update)).status).toBe(409);
      const stored = await owner.query(
        "SELECT title,vision,metric,revision,body FROM torchling_governance.goals g JOIN torchling_governance.goal_notes n ON n.goal_id=g.id WHERE g.id=$1",
        [goalId],
      );
      for (const key of ["title", "vision", "metric", "body"])
        expect(stored.rows[0][key]).toMatch(/^rkz1:/);
      expect(stored.rows[0].revision).toBe(2);
      expect(
        (
          await owner.query(
            "SELECT count(*)::int n FROM torchling_governance.a_intent_review WHERE subject_id=$1 AND status='pass'",
            [goalId],
          )
        ).rows[0].n,
      ).toBe(2);
      await owner.query(`INSERT INTO torchling_governance.goals(id,org,space_id,owner_id,bot_id,title,vision,metric,cadence)
      VALUES (gen_random_uuid(),'org','project','owner','projectBot','项目目标','项目愿景','3','weekly'),
      (gen_random_uuid(),'org','other','owner','main','不可见','不可见','0','weekly'),
      (gen_random_uuid(),'org','project','peer','projectBot','同事目标','同事愿景','1','weekly')`);
      expect((await send("torchling_goal_list", {})).items).toHaveLength(2);
      expect((await send("torchling_goal_list", { spaceId: "home" })).items).toMatchObject([
        {
          goalId,
          revision: 2,
          title: "新目标",
          outcomeSummary: input.outcomeSummary,
          keyMetric: input.keyMetric,
          progressNote: update.progressNote,
        },
      ]);
      await owner.query(
        "UPDATE torchling_governance.a_w5_goal_extensions SET due_local_date='2031-01-10',due_space_tz='UTC',date_version=1 WHERE goal_id=$1",
        [goalId],
      );
      expect(
        await send("torchling_goal_update", { goalId, revision: 2, status: "paused" }),
      ).toMatchObject({ revision: 3 });
      expect(
        await send("torchling_goal_update", { goalId, revision: 3, status: "active" }),
      ).toMatchObject({ revision: 4 });
      expect(
        (
          await owner.query(
            "SELECT state FROM torchling_governance.a_w5_reminder_schedules WHERE object_id=$1",
            [goalId],
          )
        ).rows,
      ).toEqual([{ state: "scheduled" }]);
      const foreign = (
        await owner.query("SELECT id FROM torchling_governance.goals WHERE owner_id='peer'")
      ).rows[0].id;
      expect(
        (
          await signed("torchling_goal_update", {
            goalId: foreign,
            revision: 1,
            spaceId: "project",
            title: "覆盖",
          })
        ).status,
      ).toBe(403);
      const list = async (q: string) => app.request("/api/torchling/goals/overview" + q);
      expect((await (await list("")).json()).goals).toHaveLength(2);
      expect((await (await list("?spaceId=project")).json()).goals).toMatchObject([
        { title: "项目目标", spaceId: "project" },
      ]);
      expect((await (await list("?spaceId=project&spaceId=home")).json()).goals).toHaveLength(2);
      expect((await list("?spaceId=other")).status).toBe(403);
    });
    it("rejects unclaimed effects, another bot, a project bot, group or disabled access", async () => {
      const inputs = {
        torchling_task_create: { title: "测试" },
        torchling_task_update: { workId: randomUUID(), parked: true },
        torchling_task_complete: { workId: randomUUID() },
        torchling_goal_list: {},
        torchling_goal_create: { title: "测试", outcomeSummary: "结果" },
        torchling_goal_update: { goalId: randomUUID(), revision: 1, title: "测试" },
      };
      for (const [name, input] of Object.entries(inputs)) {
        for (const bot of ["second", "projectBot"])
          expect((await signed(name, input, bot)).status).toBe(403);
        expect((await signed(name, input, "main", "pending_approval")).status).toBe(403);
      }
      await owner.query(`UPDATE public.threads SET "isHome"=false WHERE id='thread'`);
      try {
        expect((await signed("torchling_goal_list", {})).status).toBe(403);
      } finally {
        await owner.query(`UPDATE public.threads SET "isHome"=true WHERE id='thread'`);
      }
      for (const column of ["groupId", "externalConversationId", "helperBotId"]) {
        await owner.query(`UPDATE public.threads SET "${column}"='external' WHERE id='thread'`);
        try {
          expect((await signed("torchling_goal_list", {})).status).toBe(403);
        } finally {
          await owner.query(`UPDATE public.threads SET "${column}"=NULL WHERE id='thread'`);
        }
      }
      await owner.query(
        "UPDATE public.bots SET \"disabledBuiltinTools\"=ARRAY['torchling_goal_list'] WHERE id='main'",
      );
      try {
        expect((await signed("torchling_goal_list", {})).status).toBe(403);
      } finally {
        await owner.query("UPDATE public.bots SET \"disabledBuiltinTools\"='{}' WHERE id='main'");
      }
      await owner.query(
        "INSERT INTO torchling_governance.public_bot_catalog VALUES ('org','main','home','home')",
      );
      try {
        expect((await signed("torchling_goal_list", {})).status).toBe(403);
      } finally {
        await owner.query("DELETE FROM torchling_governance.public_bot_catalog WHERE bot='main'");
      }
    });
    it("merges meeting pages without leaking hidden spaces or duplicating a converted decision", async () => {
      await owner.query(`INSERT INTO torchling_governance.a_ai_meetings(meeting_id,org_id,space_id,created_at,title,host_user_id,status)
     VALUES (gen_random_uuid(),'org','home','2030-01-01 00:00:00.000001Z','甲','owner','closed'),
     (gen_random_uuid(),'org','project','2030-01-01 00:00:00.000002Z','乙','owner','running'),
     (gen_random_uuid(),'org','other',now(),'不可见','owner','closed'),
     (gen_random_uuid(),'org','project',now(),'无参会权限','peer','closed')`);
      const list = async (q: string) =>
        app.request("/api/v1/torchling/ai-meetings" + q, {
          headers: { cookie: "test=fixture", "x-rakazo-space-id": "home" },
        });
      const first = await (await list("?limit=1")).json();
      expect(first).toMatchObject({ items: [{ title: "乙" }], counts: { runningMeetings: 1 } });
      const next = await (await list("?limit=1&cursor=" + first.nextCursor)).json();
      expect(next).toMatchObject({ items: [{ title: "甲" }], nextCursor: null });
      expect((await (await list("?spaceId=home&spaceId=project")).json()).items).toHaveLength(2);
      expect((await (await list("?spaceId=home")).json()).items).toHaveLength(1);
      expect((await list("?spaceId=other")).status).toBe(403);
      const decisionId = randomUUID();
      await owner.query(
        "INSERT INTO torchling_governance.a_ai_meeting_decisions SELECT $1,org_id,space_id,meeting_id,'approved',1,'交付清单' FROM torchling_governance.a_ai_meetings WHERE space_id='home'",
        [decisionId],
      );
      const convert = () => run((ctx) => quickCreate(ctx, task({ decisionId })));
      const [a, b] = await Promise.all([convert(), convert()]);
      expect(a.workId).toBe(b.workId);
      expect(a.replayed).not.toBe(b.replayed);
    });
  });
