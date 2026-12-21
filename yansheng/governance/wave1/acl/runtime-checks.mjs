import assert from "node:assert/strict";
import { seedTorchlingRouter } from "../../../router/install.mjs";
import { production } from "./dispatch-checks.mjs";
import { drafts } from "./draft-checks.mjs";
import { check, session, withRuntime } from "./local.mjs";
import { models } from "./model-checks.mjs";
import { publishing } from "./publishing-checks.mjs";
import {
  accountUsage,
  createDb,
  queueSkillPractice,
  registerBotSkill,
  routePlanStore,
  routerSettings,
  routerVersion,
  runAsSystem,
  runAsTenant,
} from "./runtime.test-support.mjs";
import { workflow } from "./workflow-checks.mjs";

export async function denied(fn, code = "42501") {
  try {
    await fn();
  } catch (e) {
    if (
      e.code === code ||
      e.meta?.code === code ||
      e.meta?.driverAdapterError?.cause?.originalCode === code
    )
      return;
    throw e;
  }
  check(false, "expected denial " + code);
}

const proposal = {
  schema: 1,
  status: "ready",
  mode: "DIRECT",
  skillAction: "create",
  intent: "fixture",
  confidence: 1,
  role: null,
  skills: [],
  capabilities: ["skill_read", "skill_create"],
  reason: "test",
  question: "",
  roleName: null,
  fallback: false,
};
async function native({ prisma, pool }, digest) {
  const {
    rows: [a],
  } = await pool.query(`SELECT h.org,h.uid AS "userId",h.space AS "spaceId",h.main_bot AS "botId"
  FROM torchling_governance.private_skill_workspaces h
  JOIN public.bots b ON b.id=h.main_bot AND b."userId"=h.uid AND b."spaceId"=h.space
  JOIN public.member m ON m."userId"=h.uid AND m."organizationId"=h.org
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  WHERE h.org='tl3-local' AND m.role IN ('admin','owner') AND b."archivedAt" IS NULL ORDER BY h.main_bot LIMIT 1`);
  check(a, "private fixture");
  a.botId = "acl-bot";
  await pool.query(
    `INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('acl-bot',$1,$2,'acl-test','blue',now())`,
    [a.spaceId, a.userId],
  );
  const scope = { ...a, messageRef: "acl-msg", taskId: "acl-task" };
  const req = { botId: a.botId, runId: "acl-run", threadId: "acl-thread" };
  const lease = { runId: req.runId, owner: "acl-fixture", fence: 5 };
  const args = [a.spaceId, a.userId, a.botId];
  await pool.query(
    `INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES ('acl-thread',$1,$2,$3)`,
    args,
  );
  await pool.query(
    `INSERT INTO public.tasks(id,"spaceId","userId","botId","threadId",prompt,status,"updatedAt")
   VALUES ('acl-task',$1,$2,$3,'acl-thread','fixture','running',now())`,
    args,
  );
  await pool.query(
    `INSERT INTO public.messages(id,"threadId",seq,role,blocks,"authorUserId")
   VALUES ('acl-msg','acl-thread',1,'user','[]',$1),('acl-next','acl-thread',3,'user','[]',$1)`,
    [a.userId],
  );
  await pool.query(
    `INSERT INTO public.runs(id,"spaceId","userId","botId","threadId","taskId",status,trigger,"updatedAt",
   "sourceMessageId","leaseOwner","leaseFence","leaseExpiresAt")
   VALUES ('acl-run',$1,$2,$3,'acl-thread','acl-task','running','user',now(),'acl-msg','acl-fixture',5,now()+interval '1 minute'),
   ('acl-run-2',$1,$2,$3,'acl-thread','acl-task','running','user',now(),'acl-next','acl-fixture',6,now()+interval '1 minute')`,
    args,
  );
  await pool.query(`INSERT INTO public.attempts(id,"runId",fence,status)
   VALUES ('acl-try','acl-run',5,'running'),('acl-try-2','acl-run-2',6,'running')`);
  const plans = routePlanStore(prisma, a.org, scope, req, lease);
  check((await plans.read()) === null, "empty route");
  const save = (p) => plans.save(p, "0.1", digest, 0, "fixture", "fixture");
  await denied(() => save({ ...proposal, personalSkillId: "foreign" }));
  check((await save(proposal)).intent === "fixture", "save");
  check((await save({ ...proposal, intent: "edited" })).intent === "fixture", "replay");
  for (const [org, changed, request, claim] of [
    ["other", scope, req, lease],
    [a.org, { ...scope, userId: "other" }, req, lease],
    [a.org, { ...scope, spaceId: "other" }, req, lease],
    [a.org, { ...scope, taskId: "other" }, req, lease],
    [a.org, { ...scope, messageRef: "acl-next" }, req, lease],
    [a.org, scope, { ...req, threadId: "other" }, lease],
    [a.org, scope, req, { ...lease, owner: "other" }],
    [a.org, scope, req, { ...lease, fence: 6 }],
    [a.org, scope, { ...req, runId: "acl-run-2" }, { ...lease, runId: "acl-run-2", fence: 6 }],
  ])
    await denied(() => routePlanStore(prisma, org, changed, request, claim).read());
  check(
    (await runAsTenant(scope, () => plans.read())).intent === "fixture",
    "native tenant dispatch",
  );
  await assert.rejects(
    () => runAsTenant({ ...scope, userId: "other" }, () => plans.read()),
    /无法核验路由执行上下文/,
  );
  await denied(() =>
    runAsTenant(scope, () =>
      pool.query("SELECT torchling_governance.pi_route_plan('{}','read','{}')"),
    ),
  );
  const usage = await prisma.usageRecord.create({
    data: {
      spaceId: a.spaceId,
      userId: a.userId,
      botId: a.botId,
      runId: req.runId,
      provider: "fixture",
      model: "fixture",
    },
    select: { id: true },
  });
  check(
    (
      await pool.query(
        "SELECT FROM torchling_governance.usage_record_org WHERE usage_id=$1 AND org=$2",
        [usage.id, a.org],
      )
    ).rowCount === 1,
    "usage attribution",
  );
  // Keep source rows and non-fixture model names inside the database.
  const probe = {
    query: (sql, args) => pool.query(`SELECT calls FROM (${sql}) AS t WHERE model='fixture'`, args),
  };
  await runAsTenant(scope, async () => {
    check((await accountUsage(probe, a.org, a.userId)).rows[0]?.calls === 1, "own usage");
    check(!(await accountUsage(probe, "acl-other-org", a.userId)).rows.length, "foreign usage org");
    check(!(await accountUsage(probe, a.org, "acl-other-user")).rows.length, "foreign usage user");
  });
  console.log("accountUsage attribution, own fixture, other org and other user filters OK");
  await denied(() => plans.remember("unknown", "create"));
  await prisma.agentSkill.create({
    data: {
      id: "acl-skill",
      spaceId: a.spaceId,
      userId: a.userId,
      name: "acl-fixture",
      description: "test",
      content: "test",
    },
  });
  check(
    (await registerBotSkill(prisma, a.org, { ...scope, id: req.runId }, "acl-skill")) === 1,
    "register skill",
  );
  await plans.remember("acl-skill", "create");
  check((await plans.read()).personalSkillId === "acl-skill", "remember skill");
  await pool.query(
    `INSERT INTO public.messages(id,"threadId",seq,role,blocks,"botId","runId")
  VALUES ('acl-reply','acl-thread',2,'bot','[]',$1,'acl-run')`,
    [a.botId],
  );
  const next = routePlanStore(
    prisma,
    a.org,
    { ...scope, messageRef: "acl-next" },
    { ...req, runId: "acl-run-2" },
    { ...lease, runId: "acl-run-2", fence: 6 },
  );
  check((await next.recent())?.id === "acl-skill", "immediate skill");
  await queueSkillPractice(
    prisma,
    a.org,
    scope,
    "acl-skill",
    { input: "sample", expected: "fixture" },
    "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
  );
  check(
    (
      await pool.query(`UPDATE torchling_governance.skill_case_runs SET state='running',updated_at=now()
  WHERE native_skill='acl-skill' AND state='queued' RETURNING id`)
    ).rowCount === 1,
    "skill case",
  );
  await prisma.run.update({
    where: { id: "acl-run" },
    data: { leaseExpiresAt: new Date(Date.now() - 5000) },
  });
  await denied(() => plans.read());
  await prisma.agentSkill.update({ where: { id: "acl-skill" }, data: { allSpaces: true } });
  check((await next.recent()) === null, "revoked private skill");
  console.log("native route, binding denials, replay and private skill OK");
  return a;
}

async function lockedTurn({ prisma, pool }, digest) {
  const first = await pool.connect();
  const second = await pool.connect();
  const lock = async (c, offset) => {
    await c.query("BEGIN");
    const {
      rows: [r],
    } = await c.query(
      `SELECT t.seq::text AS "messageRef",t.conversation::text AS "publicConversation",
     d.org,d.member_id AS "userId",d.bot AS "botId",p.space AS "spaceId",pg_current_xact_id()::text AS "dmClaimXid"
    FROM torchling_governance.bot_dm_turn t JOIN torchling_governance.bot_dm d ON t.conversation=d.id
    JOIN torchling_governance.public_bot_catalog p ON p.org=d.org AND p.bot=d.bot
    WHERE t.state='pending' AND NOT EXISTS (SELECT FROM torchling_governance.bot_dm_turn earlier
      WHERE earlier.conversation=t.conversation AND earlier.seq<t.seq AND earlier.state='pending')
    ORDER BY t.seq OFFSET $1 LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,
      [offset],
    );
    check(r, "dm eligible");
    return { ...r, taskId: r.publicConversation + ":" + r.messageRef };
  };
  try {
    const a = await lock(first, 0);
    const b = await lock(second, 0);
    const request = { botId: a.botId, runId: a.taskId, threadId: a.publicConversation };
    const store = (row) => routePlanStore(prisma, a.org, row, request, undefined);
    const plans = store(a);
    const start = Date.now();
    check((await plans.read()) === null, "empty dm plan");
    check(
      (
        await plans.save(
          { ...proposal, skillAction: undefined },
          "0.1",
          digest,
          0,
          "fixture",
          "fixture",
        )
      ).mode === "DIRECT",
      "held turn",
    );
    await denied(() => store({ ...a, dmClaimXid: b.dmClaimXid }).read());
    for (const dmClaimXid of [
      (BigInt(a.dmClaimXid) + 4294967296n).toString(),
      "99999999999999999999",
    ]) {
      await denied(() => store({ ...a, dmClaimXid }).read());
    }
    await denied(() => store({ ...a, userId: "other" }).read());
    await denied(() =>
      routePlanStore(
        prisma,
        a.org,
        { ...a, botId: "other" },
        { ...request, botId: "other" },
        undefined,
      ).read(),
    );
    await denied(() => plans.remember("acl-skill", "create"));
    await denied(() =>
      pool.query(`SELECT torchling_governance.pi_route_plan($1::jsonb,'read','{}')`, [
        JSON.stringify({ ...a, ...request, dmClaimXid: undefined }),
      ]),
    );
    await first.query("ROLLBACK");
    await denied(() => plans.read());
    console.log(
      "DM exact lock, other active claim, wrong epoch, overflow, missing and released claim OK",
      Date.now() - start,
      "ms",
    );
  } finally {
    await first.query("ROLLBACK");
    await second.query("ROLLBACK");
    first.release();
    second.release();
  }
}

export async function runtime(db) {
  let digest;
  await session(db, false, async (c) => {
    digest = (await seedTorchlingRouter(c)).routerDigest;
  });
  await withRuntime(db, createDb, async (env) => {
    const { pool, prisma } = env;
    const req = { botId: "fixture", runId: "fixture", threadId: "fixture" };
    const scope = {
      botId: "fixture",
      spaceId: "fixture",
      userId: "fixture",
      taskId: "fixture",
      messageRef: "fixture",
    };
    assert.throws(
      () => routePlanStore(prisma, "tl3-local", scope, req, undefined),
      /无法核验路由执行身份/,
    );
    const noContext = routePlanStore(prisma, "tl3-local", scope, req, {
      runId: req.runId,
      owner: "fixture",
      fence: 1,
    });
    await assert.rejects(() => noContext.read(), /无法核验路由执行上下文/);
    for (const table of [
      "project_sources",
      "principals",
      "rakazo_organization_binding",
      "dm_review_scope",
      "router_plans",
    ])
      await denied(() => pool.query(`SELECT * FROM torchling_governance.${table} LIMIT 0`));
    await denied(() => pool.query("SELECT plan FROM torchling_governance.router_plans"));
    await denied(() => pool.query("SELECT torchling_governance.pi_route_plan('{}','read','{}')"));
    await denied(() => pool.query("SELECT torchling_governance.check_workspace_reader()"));
    await runAsSystem("Wave 1 isolated database tests", async () => {
      check(
        (await pool.query("select public.app_rls_bypass() as ok")).rows[0].ok,
        "keyed system context",
      );
      check((await routerSettings(prisma, "tl3-local")).version === "0.1", "default router");
      check((await routerVersion(prisma, "tl3-local", "0.1")).digest === digest, "version read");
      for (const table of [
        "available_router_models",
        "current_private_coordinators",
        "workflow_releases",
        "workflow_draft_revisions",
        "ai_organizations",
        "task_role_bindings",
        "workflow_instances",
        "workflow_node_runs",
        "workflow_routine_links",
      ])
        await pool.query(`SELECT 1 FROM torchling_governance.${table} WHERE false FOR SHARE`);
      await lockedTurn(env, digest);
      const actor = await native(env, digest);
      await drafts(db, pool);
      await production(db, env, actor);
      await publishing(pool, actor);
      await models(env, actor);
      check(
        (
          await pool.query(
            "SELECT id FROM torchling_governance.available_router_models WHERE id='acl-org-model' FOR SHARE",
          )
        ).rowCount === 1,
        "model lock",
      );
      await denied(() =>
        pool.query(
          "UPDATE torchling_governance.available_router_models SET id='acl-other-id' WHERE id='acl-org-model'",
        ),
      );
      for (const [table, column] of [
        ["workflow_releases", "published_at"],
        ["workflow_draft_revisions", "updated_at"],
        ["workflow_routine_links", "enabled_since"],
      ])
        await denied(() =>
          pool.query(`UPDATE torchling_governance.${table} SET ${column}=now() WHERE false`),
        );
      console.log("model and workflow lock-only UPDATE denied");
      await workflow(env, actor);
    });
  });
}
