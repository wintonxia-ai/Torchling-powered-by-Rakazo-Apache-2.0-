import { randomUUID } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { Pool, Prisma, PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { EvolutionDB, EvolutionTeam } from "@rakazo/db/stage-a";
import {
  accessDenied,
  adminRequired,
  append,
  bindScope,
  disabled,
  drift,
  EvolutionError,
  evolutionPersonalHome,
  evolutionRollout,
  evolutionTeam,
  requireCharterTarget,
  submitEvolution,
} from "@rakazo/db/stage-a";
import { getLogger } from "@rakazo/logging";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { transact } from "../../../torchling/stage-a-composition/status.js";
import { ensureOrganizationGroup } from "../../torchling-groups/index.js";
import type { Facts } from "./audit.js";
import { capture, facts, verifyPublished, versionFields } from "./audit.js";
import { prepareCharter } from "./charter-apply.js";
import { prepareMember } from "./member-apply.js";
import { metaContext, metaPreview } from "./meta-confirm.js";
import { prepareOrganization } from "./org-create-apply.js";
import { preparePosition } from "./position-apply.js";
import type { ProposalApply as Apply, Prepared, Session, Stored } from "./schemas.js";
import {
  auditSummary,
  confirmInput,
  diffMismatch,
  frozen,
  isLegacyApply,
  listInput,
  recompute,
  rejectInput,
  summary,
  transactionAdapter,
} from "./schemas.js";
import { prepareSkill, skillReadback } from "./skill-apply.js";
import {
  archiveStandards,
  prepareStandard,
  registerEnterprisePool,
  revokedAdmin,
} from "./standard-apply.js";
import { prepareWorkflow, workflowReview } from "./workflow-apply.js";

type Options = {
  org: string;
  origin: string;
  pool: Pool;
  session: (r: Request) => Promise<Session | null>;
  evolutionPool?: PrismaClient;
  policies?: unknown;
};
type Decision = {
  id: string;
  decision: "confirmed" | "rejected";
  actor_id: string;
  audit_event_id: string;
  request_id: string;
  diff_digest: string;
  scope_expansion_confirmed: boolean;
  result_ref: string | null;
  rollback_revision: string | null;
  reason: string;
  decided_at: Date;
  readback_json: unknown;
  decider: string;
};
type Command = z.infer<typeof confirmInput> | z.infer<typeof rejectInput>;
const expired = () =>
  new EvolutionError(410, "PROPOSAL_EXPIRED", "提案已过期。", "请重新提出草案", "expired");
const decided = (state: string) =>
  new EvolutionError(409, "ALREADY_DECIDED", "提案已有决定。", "刷新并查看记录", state);
const safeReadback = z.object({
  audit: facts.optional(),
  workflowId: z.string().optional(),
  edition: z.number().optional(),
  version: z.union([z.number(), z.string()]).optional(),
  title: z.string().optional(),
  spaceId: z.string().optional(),
  leaderBotId: z.string().optional(),
  leaderThreadId: z.string().optional(),
  teamName: z.string().optional(),
  memberCount: z.number().optional(),
  orgKind: z.enum(["custom", "coding", "evolution"]).optional(),
  beforeRevision: z.number().optional(),
  afterRevision: z.number().optional(),
  charterDigest: z.string().optional(),
  inFlightCount: z.number().optional(),
  enabled: z.boolean().optional(),
  routeSource: z.string().optional(),
  skillId: z.string().optional(),
  afterDigest: z.string().optional(),
  botIds: z.array(z.string()).optional(),
  scopeAfter: z.array(z.string()).optional(),
  privateOnly: z.boolean().optional(),
  botId: z.string().optional(),
  teamId: z.string().optional(),
  memberRevision: z.number().optional(),
  mode: z.string().optional(),
  roleId: z.string().optional(),
  revision: z.number().optional(),
  contentDigest: z.string().optional(),
  totalLength: z.number().optional(),
});
export function readbackOf(data: unknown) {
  return safeReadback.parse(z.object({ receipt: z.unknown() }).parse(data).receipt);
}
function link(row: Stored, ref?: string | null, data?: Record<string, unknown>) {
  const d = frozen(row);
  if (d.kind === "create_ai_org")
    return data && typeof data.leaderBotId === "string" && typeof data.spaceId === "string"
      ? "/w/workbench/" +
          encodeURIComponent(data.leaderBotId) +
          "?spaceId=" +
          encodeURIComponent(data.spaceId)
      : "/w/org/ai-orgs";
  if (d.kind === "org_charter") return "/w/org/ai-orgs?teamId=" + encodeURIComponent(d.teamId);
  if (d.kind === "enterprise_standard") return "/w/org/norms";
  const params = new URLSearchParams({ teamId: row.ai_org_id ?? "", proposalId: row.id });
  if (ref) params.set("target", ref);
  if (d.kind === "skill") return "/w/capability/skills?" + params;
  if (d.kind === "workflow" && row.ai_org_id && row.space_id) {
    params.set("orgId", row.ai_org_id);
    params.set("spaceId", row.space_id);
    return "/w/org/ai-workflow?" + params;
  }
  if (d.kind === "position") params.set("panel", "positions");
  return "/w/org/ai-orgs?" + params;
}
function authorized(row: Stored, s: Scope, t: EvolutionTeam) {
  if (
    (row.scope_kind === "personal_home") !== !!t.personal ||
    (!t.personal && row.ai_org_id !== t.id) ||
    (row.kind === "enterprise_standard" && (!t.admin || String(row.admin_epoch) !== t.epoch)) ||
    row.owner_id !== s.userId ||
    row.original_human_id !== s.userId ||
    row.required_approver_id !== s.userId ||
    row.proposer_bot_id !== t.leader ||
    row.thread_id !== t.thread
  )
    throw accessDenied();
}
function historyFields(row: Stored, d: Decision | undefined) {
  return {
    ...(d?.decision === "confirmed"
      ? versionFields(row.kind, readbackOf(d.readback_json).audit)
      : {}),
    decision: d?.decision ?? null,
    decidedAt: d?.decided_at.toISOString() ?? null,
    eventId: d?.audit_event_id ?? null,
    resultRef: d?.result_ref ?? null,
    linkUrl: d?.result_ref ? link(row, d.result_ref, readbackOf(d.readback_json)) : null,
  };
}
async function decision(db: EvolutionDB, id: string) {
  return (
    await db.query<Decision>(
      `SELECT d.*,u.name AS decider FROM torchling_governance.a_evolution_decisions d
 JOIN public."user" u ON u.id=d.actor_id WHERE d.proposal_id=$1::uuid`,
      [id],
    )
  ).rows[0];
}
export function replayOf(row: Stored, d: Decision | undefined, command: Command, userId: string) {
  if (
    !d ||
    d.actor_id !== userId ||
    d.request_id !== command.requestId ||
    d.diff_digest !== command.diffDigest ||
    d.decision !== row.state ||
    ("confirm" in command
      ? d.decision !== "confirmed" || d.scope_expansion_confirmed !== command.confirmScopeExpansion
      : d.decision !== "rejected" || command.reason !== d.reason)
  )
    throw decided(row.state);
  return receipt(
    row,
    d.id,
    d.audit_event_id,
    d.result_ref,
    d.rollback_revision,
    d.decision === "confirmed" ? readbackOf(d.readback_json) : {},
    true,
  );
}
function receipt(
  row: Stored,
  decisionId: string,
  eventId: string,
  resultRef: string | null,
  rollbackRevision: string | null,
  readback: Record<string, unknown>,
  replayed = false,
) {
  const common = { proposalId: row.id, decisionId, eventId, replayed };
  if (!resultRef) return { ...common, rejected: true as const };
  return {
    ...common,
    ...versionFields(row.kind, readback.audit),
    applied: true as const,
    kind: row.kind,
    resultRef,
    rollbackRevision,
    readback,
    linkUrl: link(row, resultRef, readback),
  };
}
async function readOnly(
  c: Context,
  config: Options,
  session: Session,
  scope: Scope,
  action: "list" | "history" | "record",
) {
  const { pool, policies } = config;
  return transact(pool, scope, async (db) => {
    const personal =
      action === "record"
        ? !!(
            await db.query(
              "SELECT FROM torchling_governance.personal_workspaces WHERE org=$1 AND space=$2 AND uid=$3",
              [scope.orgId, scope.spaceId, scope.userId],
            )
          ).rows.length
        : c.req.query("scopeKind") === "personal_home";
    const t = await (personal ? evolutionPersonalHome : evolutionTeam)(db, scope, {
      sessionId: session.sessionId,
    });
    if (t.revoked) throw accessDenied();
    const serverNow = new Date().toISOString();
    if (action === "record") {
      const row = (
        await db.query<Stored>(
          "SELECT * FROM torchling_governance.a_evolution_proposals WHERE id=$1::uuid",
          [z.uuid().parse(c.req.param("id"))],
        )
      ).rows[0];
      if (!row)
        throw personal && t.epoch !== "1"
          ? revokedAdmin()
          : personal && !t.admin
            ? adminRequired()
            : accessDenied();
      if (row.kind === "org_charter")
        await requireCharterTarget({ s: scope, db, team: t, policies }, row.ai_org_id ?? undefined);
      authorized(row, scope, t);
      if (row.state === "pending") throw new EvolutionError(409, "PENDING", "提案仍在待决中。");
      const d = await decision(db, row.id);
      return {
        ...summary(row, t.name),
        serverNow,
        ...historyFields(row, d),
        deciderName: d?.decider ?? null,
        rollbackRevision: d?.rollback_revision ?? null,
        diffSummary: frozen(row),
      };
    }
    const q = listInput.parse(c.req.query());
    if (
      (personal && q.teamId !== undefined) ||
      (q.teamId && t.id !== q.teamId) ||
      (q.spaceId && scope.spaceId !== q.spaceId) ||
      (q.leader && q.leader !== t.leader) ||
      (q.threadId && q.threadId !== t.thread)
    )
      throw accessDenied();
    const history = action === "history";
    if (
      history
        ? personal
          ? !q.spaceId
          : !q.teamId
        : !q.spaceId || (!q.teamId && (!q.leader || !q.threadId))
    )
      throw new EvolutionError(400, "INVALID_SCOPE", "请指定目标组织或主会话。");
    const kinds = history
      ? []
      : (await evolutionRollout(db, scope, personal ? null : t.id, policies)).filter(
          (k) => k !== "enterprise_standard" || t.admin,
        );
    if (!history && !kinds.length) throw disabled();
    const keys = [personal ? null : t.id, t.leader, t.thread, history, kinds];
    const match = personal
      ? "scope_kind='personal_home' AND $1::uuid IS NULL" +
        (t.admin ? "" : " AND kind<>'enterprise_standard'")
      : "scope_kind='ai_org' AND ai_org_id=$1::uuid";
    const where = ` FROM torchling_governance.a_evolution_proposals p WHERE ${match} AND proposer_bot_id=$2 AND thread_id=$3 AND
 (($4::boolean AND state<>'pending') OR (NOT $4 AND state='pending' AND expires_at>clock_timestamp() AND kind=ANY($5::text[])))`;
    const total = Number((await db.query("SELECT count(*) AS total" + where, keys)).rows[0]?.total);
    const page = (
      await db.query<Stored>(
        "SELECT p.*" +
          where +
          ` AND ($6::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM torchling_governance.a_evolution_proposals WHERE id=$6::uuid AND ${match}))
 ORDER BY created_at DESC,id DESC LIMIT $7`,
        [...keys, q.cursor ?? null, q.limit + 1],
      )
    ).rows;
    const items = [];
    for (const row of page.slice(0, q.limit)) {
      authorized(row, scope, t);
      const item = summary(row, t.name);
      items.push(history ? { ...item, ...historyFields(row, await decision(db, row.id)) } : item);
    }
    return {
      serverNow,
      scopeKind: q.scopeKind,
      teamId: personal ? null : t.id,
      items,
      nextCursor: page.length > q.limit ? page[q.limit - 1]!.id : null,
      ...(history ? { total } : { enabled: true, teamName: t.name, totalPending: total }),
    };
  });
}
async function audit(
  c: Apply,
  accepted: Pick<Facts, "objectRef" | "before" | "after" | "digest"> | undefined,
) {
  const { db, team, row, s, requestId } = c;
  if (!accepted)
    return (
      await append(
        db,
        s,
        s.threadId,
        requestId,
        "evolution-rejected",
        {
          id: row.ai_org_id ?? row.target_ref,
          rev: String(team.revision),
          digest: row.diff_digest,
        },
        row.id,
      )
    ).event_id;
  const key = [s.orgId, s.spaceId, s.threadId],
    eventId = randomUUID();
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify(key)]);
  const written = await db.query(
    `INSERT INTO torchling_governance.a_event
 (org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,rev_before,rev_after,digest,detail_ref,recipient_ref,permitted_diff)
 SELECT $1,$2,$3,n.seq+x.part,x.id,$4,x.kind,$5,$6,$7::bigint,$14::bigint,$8,x.detail,$5,CASE WHEN x.part=1 THEN $9::text END
 FROM (SELECT coalesce(max(seq),0) AS seq FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3) n
 CROSS JOIN (VALUES(1,$10::uuid,'confirm',$11::text),(2,$12::uuid,'notice',$13::text)) x(part,id,kind,detail) RETURNING event_id`,
    [
      ...key,
      requestId,
      s.userId,
      accepted.objectRef,
      accepted.before,
      accepted.digest,
      auditSummary(row),
      eventId,
      row.id,
      randomUUID(),
      "evo_" + row.kind,
      accepted.after,
    ],
  );
  if (written.rowCount !== 2) throw drift();
  return eventId;
}
async function prepare(c: Apply) {
  if (!isLegacyApply(c)) {
    if (c.row.kind === "create_ai_org") return prepareOrganization(c);
    if (c.row.kind === "org_charter") return prepareCharter(c);
    if (c.row.kind === "enterprise_standard") return prepareStandard(c);
    throw drift();
  }
  switch (c.row.kind) {
    case "workflow":
      return prepareWorkflow(c);
    case "skill":
      return prepareSkill(c);
    case "member_bot":
      return prepareMember(c);
    case "position":
      return preparePosition(c);
  }
}
async function decide(c: Apply, cmd: Command) {
  const { db, s, row, decisionId } = c;
  const scopeConfirmed = "confirm" in cmd && cmd.confirmScopeExpansion;
  if ("confirm" in cmd && row.requires_scope_expansion && !scopeConfirmed)
    throw new EvolutionError(
      400,
      "SCOPE_EXPANSION_UNCONFIRMED",
      "扩大技能可用范围前，请先勾选独立核准确认。",
      "勾选范围核准后重试",
      "pending",
    );
  const meta =
    "confirm" in cmd ? await metaContext(db, s, c.team, row, c.session, c.policies) : undefined;
  const complete =
    meta && "confirm" in cmd
      ? await submitEvolution.consumeCreation(db, meta.facts, cmd.metaToken, c.requestId)
      : undefined;
  const prepared: Prepared | undefined = "confirm" in cmd ? await prepare(c) : undefined;
  const governance =
    row.kind === "create_ai_org" ||
    row.kind === "org_charter" ||
    row.kind === "enterprise_standard";
  const proof = prepared && isLegacyApply(c) ? await capture(c, prepared) : undefined;
  const eventId = await audit(
    c,
    prepared && governance
      ? {
          objectRef:
            row.ai_org_id ??
            (row.kind === "create_ai_org" ? String(prepared.readback.teamId) : row.target_ref),
          before: Number(row.base_revision),
          after: prepared.standard?.revision ?? Number(row.base_revision) + 1,
          digest: row.diff_digest,
        }
      : proof,
  );
  const r = prepared?.review;
  const state = prepared ? "confirmed" : "rejected";
  const readback = prepared ? safeReadback.parse({ ...prepared.readback, audit: proof }) : {};
  const saved = await db.query(
    `INSERT INTO torchling_governance.a_evolution_decisions
 (id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,scope_expansion_confirmed,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,
 result_ref,rollback_revision,readback_json,reason,scope_kind,proposal_kind,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 VALUES($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7,$8::uuid,$9,$10,$11::uuid,$12,$13,$14,$15::uuid,$16::int,$17::int,$18,$19,$20,$21::jsonb,$22,$23,$24,$25,$26::int,$27,$28,$29) RETURNING id`,
    [
      decisionId,
      row.id,
      s.orgId,
      s.spaceId,
      row.ai_org_id,
      s.userId,
      state,
      cmd.requestId,
      row.diff_digest,
      scopeConfirmed,
      eventId,
      r?.id ?? null,
      r?.basis_digest ?? null,
      r?.preview_digest ?? null,
      r?.workflowId ?? null,
      r?.edition ?? null,
      r?.version ?? null,
      r?.contentDigest ?? null,
      prepared?.resultRef ?? null,
      prepared?.rollbackRevision ?? null,
      JSON.stringify({ receipt: readback, rollbackSnapshot: prepared?.rollbackSnapshot }),
      "reason" in cmd ? cmd.reason : "",
      row.scope_kind ?? "ai_org",
      row.kind,
      prepared?.charterDigest ?? null,
      prepared?.standard?.revision ?? null,
      prepared?.standard?.version ?? null,
      prepared?.standard?.enabled ?? null,
      prepared?.standard?.digest ?? null,
    ],
  );
  if (saved.rowCount !== 1) throw drift();
  await prepared?.publish(eventId);
  if (complete) {
    if (!prepared?.resultRef) throw drift();
    await complete(prepared.resultRef);
  }
  if (proof && isLegacyApply(c)) await verifyPublished(c, proof);
  const closed = await db.query(
    "UPDATE torchling_governance.a_evolution_proposals SET state=$2,updated_at=clock_timestamp() WHERE id=$1::uuid AND state='pending' RETURNING id",
    [row.id, state],
  );
  if (closed.rowCount !== 1) throw drift();
  await db.query("SELECT pg_notify('a_live',$1)", [eventId]);
  return receipt(
    row,
    decisionId,
    eventId,
    prepared?.resultRef ?? null,
    prepared?.rollbackRevision ?? null,
    readback,
  );
}

export async function persistExpiry(db: EvolutionDB, s: Scope, row: Stored) {
  const expiredRow = await db.query(
    "UPDATE torchling_governance.a_evolution_proposals SET state='expired',updated_at=clock_timestamp() WHERE id=$1::uuid AND state='pending' AND expires_at<=clock_timestamp() RETURNING id",
    [row.id],
  );
  if (expiredRow.rowCount !== 1) return false;
  await append(
    db,
    s,
    s.threadId,
    row.id,
    "evolution-expired",
    { id: row.ai_org_id ?? row.target_ref, rev: "1", digest: row.diff_digest },
    row.id,
  );
  return true;
}
async function locked(
  tx: Prisma.TransactionClient,
  initial: Scope,
  session: Session,
  id: string,
  policies: unknown,
  command?: Command,
) {
  const db = transactionAdapter(tx);
  await bindScope(db, initial);
  const role = await db.query(
    "SELECT EXISTS(SELECT FROM torchling_governance.personal_workspaces WHERE org=$1 AND space=$2 AND uid=$3) AS personal WHERE current_user=session_user AND current_user='rakazo_stage_a_evolution' AND current_setting('TimeZone')='UTC'",
    [initial.orgId, initial.spaceId, initial.userId],
  );
  if (role.rowCount !== 1) throw accessDenied();
  const personal = role.rows[0]?.personal === true;
  const authority = { sessionId: session.sessionId };
  if (personal) {
    const t = await evolutionPersonalHome(db, initial, authority);
    const s = { ...initial, botId: t.leader, threadId: t.thread };
    if (t.epoch && t.epoch !== "1" && (await archiveStandards(db, s, BigInt(t.epoch), id)))
      return { error: revokedAdmin() };
  }
  const row =
    (
      await db.query<Stored>(
        "SELECT * FROM torchling_governance.a_evolution_proposals WHERE id=$1::uuid FOR UPDATE",
        [id],
      )
    ).rows[0] ??
    (
      await db.query<Stored>(
        "SELECT * FROM torchling_governance.a_evolution_proposals WHERE id=$1::uuid AND state<>'pending'",
        [id],
      )
    ).rows[0];
  const team = personal
    ? await evolutionPersonalHome(db, initial, authority)
    : await evolutionTeam(db, initial, { ...authority, lock: true });
  if (!row)
    throw personal && team.epoch !== "1"
      ? revokedAdmin()
      : personal && !team.admin
        ? adminRequired()
        : accessDenied();
  if (
    row.kind === "enterprise_standard" &&
    (!team.admin || String(row.admin_epoch) !== team.epoch)
  ) {
    await archiveStandards(
      db,
      { ...initial, botId: team.leader, threadId: team.thread },
      BigInt(team.epoch ?? "1"),
      id,
    );
    return { error: revokedAdmin() };
  }
  const s = { ...initial, botId: team.leader, threadId: team.thread };
  authorized(row, s, team);
  if (team.revoked) {
    if (row.state === "pending")
      await db.query(
        "UPDATE torchling_governance.a_evolution_proposals SET state='revoked',updated_at=clock_timestamp() WHERE id=$1::uuid AND state='pending'",
        [id],
      );
    return { error: accessDenied() };
  }
  if (row.kind === "org_charter")
    await requireCharterTarget({ db, s, team, policies }, row.ai_org_id ?? undefined);
  if (!(await evolutionRollout(db, s, personal ? null : team.id, policies)).includes(row.kind))
    throw disabled();
  if (row.state === "expired") return { error: expired() };
  if (row.state === "revoked") throw accessDenied();
  if (row.state === "superseded")
    throw new EvolutionError(
      409,
      "PROPOSAL_SUPERSEDED",
      "提案已被新稿取代。",
      "请查看新提案",
      row.state,
    );
  if (row.state !== "pending") {
    if (!command) throw decided(row.state);
    return { s, response: replayOf(row, await decision(db, id), command, s.userId) };
  }
  if (await persistExpiry(db, s, row)) return { error: expired() };
  if (command && command.diffDigest !== row.diff_digest) throw diffMismatch();
  const context = { s, team, db, policies, confirmation: true };
  const plan = await recompute(context, row);
  if (!command) {
    const intentReview =
      row.kind === "workflow" ? await workflowReview(context, row, "preview") : undefined;
    return {
      s,
      response: {
        ...summary(row, team.name),
        serverNow: new Date().toISOString(),
        targetUrl: link(row),
        intentReview,
        meta: await metaPreview(db, s, team, row, session, policies),
        diffSummary: frozen(row),
      },
    };
  }
  return {
    s,
    response: await decide(
      {
        ...context,
        tx,
        plan,
        row,
        session,
        decisionId: randomUUID(),
        requestId: command.requestId,
      },
      command,
    ),
  };
}
async function respond(
  c: Context,
  config: Options,
  action: "preview" | "confirm" | "reject" | "history" | "record" | "list",
) {
  c.header("Cache-Control", "private, no-store");
  const req = c.req.raw;
  try {
    if (
      !req.headers.get("cookie") ||
      ["authorization", "x-api-key", "x-rakazo-api-key", "x-rakazo-bot-id", "x-service-token"].some(
        (k) => req.headers.has(k),
      )
    )
      throw accessDenied();
    if (
      req.method === "POST" &&
      (req.headers.get("origin") !== config.origin ||
        req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    )
      throw accessDenied();
    const session = await config.session(req);
    if (!session?.sessionId || session.actor.spaceId !== req.headers.get("x-rakazo-space-id"))
      throw accessDenied();
    const { userId, spaceId } = session.actor;
    const scope: Scope = {
      orgId: config.org,
      userId,
      spaceId,
      threadId: "evolution",
      botId: "evolution",
      channel: "native",
    };
    if (action === "record" || action === "list" || action === "history")
      return c.json(await readOnly(c, config, session, scope, action));
    const id = z.uuid().parse(c.req.param("id"));
    if (!config.evolutionPool || process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS !== "1")
      throw disabled();
    const command =
      action === "preview"
        ? undefined
        : (action === "confirm" ? confirmInput : rejectInput).parse(await req.json());
    const outcome = await runAsTenant(session.actor, () =>
      config.evolutionPool!.$transaction(
        (tx) => locked(tx, scope, session, id, config.policies, command),
        { timeout: 20000 },
      ),
    );
    if (outcome.error) throw outcome.error;
    const { response, s } = outcome;
    if ("applied" in response && response.applied) {
      if (response.kind === "create_ai_org") {
        const { teamId, spaceId } = response.readback;
        if (typeof teamId === "string" && typeof spaceId === "string") {
          try {
            await ensureOrganizationGroup(
              config.pool,
              undefined,
              { org: config.org, spaceId, userId },
              teamId,
              session.sessionId,
            );
          } catch {
            // The proposal already committed. The owner's next inbox read can retry.
            getLogger().warn("evolution.org_default_group_failed");
          }
        }
      }
      const status =
        response.kind === "skill"
          ? await skillReadback(config.pool, s, session.sessionId, response.readback)
          : { readbackStatus: "verified" };
      return c.json({ ...response, ...status });
    }
    return c.json(response);
  } catch (error) {
    const e =
      error instanceof EvolutionError
        ? error
        : error instanceof SyntaxError || error instanceof z.ZodError
          ? new EvolutionError(400, "INVALID_INPUT", "请核对参数格式。")
          : error instanceof ClientError && error.kind === "FORBIDDEN"
            ? accessDenied()
            : new EvolutionError(409, "REVALIDATION_FAILED", "权限、审查或当前版本未通过核验。");
    return c.json(
      {
        ok: false,
        code: e.code,
        message: e.message,
        currentState: e.currentState,
        nextAction: e.nextAction,
      },
      e.status,
    );
  }
}
export const evolutionBase = "/api/v1/torchling/stage-a/evolution-proposals";
export function mountEvolutionProposals(app: Hono, config: Options) {
  registerEnterprisePool(config.org, config.evolutionPool);
  const base = evolutionBase;
  app.get(base, (c) => respond(c, config, "list"));
  app.get(base + "/history", (c) => respond(c, config, "history"));
  for (const action of ["record", "preview"] as const)
    app.get(base + "/:id/" + action, (c) => respond(c, config, action));
  for (const action of ["confirm", "reject"] as const)
    app.post(base + "/:id/" + action, (c) => respond(c, config, action));
}
