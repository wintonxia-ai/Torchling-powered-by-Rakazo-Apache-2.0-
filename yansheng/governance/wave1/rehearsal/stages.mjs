import { randomBytes, randomUUID } from "node:crypto";
import { check, org } from "./clone.mjs";
import { members } from "./members.mjs";
import { answers, models, skill } from "./model.mjs";
import { ref, sha } from "./prepare.mjs";
import { r13 } from "./r13.mjs";
import { until } from "./services.mjs";

const path = "/api/v1/torchling/";
const makeKey = () => randomBytes(20).toString("hex");
async function consent(ctx, botId) {
  const { rpc, one, uid, space } = ctx;
  const status = await rpc("aiConsent.status", { uses: ["model"], botId });
  const keys = status.recipients.filter((x) => !x.allowed && x.use === "model").map((x) => x.key);
  if (keys.length)
    await rpc("aiConsent.allow", { version: status.version, scope: status.scope, keys });
  const after = await rpc("aiConsent.status", { uses: ["model"], botId });
  const { n } = await one(
    'select count(*)::int n from public.ai_data_consents where "spaceId"=$1 and "userId"=$2 and version=$3',
    [space, uid, status.version],
  );
  check(
    n > 0 && after.recipients.length && after.recipients.every((x) => x.allowed),
    "consent persistence",
  );
  return n;
}
async function configure(ctx, stage) {
  const { rpc, http, one, uid, baseUrl, leader } = ctx;
  const provider = "openai-compatible";
  const input = (modelId, apiProtocol) => ({
    modelId,
    apiProtocol,
    baseUrl,
    apiKey: makeKey(),
    provider,
    label: modelId,
  });
  await rpc("models.organizationConnections.create", input(models.router, "responses"), {
    status: 403,
  });
  const routerCredential = await rpc("models.connect", {
    ...input(models.router, "responses"),
    credentialId: null,
    scope: "account",
    makeDefault: false,
  });
  const choices = [];
  for (const [model, protocol] of [
    [models.main, "chat-completions"],
    [models.backup, "responses"],
  ]) {
    const row = await rpc("models.connect", {
      ...input(model, protocol),
      credentialId: null,
      scope: "account",
      makeDefault: false,
    });
    check(row.id && row.modelId === model, "account connection");
    choices.push({ credentialId: row.id, modelId: model, provider });
  }
  const selected = await rpc("models.setRole", {
    role: "main",
    scope: "account",
    expectedUserId: uid,
    primary: choices[0],
    backups: choices.slice(1),
  });
  check(
    selected.primary?.credentialId === choices[0].credentialId &&
      selected.backups[0]?.credentialId === choices[1].credentialId,
    "primary backup response",
  );
  const saved = (
    await ctx.db.query(
      `select r."credentialId",r."modelId",r.position,p.id from public.user_model_role_choices r join torchling_governance.platform_reply_models p on p.position=r.position and p.provider=r.provider and p."modelId"=r."modelId" where r."userId"=$1 and r.role='main' and p."organizationId"=$2 order by r.position`,
      [uid, org],
    )
  ).rows;
  stage.metadata = await one(
    `select left(v.id,6)='reply_' prefix,s.kind='model' as kind,s."spaceId" is null as unscoped, s."organizationId" is null as personal
 from torchling_governance.platform_reply_models v join public.user_model_credentials c on c.id=$1 join public.secrets s on s.id=c."secretId" where v.position=0`,
    [choices[0].credentialId],
  );
  stage.models = saved.map((r) => ({
    position: r.position,
    id: ref(r.credentialId),
    reply: ref(r.id),
  }));
  check(
    saved.length === 2 &&
      saved.every((r, i) => r.credentialId === choices[i].credentialId && r.position === i),
    "reply source persistence",
  );
  const { triggers } = await one(
    `select count(*)::int triggers from pg_trigger where tgrelid='torchling_governance.router_settings'::regclass and not tgisinternal`,
  );
  stage.customTriggers = triggers;
  check(!triggers, "unreviewed router trigger");
  const settings = await http(path + "router");
  const link = settings.candidates.find((m) => m.modelId === models.router);
  check(link, "router model");
  const enabled = await http(path + "router", {
    action: "activate",
    version: "0.1",
    base: link.id,
    enableBase: true,
    revision: settings.config.revision,
  });
  const orgRow = await one(
    `select "torchlingCredentialId"=$4 and ciphertext='' and "torchlingMemberId" is not null as linked from public.organization_model_connections where id=$1 and "organizationId"=$2 and "modelId"=$3`,
    [link.id, org, models.router, routerCredential.id],
  );
  check(orgRow?.linked, "enterprise model persistence");
  stage.enterprise = ref(link.id);
  const row = await one(
    "select base_connection,revision from torchling_governance.router_settings where org=$1",
    [org],
  );
  check(
    row.base_connection === link.id && row.revision === enabled.config.revision,
    "activate router",
  );
  const activate = (base, revision, opts) =>
    http(path + "router", { action: "activate", version: "0.1", base, revision }, opts);
  await activate(link.id, row.revision);
  await activate(null, row.revision);
  await activate(link.id, row.revision + 1);
  await ctx.asMember(() => activate(null, row.revision + 2, { status: 403 }));
  const audit = await one(
    `select updated_by=$2 and base_connection=$3 and revision=$4 as author,
 (select count(*)::int from torchling_governance.router_changes where org=$1 and actor=$2) as changes,
 has_column_privilege('rakazo_app','torchling_governance.router_settings','updated_by','select') as reads_author
 from torchling_governance.router_settings where org=$1`,
    [org, uid, link.id, row.revision + 2],
  );
  const refreshed = await http(path + "router");
  check(
    refreshed.config.base === link.id && refreshed.config.revision === row.revision + 2,
    "router GET after activation",
  );
  stage.router = audit;
  check(audit.author && audit.changes === 3 && !audit.reads_author, "router activation audit");
  stage.consent = await consent(ctx, leader);
  const catalog = await rpc("models.deployment.get");
  const selectedProvider = catalog.providers.find((p) => p.id === "openai");
  check(selectedProvider?.models.length, "catalog key provider");
  const modelId =
    selectedProvider.models.find((m) => m.id === "gpt-4o-mini")?.id ??
    selectedProvider.models[0].id;
  const stored = await rpc("models.deployment.update", {
    provider: selectedProvider.id,
    modelId,
    apiKey: makeKey(),
  });
  const savedDeployment = await one(
    `select "deploymentModelProvider"=$1 and "deploymentModelId"=$2 and "deploymentModelCredentialCipher" is not null as ok from public.deployment_settings where id='default'`,
    [selectedProvider.id, modelId],
  );
  check(
    stored.keySaved && stored.modelId === modelId && savedDeployment.ok,
    "deployment persistence",
  );
  stage.deployment = true;
  const menu = await http(path + "workspaces?view=navigation");
  ctx.publicBot = menu.publicBots[0]?.id;
  check(ctx.publicBot, "public bot fixture");
  const teams = await http(path + "ai-organizations");
  const team = teams.items.find(
    (t) => t.members.length >= 2 && t.members.some((b) => b.id === t.leader),
  );
  check(team, "team membership");
  ctx.team = team;
  ctx.state.executor = team.members.find((m) => m.id !== team.leader).id;
}
export async function run(ctx, mode) {
  const { report, state } = ctx;
  async function stage(id, phase, fn) {
    state.phase = phase;
    const row = { id };
    report.stages.push(row);
    await fn(ctx, row);
    row.denied42501 = report.processes.reduce(
      (n, p) => n + p.sql.filter((e) => e.sql === "42501").length,
      0,
    );
    check(
      !row.denied42501 && report.processes.every((p) => !p.denied && !p.blocks.length),
      "stage " + id + " policy",
    );
    row.ok = true;
  }
  if (report.appointmentReads) {
    const { appointmentViews } = await import("./appointment-reads.mjs");
    await stage("06", "appointments", appointmentViews);
  }
  if (mode === "usage" || mode === "usage-before") {
    const { usage } = await import("./usage.mjs");
    return stage("B437-446", mode, usage);
  }
  await stage("a", "setup", configure);
  if (mode === "access") return;
  if (["r13", "dispatch", "integrated"].includes(mode)) await stage("r13", "r13", r13);
  if (mode === "r13") return;
  await ctx.startWorker();
  await stage("b", "single", single);
  await stage("dm", "dm", publicChat);
  await stage("c", "worker", delegate);
  await stage("d", "skill", training);
  await stage("e", "workflow", workflow);
  if (mode === "integrated") {
    await stage("B303/306", "workflow", (c, r) => workflow(c, r, true));
    await stage("B303/306-private", "private-workflow", (c, r) => workflow(c, r, true, true));
  }
  ctx.useSpace(ctx.home);
  await stage("backup", "backup", async (c, r) => {
    const endpoint = path + "workspaces";
    const bot = c.publicBot;
    const choice = (
      await c.http(endpoint + "?view=models&bot=" + encodeURIComponent(bot))
    ).models.find((m) => m.position === 1);
    check(choice?.modelId === models.backup, "backup available");
    const set = (connection) => c.http(endpoint, { action: "chatModel", connection, bot });
    check((await set(choice.id)).selected === choice.id, "select backup");
    await publicChat(c, r, "backup");
    check(
      c.report.httpStub.some(
        (x) =>
          x.phase === "backup" && x.sent && x.model === models.backup && x.protocol === "responses",
      ),
      "backup call",
    );
    check((await set(null)).selected === null, "reset selection");
  });
  if (mode === "integrated") {
    await stage("D3.07", "member-confirmation", (c, r) => members(c, r, delegate));
    if (report.edition === "integrated-current") {
      await stage("D3.07-member", "ordinary-member", async (c, r) => {
        await c.asMember(async ({ uid, space }) => {
          const personal = {
            ...c,
            uid,
            space,
            home: space,
            useSpace(id) {
              c.useSpace(id);
              this.space = id;
            },
          };
          const list = await c.http(path + "ai-organizations");
          const own = await c.one(
            `select a.id from torchling_governance.ai_organizations a
            join public.member m on m."userId"=a.owner_id and m."organizationId"=a.org and m.role='member'
            where a.org=$1 and a.owner_id=$2 and a.is_default`,
            [org, uid],
          );
          const defaultTeam = list.items.find((t) => t.id === own?.id);
          check(
            list.canCreatePrivateTeam === true && defaultTeam?.canManageMembers === false,
            "personal team permissions",
          );
          r.actor = "member";
          r.defaultTeamRestricted = true;
          r.canCreatePrivateTeam = true;
          await members(personal, r, delegate);
        });
        c.useSpace(c.home);
      });
    }
  }
  check(ctx.worker.draftPolls > 1, "empty draft polling");
  await ctx.stopWorker();
  for (const setting of ["unset", "false"]) {
    await stage("restriction-" + setting, "negative", async (c, r) => {
      const count = c.report.httpStub.length;
      await c.startWorker(setting);
      check(c.worker.private === setting, "worker process configuration");
      r.dm = {};
      r.skill = {};
      r.workflow = {};
      await publicChat(c, r.dm, "failed");
      await c.practiceDenied(r.skill);
      await c.workflowDenied(r.workflow);
      r.modelSockets = c.worker.modelSockets;
      r.stubCalls = c.report.httpStub.length - count;
      check(r.modelSockets === 0 && !r.stubCalls, "private endpoints stayed disabled");
      await c.stopWorker();
      c.useSpace(c.home);
    });
  }
}

async function turn(ctx, stage, botId, text, handoff = false) {
  const { rpc, one } = ctx;
  await ctx.startApi();
  const { threadId } = await rpc("threads.head", { botId });
  const { runId, taskId } = await rpc(
    "threads.send",
    { botId, text, clientNonce: randomUUID() },
    { handoff },
  );
  const run = { run: ref(runId), task: ref(taskId), thread: ref(threadId), handoff };
  stage.turn = run;
  await until(
    async () => {
      const r = await one(
        `select status,"leaseFence" fence,"sourceMessageId" is not null source,
 (select "authorUserId"=$5 from messages where id=r."sourceMessageId") author,
 (select count(*)::int from attempts a where a."runId"=r.id and a.fence=r."leaseFence") attempts,
 (select count(*)::int from messages m where m."runId"=r.id and m.role='bot') replies,
 (select count(*)::int from events e where e."runId"=r.id and e.type='thread.progress' and e.payload->>'streaming'='true') progress,
 (select jsonb_build_object('mode',p.plan->>'mode','status',p.plan->>'status','fallback',p.plan->'fallback','skillAction',p.plan->>'skillAction','target',p.plan?'personalSkillId') from torchling_governance.router_plans p where p.run_key=r.id and p.task=r."taskId" and p.conversation=r."threadId") plan,
 (select status from attempts where "runId"=r.id and fence=r."leaseFence" limit 1) attempt_status
 from runs r where id=$1 and "taskId"=$2 and "threadId"=$3 and "botId"=$4 and "userId"=$5`,
        [runId, taskId, threadId, botId, ctx.uid],
      );
      if (r?.status === "running") run.peak = Math.max(run.peak ?? 0, r.progress);
      Object.assign(run, r);
      check(!(r?.fence > 2 && r.status === "queued"), "setup retry");
      check(
        r && !["failed", "cancelled", "waiting_input", "waiting_takeover"].includes(r.status),
        "run " + r?.status,
      );
      return r.status === "completed";
    },
    "run completion",
    35000,
  );
  check(run.attempts === 1 && run.replies > 0 && run.fence > 0, "completed native attempt");
  return { runId, threadId, taskId };
}
async function single(ctx, stage) {
  await turn(ctx, stage, ctx.leader, "核对 7 件和 9 件，共多少件？", true);
  check(stage.turn.plan?.mode === "DIRECT" && !stage.turn.plan.fallback, "nonfallback native plan");
  stage.claim = "native run lease";
  stage.workerSockets = ctx.worker.modelSockets;
  stage.stream = { peakStreamingEvents: stage.turn.peak, afterFinalize: stage.turn.progress };
  check(
    stage.workerSockets > 0 &&
      ctx.report.httpStub.some((c) => c.phase === "single" && c.sent && c.kind === "single"),
    "worker stream and reply",
  );
  await ctx.startApi();
  const history = await ctx.rpc("threads.get", { botId: ctx.leader });
  stage.final = JSON.stringify(history).includes(answers.single);
  check(stage.final && stage.turn.peak >= 1, "stream progress and final message");
}
async function publicChat(ctx, stage, expected = "done") {
  const { publicBot, http, one } = ctx;
  const endpoint = path + "company-bots/" + encodeURIComponent(publicBot) + "/private-chat";
  const { scope, version, recipients } = await http(endpoint + "/consent");
  for (const r of recipients)
    if (!r.allowed) await http(endpoint + "/consent", { scope, version, keys: [r.key] });
  check(
    (await http(endpoint + "/consent")).recipients.every((r) => r.allowed),
    "private chat consent",
  );
  const nonce = randomUUID();
  const { id } = await http(
    endpoint,
    { nonce, text: "请核对 6 件和 7 件合计数量。" },
    { status: 202 },
  );
  const done = await until(async () => {
    const result = await one(
      `select t.state,t.answer=$3 as correct,t.conversation,p.plan->>'mode' as mode,p.run_key
 from torchling_governance.bot_dm_turn t join torchling_governance.bot_dm d on d.id=t.conversation
 left join torchling_governance.router_plans p on p.run_key=t.conversation::text||':'||t.seq and p.conversation=t.conversation::text and p.message_ref=t.seq::text and p.bot=d.bot and p.member_id=d.member_id
 where t.seq=$1 and t.nonce=$2 and d.bot=$4 and d.member_id=$5`,
      [id, nonce, answers.dm, publicBot, ctx.uid],
    );
    stage.state = result.state;
    return result.state === "pending" ? null : result;
  }, "private chat response");
  Object.assign(stage, {
    claim: "locked turn",
    run: ref(done.run_key),
    conversation: ref(done.conversation),
    mode: done.mode,
    final: done.correct,
  });
  if (expected === "failed") {
    check(done.state === "failed" && !done.run_key, "denied DM");
    return;
  }
  check(
    done.state === "done" &&
      done.correct &&
      (expected === "backup" || (done.mode === "DIRECT" && done.run_key)),
    "DM locked claim",
  );
  check(JSON.stringify(await http(endpoint)).includes(answers.dm), "DM readback");
  if (ctx.report.mode === "integrated" && expected === "done") {
    const shared = await one(
      `select p.catalog,p.space<>p.catalog separate,count(*)::int n,sum(u."totalTokens")::int tokens from torchling_governance.public_bot_catalog p join public.usage_records u on u."botId"=p.bot and u."spaceId"=p.space and u."userId"=$1 and u."fundingSource"='customer' where p.bot=$2 and p.org=$3 group by p.catalog,p.space`,
      [ctx.uid, publicBot, org],
    );
    check(shared?.n > 0, "real DM spend");
    const value = await ctx.rpc("usage.breakdown", {
      range: "all",
      spaceId: shared.catalog,
      botId: publicBot,
    });
    stage.spend = {
      catalog: ref(shared.catalog),
      separate: shared.separate,
      calls: value.totals.modelCalls,
      tokens: value.totals.totalTokens,
    };
    check(
      shared.n === stage.spend.calls && shared.tokens === stage.spend.tokens,
      "real DM usage in shared listing",
    );
  }
}

async function delegate(ctx, stage) {
  const { team, state, one } = ctx;
  ctx.useSpace(team.space);
  stage.consents = await consent(ctx, team.leader);
  const { runId, threadId } = await turn(
    ctx,
    stage,
    team.leader,
    "委派核算，请交给岗位同事核对 16 件和 12 件的合计并回传。",
    true,
  );
  check(
    stage.turn.plan?.mode === "HANDOFF" &&
      stage.turn.plan.status === "coordinate" &&
      !stage.turn.plan.fallback,
    "coordinator plan",
  );
  const data = await until(
    async () => {
      const d = await one(
        `select d.id,d.child_run,d.result_message,d.return_run,d.sent_message,d.returned_at is not null as returned,d.decision,
 r.status as child_status,r2.status as return_status,r2."threadId"=$2 as origin,r2."sourceMessageId"=d.result_message as sourced,
 b.role_key is not null as bound, p.plan->>'mode' as worker_mode,
 exists(select from messages m where m.id=d.sent_message and m."threadId"=$2 and m.blocks::text like '%bot_message_sent%') as sent
 from torchling_governance.task_delegations d left join runs r on r.id=d.child_run
 left join torchling_governance.task_role_bindings b on b.org=d.org and b.uid=d.uid and b.bot=d.executor and b.task=r."taskId"
 left join torchling_governance.router_plans p on p.org=d.org and p.run_key=d.child_run
 left join runs r2 on r2.id=d.return_run and r2."botId"=d.initiator
 where d.parent_run=$1 and d.thread=$2 and d.initiator=$3 and d.executor=$4`,
        [runId, threadId, team.leader, state.executor],
      );
      if (!d) return false;
      const { id, child_run, result_message, return_run, sent_message, ...checks } = d;
      Object.assign(stage, checks, {
        delegation: ref(id),
        child: ref(child_run),
        result: ref(result_message),
        summary: ref(return_run),
        sentMessage: ref(sent_message),
      });
      check(![d.child_status, d.return_status].includes("failed"), "delegated run");
      return d.return_status === "completed" ? d : false;
    },
    "delegated results",
    25000,
  );
  check(
    data.bound &&
      data.origin &&
      data.sourced &&
      data.sent &&
      data.returned &&
      data.child_status === "completed" &&
      data.worker_mode === "DIRECT",
    "role and original thread",
  );
  await ctx.startApi();
  const snapshot = await ctx.rpc("threads.get", { botId: team.leader });
  stage.output = ctx.report.httpStub.some(
    (c) => c.phase === state.phase && c.kind === "summary" && c.received,
  );
  stage.summaryOutput = JSON.stringify(snapshot).includes(answers.summary);
  check(stage.output && stage.summaryOutput, "returned summary");
  ctx.useSpace(ctx.home);
}
async function caseResult(ctx, requestId, record, expected = "ready") {
  const { one } = ctx;
  const result = await until(async () => {
    const r = await one(
      `select state,sha256,length(output) as chars,model=$2 as primary_model,output=$3 and sha256=encode(sha256(convert_to(output,'UTF8')),'hex') as verified from torchling_governance.skill_case_runs where id=$1`,
      [requestId, "openai-compatible/" + models.main, answers.practice],
    );
    return ["failed", "ready"].includes(r?.state) ? r : null;
  }, "skill case");
  Object.assign(record, { id: ref(requestId), ...result });
  check(
    result.state === expected &&
      (expected === "failed" || (result.primary_model && result.chars > 0 && result.verified)),
    "case output",
  );
}
async function training(ctx, stage) {
  const { http, one, pkg, leader, uid, space } = ctx;
  const personal = path + "personal-skills",
    center = path + "skill-center";
  const guide = await http(center + "?guide=1");
  check(guide.content.includes(ctx.state.guide.trim()), "guide readback");
  stage.guide = sha(ctx.state.guide);
  const v1 = {};
  stage.v1 = v1;
  const created = await turn(
    ctx,
    v1,
    leader,
    "请创建技能「" + skill + "」，对两批件数相加并写出总件数和单位。",
  );
  const saved = await one(
    `select n.id,encode(sha256(convert_to(n.content,'UTF8')),'hex') as digest
 from public.agent_skills n join torchling_governance.personal_skill_training t on t.skill=n.id
 where t.author_run=$1 and t.author_bot=$2 and t.uid=$3 and t.space=$4 and n.name=$5 and n.source='user' and n."organizationId" is null`,
    [created.runId, leader, uid, space, skill],
  );
  check(saved?.id && v1.turn.plan?.target, "skill creation");
  stage.skill = ref(saved.id);
  v1.digest = saved.digest;
  const detail = () => http(personal + "?skill=" + encodeURIComponent(saved.id));
  const initial = await detail();
  check(initial.canPractice && initial.digest === saved.digest, "practice version");
  const practice = randomUUID();
  await http(personal, {
    action: "practice",
    id: practice,
    skill: saved.id,
    input: "第一批 4 件，第二批 5 件。",
    expected: answers.practice,
    digest: saved.digest,
  });
  stage.practice = {};
  await caseResult(ctx, practice, stage.practice);
  const item = await http(center + "?id=" + pkg.id + "&version=" + pkg.version);
  const requestId = randomUUID();
  const submitted = await http(center, {
    action: "run_case",
    requestId,
    id: pkg.id,
    version: pkg.version,
    digest: pkg.digest,
    revision: item.revision,
    caseId: pkg.cases[0].id,
  });
  check(submitted.id === requestId, "run_case admission");
  stage.runCase = {};
  await caseResult(ctx, requestId, stage.runCase);
  ctx.practiceDenied = async (record) => {
    const current = await http(center + "?id=" + pkg.id + "&version=" + pkg.version);
    const requestId = randomUUID();
    await http(center, {
      action: "run_case",
      requestId,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      revision: current.revision,
      caseId: pkg.cases[0].id,
    });
    await caseResult(ctx, requestId, record, "failed");
  };
  const v2 = {};
  stage.v2 = v2;
  await turn(ctx, v2, leader, "请修改技能「" + skill + "」，缺少任一件数时先询问，其他规则不变。");
  const edited = await detail();
  v2.digest = edited.digest;
  check(edited.digest !== saved.digest && v2.turn.plan?.target, "skill revision");
  const role = edited.roles.find((r) => r.id === "personal-main") ?? edited.roles[0];
  check(role, "available role");
  await http(personal, {
    action: "bind",
    skill: saved.id,
    roles: [role.id],
    revision: edited.revision,
  });
  const linked = await detail();
  stage.binding = { revision: linked.revision, role: ref(role.id) };
  check(
    linked.selected.includes(role.id) &&
      linked.revision === edited.revision + 1 &&
      linked.digest === edited.digest,
    "role linked",
  );
}

async function workflow(ctx, stage, minimal = false, personal = false) {
  const { http, one } = ctx;
  const team = personal ? { leader: ctx.leader, space: ctx.home } : ctx.team;
  const state = personal ? { executor: ctx.leader } : ctx.state;
  ctx.useSpace(team.space);
  const drafts = path + "workflow-drafts",
    runs = path + "workflow-runs";
  const { roles } = await http(drafts + "?bot=" + encodeURIComponent(state.executor));
  check(roles?.length, "workflow task role");
  const nodes = ["START", "BOT_TASK", "END"].map((kind, i) => ({
    id: randomUUID(),
    kind,
    x: 100 + i * 200,
    y: 100,
    name: ["开始", "件数复核", "完成"][i],
    botId: "",
    role: "",
    input: "",
    output: "",
    criteria: "",
    ...(i === 1
      ? {
          botId: state.executor,
          role: roles[0].name,
          assignmentRoleId: roles[0].id,
          input: "请核对 10 件与 14 件。",
          output: "给出总件数",
          criteria: "合计数量准确，附单位",
        }
      : {}),
  }));
  if (minimal) nodes.splice(1, 1);
  const edges = nodes
    .slice(1)
    .map((n, i) => ({ from: nodes[i].id, to: n.id, condition: "", maxReturns: 0 }));
  const id = randomUUID();
  const entry = {
    id,
    revision: 0,
    definition: {
      schemaVersion: 1,
      name: minimal ? "起止连线" : "件数复核",
      category: "测试",
      nodes,
      edges,
    },
  };
  const preview = await http(drafts + "?validate=1", entry);
  check(preview.issues.length === 0, "valid workflow preview");
  const saved = await http(drafts, entry);
  const readback = await http(drafts + "?id=" + id);
  check(
    readback.revision === 1 &&
      readback.definition.nodes.length === nodes.length &&
      readback.definition.edges.length === edges.length,
    "valid draft readback",
  );
  stage.saved = {
    revision: readback.revision,
    issues: preview.issues.length,
    nodes: nodes.map((x) => x.kind),
    edges: edges.length,
  };
  check(saved.revision === 1 && !saved.issues.length, "save workflow");
  stage.draft = ref(id);
  const request = await http(
    drafts + "?publish=1",
    { id, revision: 1, definition: saved.definition },
    { status: personal ? 200 : 409 },
  );
  const approve = async (op, response, target = stage) => {
    const command = response.confirmation?.command;
    check(
      command?.startsWith(op === "publish" ? "确认发布工作流 " : "确认启动工作流 "),
      "confirmation request",
    );
    const token = command.split(" ").at(-1);
    const record = { confirmation: ref(token) };
    target[op] = record;
    const { runId } = await turn(ctx, record, team.leader, command);
    const ack = await one(
      `select c.approved_at is not null and m.id=r."sourceMessageId" and m."threadId"=r."threadId" as approved
 from torchling_governance.team_workflow_confirmations c join messages m on m.id=c.approved_message
 join runs r on r.id=$2 and r."botId"=c.leader where c.id=$1 and c.operation=$3 and c.draft_id=$4 and c.leader=$5`,
      [token, runId, op, id, team.leader],
    );
    record.confirmed = ack?.approved;
    check(ack?.approved, "leader " + op);
    return token;
  };
  if (personal) {
    check(request.published && request.revision === 1, "private publish");
    stage.directPublish = true;
  } else {
    check(
      !(await http(drafts + "?versions=1&id=" + id)).versions.length,
      "must confirm before release",
    );
    await approve("publish", request);
  }
  const versions = await http(drafts + "?versions=1&id=" + id);
  const version = await http(drafts + "?id=" + id + "&release=1");
  const published = await http(drafts + "?published=1");
  check(
    versions.versions.length === 1 &&
      version.definition.nodes.length === nodes.length &&
      published.versions.some((v) => v.id === id && v.revision === 1),
    "published version readback",
  );
  check(
    (
      await one(
        "select count(*)=1 ok from torchling_governance.workflow_releases where draft_id=$1 and revision=1",
        [id],
      )
    ).ok,
    "workflow release",
  );
  const requested = randomUUID();
  const start = await http(
    runs,
    { action: "start", id: requested, draft: id, revision: 1 },
    { status: personal ? 200 : 409 },
  );
  if (personal) check(start.id === requested, "private start");
  else
    check(
      (
        await one(
          "select count(*)=0 ok from torchling_governance.workflow_instances where draft_id=$1",
          [id],
        )
      ).ok,
      "must confirm before start",
    );
  const instance = personal ? start.id : await approve("start", start);
  stage.instance = ref(instance);
  await until(async () => {
    const info = await one(
      `select i.state,count(*)::int nodes,count(*) filter(where n.state='completed')::int completed,
 bool_or(n.node=$2 and n.attempt>=1 and a.body=$3 and a.sha256=encode(sha256(convert_to(a.body,'UTF8')),'hex')) output,
 (select array_agg(e.kind order by e.sequence) from torchling_governance.workflow_events e where e.instance=i.id) events
 from torchling_governance.workflow_instances i join torchling_governance.workflow_node_runs n on n.instance=i.id
 left join torchling_governance.workflow_artifacts a on a.instance=n.instance and a.node=n.node and a.id=n.artifact
 where i.id=$1 and i.draft_id=$4 and i.coordinator=$5 group by i.id`,
      [instance, nodes[1].id, answers.workflow, id, team.leader],
    );
    Object.assign(stage, info);
    check(info && info.state !== "failed", "workflow execution");
    return info.state === "completed";
  }, "workflow completion");
  check(
    stage.nodes === nodes.length &&
      stage.completed === nodes.length &&
      (minimal || stage.output) &&
      (minimal ? ["started", "completed"] : ["started", "delivered", "completed"]).every((x) =>
        stage.events.includes(x),
      ),
    "workflow evidence",
  );
  const read = await http(runs + "?id=" + instance);
  check(JSON.stringify(read).includes("completed"), "workflow readback");
  if (minimal) return;
  ctx.workflowDenied = async (record) => {
    ctx.useSpace(team.space);
    const start = await http(
      runs,
      { action: "start", id: randomUUID(), draft: id, revision: 1 },
      { status: 409 },
    );
    const second = await approve("start", start, record);
    check(second !== instance, "fresh workflow admission");
    await until(async () => {
      const row = await one(
        `select i.state,n.state as node,n.reason like '模型调用未完成%' rejected from torchling_governance.workflow_instances i join torchling_governance.workflow_node_runs n on n.instance=i.id where i.id=$1 and n.node=$2`,
        [second, nodes[1].id],
      );
      Object.assign(record, row);
      return row && row.state !== "running";
    }, "denied workflow");
    check(
      record.state === "failed" && record.node === "failed" && record.rejected,
      "denied workflow evidence",
    );
  };
}
