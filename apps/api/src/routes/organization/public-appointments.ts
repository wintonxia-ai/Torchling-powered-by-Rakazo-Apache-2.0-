import { createHash, randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { fenceAppointment } from "../torchling-documents/revocation-sync.js";
import { templateRef, validPlatform } from "../torchling-org/template-source.js";

const path = "/api/v1/torchling/governance/appointments";
const requestSchema = z.strictObject({
  action: z.literal("request"),
  templateRef: templateRef.optional(),
  id: z.uuid(),
  target: z.uuid(),
  operation: z.enum(["appoint", "change", "retire"]),
  position: z.uuid().nullable(),
  baseVersion: z.number().int().nonnegative().max(2147483646),
  validUntil: z.number().int().positive().safe(),
  reason: z.string().trim().min(1).max(500),
});
const stepSchema = z.strictObject({
  action: z.enum(["approve", "reject", "withdraw"]),
  id: z.uuid(),
  reason: z.string().trim().min(1).max(500).optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const managementSchema = z.strictObject({
  action: z.enum(["suspend", "revoke"]),
  id: z.uuid(),
  version: z.number().int().positive().max(2147483646),
  nonce: z.uuid(),
  reason: z.string().trim().min(1).max(500),
});
const commands = z.discriminatedUnion("action", [requestSchema, stepSchema, managementSchema]);
type Tx = Pick<Pool, "query">;
type Session = { actor: Actor; sessionId: string };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const operation = z.strictObject({ resource: z.string(), tool: z.string(), action: z.string() });
const supportedOps = new Set([
  "project-draft/drafts/append",
  "project-draft/drafts/download",
  "task-transcript/tasks/read",
]);

async function managePost(tx: Tx, session: Session, cmd: z.infer<typeof managementSchema>) {
  const sid = session.sessionId;
  const org = companyWorkspaceOrg();
  if (
    !org ||
    !(
      await tx.query(
        "SELECT 1 FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$2 AND e.user_id=$3",
        [sid, org, session.actor.userId],
      )
    ).rowCount
  )
    return { error: "ADMIN_REQUIRED" };
  const transition = async (apply: boolean) =>
    (
      await tx.query(
        "SELECT torchling_governance.manage_public_post($1,$2,$3,$4,$5,$6,$7) AS result",
        [sid, cmd.id, cmd.action, cmd.reason, cmd.version, cmd.nonce, apply],
      )
    ).rows[0].result;
  const plan = await transition(false);
  if (plan.error || plan.replay) return plan;
  // gov_subjects intentionally excludes revoked services. Fence before retiring
  // the locked current appointment, with its server-resolved shared scope.
  await tx.query("SELECT set_config('app.space_id',$1,true)", [plan.shared]);
  await fenceAppointment(tx, sid, plan.appointment, session.actor.userId);
  return transition(true);
}

async function humanFor(tx: Tx, session: Session) {
  const { rows } = await tx.query<{ principal_id: string | null; admin: boolean }>(
    "SELECT * FROM torchling_governance.gov_identity($1)",
    [session.sessionId],
  );
  return rows[0];
}
// Keep history and decisions independent of admission to a new appointment.
const eligibleSubjects = `SELECT b.id,b.name,b.version,b."positionId"
  FROM torchling_governance.gov_subjects($1) b
  WHERE b.status IN ('pending','active') AND EXISTS (
    SELECT FROM torchling_governance.gov_employee($1) e
    JOIN torchling_governance.public_chat_state s ON s.org=e.org_id AND s.bot=b.bot
    WHERE s.reason IS NULL
    UNION ALL
    SELECT FROM torchling_governance.gov_employee($1) e
    JOIN torchling_governance.visible_workspaces(e.org_id,e.user_id) v ON v.id=e.scope_id
    WHERE v.kind='project' AND v.manager AND e.admin AND b.status='active')`;

async function positions(tx: Tx, sid: string, id: string | null) {
  return (await tx.query("SELECT * FROM torchling_governance.gov_positions($1,$2)", [sid, id]))
    .rows;
}
function admissible(role: Awaited<ReturnType<typeof positions>>[number]) {
  if (
    !role ||
    role.requires_approval.length ||
    ![
      role.code,
      role.name,
      role.goal,
      role.responsibilities,
      role.exclusions,
      ...role.tasks,
      ...role.deliverables,
    ].every((v) => typeof v === "string" && v.trim().length && v !== "*")
  )
    return false;
  const parsed = z.array(operation).min(1).safeParse(role.operations);
  return (
    parsed.success &&
    parsed.data.every(
      (op) =>
        supportedOps.has([op.resource, op.tool, op.action].join("/")) &&
        !Object.values(op).some((v) => v.includes("/")),
    )
  );
}
export function mountPublicAppointments(
  app: Hono,
  pool: Pool,
  origin: string,
  auth: Pick<Auth, "hasRecentIdentityConfirmation">,
  sessionFor: (r: Request) => Promise<Session | null>,
) {
  app.get(path, async (c) => {
    c.header("cache-control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "Sign in required" }, 401);
    const botId = z.string().min(1).max(160).optional().safeParse(c.req.query("botId"));
    if (!botId.success) return c.json({ error: "Invalid bot" }, 400);
    const after = z.uuid().optional().safeParse(c.req.query("after"));
    if (!after.success) return c.json({ error: "Invalid cursor" }, 400);
    const tx = await pool.connect();
    let discard = false;
    try {
      await tx.query("BEGIN");
      const queue = c.req.query("queue");
      const org = companyWorkspaceOrg();
      if (org && (queue || !botId.data)) {
        const access = await tx.query(
          `SELECT CASE WHEN EXISTS(SELECT FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$3 AND e.user_id=$4)
            THEN torchling_governance.workspace_post_access($1,$2) ELSE 'ADMIN_REQUIRED' END AS code`,
          [session.sessionId, false, org, session.actor.userId],
        );
        const code = access.rows[0].code;
        if (code) {
          await tx.query("ROLLBACK");
          return c.json({ error: code, code }, 403);
        }
      }
      const h = await humanFor(tx, session);
      if (!h || (queue && (!h.admin || !["pending", "processed"].includes(queue)))) {
        await tx.query("ROLLBACK");
        return c.json({ error: "ADMIN_REQUIRED", code: "ADMIN_REQUIRED" }, 403);
      }
      const sid = session.sessionId;
      if (botId.data !== undefined) {
        const { rows } = await tx.query(
          `SELECT v.name,v.revision FROM torchling_governance.gov_subjects($1) b
           JOIN torchling_governance.gov_positions($1,NULL) v ON v.id=b."positionId"
           WHERE b.status='active' AND b.bot=$2`,
          [sid, botId.data],
        );
        await tx.query("COMMIT");
        return c.json({ botId: botId.data, position: rows[0] ?? null });
      }
      const choices = await tx.query(`${eligibleSubjects} ORDER BY b.name,b.id`, [sid]);
      const roles = await positions(tx, sid, null);
      // Company admins may inspect the queue. Only an enrolled approver may decide.
      let canDecide: boolean | undefined;
      if (queue) {
        canDecide =
          !org ||
          (
            await tx.query<{ allowed: boolean }>(
              "SELECT torchling_governance.workspace_org_public_post_approver($1) AS allowed",
              [sid],
            )
          ).rows[0]?.allowed === true;
      }
      const page = (cursor: string | null) =>
        tx.query(
          `SELECT item - 'pendingCount' - 'expiredCount' AS item,
                  item->'pendingCount' AS pending, item->'expiredCount' AS expired
           FROM torchling_governance.gov_requests($1,$2,$3,NULL) AS items(item)`,
          [sid, queue || null, cursor],
        );
      const { rows } = await page(after.data ?? null);
      // A stale cursor can land after the last remaining request.
      const totals =
        queue === "pending" && after.data && !rows.length ? (await page(null)).rows[0] : rows[0];
      await tx.query("COMMIT");
      return c.json({
        canDecide,
        ...(queue === "pending" && {
          pendingCount: totals?.pending ?? 0,
          expiredCount: totals?.expired ?? 0,
        }),
        subjects: choices.rows,
        positions: roles.filter(admissible).map((r) => ({
          id: r.id,
          name: r.name,
          revision: r.revision,
          goal: r.goal,
          tasks: r.tasks,
          operations: r.operations,
        })),
        requests: rows.slice(0, 25).map((r) => r.item),
        next: rows.length > 25 ? rows[24].item.id : null,
      });
    } catch (e) {
      try {
        await tx.query("ROLLBACK");
      } catch {
        discard = true;
      }
      throw e;
    } finally {
      tx.release(discard);
    }
  });
  app.get(`${path}/:id`, async (c) => {
    c.header("cache-control", "no-store");
    const id = z.uuid().safeParse(c.req.param("id"));
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "Sign in required" }, 401);
    if (!id.success) return c.json({ error: "Unavailable" }, 404);
    const tx = await pool.connect();
    let discard = false;
    try {
      await tx.query("BEGIN");
      const h = await humanFor(tx, session);
      const { rows } = h
        ? await tx.query(
            "SELECT gov_requests AS item FROM torchling_governance.gov_requests($1,NULL,NULL,$2)",
            [session.sessionId, id.data],
          )
        : { rows: [] };
      await tx.query("COMMIT");
      return rows.length ? c.json(rows[0].item) : c.json({ error: "Unavailable" }, 404);
    } catch (e) {
      try {
        await tx.query("ROLLBACK");
      } catch {
        discard = true;
      }
      throw e;
    } finally {
      tx.release(discard);
    }
  });
  app.use(path, requestBodyLimit(8192));
  app.post(path, async (c) => {
    c.header("cache-control", "no-store");
    if (
      c.req.header("origin") !== new URL(origin).origin ||
      !c.req.header("content-type")?.startsWith("application/json")
    )
      return c.json({ error: "Invalid origin" }, 403);
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "Sign in required" }, 401);
    const parsed = commands.safeParse(parseJson(await c.req.text()));
    if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
    const cmd = parsed.data;
    if (cmd.action === "reject" && !cmd.reason) return c.json({ error: "请填写驳回理由" }, 400);
    if (
      cmd.action !== "request" &&
      !(await auth.hasRecentIdentityConfirmation({
        userId: session.actor.userId,
        sessionId: session.sessionId,
      }))
    )
      return c.json({ error: "Confirm identity", code: "CONFIRM_IDENTITY_REQUIRED" }, 403);
    const tx = await pool.connect(),
      trace = randomUUID();
    let discard = false;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout='1s'");
      if ("nonce" in cmd) {
        const result = await managePost(tx, session, cmd);
        if (result.error) {
          await tx.query("ROLLBACK");
          return c.json(
            { error: result.error, code: result.error },
            result.error === "POST_CONFLICT" ? 409 : 403,
          );
        }
        await tx.query("COMMIT");
        return c.json(result);
      }
      const human = await humanFor(tx, session);
      const sid = session.sessionId;
      let digest: string | null = null;
      if (human && cmd.action === "request") {
        if (cmd.operation === "retire") {
          const { rows } = await tx.query(
            `SELECT 1 FROM torchling_governance.gov_employee($1) e
           JOIN torchling_governance.visible_workspaces(e.org_id,e.user_id) v ON v.id=e.scope_id
           WHERE v.kind='shared' OR (v.kind='project' AND v.manager AND e.admin)`,
            [sid],
          );
          if (!rows.length) {
            await tx.query("ROLLBACK");
            return c.json({ error: "无权在此空间提交卸任申请" }, 403);
          }
        }
        const ref = cmd.templateRef;
        if (ref) {
          const allowed =
            ref.kind === "platform"
              ? validPlatform(ref, "role-templates")
              : (
                  await tx.query(
                    "SELECT torchling_governance.org_template_enabled($1::uuid,'role-templates',$2::int,NULL) AS enabled",
                    [ref.id, ref.revision],
                  )
                ).rows[0]?.enabled;
          if (!allowed) {
            await tx.query("ROLLBACK");
            return c.json({ error: "模板已变更或停用，请重新选择" }, 409);
          }
        }
        const role = cmd.position ? (await positions(tx, sid, cmd.position))[0] : null;
        if (!cmd.position || admissible(role))
          digest = hash([
            new URL(origin).origin,
            cmd.id,
            human.principal_id,
            session.actor.spaceId,
            cmd.target,
            cmd.operation,
            cmd.baseVersion,
            cmd.validUntil,
            role?.definition ?? null,
            cmd.reason,
          ]);
      }
      // The database locks and rechecks the actor, target and roster before
      // changing status. Only business denials are caught in its subtransaction.
      const {
        rows: [{ result }],
      } = await tx.query(
        "SELECT torchling_governance.gov_transition($1,$2::jsonb,$3,$4) AS result",
        [sid, JSON.stringify(cmd), digest, trace],
      );
      // gov_transition holds FOR UPDATE on the principal and roster until COMMIT.
      // Use a fresh statement snapshot after any lock wait. Roll back the provisional
      // request and its acceptance audit together if the target is no longer eligible.
      if (cmd.action === "request" && !result.error && result.replay !== true) {
        const eligible = await tx.query(`${eligibleSubjects} AND b.id=$2::uuid`, [sid, cmd.target]);
        if (eligible.rows.length !== 1) {
          await tx.query("ROLLBACK");
          return c.json({ traceId: trace, error: "SUBJECT_INACTIVE" }, 409);
        }
      }
      if (cmd.action === "approve" && !result.error && result.replay !== true) {
        await fenceAppointment(tx, sid, cmd.id, session.actor.userId);
      }
      await tx.query("COMMIT");
      return result.error
        ? c.json(
            { traceId: trace, error: result.error, code: result.error },
            result.status as 403 | 404 | 409,
          )
        : c.json({ traceId: trace, ...result });
    } catch (e) {
      try {
        await tx.query("ROLLBACK");
      } catch {
        discard = true;
      }
      if (
        "nonce" in cmd &&
        ["23505", "23514", "55P03", "40P01", "40001"].includes((e as { code?: string }).code ?? "")
      )
        return c.json({ error: "POST_CONFLICT", code: "POST_CONFLICT" }, 409);
      throw e;
    } finally {
      tx.release(discard);
    }
  });
}
