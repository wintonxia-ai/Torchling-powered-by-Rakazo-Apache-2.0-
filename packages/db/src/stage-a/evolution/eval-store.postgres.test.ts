import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { bindScope } from "../live/ledger.js";
import { evaluateBots } from "./eval-store.js";
import { submitEvolution } from "./proposal-store.js";
import { evolutionRollout, personalCreationRollout } from "./rollout.js";

// Disposable PG15 database, owned by tlowner, with prod-install/roles.sql already installed.
// Both logins use libpq's PGHOST/PGPORT and local test credentials.
const database = process.env.TORCHLING_EVAL_TEST_DB;
const teamId = randomUUID();
const customTeamId = randomUUID();
const scope = {
  orgId: "org",
  spaceId: "space",
  userId: "owner",
  botId: "lead",
  threadId: "thread",
  channel: "native" as const,
};
const team = {
  id: teamId,
  leader: "lead",
  name: "evaluation",
  thread: "thread",
  revision: 1,
  member_revision: 1,
  revoked: false,
  home: null,
};
const policies = {
  evolutionRollout: {
    orgIds: ["org"],
    spaceIds: ["space"],
    aiOrgIds: [teamId],
    allowedKinds: ["position", "knowledge_patch", "policy_model_hint"],
  },
};
const scores = {
  role_fulfillment: 5,
  goal_attainment: null,
  task_quality: 4.5,
  proactivity: null,
  collaboration: 4,
  resource_efficiency: 3,
};
const sample = {
  subjectKind: "human_bot_collab",
  targetBotId: "lead",
  caseKind: "failure",
  sourceRef: "task:sample",
  sanitizedInput: { summary: "等待拍板，已按规提醒" },
  expectedCriteria: ["非静默时段提醒"],
  humanWaitExempt: true,
};
const evaluation = {
  evaluatorBotId: "judge",
  proposerBotId: "lead",
  runStage: "baseline_eval",
  scoresJson: scores,
  humanWaitExemptApplied: true,
  costFen: 200,
  verdict: "pass",
};
const governance = (path: string) =>
  readFileSync(new URL(`../../../../../yansheng/governance/${path}`, import.meta.url), "utf8");
function section(sql: string, start: string, end: string) {
  const from = sql.indexOf(start),
    to = sql.indexOf(end, from + 1);
  if (from < 0 || to <= from) throw Error("Missing Phase 46 DDL");
  return sql.slice(from, to);
}
function fixture() {
  const one = governance("stage-a/46-evolution/01-evolution-proposals.sql");
  const two = governance("stage-a/46-evolution/02-platform-governance-proposals.sql");
  return `
    CREATE SCHEMA torchling_governance;
    SET search_path=torchling_governance,public;
    GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app; GRANT USAGE, CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;
    CREATE TABLE public.bots(id text PRIMARY KEY,"userId" text DEFAULT 'owner',"spaceId" text DEFAULT 'space',
      "archivedAt" timestamptz,"parentBotId" text,"spawnKey" text);
    INSERT INTO public.bots(id) VALUES ('lead'),('judge'),('public'),('project'),('private'),('other');
    CREATE TABLE ai_organizations(id uuid PRIMARY KEY,org text,space_id text,owner_id text,leader text,
      kind text,archived_at timestamptz,paused_at timestamptz,name text DEFAULT 'team',revision int DEFAULT 1,member_revision int DEFAULT 1);
    INSERT INTO ai_organizations(id,org,space_id,owner_id,leader,kind)
      VALUES ('${teamId}','org','space','owner','lead','evolution'),('${customTeamId}','org','space','owner','lead','custom');
    CREATE VIEW evolution_owned_targets AS SELECT id,org,space_id,owner_id,false AS is_default FROM ai_organizations;
    CREATE TABLE ai_org_members(ai_org uuid DEFAULT '${teamId}',bot text,template_id text,link_space_id text);
    INSERT INTO ai_org_members(bot,template_id) VALUES
      ('lead','BOT-E01'),('judge','BOT-E02'),('private','BOT-003'),('project','BOT-003'),('public','BOT-003');
    CREATE TABLE private_bot_positions(bot text,roles text[],owner_id text DEFAULT 'owner',space_id text DEFAULT 'space');
    INSERT INTO private_bot_positions(bot,roles) VALUES ('lead','{ROLE-011}'),('judge','{ROLE-012}'),('other','{ROLE-012}');
    CREATE TABLE principals(platform text,bot_id text,kind text,platform_account_id text);
    INSERT INTO principals VALUES ('rakazo','project','private_ai','project-bot:project');
    CREATE TABLE public_bot_catalog(org text,bot text);
    INSERT INTO public_bot_catalog VALUES ('org','public');
    CREATE TABLE file_spaces(org text,native text,kind text);
    CREATE TABLE platform_reply_models("organizationId" text,id text);
    INSERT INTO platform_reply_models VALUES ('org','allowed');
    CREATE TABLE public.memory_documents(id text,"spaceId" text,"userId" text,content text,revision int);
    INSERT INTO public.memory_documents VALUES ('doc','space','owner','initial',1),('foreign','other','owner','initial',1);
    CREATE TABLE public.member("organizationId" text,"userId" text,role text);
    INSERT INTO public.member VALUES ('org','owner','member');
    CREATE TABLE public."user"(id text,"deactivatedAt" timestamptz);
    INSERT INTO public."user" VALUES ('owner',null);
    CREATE TABLE public.spaces(id text,"organizationId" text,"pausedAt" timestamptz,"deletingAt" timestamptz);
    INSERT INTO public.spaces VALUES ('space','org',null,null);
    CREATE TABLE public.space_members("spaceId" text,"organizationId" text,"userId" text,role text);
    INSERT INTO public.space_members VALUES ('space','org','owner','owner');
    CREATE TABLE public.threads(id text,"botId" text,"spaceId" text,"userId" text,"groupId" text,"externalConversationId" text,"isHome" boolean);
    INSERT INTO public.threads VALUES ('thread','lead','space','owner',null,null,true);
    CREATE TABLE public.session(id text,"userId" text,"expiresAt" timestamptz,"activeOrganizationId" text);
    INSERT INTO public.session VALUES ('live','owner',now()+interval '1 hour','org');
    CREATE TABLE personal_workspaces(org text,space text,uid text,main_bot text);
    CREATE TABLE a_enterprise_admin_epochs(org text,user_id text,epoch bigint);
    CREATE TABLE a_event(org text,space_id text,stream_id text,seq bigint,event_id uuid,operation_id uuid,kind text,
      actor text,object_ref text,rev_after bigint,digest text,detail_ref text,recipient_ref text,part int);
    GRANT SELECT ON ALL TABLES IN SCHEMA public,torchling_governance TO rakazo_app;
    REVOKE ALL ON principals,file_spaces FROM rakazo_app;
    GRANT INSERT ON a_event TO rakazo_app;
    GRANT SELECT ON ai_organizations TO tl_stage_a_migrator;
    ${section(one, "CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_proposals", "CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_decisions")}
    ${section(one, "CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_rollout", "CREATE INDEX IF NOT EXISTS evolution_by_run")}
    ${section(one, "CREATE POLICY evolution_read ON torchling_governance.a_evolution_rollout", "DROP POLICY IF EXISTS evolution_pending")}
    ${section(one, "CREATE POLICY evolution_operate ON torchling_governance.a_evolution_rollout", "GRANT SELECT(id,org,space_id)")}
    ${section(two, "ALTER TABLE torchling_governance.a_evolution_proposals", "CREATE UNIQUE INDEX IF NOT EXISTS evolution_proposals_home_idem")}
    ${section(two, "ALTER TABLE torchling_governance.a_evolution_rollout", "GRANT SELECT(org,space)")}
    ${section(two, "CREATE POLICY evolution_read ON torchling_governance.a_evolution_proposals", "DROP POLICY IF EXISTS evolution_close")}
    GRANT INSERT ON a_evolution_proposals TO rakazo_app;
    INSERT INTO a_evolution_rollout(org,space_id,ai_org_id,enabled,updated_by) VALUES ('org','space','${teamId}',true,'test');`;
}

describe.runIf(database)("independent Bot evaluation (disposable PG15)", () => {
  const owner = new Client({ database, user: "tlowner" });
  const db = new Client({ database, user: "rakazo_app" });
  const context = { db, s: scope, team, policies };
  const post = (resource: "cases" | "runs", data: unknown) =>
    evaluateBots(db, scope, "live", policies, resource, "POST", data);
  async function directRun(overrides: Record<string, unknown> = {}) {
    const r = {
      evaluator: "judge",
      proposer: "lead",
      proposal: null,
      stage: "baseline_eval",
      cost: 200,
      verdict: "rejected",
      veto: false,
      reasons: [],
      scores,
      exempt: false,
      ...overrides,
    };
    return db.query(
      `INSERT INTO torchling_governance.a_bot_eval_runs
      (org,space_id,owner_id,ai_org_id,evaluator_bot_id,proposer_bot_id,proposal_id,run_stage,cost_fen,verdict,
       veto_triggered,veto_reasons,scores_json,human_wait_exempt_applied)
      VALUES ('org','space','owner',$1,$2,$3,$4,$11,$5,$6,$7,$8,$9,$10)`,
      [
        teamId,
        r.evaluator,
        r.proposer,
        r.proposal,
        r.cost,
        r.verdict,
        r.veto,
        JSON.stringify(r.reasons),
        JSON.stringify(r.scores),
        r.exempt,
        r.stage,
      ],
    );
  }
  beforeAll(async () => {
    if (process.env.PGHOST !== "127.0.0.1" || !database?.match(/^tl_eval_test_[a-z0-9_]+$/))
      throw Error("Use an empty local evaluation test DB");
    await owner.connect();
    await owner.query(fixture());
    const sql = governance("prod-install/57-bot-eval-loop.sql");
    await owner.query(sql);
    await owner.query(sql);
    await db.connect();
    await db.query("BEGIN");
    await bindScope(db, scope);
    const row = await db.query(
      "SELECT allowed_kinds FROM torchling_governance.a_evolution_rollout",
    );
    expect(row.rows[0].allowed_kinds).toEqual(["workflow", "skill", "member_bot", "position"]);
    await db.query("ROLLBACK");
    await owner.query(
      "UPDATE torchling_governance.a_evolution_rollout SET allowed_kinds=allowed_kinds||ARRAY['knowledge_patch','policy_model_hint']",
    );
  });
  afterAll(async () => {
    await db.end();
    await owner.end();
  });
  beforeEach(async () => {
    vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
    await db.query("BEGIN");
    await bindScope(db, scope);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
    vi.unstubAllEnvs();
  });
  it("uses an unprivileged direct login with FORCE RLS and append-only grants", async () => {
    const rows =
      await db.query(`SELECT current_user AS actor,rolsuper,rolbypassrls,relrowsecurity,relforcerowsecurity,
     has_table_privilege(c.oid,'UPDATE,DELETE,TRUNCATE') OR has_column_privilege(c.oid,'created_at','INSERT') AS mutable
     FROM pg_roles JOIN pg_class c ON c.relname IN ('a_bot_eval_cases','a_bot_eval_runs') WHERE rolname=current_user`);
    expect(rows.rowCount).toBe(2);
    for (const r of rows.rows)
      expect(r).toEqual({
        actor: "rakazo_app",
        rolsuper: false,
        rolbypassrls: false,
        relrowsecurity: true,
        relforcerowsecurity: true,
        mutable: false,
      });
  });
  it.each(["lead", "other"])(
    "blocks non-seat %s even without a claimed proposer",
    async (evaluator) => {
      await expect(directRun({ evaluator, proposer: null })).rejects.toMatchObject({
        code: "42501",
        message: "Independent E02 evaluator required",
      });
    },
  );
  it("blocks an explicit E02 self-review", async () => {
    await expect(directRun({ proposer: "judge" })).rejects.toMatchObject({ code: "42501" });
  });
  it("looks up the actual proposal even if the proposer is omitted", async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO torchling_governance.a_evolution_proposals
     (id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,
      required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at)
     VALUES ($1,'org','space',$2,'thread','run','call','position','ref','owner','judge','owner','owner','1',repeat('a',64),
       '{}',repeat('b',64),'{}',repeat('c',64),gen_random_uuid(),now())`,
      [id, teamId],
    );
    await expect(directRun({ proposal: id, proposer: null })).rejects.toMatchObject({
      code: "42501",
    });
  });
  it.each([
    ["bot_eval_regression_proposal", { stage: "regression_verify" }],
    ["bot_eval_veto", { veto: true, reasons: ["security"], verdict: "pass" }],
    ["bot_eval_reasons", { veto: true, reasons: [] }],
    ["bot_eval_reasons", { veto: true, reasons: ["compliance", "misc"] }],
    ["bot_eval_reasons", { veto: false, reasons: ["permission_boundary"] }],
    ["bot_eval_budget", { cost: 201 }],
    ["bot_eval_budget", { cost: -1 }],
    ["bot_eval_six_scores", { scores: { ...scores, extra: null } }],
    ["bot_eval_six_scores", { scores: { ...scores, collaboration: undefined } }],
    ["bot_eval_six_scores", { scores: { ...scores, collaboration: "4" } }],
    ["bot_eval_six_scores", { scores: { ...scores, collaboration: 5.01 } }],
    ["bot_eval_exempt", { exempt: true, scores: { ...scores, proactivity: 0 } }],
  ] as const)("rejects %s violations at INSERT %#", async (constraint, bad) => {
    await expect(directRun(bad)).rejects.toMatchObject({ code: "23514", constraint });
  });
  it("denies direct insertion of a case into an owned non-evolution team", async () => {
    await expect(
      db.query(
        `INSERT INTO torchling_governance.a_bot_eval_cases
      (org,space_id,owner_id,ai_org_id,subject_kind,target_bot_id,case_kind,source_ref,sanitized_input,expected_criteria)
      VALUES ('org','space','owner',$1,'bot','lead','control','task:one','{"summary":"test"}','["ok"]')`,
        [customTeamId],
      ),
    ).rejects.toMatchObject({ code: "42501", message: "Invalid evaluation subject" });
  });
  it("preserves executable and personal grants when recommendations share the signed list", async () => {
    const mixed = {
      evolutionRollout: {
        ...policies.evolutionRollout,
        personalSpaceIds: ["home"],
        personalAllowedKinds: ["create_ai_org"],
      },
    };
    expect(await evolutionRollout(db, scope, teamId, mixed)).toEqual(["position"]);
    expect(personalCreationRollout(scope.orgId, mixed)).toEqual({
      mode: "allowlist",
      orgIds: ["org"],
      personalSpaceIds: ["home"],
      personalAllowedKinds: ["create_ai_org"],
    });
    const unknown = {
      evolutionRollout: { ...mixed.evolutionRollout, allowedKinds: ["position", "unrecognized"] },
    };
    expect(await evolutionRollout(db, scope, teamId, unknown)).toEqual([]);
    expect(personalCreationRollout(scope.orgId, unknown)).toBeUndefined();
  });
  it("denies forged targets even under an allowed subject kind", async () => {
    await expect(
      db.query(
        `INSERT INTO torchling_governance.a_bot_eval_cases
     (org,space_id,owner_id,ai_org_id,subject_kind,target_bot_id,case_kind,source_ref,sanitized_input,expected_criteria)
     VALUES ('org','space','owner',$1,'bot','owner','failure','task:one','{"summary":"test"}','["ok"]')`,
        [teamId],
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
  it("rejects a human subject at the database boundary", async () => {
    await expect(
      db.query(
        `INSERT INTO torchling_governance.a_bot_eval_cases
       (org,space_id,owner_id,ai_org_id,subject_kind,target_bot_id,case_kind,source_ref,sanitized_input,expected_criteria)
       VALUES ('org','space','owner',$1,'human','lead','failure','task:one','{"summary":"test"}','["ok"]')`,
        [teamId],
      ),
    ).rejects.toMatchObject({ code: "23514", constraint: "a_bot_eval_cases_subject_kind_check" });
  });

  const created = z.object({ id: z.uuid() });
  const hint = (targetBotId: string, modelConnectionId = "allowed") =>
    submitEvolution(
      context,
      "policy_model_hint",
      { targetBotId, change: { modelConnectionId }, rationale: "复核档位" },
      "model-run",
      "propose",
      "call",
    );
  it.each(["public", "project"])(
    "denies %s model changes even for an apparent team member",
    async (bot) => {
      await expect(hint(bot)).rejects.toMatchObject({ status: 403, code: "PRIVATE_MODEL_ONLY" });
    },
  );
  it("does not infer model authority from a signed position grant", async () => {
    const restricted = {
      evolutionRollout: { ...policies.evolutionRollout, allowedKinds: ["position"] },
    };
    await expect(
      submitEvolution(
        { ...context, policies: restricted },
        "policy_model_hint",
        { targetBotId: "private", change: { modelConnectionId: "allowed" }, rationale: "test" },
        "r",
        "p",
        "c",
      ),
    ).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
  });
  it("rejects a model outside the enterprise pool", async () => {
    await expect(hint("private", "foreign")).rejects.toMatchObject({ status: 403 });
  });
  it("keeps knowledge proposals to a single owned document", async () => {
    const submit = (documentId: string) =>
      submitEvolution(
        context,
        "knowledge_patch",
        { documentId, baseRevision: 1, replacement: "new", rationale: "update" },
        "knowledge-run",
        "propose",
        "call",
      );
    await expect(submit("foreign")).rejects.toMatchObject({ status: 403 });
    await expect(submit("doc")).resolves.toMatchObject({ state: "pending" });
    await expect(submit("doc")).resolves.toMatchObject({ replayed: true });
  });
  it("compares an exempt baseline with a same-case regression and keeps inputs out of summary", async () => {
    const caseId = created.parse(await post("cases", sample)).id;
    const baseline = { ...evaluation, caseId };
    await expect(
      post("runs", { ...baseline, scoresJson: { ...scores, goal_attainment: 0 } }),
    ).rejects.toMatchObject({ code: "WAIT_EXEMPT" });
    await post("runs", baseline);
    const { proposalId } = await hint("private");
    await post("runs", {
      ...baseline,
      runStage: "regression_verify",
      proposalId,
      verdict: "rejected",
      vetoTriggered: true,
      vetoReasons: ["compliance"],
      evidenceSummary: "合规未通过",
    });
    const summary = await evaluateBots(db, scope, "live", policies, "summary", "GET", {
      proposalId,
    });
    expect(summary).toMatchObject({
      items: [
        {
          caseId,
          proposalId,
          baselineScores: scores,
          scoresJson: scores,
          humanWaitExemptApplied: true,
          costFen: 200,
          vetoTriggered: true,
          verdict: "rejected",
        },
      ],
    });
    expect(JSON.stringify(summary)).not.toMatch(/合规未通过|等待拍板/);
    expect(
      await evaluateBots(db, scope, "live", policies, "cases", "GET", { caseId }),
    ).toMatchObject({ items: [{ humanWaitExempt: true }] });
  });
  it.each(["orgId", "spaceId", "userId"] as const)(
    "isolates both tables by %s under the application login",
    async (key) => {
      const caseId = created.parse(await post("cases", sample)).id;
      await post("runs", { ...evaluation, caseId });
      const read = () =>
        db.query(
          "SELECT id FROM torchling_governance.a_bot_eval_cases UNION ALL SELECT id FROM torchling_governance.a_bot_eval_runs",
        );
      expect((await read()).rowCount).toBe(2);
      await bindScope(db, { ...scope, [key]: "other" });
      expect((await read()).rowCount).toBe(0);
    },
  );
});
