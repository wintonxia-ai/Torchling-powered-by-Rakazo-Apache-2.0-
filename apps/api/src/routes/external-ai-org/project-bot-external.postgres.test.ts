import { generateKeyPairSync, randomUUID } from "node:crypto";
import { externalCandidates, externalServiceList } from "@rakazo/contracts/external-ai-org";
import type { PoolClient } from "@rakazo/db";
import { gatewayPool } from "@rakazo/db/external-ai-org";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

// Explicit disposable PG15 only. No fallback to the application's DATABASE_URL.
// Apply governance through 54 and use a dedicated empty cluster with postgres as the test login.
const url = process.env.ITEM1160_TEST_URL;
const cases = [
  "asset.pack.submitted",
  "parttime.lead.submitted",
  "parttime.lead.resubmitted",
  "parking.lease.submitted",
  "microgrid.control.requested",
];
const key = generateKeyPairSync("ed25519")
  .publicKey.export({ type: "spki", format: "pem" })
  .toString();
const setup = `
SET search_path=pg_catalog,torchling_governance,public,pg_temp;
SET app.org_id='company'; SET app.user_id='admin'; SET app.space_id='shared'; SET app.rls_bypass='off';
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES('company','Test','company',now());
INSERT INTO public.spaces(id,"organizationId",name) VALUES('shared','company','Shared');
INSERT INTO company_workspaces(org,shared) VALUES('company','shared');
SELECT bind_company_domain('company');
INSERT INTO public."user"(id,name,email,"updatedAt") SELECT u,u,u||'@example.invalid',now() FROM unnest(ARRAY['admin','keeper','next','outside']) u;
INSERT INTO public.member(id,"organizationId","userId",role,"createdAt")
SELECT 'm-'||id,'company',id,CASE WHEN id='admin' THEN 'owner' ELSE 'member' END,now() FROM public."user";
INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
SELECT gen_random_uuid()::text,'company','shared',id,'member',now() FROM public."user";
SELECT register_company_human('company',id,true) FROM public."user";
INSERT INTO public.session(id,"userId",token,"expiresAt","updatedAt") SELECT 'session-'||id,id,gen_random_uuid()::text,now()+interval '1 day',now() FROM public."user";
INSERT INTO public.organization_model_connections(id,"organizationId","modelId",provider,label,"secretId",ciphertext)
 VALUES('fake','company','test','test','Test','fixture','dummy');
INSERT INTO enterprise_model_map(org,source,model,connection,alias) VALUES('company','test','test','fake','reply_'||repeat('a',64));
INSERT INTO enterprise_model_roles(org,role,position,connection) VALUES('company','main',0,'fake');
INSERT INTO public.spaces(id,"organizationId",name) VALUES ('project','company','Project'),('second','company','Other'),('private','company','Private');
INSERT INTO workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id,decided_by,decided_at)
 SELECT gen_random_uuid(),'company','keeper','project','proposal-'||s,'{"origin":"proposal"}',ARRAY['keeper','next','admin'],'test','approved',s,'admin',now() FROM unnest(ARRAY['project','second']) s;
INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
 SELECT gen_random_uuid()::text,'company',s,u,'member',now() FROM unnest(ARRAY['project','second']) s CROSS JOIN unnest(ARRAY['keeper','next','admin']) u;
INSERT INTO public.bots(id,"spaceId","userId",name,color,"computerId","crossSpaceCommunication","dailyCheckIns","fleetManagement","updatedAt")
 SELECT b,'project','keeper',b,'blue',NULL,false,false,false,now() FROM unnest(ARRAY['first','other','internal']) b;
INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('private-bot','private','admin','Private','blue',now());
INSERT INTO public.threads(id,"spaceId","userId","botId") SELECT 'home-'||b,'project','keeper',b FROM unnest(ARRAY['first','other','internal']) b;
SELECT register_project_public_bot('company','project',b,'keeper',false,'admin') FROM unnest(ARRAY['first','other']) b;
INSERT INTO public.agent_skills(id,"spaceId","userId",name,description,content,source,"allSpaces","organizationId","updatedAt")
 SELECT 'skill-'||b,'project','keeper',b,b,'private skill bytes','user',false,NULL,now() FROM unnest(ARRAY['first','other','common']) b;
INSERT INTO bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,revision)
 SELECT 'company','project','keeper',b,'skill-'||b,encode(sha256(convert_to('private skill bytes','UTF8')),'hex'),'custom','direct','enabled',1 FROM unnest(ARRAY['first','other']) b;
`;
describe.runIf(url)("project Bot external service on PG15", () => {
  let db: PoolClient;
  const pool =
    url && /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/test_1160_[a-z0-9]+$/.test(url)
      ? gatewayPool(url)
      : null;
  const query = (sql: string, args: unknown[] = []) => db.query(sql, args);
  const one = async (sql: string, args: unknown[] = []) => (await query(sql, args)).rows[0];
  async function login(
    role:
      | "tlowner"
      | "rakazo_app"
      | "rakazo_external_public_gateway"
      | "rakazo_ext_callback_worker",
    uid = "admin",
    space = "shared",
  ) {
    await query("RESET SESSION AUTHORIZATION");
    await query(`SET LOCAL SESSION AUTHORIZATION ${role}`);
    await query(
      "SELECT set_config('app.org_id','company',true),set_config('app.space_id',$1,true),set_config('app.user_id',$2,true),set_config('app.rls_bypass','off',true)",
      [space, uid],
    );
  }
  beforeEach(async () => {
    if (!pool) throw Error("Dedicated loopback fixture required");
    db = await pool.connect();
    await query("BEGIN");
    await login("tlowner");
    await query(setup);
    await login("rakazo_app");
  });
  afterEach(async () => {
    if (db) {
      await db.query("ROLLBACK");
      db.release();
    }
  });
  afterAll(async () => {
    await pool?.end();
  });
  async function denied(work: () => Promise<unknown>, code = "42501", detail?: string) {
    await query("SAVEPOINT denied");
    try {
      await expect(work()).rejects.toMatchObject({ code, ...(detail ? { detail } : {}) });
    } finally {
      await query("ROLLBACK TO SAVEPOINT denied; RELEASE SAVEPOINT denied");
    }
  }
  const admin = async (cmd: object) =>
    (await one("SELECT external_admin('company','session-admin',$1::jsonb) AS result", [cmd]))
      .result;
  const authorize = (botId = "first", authorized = true, expectedVersion = 1) =>
    admin({ action: "authorizeProjectBot", botId, authorized, expectedVersion });
  const policy = (botId = "first") =>
    admin({
      action: "policy",
      botId,
      policy: {
        strictTaskMode: true,
        allowedTools: [],
        boundSkillIds: [`skill-${botId}`],
        explorationCap: 1,
        cautionFloor: 5,
        verificationFloor: 5,
        outOfScopeReply: "Unsupported",
      },
    });
  const create = (botId = "first", clientId = "client", route = botId) =>
    admin({
      action: "create",
      requestId: randomUUID(),
      name: "Test",
      charter: "QA",
      nodes: [{ nodeId: "entry", nodeName: "Intake", botName: botId, botId }],
      client: {
        clientId,
        keyId: `${clientId}-key`,
        publicKey: key,
        canaryPercent: 0,
        dailyBudgetMicros: 10,
        monthlyBudgetMicros: 100,
        perUserRpm: 3,
        concurrency: 1,
        allowedToolHosts: [],
        allowedMediaHosts: [],
        tools: [],
        callbackBase: "https://example.invalid/callback",
        retentionDays: 30,
        offlineNotice: "",
        reviewRoutes: Object.fromEntries(cases.map((event) => [event, route])),
      },
    });
  const publish = (clientId = "client") =>
    admin({ action: "publish", clientId, expectedVersion: 1, canaryPercent: 100 });
  async function live(botId = "first", clientId = "client") {
    await authorize(botId);
    await policy(botId);
    await create(botId, clientId);
    expect(await publish(clientId)).toMatchObject({ status: "published", version: 2 });
  }
  async function gateway(clientId = "client") {
    await login("rakazo_external_public_gateway", "", "");
    await query(
      "SELECT set_config('app.ext_client_id',$1,true),set_config('app.ext_tenant_id','tenant',true),set_config('app.ext_user_id','subject',true)",
      [clientId],
    );
  }
  async function review(event: string, role = "station_ops_admin", aclEpoch = 2) {
    await gateway();
    const receipt = await one(
      `INSERT INTO a_external_inbound_events(org_id,client_id,event_id,jti,event_type,ext_tenant_id,ext_user_id,resource_id,resource_version,target_bot_id,payload_jsonb,status)
 VALUES('company','client',gen_random_uuid(),gen_random_uuid(),$1,'tenant','subject','res','v1','first',$2,'queued') RETURNING dispatch_run_id`,
      [event, { payload: { role, aclEpoch } }],
    );
    await login("rakazo_app");
    const id = receipt.dispatch_run_id;
    expect((await one("SELECT external_next_review('company') AS id")).id).toBe(id);
    expect(
      (await one("SELECT external_review('company',$1,NULL) AS work", [id])).work,
    ).toMatchObject({ botId: "first", boundSkillIds: ["skill-first"] });
    expect(
      (await one("SELECT external_review('company',$1,$2::jsonb) AS work", [id, { summary: "ok" }]))
        .work.botId,
    ).toBe("first");
    return id;
  }
  const decision = async (id: string) =>
    (await one("SELECT external_decision_source($1) AS source", [id])).source;

  it("G-02.1 denies unauthorized policies and creation and keeps private candidates out", async () => {
    await denied(() => policy());
    await denied(() => create());
    await denied(() => policy("private-bot"));
    const { bots } = externalCandidates.parse(await admin({ action: "candidates" }));
    expect(bots.map((b) => b.botId)).toEqual(["first", "other"]);
    expect(bots[0]).toMatchObject({
      externalPublishAuthorized: false,
      botScope: "project_public",
      boundSkills: ["skill-first"],
    });
    await login("rakazo_app", "next", "project");
    await denied(() =>
      query("SELECT external_admin('company','session-next','{\"action\":\"candidates\"}')"),
    );
  });
  it("G-02.2 freezes two policies on one project without a ledger and projects only summary fields", async () => {
    await live();
    await live("other", "second");
    const data = await admin({ action: "list" });
    expect(externalServiceList.parse(data).services.map((s) => s.botScopes)).toEqual([
      ["project_public"],
      ["project_public"],
    ]);
    expect(JSON.stringify(data)).not.toMatch(
      /PUBLIC KEY|private skill bytes|skill_bundle|ed25519|callback/i,
    );
    await login("tlowner");
    expect(
      (
        await query(
          "SELECT FROM a_org_linked_public_bots WHERE source_file_space_id IS NULL AND status='active'",
        )
      ).rowCount,
    ).toBe(2);
    await denied(() =>
      query("UPDATE a_org_linked_public_bots SET source_file_space_id=gen_random_uuid()"),
    );
  });
  it("G-02.3 enforces gateway scope in both directions and denies internal tables and helper functions", async () => {
    await live();
    await live("other", "second");
    for (const [client, bot] of [
      ["client", "first"],
      ["second", "other"],
    ]) {
      await gateway(client);
      expect((await query("SELECT bot_id FROM a_public_bot_task_policy")).rows).toEqual([
        { bot_id: bot },
      ]);
      expect((await query("SELECT client_id FROM a_external_service_clients")).rows).toEqual([
        { client_id: client },
      ]);
      for (const table of [
        "public.bots",
        "public.spaces",
        "public.threads",
        "space_entries",
        "public.secrets",
        "a_project_public_bots",
        "a_project_public_bot_events",
      ])
        await denied(() => query(`SELECT * FROM ${table}`));
      await denied(() => query("SELECT enterprise_owned_bot_ids('keeper')"));
      await denied(() => query("SELECT external_service_bot_active('company','first',NULL)"));
    }
    await login("rakazo_ext_callback_worker");
    await denied(() => query("SELECT * FROM a_project_public_bots"));
    await login("rakazo_app", "keeper", "project");
    await denied(() => query("SELECT * FROM a_project_public_bots"));
    expect((await one("SELECT enterprise_owned_bot_ids('keeper') AS ids")).ids.sort()).toEqual([
      "first",
      "other",
    ]);
  });
  it.each(cases)(
    "G-02.4 routes and consumes %s with the gateway and worker roles",
    async (event) => {
      await live();
      const id = await review(event);
      await login("rakazo_app", "next", "project");
      expect(await decision(id)).toMatchObject({
        clientId: "client",
        botId: "first",
        summary: "ok",
      });
    },
  );
  it("G-02.5 fences decisions to the active same-project audience and preserves all writeback gates", async () => {
    await live();
    const event = "microgrid.control.requested";
    const id = await review(event),
      wrong = await review(event, "enterprise_admin"),
      stale = await review(event, "station_ops_admin", 1);
    await login("tlowner");
    await query(
      "INSERT INTO a_external_acl_watermarks(org_id,client_id,ext_tenant_id,ext_user_id,min_acl_epoch) VALUES('company','client','tenant','subject',2)",
    );
    await login("rakazo_app", "outside", "project");
    expect(await decision(id)).toBeNull();
    await login("rakazo_app", "next", "second");
    expect(await decision(id)).toBeNull();
    await login("rakazo_app", "next", "project");
    expect(await decision(id)).toMatchObject({ kind: "microgrid_control" });
    expect(await decision(wrong)).toBeNull();
    expect(await decision(stale)).toBeNull();
    for (const column of ["payload_jsonb", "review_jsonb"]) {
      await login("tlowner");
      await query(
        `UPDATE a_external_inbound_events SET ${column}=${column}||'{"nested":{"disclaimerPreChecked":false}}'::jsonb WHERE dispatch_run_id=$1`,
        [id],
      );
      await login("rakazo_app", "next", "project");
      expect(await decision(id)).toBeNull();
      await login("tlowner");
      await query(
        `UPDATE a_external_inbound_events SET ${column}=${column}-'nested' WHERE dispatch_run_id=$1`,
        [id],
      );
    }
  });
  it("G-02.6 blocks retirement, deletion, revocation, project archival, pause and deletion while published", async () => {
    await live();
    await denied(() => authorize("first", false, 2), "23514", "EXTERNAL_DUTY_ACTIVE");
    await login("tlowner", "keeper", "project");
    for (const sql of [
      "UPDATE a_project_public_bots SET status='suspended' WHERE bot_id='first'",
      "DELETE FROM a_project_public_bots WHERE bot_id='first'",
      "INSERT INTO project_lifecycle(org,space_id,request,state,archived_at,actor,reason) SELECT org,result_id,id,'archived',now(),'keeper','test' FROM workspace_requests WHERE result_id='project'",
      "UPDATE public.spaces SET \"pausedAt\"=now() WHERE id='project'",
      "UPDATE public.spaces SET \"deletingAt\"=now() WHERE id='project'",
    ])
      await denied(() => query(sql), "23514", "EXTERNAL_DUTY_ACTIVE");
  });
  it.each([
    ["archive without app.org_id", `UPDATE public.bots SET "archivedAt"=now() WHERE id='first'`],
    [
      "disable private_ai without app.org_id",
      "UPDATE principals SET status='suspended' WHERE kind='private_ai' AND bot_id='first'",
    ],
  ])("PM guard blocks %s and restores previous tenant", async (_label, sql) => {
    await live();
    await login("tlowner");
    await query("RESET app.org_id");
    expect((await one("SELECT nullif(current_setting('app.org_id',true),'') AS o")).o).toBeNull();
    await denied(() => query(sql), "23514", "EXTERNAL_DUTY_ACTIVE");
    await query("SET LOCAL app.org_id='unrelated'");
    await denied(() => query(sql), "23514", "EXTERNAL_DUTY_ACTIVE");
    await query("UPDATE principals SET status='suspended' WHERE bot_id='other'");
    expect((await one("SELECT current_setting('app.org_id') AS o")).o).toBe("unrelated");
  });
  it("G-02.7 hands over a departed custodian without taking shared skills or interrupting reviews", async () => {
    await live();
    await login("tlowner");
    await query(`INSERT INTO bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,revision)
 SELECT 'company','project','keeper',b,'skill-common','test','custom','direct','enabled',2 FROM unnest(ARRAY['first','other']) b;
 UPDATE public."user" SET "deactivatedAt"=now() WHERE id='keeper'`);
    await login("rakazo_app");
    const transfer = (custodianUserId: string, expectedVersion = 2) =>
      admin({ action: "reassignCustodian", botId: "first", expectedVersion, custodianUserId });
    await denied(() => transfer("outside"));
    await denied(() => transfer("keeper"));
    await denied(() => transfer("next", 1), "40001");
    expect(await transfer("next")).toEqual({ version: 3 });
    expect(await admin({ action: "audit", clientId: "client" })).toMatchObject({
      status: "published",
      version: 2,
    });
    await review("parking.lease.submitted");
    await login("tlowner");
    expect(
      await one(`SELECT b."userId" AS bot,t."userId" AS home,s."userId" AS skill,sk.user_id AS binding,pb.custodian_user_id AS custodian,h.platform_account_id AS human
 FROM public.bots b JOIN public.threads t ON t."botId"=b.id JOIN bot_skill_bindings sk ON sk.bot_id=b.id
 JOIN public.agent_skills s ON s.id=sk.skill JOIN a_project_public_bots pb ON pb.bot_id=b.id
 JOIN principals p ON p.bot_id=b.id JOIN principals h ON h.principal_id=p.owner_id
 WHERE sk.skill='skill-first'`),
    ).toEqual({
      bot: "next",
      home: "next",
      skill: "next",
      binding: "next",
      custodian: "next",
      human: "next",
    });
    expect(
      (await one(`SELECT "userId" FROM public.agent_skills WHERE id='skill-common'`)).userId,
    ).toBe("keeper");
    expect(
      (
        await query(
          "SELECT action FROM a_project_public_bot_events WHERE bot_id='first' ORDER BY version",
        )
      ).rows.map((r) => r.action),
    ).toEqual(["register", "authorizeProjectBot", "reassignCustodian"]);
  });
  it("G-02.8 keeps project Bots out of enterprise ledger and rejects cross-tenant helpers", async () => {
    await live();
    await login("tlowner");
    expect((await one("SELECT ledger_active('company','first','admin') AS active")).active).toBe(
      false,
    );
    await denied(() => query("SELECT * FROM external_service_bot_active('wrong','first',NULL)"));
    await denied(() => query("SELECT * FROM external_service_bot_active(NULL,'first',NULL)"));
  });
  it("rejects off-graph reviewers and mismatched scope, then updates routes atomically on replacement", async () => {
    await authorize();
    await policy();
    await denied(() => create("first", "client", "other"), "23514", "BOT_POLICY_REQUIRED");
    await create();
    await login("tlowner");
    await query("UPDATE a_public_bot_task_policy SET bot_scope='enterprise_public'");
    await login("rakazo_app");
    await denied(() => publish(), "23514", "BOT_POLICY_REQUIRED");
    await policy();
    await publish();
    await authorize("other");
    await policy("other");
    expect(
      await admin({
        action: "replace",
        clientId: "client",
        botId: "first",
        replacementId: "other",
        replacementName: "Other",
        expectedVersion: 2,
      }),
    ).toMatchObject({ status: "published" });
    expect(await authorize("first", false, 2)).toMatchObject({ version: 3 });
    await login("tlowner");
    expect(
      (
        await one(
          "SELECT review_routes->>'asset.pack.submitted' AS bot FROM a_external_service_clients",
        )
      ).bot,
    ).toBe("other");
  });
  it("retains company ledger and resource disk while excluding enterprise-owned computers across Spaces", async () => {
    await login("tlowner");
    await query(`INSERT INTO public.spaces(id,"organizationId",name) VALUES('resource','company','Enterprise Bot');
INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('company-bot','resource','keeper','Enterprise','blue',now());
INSERT INTO public_bot_resource_spaces(org,space,bot) VALUES('company','resource','company-bot');
INSERT INTO workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id,decided_by,decided_at)
 VALUES(gen_random_uuid(),'company','keeper','bot','public','{}',ARRAY['admin'],'fixture','approved','company-bot','admin',now());
INSERT INTO representative_posts(bot,request) SELECT result_id,id FROM workspace_requests WHERE result_id='company-bot';
SELECT register_public_post(request) FROM representative_posts WHERE bot='company-bot';
INSERT INTO file_spaces(org,native,kind,name) VALUES('company','resource','public-bot','Enterprise');
INSERT INTO a_public_bot_ledger_policies(org_id,bot_id,resource_file_space_id,approved_by)
 SELECT org,'company-bot',id,'admin' FROM file_spaces WHERE native='resource';
INSERT INTO public.agent_skills(id,"spaceId","userId",name,description,content,"updatedAt")
 VALUES('skill-company-bot','resource','keeper','test','test','enterprise skill',now());
INSERT INTO bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,revision)
 VALUES('company','resource','keeper','company-bot','skill-company-bot',encode(sha256(convert_to('enterprise skill','UTF8')),'hex'),'custom','direct','enabled',1);`);
    expect((await one("SELECT ledger_active('company','company-bot','admin') AS ok")).ok).toBe(
      true,
    );
    await login("rakazo_app", "keeper", "project");
    await query("RESET app.org_id");
    expect((await one("SELECT enterprise_owned_bot_ids('keeper') AS ids")).ids.sort()).toEqual([
      "company-bot",
      "first",
      "other",
    ]);
    await login("rakazo_app");
    const { bots } = externalCandidates.parse(await admin({ action: "candidates" }));
    expect(bots.find((b) => b.botId === "company-bot")).toMatchObject({
      botScope: "enterprise_public",
      hasLedger: true,
    });
    await policy("company-bot");
    await create("company-bot");
    await publish();
    await login("tlowner");
    expect(
      (
        await query(
          `SELECT FROM a_org_linked_public_bots l JOIN a_public_bot_ledger_policies p ON p.resource_file_space_id=l.source_file_space_id WHERE l.public_bot_id='company-bot'`,
        )
      ).rowCount,
    ).toBe(1);
    await denied(
      () => query("UPDATE principals SET status='suspended' WHERE bot_id='company-bot'"),
      "23514",
      "EXTERNAL_DUTY_ACTIVE",
    );
  });
  it("limits dedicated skill edits to the project custodian and administrators and binds as custodian", async () => {
    const command = async (uid: string, cmd: object) =>
      (
        await one("SELECT bot_skill_command($1,'first',$2::jsonb) AS result", [
          `session-${uid}`,
          cmd,
        ])
      ).result;
    await login("rakazo_app", "next", "project");
    expect(await command("next", { action: "list" })).toBeNull();
    await login("rakazo_app", "admin", "project");
    const listing = await command("admin", { action: "list" });
    const skill = listing.catalog.find((s: { skill: string }) => s.skill === "skill-common");
    expect(skill.sourceKind).toBe("custom");
    expect(await command("admin", { ...skill, action: "mount", expectedRevision: 1 })).toEqual({
      revision: 2,
      state: "enabled",
    });
    await login("tlowner");
    expect(
      (
        await one(
          "SELECT user_id FROM bot_skill_bindings WHERE bot_id='first' AND skill='skill-common'",
        )
      ).user_id,
    ).toBe("keeper");
    expect(
      (
        await one(
          "SELECT actor_id FROM bot_skill_events WHERE bot_id='first' AND skill='skill-common'",
        )
      ).actor_id,
    ).toBe("admin");
    await login("rakazo_app", "keeper", "project");
    expect(
      await command("keeper", { ...skill, action: "pause", expectedRevision: 2 }),
    ).toMatchObject({ state: "paused" });
    expect(
      await command("keeper", { ...skill, action: "unbind", expectedRevision: 3 }),
    ).toMatchObject({ state: "unbound" });
  });
  it("allows archival only after offline and excludes archived projects from a different admin Space", async () => {
    await live();
    await admin({ action: "offline", clientId: "client", expectedVersion: 2 });
    await login("tlowner", "keeper", "project");
    await query(
      "INSERT INTO project_lifecycle(org,space_id,request,state,archived_at,actor,reason) SELECT org,result_id,id,'archived',now(),'keeper','test' FROM workspace_requests WHERE result_id='project'",
    );
    await login("rakazo_app");
    expect(await admin({ action: "candidates" })).toEqual({ bots: [] });
    await denied(() =>
      admin({ action: "publish", clientId: "client", expectedVersion: 3, canaryPercent: 100 }),
    );
  });
  it("rejects stale skill digests and does not authorize an unregistered private AI organization", async () => {
    await login("tlowner");
    await query(`UPDATE public.agent_skills SET content='tampered' WHERE id='skill-first';
 INSERT INTO ai_organizations(org,owner_id,space_id,leader,kind,name,charter,request_id)
 VALUES('company','admin','private','private-bot','custom','Private','QA',gen_random_uuid())`);
    await login("rakazo_app");
    await authorize();
    await denied(() => policy(), "23514", "BOT_POLICY_REQUIRED");
    await denied(() => authorize("private-bot"));
    const { bots } = externalCandidates.parse(await admin({ action: "candidates" }));
    expect(bots.map((b) => b.botId)).toEqual(["first", "other"]);
    expect(bots[0]?.boundSkills).toEqual([]);
  });
});
