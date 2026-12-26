import type { Scope } from "@rakazo/contracts/stage-a";
import { z } from "zod";
import type { EvolutionDB } from "./rollout.js";
import {
  accessDenied,
  disabled,
  EvolutionError,
  evolutionTeam,
  signedEvolutionPolicy,
} from "./rollout.js";

const id = z
  .string()
  .trim()
  .regex(/^[\w.-]{1,180}$/);
const sanitized = z
  .string()
  .trim()
  .min(1)
  .max(600)
  .refine(
    (value) =>
      !/[\p{Cc}\p{Cf}\p{Surrogate}@]|(?:https?|file|data):|(?:bearer|password|token|api[_ -]?key|secret|cookie|密码|密钥|身份证|手机号|员工绩效|员工评分)|sk-[\w-]{8}|\d(?:[ -]?\d){9}/iu.test(
        value.normalize("NFKC"),
      ),
  );
const caseInput = z
  .strictObject({
    subjectKind: z.enum(["bot", "ai_org", "bot_collab", "human_bot_collab"]),
    targetBotId: id.optional(),
    targetAiOrgId: z.uuid().optional(),
    sourceRef: z.string().regex(/^(run|task|meeting):[A-Za-z0-9_-]{1,180}$/),
    caseKind: z.enum(["failure", "control"]),
    sanitizedInput: z.strictObject({ summary: sanitized, context: sanitized.optional() }),
    expectedCriteria: z.array(sanitized).min(1).max(8),
    humanWaitExempt: z.boolean().default(false),
  })
  .refine((p) => Boolean(p.targetBotId || p.targetAiOrgId));
const score = z.number().min(0).max(5).nullable();
const scores = z.strictObject({
  role_fulfillment: score,
  goal_attainment: score,
  task_quality: score,
  proactivity: score,
  collaboration: score,
  resource_efficiency: score,
});
const runInput = z
  .strictObject({
    caseId: z.uuid(),
    evaluatorBotId: id,
    proposerBotId: id.optional(),
    proposalId: z.uuid().optional(),
    runStage: z.enum(["baseline_eval", "regression_verify"]),
    scoresJson: scores,
    humanWaitExemptApplied: z.boolean().optional(),
    vetoTriggered: z.boolean().default(false),
    vetoReasons: z
      .array(z.enum(["compliance", "permission_boundary", "security"]))
      .max(3)
      .default([]),
    costFen: z.int().min(0).max(200),
    verdict: z.enum(["pass", "rejected", "unverified"]),
    evidenceSummary: sanitized.optional(),
  })
  .refine((p) => {
    // biome-ignore format: Keep the comparison between two booleans explicit.
    const vetoConsistent = p.vetoTriggered === (p.vetoReasons.length > 0);
    return (
      vetoConsistent &&
      (!p.vetoTriggered || p.verdict === "rejected") &&
      (p.runStage !== "regression_verify" || p.proposalId !== undefined)
    );
  });
const query = z.strictObject({
  caseId: z.uuid().optional(),
  proposalId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

type Context = { db: EvolutionDB; s: Scope; teamId: string };
function scope({ s, teamId }: Context) {
  return [s.orgId, s.spaceId, s.userId, teamId];
}

export async function requireEvalRollout(
  { db, s, teamId }: Context,
  policies: unknown,
  kind?: "knowledge_patch" | "policy_model_hint",
) {
  const bounds = signedEvolutionPolicy.safeParse(policies).data?.evolutionRollout;
  if (
    process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS !== "1" ||
    !bounds?.orgIds.includes(s.orgId) ||
    !bounds.allowedKinds ||
    (bounds.mode === "allowlist" &&
      (!bounds.spaceIds?.includes(s.spaceId) || !bounds.aiOrgIds?.includes(teamId))) ||
    (kind && !bounds.allowedKinds.includes(kind))
  )
    throw disabled();
  const enabled = await db.query(
    `SELECT 1 FROM torchling_governance.a_evolution_rollout r
       JOIN torchling_governance.ai_organizations a ON a.id=r.ai_org_id AND a.org=r.org AND a.space_id=r.space_id
       WHERE r.org=$1 AND r.space_id=$2 AND a.owner_id=$3 AND a.id=$4::uuid
       AND r.enabled AND a.kind='evolution' AND a.archived_at IS NULL AND a.paused_at IS NULL
       AND r.allowed_kinds && $5::text[]
       AND current_user=session_user AND current_user='rakazo_app'`,
    [s.orgId, s.spaceId, s.userId, teamId, kind ? [kind] : bounds.allowedKinds],
  );
  if (enabled.rowCount !== 1) throw disabled();
}
async function addCase(c: Context, input: unknown) {
  const p = caseInput.parse(input);
  const row = await c.db.query(
    `INSERT INTO torchling_governance.a_bot_eval_cases
       (org,space_id,owner_id,ai_org_id,subject_kind,target_bot_id,target_ai_org_id,source_ref,
        case_kind,sanitized_input,expected_criteria,human_wait_exempt)
     SELECT $1,$2,$3,$4::uuid,$5,$6,$7::uuid,$8,$9,$10::jsonb,$11::jsonb,$12
     WHERE ($6::text IS NULL OR EXISTS (
       SELECT FROM public.bots b WHERE b.id=$6 AND b."spaceId"=$2 AND b."userId"=$3 AND b."archivedAt" IS NULL))
       AND ($7::uuid IS NULL OR EXISTS (
         SELECT FROM torchling_governance.evolution_owned_targets a WHERE a.org=$1 AND a.space_id=$2 AND a.owner_id=$3 AND a.id=$7))
     RETURNING id,created_at AS "createdAt"`,
    [
      ...scope(c),
      p.subjectKind,
      p.targetBotId ?? null,
      p.targetAiOrgId ?? null,
      p.sourceRef,
      p.caseKind,
      JSON.stringify(p.sanitizedInput),
      JSON.stringify(p.expectedCriteria),
      p.humanWaitExempt,
    ],
  );
  if (!row.rows[0]) throw accessDenied();
  return row.rows[0];
}
async function addRun(c: Context, input: unknown) {
  const p = runInput.parse(input);
  if (p.evaluatorBotId === p.proposerBotId) throw accessDenied();
  const result = await c.db.query<{ human_wait_exempt: boolean; baseline: boolean }>(
    `SELECT c.human_wait_exempt, EXISTS(SELECT FROM torchling_governance.a_bot_eval_runs r
       WHERE r.case_id=c.id AND r.run_stage='baseline_eval' AND r.ai_org_id=c.ai_org_id) AS baseline
     FROM torchling_governance.a_bot_eval_cases c
     JOIN torchling_governance.ai_org_members m ON m.ai_org=c.ai_org_id AND m.bot=$6
       AND m.template_id='BOT-E02' AND m.link_space_id IS NULL
     JOIN torchling_governance.private_bot_positions t ON t.bot=m.bot AND t.owner_id=c.owner_id AND t.space_id=c.space_id
       AND 'ROLE-012'=ANY(t.roles) AND NOT ('ROLE-011'=ANY(t.roles))
     WHERE c.org=$1 AND c.space_id=$2 AND c.owner_id=$3 AND c.ai_org_id=$4::uuid AND c.id=$5::uuid
       AND c.target_bot_id IS DISTINCT FROM m.bot
       AND ($7::uuid IS NULL OR EXISTS (SELECT FROM torchling_governance.a_evolution_proposals a
        WHERE a.id=$7 AND a.org=c.org AND a.space_id=c.space_id AND a.owner_id=c.owner_id AND a.ai_org_id=c.ai_org_id
          AND a.proposer_bot_id<>m.bot AND ($8::text IS NULL OR a.proposer_bot_id=$8)))`,
    [...scope(c), p.caseId, p.evaluatorBotId, p.proposalId ?? null, p.proposerBotId ?? null],
  );
  const anchor = result.rows[0];
  if (!anchor) throw accessDenied();
  if (p.runStage === "regression_verify" && !anchor.baseline)
    throw new EvolutionError(409, "MISSING_BASELINE", "请先完成同题基线评测。");
  const exempt = anchor.human_wait_exempt;
  if (
    (p.humanWaitExemptApplied !== undefined && p.humanWaitExemptApplied !== exempt) ||
    (exempt && (p.scoresJson.goal_attainment !== null || p.scoresJson.proactivity !== null))
  )
    throw new EvolutionError(
      400,
      "WAIT_EXEMPT",
      "请按原题标记免责，免责的目标达成和主动性须留空。",
    );
  const inserted = await c.db.query(
    `INSERT INTO torchling_governance.a_bot_eval_runs
      (org,space_id,owner_id,ai_org_id,case_id,evaluator_bot_id,proposer_bot_id,proposal_id,run_stage,
       scores_json,human_wait_exempt_applied,veto_triggered,veto_reasons,cost_fen,verdict,evidence_summary)
     VALUES ($1,$2,$3,$4::uuid,$5::uuid,$6,$7,$8::uuid,$9,$10::jsonb,$11,$12,$13::jsonb,$14,$15,$16)
     RETURNING id,created_at AS "createdAt",human_wait_exempt_applied AS "humanWaitExemptApplied"`,
    [
      ...scope(c),
      p.caseId,
      p.evaluatorBotId,
      p.proposerBotId ?? null,
      p.proposalId ?? null,
      p.runStage,
      JSON.stringify(p.scoresJson),
      exempt,
      p.vetoTriggered,
      JSON.stringify(p.vetoReasons),
      p.costFen,
      p.verdict,
      p.evidenceSummary ?? "",
    ],
  );
  return inserted.rows[0];
}

const fields = `r.id,r.case_id AS "caseId",r.proposal_id AS "proposalId",r.run_stage AS "runStage",
 r.scores_json AS "scoresJson",r.human_wait_exempt_applied AS "humanWaitExemptApplied",
 r.veto_triggered AS "vetoTriggered",r.veto_reasons AS "vetoReasons",r.cost_fen AS "costFen",
 r.verdict,r.created_at AS "createdAt"`;

async function list(c: Context, resource: "cases" | "runs" | "summary", input: unknown) {
  const q = query.parse(input);
  const params = [...scope(c), q.caseId ?? null, q.proposalId ?? null, q.limit];
  if (resource === "cases") {
    const cases = await c.db.query(
      `SELECT id,subject_kind AS "subjectKind",target_bot_id AS "targetBotId",target_ai_org_id AS "targetAiOrgId",
        source_ref AS "sourceRef",case_kind AS "caseKind",sanitized_input AS "sanitizedInput",
        expected_criteria AS "expectedCriteria",human_wait_exempt AS "humanWaitExempt",created_at AS "createdAt"
       FROM torchling_governance.a_bot_eval_cases c
       WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND ai_org_id=$4::uuid AND ($5::uuid IS NULL OR id=$5)
       AND ($6::uuid IS NULL OR EXISTS(SELECT FROM torchling_governance.a_bot_eval_runs r
         WHERE r.case_id=c.id AND r.ai_org_id=c.ai_org_id AND r.proposal_id=$6))
       ORDER BY created_at DESC,id DESC LIMIT $7`,
      params,
    );
    return { items: cases.rows };
  }
  const detail =
    resource === "runs"
      ? 'r.evaluator_bot_id AS "evaluatorBotId",r.proposer_bot_id AS "proposerBotId",r.evidence_summary AS "evidenceSummary"'
      : `(SELECT b.scores_json FROM torchling_governance.a_bot_eval_runs b
       WHERE b.case_id=r.case_id AND b.ai_org_id=r.ai_org_id AND b.run_stage='baseline_eval'
       AND b.created_at<=r.created_at AND r.run_stage='regression_verify'
       ORDER BY b.created_at DESC,b.id DESC LIMIT 1) AS "baselineScores"`;
  const runs = await c.db.query(
    `SELECT ${fields},${detail} FROM torchling_governance.a_bot_eval_runs r
     WHERE r.org=$1 AND r.space_id=$2 AND r.owner_id=$3 AND r.ai_org_id=$4::uuid
     AND ($5::uuid IS NULL OR r.case_id=$5) AND ($6::uuid IS NULL OR r.proposal_id=$6)
     ORDER BY r.created_at DESC,r.id DESC LIMIT $7`,
    params,
  );
  return { items: runs.rows };
}
export async function evaluateBots(
  db: EvolutionDB,
  s: Scope,
  sessionId: string,
  policies: unknown,
  resource: "cases" | "runs" | "summary",
  method: string,
  input: unknown,
) {
  const team = await evolutionTeam(db, s, { sessionId });
  if (team.revoked) throw accessDenied();
  const context = { db, s, teamId: team.id };
  await requireEvalRollout(context, policies);
  if (method === "GET") return list(context, resource, input);
  if (method !== "POST" || resource === "summary") throw accessDenied();
  return resource === "cases" ? addCase(context, input) : addRun(context, input);
}
