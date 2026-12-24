import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mountPhaseOne, phaseOneRuntime } from "@rakazo/adapters/stage-a";
import type { Prisma } from "@rakazo/db";
import {
  assertLibrarySeat,
  canonicalHash,
  createDb,
  createPool,
  privatePosition,
  runAsTenant,
} from "@rakazo/db";
import { bindSchedule, bindScope, evolutionRollout } from "@rakazo/db/stage-a";
import { expect, it, vi } from "vitest";
import { privateTurnIdentity } from "../../../../../../packages/adapters/src/runs/turn/run-model-turn.js";
import { loadOrgWorkflowContext } from "../../../../../../packages/adapters/src/stage-a/composition/org-workflow-context.js";
import type { Session } from "../../torchling-customer/http.js";
import { executeStudio } from "../studio.js";
import { libraryCommand } from "./apply.js";
import { exactRef, jobs, publicCatalog, publicPresetCatalog, technicalTemplate } from "./data.js";
import { boundPresets, initializeMode } from "./modes.js";
import { registerPolicies } from "./positions.js";
import type { ApplyContext } from "./receipts.js";
import { scope as activate, bind, once } from "./receipts.js";
import type { Command, Target } from "./schema.js";
import {
  advance,
  assembleOrganization,
  blueprintFor,
  inspectWorkflow,
  neutral,
  workflowInput,
} from "./workflow.js";

const fixture = process.env.TORCHLING_LIBRARY_TEST_URL;
it.runIf(fixture)(
  "reinstalls safely and isolates receipt, persona and mode CAS across two tenants",
  async () => {
    if (!fixture || !/^postgres:\/\/ptv2_test@127\.0\.0\.1:62\d{3}\/ptv2_fixture$/.test(fixture))
      throw Error("需要独立空白测试库");
    const pool = createPool(fixture);
    const db = await pool.connect();
    try {
      const local = (file: string) =>
        readFileSync(
          new URL("../../../../../../yansheng/governance/" + file, import.meta.url),
          "utf8",
        )
          .replace(/^BEGIN;/, "")
          .replace(/COMMIT;\s*$/, "");
      await db.query("BEGIN");
      await db.query(`CREATE SCHEMA torchling_governance;
 CREATE TABLE public.spaces(id text,"organizationId" text,"pausedAt" timestamp,"deletingAt" timestamp);
 CREATE TABLE public.space_members("spaceId" text,"organizationId" text,"userId" text);
 CREATE TABLE torchling_governance.ai_organizations(id uuid,org text,owner_id text,request_id uuid,space_id text,leader text,revision int,member_revision int,name text,kind text,is_default boolean,charter text,archived_at timestamptz);
 CREATE TABLE torchling_governance.ai_org_members(ai_org uuid,bot text,membership_instance_id uuid,link_revision int,template_id text,template_revision int,link_space_id text);
 CREATE TABLE torchling_governance.private_bot_positions(bot text,owner_id text,space_id text,roles text[],revision int);
 CREATE TABLE torchling_governance.personal_workspaces(org text,uid text,space text);
 CREATE TABLE torchling_governance.personal_positions(id uuid,org text,space_id text,owner_id text,revision int,status text);
 CREATE TABLE torchling_governance.representative_posts(bot text);
 CREATE TABLE torchling_governance.a_bot_position_profiles(org text,space_id text,owner_id text,ai_org_id uuid,bot_id text,role_key text,membership_instance_id uuid,link_revision int,profile_revision int,positioning text,responsibilities jsonb,boundaries jsonb,acceptance_criteria jsonb,supplement text);
 CREATE TABLE torchling_governance.ai_org_internal_workflows(team uuid,workflow_id uuid,edition int,enabled boolean,evolution_decision_id uuid,route_source text);
 CREATE TABLE public.bots(id text,"spaceId" text,"userId" text,name text,"archivedAt" timestamp);
 CREATE TABLE public.agent_imports("botId" text,"spaceId" text,"userId" text,source text,created jsonb);
 INSERT INTO torchling_governance.personal_workspaces VALUES ('org','user','home');
 INSERT INTO public.bots VALUES ('bot','home','user','新成员',null);

 ALTER TABLE public.space_members ADD COLUMN role text DEFAULT 'owner';
 ALTER TABLE public.bots ADD COLUMN description text DEFAULT '', ADD COLUMN instructions text DEFAULT '',ADD COLUMN "disabledBuiltinTools" text[] DEFAULT ARRAY['skill_read'];
 ALTER TABLE torchling_governance.ai_org_members ADD COLUMN link_duties text;
 ALTER TABLE torchling_governance.ai_org_internal_workflows ADD COLUMN version int,ADD COLUMN name text,ADD COLUMN purpose text,ADD COLUMN nodes jsonb;
 CREATE TABLE torchling_governance.a_position_version(org text,space_id text,subject_id text,bot_id text,role_key text,revision int,digest text);
 CREATE TABLE torchling_governance.a_event(org text,space_id text,recipient_ref text,stream_id text,kind text,seq int);
 CREATE TABLE torchling_governance.a_evolution_proposals(org text,space_id text,ai_org_id uuid,owner_id text,kind text,created_at timestamptz,id uuid,state text,payload_json jsonb,expires_at timestamptz);
 CREATE TABLE public.member ("organizationId" text,"userId" text,role text);
 CREATE TABLE public."user"(id text,"deactivatedAt" timestamptz);
 CREATE TABLE public.threads(id text,"botId" text,"spaceId" text,"userId" text,"groupId" text,"externalConversationId" text);
 CREATE TABLE public.session(id text,"userId" text,"expiresAt" timestamptz,"activeOrganizationId" text);
 INSERT INTO public.member VALUES ('org','user','member');
 INSERT INTO public."user" VALUES ('user',null);
 INSERT INTO public.session VALUES ('session','user',now()+interval '1 hour','org');
 GRANT SELECT ON public.member,public."user",public.threads,public.session TO rakazo_app;
 GRANT SELECT ON ALL TABLES IN SCHEMA torchling_governance TO rakazo_app;
 GRANT SELECT ON public.bots,public.agent_imports TO rakazo_app;
 CREATE TABLE torchling_governance.fixture_history(org text,id text,payload jsonb);
 INSERT INTO torchling_governance.fixture_history VALUES ('org','custom','{"name":"同名","role":"ROLE-003"}'),('org2','custom','{"name":"同名","template":"BOT-003"}');
 INSERT INTO public.spaces VALUES ('home','org'),('other','org2');
 INSERT INTO public.space_members VALUES ('home','org','user'),('other','org2','another');
 GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
 GRANT SELECT ON public.spaces,public.space_members TO rakazo_app;
 REVOKE SELECT ON torchling_governance.ai_organizations FROM rakazo_app;
 GRANT SELECT(id,org,owner_id,request_id,space_id,leader,revision,member_revision,name,is_default,charter,archived_at) ON torchling_governance.ai_organizations TO rakazo_app;`);
      await db.query(
        "ALTER TABLE torchling_governance.ai_organizations ADD COLUMN service_scope text DEFAULT 'internal'",
      );
      const visibility = local("prod-install/37-four-space-rbac-and-role-visibility.sql").match(
        /CREATE OR REPLACE VIEW torchling_governance\.evolution_owned_targets[^;]*;/,
      );
      if (!visibility) throw Error("missing ownership view");
      await db.query(visibility[0]);
      await db.query("GRANT SELECT ON torchling_governance.evolution_owned_targets TO rakazo_app");
      const history =
        "SELECT count(*),md5(json_agg(h ORDER BY org,id)::text) AS digest FROM torchling_governance.fixture_history h";
      const baseline = (await db.query(history)).rows;
      const migration = local("organization/public-library-v2.sql");
      await db.query(migration);
      await db.query(migration);
      await db.query(local("stage-a/30-schedule/01-mode.sql"));
      await db.query(
        "SET LOCAL ROLE rakazo_app;SET LOCAL app.rls_bypass='off'; SET LOCAL app.user_id='user';SET LOCAL app.space_id='home'",
      );
      const raw = async (parts: TemplateStringsArray, ...values: unknown[]) =>
        db.query(
          parts.reduce((s, x, i) => s + "$" + i + x),
          values,
        );
      const tx = {
        $queryRaw: async (...args: Parameters<typeof raw>) => (await raw(...args)).rows,
        $executeRaw: async (...args: Parameters<typeof raw>) => (await raw(...args)).rowCount,
        $queryRawUnsafe: async (text: string, ...args: unknown[]) =>
          (await db.query(text, args)).rows,
      } as unknown as Prisma.TransactionClient;
      const p = publicPresetCatalog(false).platform.find((row) => row.id === "P03")!;
      if (!("portrait" in p.payload)) throw Error("missing persona");
      const persona = p.payload;
      const c: ApplyContext = {
        tx,
        session: { actor: { userId: "user", spaceId: "home" }, sessionId: "session" } as Session,
        org: "org",
        invoke: async () => ({}),
        op: {
          action: "applyV2",
          target: { type: "bot", name: "新成员 1", mode: "日常均衡" },
          requestId: randomUUID(),
          ref: exactRef(p),
          previewDigest: p.digest,
          confirm: true,
        },
      };
      vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_WRITE", "1");
      vi.stubEnv("COMPUTER_DEFAULT_MODE", "team");
      const insert = vi.fn(async (_: unknown) => ({ id: "new-bot" }));
      const importTemplate = vi.fn();
      const invoke = vi.fn(async (input: object) => {
        if ("action" in input && input.action === "catalog") return { editable: true, items: [] };
        if ("action" in input && input.action === "reserve") return { team: null };
        return { team: null, bot: "new-bot" };
      });
      const direct = {
        ...c,
        invoke,
        tx: {
          ...tx,
          $queryRaw: async (...args: Parameters<typeof raw>) =>
            args[0].join("").includes("personal_workspaces")
              ? [{ id: "new-bot" }]
              : (await raw(...args)).rows,
          bot: { create: insert, update: vi.fn() },
          agentImport: { create: importTemplate },
          deploymentSettings: { findUnique: async () => null },
          computer: {
            findUnique: async () => null,
            upsert: vi.fn(async ({ create }) => ({ ...create, id: "computer" })),
          },
        } as unknown as Prisma.TransactionClient,
      };
      const preview = (await libraryCommand(direct, {
        action: "previewV2",
        target: c.op.target,
        ref: c.op.ref,
      })) as { previewDigest: string };
      expect(insert).not.toHaveBeenCalled();
      const submitted = { ...c.op, requestId: randomUUID(), previewDigest: preview.previewDigest };
      expect(await libraryCommand(direct, submitted)).toMatchObject({
        bot: "new-bot",
        stage: "unassigned",
      });
      await libraryCommand(direct, submitted);
      expect(insert).toHaveBeenCalledOnce();
      expect(importTemplate).not.toHaveBeenCalled();
      expect(JSON.stringify(insert.mock.calls)).not.toContain(persona.name);
      expect(JSON.stringify(insert.mock.calls)).not.toContain(persona.portrait);
      expect(JSON.stringify(insert.mock.calls)).not.toContain("ROLE-");
      const action = vi.fn(async () => {
        await initializeMode(c, "home", "bot", persona, "日常均衡", c.op.ref);
        return { bot: "bot", stage: "unassigned" };
      });
      expect(await once(c, action)).toMatchObject({ bot: "bot" });
      vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_WRITE", "0");
      expect(await once(c, action)).toMatchObject({ stage: "unassigned" });
      expect(action).toHaveBeenCalledOnce();
      await expect(
        once({ ...c, op: { ...c.op, previewDigest: "0".repeat(64) } }, action),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const scope = {
        orgId: "org",
        spaceId: "home",
        userId: "user",
        botId: "bot",
        threadId: "mode",
        channel: "native" as const,
      };
      const repo = await bindSchedule(db, scope);
      const settings = await boundPresets(db, scope);
      expect((await repo.currentMode())?.dims).toEqual(settings?.[1]?.dims);
      for (const [i, mode] of settings!.entries())
        await repo.appendMode(mode.dims, mode.source, String(i + 1));
      await expect(repo.appendMode(settings![0]!.dims, settings![0]!.source, "1")).rejects.toThrow(
        "Stale",
      );
      const live = [{ name: "实际授权技能", purpose: "技能版本 1" }];
      for (const job of jobs.filter((x) => x.base === "ROLE-003")) {
        const position = randomUUID();
        const key = "personal/" + position;
        const selected = publicCatalog.find((x) => x.id === job.id)!;
        await db.query("RESET ROLE");
        await db.query(
          "INSERT INTO torchling_governance.personal_positions VALUES ($1,'org','home','user',1,'active')",
          [position],
        );
        await db.query("DELETE FROM torchling_governance.private_bot_positions WHERE bot='bot'");
        await db.query(
          "INSERT INTO torchling_governance.private_bot_positions VALUES ('bot','user','home',ARRAY[$1]::text[],1)",
          [key],
        );
        await db.query("SET LOCAL ROLE rakazo_app");
        await bind(
          { ...c, op: { ...c.op, requestId: randomUUID() } },
          "home",
          "bot",
          "bot",
          "position",
          exactRef(selected),
          job,
          { appointment: { key, revision: 1, positionRevision: 1 } },
        );
        const resolved = await privatePosition(db, scope, live);
        expect(resolved?.job.id).toBe(job.id);
        expect(resolved?.content.six[4]).toEqual(live);
        expect((await privatePosition(db, scope, []))?.content.six[4]).toEqual([]);
        await db.query(
          "RESET ROLE;UPDATE torchling_governance.private_bot_positions SET revision=2 WHERE bot='bot';SET LOCAL ROLE rakazo_app",
        );
        expect(await privatePosition(db, scope, live)).toBeUndefined();
      }
      for (const template of publicCatalog) {
        const b = template.payload;
        if (!("charter" in b)) continue;
        const team = randomUUID(),
          requestId = randomUUID(),
          space = "space-" + b.id;
        const members = b.seats.map((x) => ({
          key: x.key,
          name: b.id + " 成员 " + x.key,
          mode: "日常均衡" as const,
        }));
        const target = { type: "team" as const, name: b.name, members };
        const bot = (i: number) => b.id + "-bot-" + i;
        await db.query("RESET ROLE");
        await db.query("INSERT INTO public.spaces VALUES ($1,'org',null,null)", [space]);
        await db.query("INSERT INTO public.space_members VALUES ($1,'org','user')", [space]);
        await db.query(
          "INSERT INTO torchling_governance.ai_organizations VALUES ($1,'org','user',$2,$3,$4,1,1,$5,'custom',false,$6)",
          [team, requestId, space, bot(0), b.name, b.charter],
        );
        for (const [i, { position }] of b.members.entries()) {
          const code = technicalTemplate(position);
          const origin = {
            templateOrigin: { role: { id: position.base }, templateId: code, revision: 1 },
          };
          await db.query("INSERT INTO public.bots VALUES ($1,$2,'user',$3,null)", [
            bot(i),
            space,
            members[i]!.name,
          ]);
          await db.query("INSERT INTO public.agent_imports VALUES ($1,$2,'user','template',$3)", [
            bot(i),
            space,
            origin,
          ]);
          await db.query(
            "INSERT INTO torchling_governance.private_bot_positions VALUES ($1,'user',$2,ARRAY[$3]::text[],1)",
            [bot(i), space, position.base],
          );
          await db.query(
            "INSERT INTO torchling_governance.ai_org_members VALUES ($1,$2,$3,0,$4,1,null)",
            [team, bot(i), randomUUID(), code],
          );
        }
        await db.query("SET LOCAL ROLE rakazo_app");
        const update = vi.fn(async (_: unknown) => ({}));
        const ctx = {
          ...c,
          tx: { ...tx, bot: { update } } as unknown as Prisma.TransactionClient,
          op: { ...c.op, ref: exactRef(template), target, requestId },
        };
        const result = await assembleOrganization(ctx, b, target, team);
        expect(result.leader).toBe(bot(0));
        expect(update).toHaveBeenCalledTimes(4);
        expect(update).toHaveBeenCalledWith({
          where: { id: bot(0) },
          data: { description: b.members[0]!.personality.tag, instructions: neutral },
        });
        const stored = await blueprintFor(
          { ...ctx, session: { ...ctx.session, actor: { ...ctx.session.actor, spaceId: space } } },
          team,
        );
        expect(stored?.payload).toEqual(b);
        expect(stored?.seats.map((x) => x.bot)).toEqual([bot(0), bot(1), bot(2), bot(3)]);
        expect(
          workflowInput(stored!.payload, stored!.seats, team, b.name, 1, false).nodes.map(
            (x) => x.assigneeBotId,
          ),
        ).toEqual([bot(0), bot(1), bot(2), bot(3), bot(0)]);
        await expect(
          assertLibrarySeat(db, { ...scope, spaceId: space, botId: bot(0) }),
        ).rejects.toThrow("组织配置待完成");
        expect(
          (await db.query("SELECT slot FROM torchling_governance.public_library_bindings"))
            .rowCount,
        ).toBe(9);
        // Fixture owner simulates independent review outcomes. Application role has read access only.
        const reviewContext = {
          ...ctx,
          session: { ...ctx.session, actor: { ...ctx.session.actor, spaceId: space } },
        };
        const check = () =>
          inspectWorkflow(
            reviewContext,
            { type: "configure", team, enabled: true },
            template,
            false,
          );
        await db.query("RESET ROLE");
        await db.query("INSERT INTO public.threads VALUES ('review',$1,$2,'user',null,null)", [
          bot(0),
          space,
        ]);
        await db.query(
          "INSERT INTO torchling_governance.ai_org_internal_workflows VALUES ($1,$1,1,true,null,null,1,'初始分工','默认流程','[]')",
          [team],
        );
        await db.query("SET LOCAL ROLE rakazo_app");
        for (const [i, { position }] of b.members.entries()) {
          const stage = await check();
          expect(stage.preview).toMatchObject({
            count: i,
            stage: "position",
            input: { targetBotId: bot(i), changes: { positioning: position.positioning } },
          });
          await db.query("RESET ROLE");
          await db.query(
            "INSERT INTO torchling_governance.a_bot_position_profiles VALUES ('org',$1,'user',$2,$3,'bot:'||$3,$4,0,1,$5,$6,$7,$8,$9)",
            [
              space,
              team,
              bot(i),
              stored!.seats[i]!.membership,
              position.positioning,
              JSON.stringify(position.responsibilities),
              JSON.stringify(position.boundaries),
              JSON.stringify(position.acceptanceCriteria),
              position.supplement,
            ],
          );
          await db.query("SET LOCAL ROLE rakazo_app");
        }
        const ready = await check();
        expect(ready.preview).toMatchObject({ stage: "workflow", count: 4, version: 1 });
        vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES", "0");
        await expect(advance(reviewContext, ready)).rejects.toMatchObject({ code: "FORBIDDEN" });
        const proposal = workflowInput(b, stored!.seats, team, b.name, 1, true);
        for (const enabled of [false, true]) {
          const version = enabled ? 3 : 2;
          await db.query("RESET ROLE");
          await db.query(
            "INSERT INTO torchling_governance.ai_org_internal_workflows VALUES ($1,$1,$2,$3,$4,null,$2,$5,$6,$7)",
            [
              team,
              version,
              enabled,
              randomUUID(),
              proposal.name,
              proposal.purpose,
              JSON.stringify(proposal.nodes),
            ],
          );
          await db.query("SET LOCAL ROLE rakazo_app");
          expect((await check()).preview).toMatchObject({
            stage: enabled ? "active" : "disabled",
            count: 4,
            version,
            enabled,
          });
          const current = await loadOrgWorkflowContext(db, {
            ...scope,
            spaceId: space,
            botId: bot(0),
          });
          if (enabled) expect(current).toContain("内部工作流 v3");
          else expect(current).toBeNull();
          const work = assertLibrarySeat(db, { ...scope, spaceId: space, botId: bot(0) });
          if (enabled) await expect(work).resolves.toBeUndefined();
          else await expect(work).rejects.toThrow("组织配置待完成");
        }
        // Keep revisions and membership IDs fixed so only the live charter/fields can cause the rejection.
        const leaderScope = { ...scope, spaceId: space, botId: bot(0) };
        const changed = async (statement: string, params: string[]) => {
          await db.query("SAVEPOINT drift");
          await db.query("RESET ROLE");
          expect((await db.query(statement, params)).rowCount).toBe(1);
          await db.query("SET LOCAL ROLE rakazo_app");
          await expect(assertLibrarySeat(db, leaderScope)).rejects.toThrow("重新核对");
          await expect(check()).rejects.toMatchObject({ code: "CONFLICT" });
          await db.query("ROLLBACK TO SAVEPOINT drift;RELEASE SAVEPOINT drift");
          await expect(assertLibrarySeat(db, leaderScope)).resolves.toBeUndefined();
        };
        await changed(
          "UPDATE torchling_governance.ai_organizations SET charter=charter||'改' WHERE id=$1",
          [team],
        );
        const edits = [
          "positioning=positioning||'改'",
          "responsibilities=responsibilities||jsonb_build_array('新职责'::text)",
          "boundaries=boundaries||jsonb_build_array('新边界'::text)",
          "acceptance_criteria=acceptance_criteria||jsonb_build_array('新标准'::text)",
          "supplement=supplement||'改'",
        ];
        // Rotate the affected seat, including another Bot's post, across the five blueprints.
        for (const [i, edit] of edits.entries()) {
          const member = bot((i + Number(b.id.slice(1))) % 4);
          await changed(
            "UPDATE torchling_governance.a_bot_position_profiles SET " +
              edit +
              " WHERE ai_org_id=$1 AND bot_id=$2",
            [team, member],
          );
        }
        await db.query("RESET ROLE");
        await db.query(
          "UPDATE torchling_governance.ai_organizations SET revision=revision+1 WHERE id=$1",
          [team],
        );
        await db.query("SET LOCAL ROLE rakazo_app");
        await expect(check()).rejects.toMatchObject({ code: "CONFLICT" });
        await db.query("RESET ROLE");
        await db.query(
          "UPDATE torchling_governance.ai_org_members SET membership_instance_id=$1 WHERE ai_org=$2 AND bot=$3",
          [randomUUID(), team, bot(3)],
        );
        await db.query("SET LOCAL ROLE rakazo_app");
        await expect(
          assertLibrarySeat(db, { ...scope, spaceId: space, botId: bot(0) }),
        ).rejects.toThrow("组织配置待完成");
        await activate(c);
        expect(await blueprintFor(c, team)).toBeUndefined();
      }
      await db.query(
        "SET LOCAL app.user_id='another';SET LOCAL app.org_id='org2';SET LOCAL app.space_id='other'",
      );
      for (const table of ["public_library_receipts", "public_library_bindings", "a_bot_mode"])
        expect((await db.query("SELECT * FROM torchling_governance." + table)).rowCount).toBe(0);
      await db.query("SAVEPOINT denied");
      await expect(
        bind(c, "home", "bot", "other", "persona", c.op.ref, persona),
      ).rejects.toMatchObject({ code: "42501" });
      await db.query("ROLLBACK TO SAVEPOINT denied;RESET ROLE");
      expect((await db.query(history)).rows).toEqual(baseline);
    } finally {
      await db.query("ROLLBACK");
      // The fixture never persists tenant data.
      db.release();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);

const port = process.env.TAF_PG_TEST_PORT;
it.runIf(port)(
  "activates all five blueprints across commits and recovers an interrupted review",
  async () => {
    if (!port || !/^62\d{3}$/.test(port)) throw Error("需要隔离的 PG15 数据库");
    const url = (user: string) => "postgres://" + user + "@127.0.0.1:" + port + "/taf";
    const admin = createPool(url("postgres")),
      app = createDb(url("rakazo_app"), { encryptContent: false }),
      evo = createDb(url("rakazo_stage_a_evolution"), { encryptContent: false });
    const org = randomUUID(),
      uid = randomUUID(),
      home = randomUUID(),
      sid = randomUUID();
    const standard = "仅处理用户已确认的业务范围，对外沟通须取得独立授权。";
    const blueprints = publicPresetCatalog(false).platform.filter((t) => "charter" in t.payload);
    const policy = {
      org,
      evolutionRollout: {
        mode: "org_owned_teams",
        orgIds: [org],
        allowedKinds: ["workflow", "skill", "member_bot", "position"],
      },
      standards: [
        standard,
        ...blueprints.map((t) => ("charter" in t.payload ? t.payload.charter : "")),
      ].map((source, i) => ({
        digest: canonicalHash(source),
        rules: ["动机", "目标", "价值", "边界", "路径", "一致性"].map((dimension, j) => ({
          dimension,
          requiredFacts: ["workflow", "nodes"],
          forbiddenFacts: ["external"],
          reason: "缺少核对项",
          constraint: {
            id: "rule-" + i + "-" + j,
            requirement: "核对" + dimension,
            passWhen: "记录审核结论",
            evidenceKind: "file",
          },
        })),
      })),
    };
    const controller = new AbortController();
    const session = (spaceId: string) =>
      ({ actor: { userId: uid, spaceId }, sessionId: sid }) as Session;
    const bind = phaseOneRuntime({
      pool: app.pool,
      org,
      signal: controller.signal,
      key: "fixture",
      policies: policy,
    });
    try {
      vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_WRITE", "1");
      vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
      vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES", undefined);
      vi.stubEnv("COMPUTER_DEFAULT_MODE", "team");
      registerPolicies(org, policy);
      mountPhaseOne(app.pool);
      await admin.query(
        `INSERT INTO public."user"(id,name,email,"updatedAt") VALUES($1,'Owner',$1||'@example.invalid',now())`,
        [uid],
      );
      await admin.query(
        "INSERT INTO public.organization(id,name,slug,\"createdAt\") VALUES($1,'Fixture',$1,now())",
        [org],
      );
      await admin.query("INSERT INTO public.member VALUES($1,$2,$3,'owner',now())", [
        randomUUID(),
        org,
        uid,
      ]);
      await admin.query(
        `INSERT INTO public.session(id,"userId","activeOrganizationId","updatedAt","expiresAt",token) VALUES($1,$2,$3,now(),now()+interval '1 hour',$1)`,
        [sid, uid, org],
      );
      await admin.query(
        `INSERT INTO public.spaces(id,"organizationId",name,"isDefault","createdByUserId") VALUES($1,$2,'Shared',true,$3),($4,$2,'Home',false,$3)`,
        [org, org, uid, home],
      );
      await admin.query("INSERT INTO torchling_governance.company_workspaces VALUES($1,$1)", [org]);
      await admin.query(
        `INSERT INTO public.space_members(id,"spaceId","organizationId","userId","createdAt",role) VALUES($1,$2,$3,$4,now(),'owner')`,
        [randomUUID(), home, org, uid],
      );
      await admin.query("SELECT torchling_governance.ensure_workspaces($1,$2)", [org, uid]);
      await admin.query(
        "INSERT INTO torchling_governance.enterprise_standard_versions(org,revision,version,content,published_by,publisher) VALUES($1,1,'1',$2,$3,'fixture')",
        [org, standard, uid],
      );
      const run = (space: string, input: Command) =>
        runAsTenant(session(space).actor, () =>
          executeStudio(app.prisma, org, session(space), input, evo.prisma, bind),
        );
      expect(blueprints).toHaveLength(5);
      for (const [index, template] of blueprints.entries()) {
        const p = template.payload;
        if (!("charter" in p)) throw Error("missing blueprint");
        const ref = exactRef(template);
        const prepare = async (space: string, target: Target) => {
          const { previewDigest } = (await run(space, { action: "previewV2", ref, target })) as {
            previewDigest: string;
          };
          return {
            action: "applyV2" as const,
            ref,
            target,
            previewDigest,
            requestId: randomUUID(),
            confirm: true as const,
          };
        };
        const op = await prepare(home, {
          type: "team",
          name: p.name,
          members: p.seats.map((s) => ({
            key: s.key,
            name: p.name + " " + s.key,
            mode: "日常均衡",
          })),
        });
        const rules = policy.standards[index + 1]!.rules;
        if (index >= 3) rules[0]!.requiredFacts.push("missing");
        const result = (await run(home, op)) as {
          space: string;
          id: string;
          leader: string;
          stage: string;
        };
        const { space, id, leader } = result;
        const active = {
          stage: "active",
          activatedPositions: 4,
          workflowVersion: 2,
          workflowEnabled: true,
          id,
          space,
          leader,
        };
        if (index >= 3) {
          expect(result).toMatchObject({ stage: "created", activationPending: true });
          expect(
            (
              await admin.query(
                "SELECT * FROM torchling_governance.a_bot_position_profiles WHERE ai_org_id=$1",
                [id],
              )
            ).rows,
          ).toHaveLength(0);
          rules[0]!.requiredFacts.pop();
          if (index === 4)
            expect(
              await run(
                space,
                await prepare(space, { type: "configure", team: id, enabled: true }),
              ),
            ).toMatchObject(active);
        } else expect(result).toMatchObject(active);
        expect(await run(home, op)).toMatchObject(active);
        const rows = (
          await admin.query(
            "SELECT run_id,kind,state,payload_json FROM torchling_governance.a_evolution_proposals WHERE ai_org_id=$1",
            [id],
          )
        ).rows;
        expect(rows).toHaveLength(5);
        expect(new Set(rows.map((x) => x.run_id)).size).toBe(5);
        expect(rows.every((x) => x.state === "confirmed")).toBe(true);
        expect(rows.find((x) => x.kind === "workflow")?.payload_json.baseVersion).toBe(1);
        expect(
          (
            await admin.query(
              "SELECT version,enabled,jsonb_array_length(nodes) AS n FROM torchling_governance.ai_org_internal_workflows WHERE team=$1 ORDER BY version",
              [id],
            )
          ).rows,
        ).toEqual([
          { version: 1, enabled: true, n: 4 },
          { version: 2, enabled: true, n: 5 },
        ]);
        expect(
          (
            await admin.query(
              "SELECT stage FROM torchling_governance.public_library_receipts WHERE request_id=$1",
              [op.requestId],
            )
          ).rows[0].stage,
        ).toBe("created");
        const s = {
          orgId: org,
          spaceId: space,
          userId: uid,
          botId: leader,
          threadId: "fixture",
          channel: "native" as const,
        };
        await runAsTenant(s, async () => {
          const identity = await privateTurnIdentity(app.prisma, org, s);
          expect(identity).toContain(p.members[0]!.personality.portrait);
          const pg = await app.pool.connect();
          try {
            await pg.query("BEGIN");
            await bindScope(pg, s);
            await assertLibrarySeat(pg, s);
            const procedure = await loadOrgWorkflowContext(pg, s);
            expect(procedure).toContain("内部工作流 v2 · 共5步");
            expect(procedure?.match(/【你所在席位】/g)).toHaveLength(2);
            expect(await evolutionRollout(pg, s, id, policy)).toEqual(
              policy.evolutionRollout.allowedKinds,
            );
            await admin.query(
              "INSERT INTO torchling_governance.a_evolution_rollout(org,space_id,ai_org_id,enabled,updated_by) VALUES($1,$2,$3,false,$4)",
              [org, space, id, uid],
            );
            expect(await evolutionRollout(pg, s, id, policy)).toEqual([]);
          } finally {
            await pg.query("ROLLBACK");
            pg.release();
          }
        });
      }
    } finally {
      controller.abort();
      await Promise.all([admin.end(), app.pool.end(), evo.pool.end()]);
    }
  },
  90000,
);
