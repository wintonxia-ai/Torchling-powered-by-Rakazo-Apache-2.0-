import { randomUUID } from "node:crypto";
import { check, org } from "./clone.mjs";
import { ref } from "./prepare.mjs";

const endpoint = "/api/v1/torchling/workspaces?view=";
const range = "30d";
export async function usage(ctx, stage) {
  const { http, rpc, one, db, report } = ctx;
  const before = report.mode === "usage-before";
  check(
    (await one("select count(*)=0 ok from public.usage_records")).ok,
    "usage fixture needs empty input",
  );
  const actors = [];
  const add = async (uid, space, tokens, bot = null) => {
    const result = await db.query(
      `insert into public.usage_records(id,"spaceId","userId",provider,model,"inputTokens","outputTokens","totalTokens","costUsd","botId") values($1,$2,$3,'r13-local',$4,$5,1,$6,0.01,$7)`,
      [randomUUID(), space, uid, "row-" + tokens, tokens - 1, tokens, bot],
    );
    check(result.rowCount === 1, "usage input fixture");
  };
  const seed = async ({ uid, space }, role) => {
    const { spaces } = await http(endpoint + "navigation");
    const named = (kind) =>
      spaces.filter((s) => s.kind === kind).sort((a, b) => a.id.localeCompare(b.id));
    const ordered = [
      ...named("private"),
      ...named("shared"),
      named("project")[0],
      ...named("ai-organization"),
      named("project")[1],
    ];
    check(
      spaces.length === 5 &&
        ordered.every(Boolean) &&
        ordered[0].id === space &&
        new Set(ordered.map((s) => s.id)).size === 5,
      "R13 space inventory",
    );
    const rows = [];
    for (const [i, s] of ordered.entries()) {
      const tokens = (role === "admin" ? 200 : 100) + i * 11 + 1;
      await add(uid, s.id, tokens);
      rows.push({ kind: s.kind, id: s.id, tokens });
    }
    const actor = { uid, space, role, rows };
    actors.push(actor);
    return actor;
  };
  const admin = await seed({ uid: ctx.uid, space: ctx.home }, "admin");
  await ctx.asMember(async (session) => {
    await seed(session, "member");
  });
  stage.inputs = (
    await one(
      `select count(*)::int n from public.usage_records u join torchling_governance.usage_record_org a on a.usage_id=u.id where a.org=$1`,
      [org],
    )
  ).n;
  check(stage.inputs === 10, "usage attribution");
  const breakdown = (spaceId, status = 200, opts = {}) =>
    rpc("usage.breakdown", { range, spaceId, ...opts }, { status });
  const verify = async ({ role, rows }) => {
    const results = [];
    stage[role] = results;
    for (const row of [null, ...rows]) {
      const expected = row ? [row] : rows;
      const status = before && row && row.kind !== "private" ? 403 : 200;
      const data = await breakdown(row?.id, status);
      const line = { space: ref(row?.id), kind: row?.kind ?? "all", status };
      results.push(line);
      if (status === 403) continue;
      const sum = expected.reduce((n, s) => n + s.tokens, 0);
      check(
        data.totals.totalTokens === sum &&
          data.totals.modelCalls === expected.length &&
          data.models.length === expected.length &&
          data.modelOptions.length === expected.length &&
          expected.every((s) =>
            data.models.some((m) => m.model === "row-" + s.tokens && m.totalTokens === s.tokens),
          ) &&
          data.overTime.reduce((n, x) => n + x.totalTokens, 0) === sum,
        "per-user space usage",
      );
      Object.assign(line, { tokens: sum, calls: expected.length });
    }
  };
  await verify(admin);
  await ctx.asMember(async () => verify(actors[1]));
  if (before) return;
  await limits(ctx, stage, { actors, breakdown, add });
}

async function limits(ctx, stage, { actors, breakdown, add }) {
  const { http, rpc, db, one, asMember, report } = ctx;
  const [admin, member] = actors;
  const sum = (rows) => rows.reduce((n, s) => n + Number(s.tokens), 0);
  const reportUsage = async (view, actor, enterprise = false) => {
    const result = await http(endpoint + view);
    const ids = new Set(result.rows.map((r) => r.uid));
    check(
      result.enterprise === enterprise &&
        result.self === actor.uid &&
        ids.has(actor.uid) &&
        ids.size === (enterprise ? 2 : 1) &&
        (enterprise ? ids.has(member.uid) && result.people.length >= 2 : !result.people.length) &&
        sum(result.rows) === (enterprise ? sum(member.rows) + sum(admin.rows) : sum(actor.rows)),
      "personal vs enterprise usage",
    );
    return { enterprise, users: ids.size, tokens: sum(result.rows) };
  };
  stage.scopes = {
    admin: await reportUsage("usage", admin),
    enterprise: await reportUsage("enterpriseUsage", admin, true),
  };
  await asMember(async () => {
    stage.scopes.member = await reportUsage("usageReport", member);
    await http(endpoint + "enterpriseUsage", undefined, { status: 403 });
    await http(endpoint + "usage&organization=w1-foreign", undefined, { status: 403 });
    await http("/api/v1/torchling/router", undefined, { status: 403 });
    await rpc(
      "models.connect",
      {
        scope: "account",
        credentialId: null,
        makeDefault: false,
        apiProtocol: "chat-completions",
        baseUrl: ctx.baseUrl,
        provider: "openai-compatible",
        modelId: "r13-local",
        label: "r13-local",
        apiKey: randomUUID(),
      },
      { status: 403 },
    );
    await breakdown(admin.space, 403);
    const visible = member.rows[2];
    const selected = await breakdown(visible.id, 200, {
      provider: "r13-local",
      model: "row-" + visible.tokens,
      range: "all",
    });
    check(
      selected.totals.totalTokens === visible.tokens && selected.models.length === 1,
      "filtered member usage",
    );
  });
  // Negative inputs only, in the disposable copy. Neither account is granted company
  // admin rights. The second organization and unlisted Space must never enter this report.
  check(
    report.clone.role.user === "rakazo_app" &&
      report.clone.name === ctx.name &&
      report.processes.every((p) => p.kind === "api"),
    "usage test clone",
  );
  const foreign = randomUUID(),
    other = randomUUID(),
    hidden = randomUUID();
  await db.query(
    `insert into public.organization(id,name,slug,"createdAt") values($1,'fixture',$1,now())`,
    [other],
  );
  await db.query(
    `insert into public.spaces(id,name,"organizationId") values($1,'fixture',$2),($3,'fixture',$4)`,
    [foreign, other, hidden, org],
  );
  await db.query(
    `insert into public.member(id,"userId","organizationId",role,"createdAt") values($1,$2,$3,'member',now())`,
    [randomUUID(), member.uid, other],
  );
  for (const [space, company] of [
    [foreign, other],
    [hidden, org],
  ]) {
    await db.query(
      `insert into public.space_members(id,"userId","spaceId","organizationId","createdAt") values($1,$2,$3,$4,now())`,
      [randomUUID(), member.uid, space, company],
    );
  }
  await add(member.uid, foreign, 700);
  await add(member.uid, hidden, 900);
  const paused = member.rows[2];
  const verifyRemaining = async (expected) => {
    const result = await breakdown(undefined);
    check(
      result.totals.totalTokens === expected &&
        result.modelOptions.length === result.totals.modelCalls &&
        result.modelOptions.every((x) => +x.model.split("-")[1] < 200),
      "all remains limited",
    );
    return result.totals.totalTokens;
  };
  const denied = {};
  stage.denied = denied;
  await asMember(async () => {
    await breakdown(hidden, 403);
    await breakdown(foreign, 403);
    Object.assign(denied, { nonMember: 403, hiddenMember: 403, secondOrganization: 403 });
    stage.filtered = await verifyRemaining(sum(member.rows));
    // Suspend this copy's synthetic project only after it returned nonempty results.
    const suspended = await db.query(
      `update public.spaces set "pausedAt"=now() where id=$1 and "organizationId"=$2 and "pausedAt" is null and "deletingAt" is null and exists(select from torchling_governance.visible_workspaces($2,$3) w where w.id=$1 and w.kind='project')`,
      [paused.id, org, member.uid],
    );
    check(suspended.rowCount === 1, "suspend fixture project");
    await breakdown(paused.id, 403);
    denied.suspended = 403;
    stage.afterSuspension = await verifyRemaining(sum(member.rows) - paused.tokens);
    const revoked = member.rows[4];
    check(
      (
        await db.query(
          `delete from public.space_members where "spaceId"=$1 and "organizationId"=$2 and "userId"=$3 and exists(select from torchling_governance.visible_workspaces($2,$3) w where w.id=$1 and w.kind='project')`,
          [revoked.id, org, member.uid],
        )
      ).rowCount === 1,
      "revoke synthetic project membership",
    );
    await breakdown(revoked.id, 403);
    denied.revoked = 403;
    stage.afterRevocation = await verifyRemaining(
      sum(member.rows) - paused.tokens - revoked.tokens,
    );
  });
  const constraints = await one(
    `select count(*)::int n,(select count(*)::int from public.user_model_credentials) keys,(select role='member' from public.member where "userId"=$1 and "organizationId"=$2) ordinary from public.usage_records`,
    [member.uid, org],
  );
  check(
    constraints.n === 12 &&
      constraints.keys === 0 &&
      constraints.ordinary &&
      !report.httpStub.length,
    "only synthetic inputs and no model activity",
  );
  stage.totalInputs = constraints.n;
  stage.memberUnchanged = constraints.ordinary;
  stage.callsToStub = report.httpStub.length;
}
