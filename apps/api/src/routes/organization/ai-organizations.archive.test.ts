import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createDb, createPool, runAsTenant } from "@rakazo/db";
import { bindScope, evolutionTeam } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountAiOrganizations } from "./ai-organizations.js";

const port = process.env.TAF_PG_TEST_PORT;
it.runIf(port)(
  "protects teams, transfers removed members and archives with tenant-scoped outbox and immutable workflows",
  async () => {
    if (!port || !/^62\d{3}$/.test(port)) throw Error("需要隔离的 PG15 数据库");
    const url = (role: string) => "postgres://" + role + "@127.0.0.1:" + port + "/taf";
    const admin = createPool(url("postgres")),
      app = createDb(url("rakazo_app"), { encryptContent: false });
    const org = randomUUID(),
      uid = randomUUID(),
      sid = randomUUID(),
      other = randomUUID(),
      home = randomUUID();
    const origin = "https://fixture.invalid",
      route = "/api/v1/torchling/ai-organizations";
    const teamName = "交付协作组";
    const q = async (sql: string, ...args: unknown[]) => (await admin.query(sql, args)).rows;
    const actor = (spaceId: string, userId: string = uid) => ({
      userId,
      spaceId,
      email: "fixture@example.invalid",
      isDeploymentOwner: false,
    });
    const setup = async (isDefault = false) => {
      const space = randomUUID(),
        team = randomUUID(),
        leader = randomUUID(),
        bot = randomUUID();
      await q(
        `INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES($1,$2,$3,$4)`,
        space,
        org,
        team,
        uid,
      );
      await q(
        `INSERT INTO public.space_members(id,"spaceId","organizationId","userId","createdAt",role) VALUES($1,$2,$3,$4,now(),'owner')`,
        randomUUID(),
        space,
        org,
        uid,
      );
      for (const id of [leader, bot]) {
        await q(
          `INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES($1,$2,$3,$4,'blue',now())`,
          id,
          space,
          uid,
          id === leader ? "负责人" : "验证",
        );
        await q(
          `INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES($1,$2,$3,$1)`,
          id,
          space,
          uid,
        );
      }
      const db = await admin.connect();
      try {
        await db.query("BEGIN");
        await db.query(
          `INSERT INTO torchling_governance.ai_organizations(id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,'核对交付范围',gen_random_uuid())`,
          [team, org, uid, space, leader, isDefault ? "evolution" : "custom", isDefault, teamName],
        );
        await db.query(
          "INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision) VALUES($1,$2,'BOT-002',1),($1,$3,'BOT-003',1)",
          [team, leader, bot],
        );
        await db.query(
          "INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active) VALUES($1,$2,$3,$4,1,true)",
          [org, uid, space, leader],
        );
        await db.query("COMMIT");
      } finally {
        db.release();
      }
      const op = {
        action: "archive",
        id: team,
        expectedRevision: 1,
        expectedMemberRevision: 1,
        confirmName: teamName,
      };
      return { space, team, leader, bot, op };
    };
    try {
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
      vi.stubEnv("TORCHLINK_BFF_BASE_URL", origin);
      vi.stubEnv(
        "TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM",
        generateKeyPairSync("ed25519")
          .privateKey.export({ format: "pem", type: "pkcs8" })
          .toString(),
      );
      await q(
        `INSERT INTO public.organization(id,name,slug,"createdAt") VALUES($1,'Test',$1,now())`,
        org,
      );
      for (const user of [uid, other]) {
        await q(
          `INSERT INTO public."user"(id,name,email,"updatedAt") VALUES($1,'Test',$1||'@example.invalid',now())`,
          user,
        );
        await q(
          "INSERT INTO public.member VALUES($1,$2,$3,'owner',now())",
          randomUUID(),
          org,
          user,
        );
        await q(
          `INSERT INTO public.session(id,"userId","activeOrganizationId","updatedAt","expiresAt",token) VALUES($1,$2,$3,now(),now()+interval '1 hour',$1)`,
          user === uid ? sid : other,
          user,
          org,
        );
      }
      await q(
        `INSERT INTO public.spaces(id,"organizationId",name,"isDefault","createdByUserId") VALUES($1,$1,'Shared',true,$2),($3,$1,'Home',false,$2)`,
        org,
        uid,
        home,
      );
      await q("INSERT INTO torchling_governance.company_workspaces VALUES($1,$1)", org);
      await q(
        `INSERT INTO public.space_members(id,"spaceId","organizationId","userId","createdAt",role) VALUES($1,$2,$3,$4,now(),'owner')`,
        randomUUID(),
        home,
        org,
        uid,
      );
      await q("SELECT torchling_governance.ensure_workspaces($1,$2)", org, uid);
      const router = new Hono();
      mountAiOrganizations(router, app.prisma, origin, async (req) => {
        const user = req.headers.get("x-test-user")!;
        return {
          sessionId: user === uid ? sid : other,
          actor: actor(req.headers.get("x-rakazo-space-id")!, user),
        };
      });
      const send = (space: string, op: object, user: string = uid) =>
        runAsTenant(actor(space, user), () =>
          router.request(route, {
            method: "POST",
            headers: {
              origin,
              "content-type": "application/json",
              "x-rakazo-space-id": space,
              "x-test-user": user,
            },
            body: JSON.stringify(op),
          }),
        );
      const main = await setup(true);
      expect((await send(main.space, main.op)).status).toBe(409);
      const rename = { action: "rename", id: main.team, name: "　新名称 ", expectedRevision: 1 };
      for (const name of ["　", "文".repeat(61), "名\0称"])
        expect((await send(main.space, { ...rename, name })).status).toBe(400);
      expect((await send(main.space, rename, other)).status).toBe(403);
      expect((await send(home, rename)).status).toBe(403);
      const renamed = await send(main.space, rename);
      expect(renamed.status).toBe(200);
      expect(await renamed.json()).toEqual({
        id: main.team,
        spaceId: main.space,
        name: "新名称",
        revision: 2,
      });
      expect((await send(main.space, rename)).status).toBe(409);
      const refused = await send(main.space, {
        ...main.op,
        expectedRevision: 2,
        confirmName: "新名称",
      });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "默认进化组织不可归档" });
      const { space, team, bot, leader, op } = await setup();
      expect((await send(space, op, other)).status).toBe(403);
      expect((await send(home, op)).status).toBe(403);
      expect((await send(space, { ...op, confirmName: "其他" })).status).toBe(400);
      expect((await send(space, { ...op, expectedMemberRevision: 2 })).status).toBe(409);
      const linked = randomUUID();
      await q(
        `INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES($1,$2,$3,'外链','blue',now())`,
        linked,
        home,
        uid,
      );
      await q(
        "INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision,link_space_id) VALUES($1,$2,'linked',1,$3)",
        team,
        linked,
        home,
      );
      for (const id of [leader, bot])
        await q(
          "INSERT INTO torchling_governance.a_bot_torchlink_bindings(binding_id,org_id,space_id,host_bot_id,external_bot_id) VALUES(gen_random_uuid(),$1,$2,$3,$3)",
          org,
          space,
          id,
        );
      await q(
        `INSERT INTO public.messages(id,"threadId",seq,role,blocks) VALUES($1,$1,1,'user','[]')`,
        leader,
      );
      await q(
        `INSERT INTO public.tasks(id,"threadId","spaceId","userId","botId",status,prompt,"updatedAt") VALUES($1,$1,$2,$3,$1,'running','fixture',now())`,
        leader,
        space,
        uid,
      );
      await q(
        `INSERT INTO public.runs(id,"threadId","spaceId","userId","botId","taskId",status,trigger,"updatedAt") VALUES($1,$1,$2,$3,$1,$1,'running','user',now())`,
        leader,
        space,
        uid,
      );
      expect((await send(space, op)).status).toBe(409);
      await q("UPDATE public.runs SET status='completed' WHERE id=$1", leader);
      const history = (id: string) =>
        q(
          "SELECT row_to_json(w)::text AS bytes,nodes,version,edition,enabled,evolution_decision_id FROM torchling_governance.ai_org_internal_workflows w WHERE team=$1 ORDER BY version",
          id,
        );
      const prior = await history(team);
      const response = await send(space, op);
      expect(await response.json()).toMatchObject({
        archived: true,
        disabledWorkflows: 1,
        closedTaskStates: 1,
        archivedBotIds: [bot, leader].sort(),
        unlinkedBotIds: [linked],
      });
      expect(response.status).toBe(200);
      expect((await send(space, op)).status).toBe(409);
      const rows = await history(team);
      expect(rows[0]).toEqual(prior[0]);
      expect(rows[1]).toMatchObject({
        version: 2,
        edition: 2,
        enabled: false,
        evolution_decision_id: null,
      });
      expect(
        await q(
          "SELECT status,history->-1->>'action' AS action FROM torchling_governance.ai_org_workflow_task_states WHERE team=$1",
          team,
        ),
      ).toEqual([{ status: "completed", action: "org_archived" }]);
      expect(
        await q(
          `SELECT a.archived_by,s."pausedAt" IS NOT NULL AS paused FROM torchling_governance.ai_organizations a JOIN public.spaces s ON s.id=a.space_id WHERE a.id=$1 AND a.archived_at IS NOT NULL`,
          team,
        ),
      ).toEqual([{ archived_by: uid, paused: true }]);
      expect(
        await q(
          `SELECT id FROM public.bots WHERE "spaceId"=$1 AND "archivedAt" IS NOT NULL`,
          space,
        ),
      ).toHaveLength(2);
      expect(
        await q(`SELECT id FROM public.bots WHERE id=$1 AND "archivedAt" IS NULL`, linked),
      ).toHaveLength(1);
      expect(
        await q("SELECT bot FROM torchling_governance.ai_org_members WHERE bot=$1", linked),
      ).toHaveLength(0);
      expect(
        await q(
          `SELECT m.id FROM public.threads t JOIN public.messages m ON m."threadId"=t.id WHERE t.id=$1`,
          leader,
        ),
      ).toHaveLength(1);
      expect(
        await q(
          "SELECT event_id FROM torchling_governance.a_bot_external_outbox x JOIN torchling_governance.ai_organizations a ON a.space_id=x.space_id AND a.xmin=x.xmin WHERE a.id=$1 AND action='stop_and_handover'",
          team,
        ),
      ).toHaveLength(2);
      const s = {
        orgId: org,
        userId: uid,
        spaceId: space,
        botId: leader,
        threadId: leader,
        channel: "native" as const,
      };
      await runAsTenant(s, async () => {
        const db = await app.pool.connect();
        try {
          await db.query("BEGIN");
          await bindScope(db, s);
          await expect(evolutionTeam(db, s, { sessionId: sid })).rejects.toMatchObject({
            code: "ACCESS_REVOKED",
            status: 403,
          });
        } finally {
          await db.query("ROLLBACK");
          db.release();
        }
      });
      const single = await setup();
      const old = await history(single.team);
      expect(old[0].bytes).toContain(single.bot);
      const removed = await send(single.space, {
        action: "removeMember",
        id: single.team,
        bot: single.bot,
        revision: 1,
        memberRevision: 1,
        membershipKind: "native",
        nonce: randomUUID(),
        confirm: true,
      });
      expect(removed.status).toBe(200);
      const next = await history(single.team);
      expect(next[0]).toEqual(old[0]);
      expect(next[1]).toMatchObject({
        version: 2,
        edition: 2,
        enabled: true,
        evolution_decision_id: null,
        nodes: old[0].nodes.map((n: object) => ({ ...n, assigneeBotId: single.leader })),
      });
      expect(
        (
          await q(
            "SELECT has_function_privilege('rakazo_stage_a_evolution','torchling_governance.team_members(text,uuid,text,jsonb)','EXECUTE') AS evo,has_function_privilege('rakazo_app','torchling_governance.team_members(text,uuid,text,jsonb)','EXECUTE') AS app",
          )
        )[0],
      ).toEqual({ evo: true, app: true });
    } finally {
      await admin.end();
      await app.pool.end();
    }
  },
  60000,
);
