import { createHash, randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";

const path = "/api/v1/torchling/governance/appointments";
const requestSchema = z.strictObject({
  action: z.literal("request"),
  id: z.uuid(),
  target: z.uuid(),
  operation: z.enum(["appoint", "change", "retire"]),
  position: z.uuid().nullable(),
  baseVersion: z.number().int().nonnegative().max(2147483646),
  validUntil: z.number().int().positive().safe(),
  reason: z.string().trim().min(1).max(500),
});
const stepSchema = z.strictObject({
  action: z.enum(["approve", "reject"]),
  id: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const commands = z.discriminatedUnion("action", [requestSchema, stepSchema]);
type Command = z.infer<typeof commands>;
type Tx = Pick<Pool, "query">;
type Session = { actor: Actor; sessionId: string };
type Human = {
  principal_id: string | null;
  person_id: string | null;
  user_id: string;
  mandate: string;
  admin: boolean;
};
type Appointment = {
  id: string;
  target: string;
  space_id: string;
  requested_by: string;
  operation: string;
  position_id: string | null;
  base_version: number;
  valid_until: string;
  justification: string;
  digest: string;
  state: string;
};
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const operation = z.strictObject({ resource: z.string(), tool: z.string(), action: z.string() });
const supportedOps = new Set([
  "project-draft/drafts/append",
  "project-draft/drafts/download",
  "task-transcript/tasks/read",
]);

async function humanFor(tx: Tx, session: Session): Promise<Human | undefined> {
  const { rows } = await tx.query<Human>(
`SELECT p.principal_id,i.person_id,u.id AS user_id,m.role AS mandate,m.role IN ('owner','admin') AS admin
    FROM public."user" u JOIN public.session ss ON ss."userId"=u.id
    JOIN public.space_members sm ON sm."userId"=u.id JOIN public.spaces s ON s.id=sm."spaceId"
    JOIN public.member m ON m."userId"=u.id AND m."organizationId"=s."organizationId"
    JOIN torchling_governance.rakazo_organization_binding o ON o.platform_organization_id=s."organizationId"
    LEFT JOIN torchling_governance.principals p ON p.organization_id=o.organization_id AND p.platform_account_id=u.id AND p.kind='human' AND p.platform='rakazo'
    LEFT JOIN torchling_governance.appointment_people i ON i.principal_id=p.principal_id
    WHERE u.id=$1 AND s.id=$2 AND ss.id=$3 AND ss."expiresAt">clock_timestamp() AND u."deactivatedAt" IS NULL
      AND (p.principal_id IS NULL OR p.status='active') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    FOR SHARE OF u,ss,sm,s,m,o`,
    [session.actor.userId, session.actor.spaceId, session.sessionId],
  );
  return rows[0];
}
// Appointments are managed from the enterprise directory. The Bot keeps its private resource Space.
async function appointmentSpace(tx:Tx) {
  const {rows:[row]}=await tx.query("SELECT to_regclass('torchling_governance.public_bot_catalog') IS NOT NULL AS installed");
  return row.installed ? `coalesce((SELECT c.catalog FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id AND c.space=s.id AND c.org=s."organizationId"),s.id)` : "s.id";
}
async function subject(tx: Tx, id: string, space: string) {
  const { rows } = await tx.query(
    `SELECT p.principal_id,p.status,p.verification_reference,owner.platform_account_id AS owner_account,oh.person_id AS beneficiary
    FROM torchling_governance.principals p JOIN torchling_governance.principals owner ON owner.principal_id=p.owner_id
    LEFT JOIN torchling_governance.appointment_people oh ON oh.principal_id=owner.principal_id
    JOIN public.bots b ON b.id=p.bot_id AND b."userId"=owner.platform_account_id JOIN public.spaces s ON s.id=b."spaceId"
    JOIN torchling_governance.rakazo_organization_binding o ON o.platform_organization_id=s."organizationId" AND p.organization_id=o.organization_id
    WHERE p.principal_id=$1 AND p.kind='public_ai' AND p.platform='rakazo' AND owner.kind='human' AND owner.platform='rakazo' AND ${await appointmentSpace(tx)}=$2
    FOR UPDATE OF p FOR SHARE OF owner,b,s,o`,
    [id, space],
  );
  return rows[0];
}
async function platformReady(tx: Tx, id: string, space: string) {
  const check = await tx.query(
    `SELECT 1 FROM torchling_governance.principals p JOIN torchling_governance.principals owner ON owner.principal_id=p.owner_id
    JOIN public."user" u ON u.id=owner.platform_account_id JOIN public.bots b ON b.id=p.bot_id AND b."userId"=u.id
    JOIN public.threads t ON t."botId"=b.id AND t."spaceId"=b."spaceId" AND t."userId"=u.id
    JOIN public.spaces s ON s.id=b."spaceId" JOIN public.space_members sm ON sm."spaceId"=${await appointmentSpace(tx)} AND sm."userId"=u.id
    JOIN public.member m ON m."userId"=u.id AND m."organizationId"=s."organizationId"
    JOIN public.api_keys k ON k.id=p.platform_account_id AND k."referenceId"=u.id
    WHERE p.principal_id=$1 AND sm."spaceId"=$2 AND owner.status='active' AND u."deactivatedAt" IS NULL AND b."archivedAt" IS NULL
      AND k.enabled IS NOT FALSE AND (k."expiresAt" IS NULL OR k."expiresAt">clock_timestamp()) AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    LIMIT 1 FOR SHARE OF owner,u,b,t,s,sm,m,k`,
    [id, space],
  );
  return check.rowCount === 1;
}
async function roleFor(tx: Tx, id: string | null) {
  if (!id) return null;
  const { rows } = await tx.query(
    "SELECT *,to_jsonb(v)::text AS definition FROM torchling_governance.position_versions v WHERE id=$1",
    [id],
  );
  return rows[0] ?? null;
}
function admissible(role: Awaited<ReturnType<typeof roleFor>>) {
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
class Refusal extends Error {
  constructor(
    readonly status: 403 | 404 | 409,
    reason: string,
  ) {
    super(reason);
  }
}
function refuse(reason: string, status: 403 | 404 | 409 = 403): never {
  throw new Refusal(status, reason);
}
async function transition(tx: Tx, cmd: Command, h: Human, space: string, origin: string) {
  // Serialize the same request before checking for an existing proposal or callback.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('appointment/'||$1,0))", [cmd.id]);
  const {
    rows: [r],
  } = await tx.query<Appointment>(
    "SELECT * FROM torchling_governance.appointments WHERE id=$1 FOR UPDATE",
    [cmd.id],
  );
  if (r && r.space_id !== space) refuse("UNAVAILABLE", 404);
  if (cmd.action !== "request" && !r) refuse("UNAVAILABLE", 404);
  const target = cmd.action === "request" ? cmd.target : r!.target;
  const bot = await subject(tx, target, space);
  if (!bot) refuse("UNAVAILABLE", 404);
  const roster = (
    await tx.query(
      "SELECT version,position_id FROM torchling_governance.public_roster WHERE principal_id=$1 FOR UPDATE",
      [target],
    )
  ).rows[0];
  const now = Number(
    (await tx.query("SELECT floor(extract(epoch FROM clock_timestamp())) AS now")).rows[0].now,
  );
  if (cmd.action === "request") {
    if (!h.principal_id) refuse("HUMAN_REGISTRATION_REQUIRED");
    if ((cmd.operation === "retire") !== (cmd.position === null)) refuse("POSITION_REQUIRED");
    const role = await roleFor(tx, cmd.position);
    if (cmd.position && !admissible(role)) refuse("POSITION_NOT_ADMISSIBLE");
    const digest = hash([
      new URL(origin).origin,
      cmd.id,
      h.principal_id,
      space,
      target,
      cmd.operation,
      cmd.baseVersion,
      cmd.validUntil,
      role?.definition ?? null,
      cmd.reason,
    ]);
    if (r) {
      if (r.digest !== digest || r.requested_by !== h.principal_id) refuse("REQUEST_CONFLICT", 409);
      return { digest, state: r.state, replay: true };
    }
    if (cmd.validUntil <= now) refuse("PROPOSAL_EXPIRED");
    if (
      (roster?.version ?? 0) !== cmd.baseVersion ||
      (cmd.operation === "appoint") !== !roster?.position_id ||
      (cmd.operation === "change" && roster.position_id === cmd.position)
    )
      refuse("STALE_ROSTER", 409);
    if (bot.status === "revoked") refuse("SUBJECT_REVOKED");
    await tx.query(
      "INSERT INTO torchling_governance.appointments(id,target,space_id,requested_by,operation,position_id,base_version,valid_until,justification,digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [
        cmd.id,
        target,
        space,
        h.principal_id,
        cmd.operation,
        cmd.position,
        cmd.baseVersion,
        cmd.validUntil,
        cmd.reason,
        digest,
      ],
    );
    return { digest, state: "requested", replay: false };
  }
  if (!r || r.digest !== cmd.digest) refuse("PROPOSAL_MISMATCH", 409);
  if (!h.admin) refuse("ADMIN_REQUIRED");
  const { rows: [applicant] } = await tx.query(
    "SELECT p.platform_account_id,i.person_id FROM torchling_governance.principals p LEFT JOIN torchling_governance.appointment_people i USING(principal_id) WHERE p.principal_id=$1 FOR SHARE OF p", [r.requested_by],
  );
  if (!applicant || h.user_id === applicant.platform_account_id || h.user_id === bot.owner_account ||
      (h.person_id && (h.person_id === applicant.person_id || h.person_id === bot.beneficiary))) refuse("PERSON_CONFLICT");
  const terminal = cmd.action === "approve" ? "applied" : "rejected";
  if (r.state === terminal) return { digest: r.digest, state: terminal, replay: true };
  if (!["requested", "reviewed", "approved"].includes(r.state)) refuse("STEP_OUT_OF_ORDER", 409);
  if (cmd.action === "approve") {
    if (Number(r.valid_until) <= now) refuse("PROPOSAL_EXPIRED");
    if ((roster?.version ?? 0) !== r.base_version) refuse("STALE_ROSTER", 409);
    const role = await roleFor(tx, r.position_id);
    if (r.operation === "change" && bot.status !== "active") refuse("SUBJECT_INACTIVE");
    if (
      r.operation === "appoint" &&
      !(bot.status === "pending" || (bot.status === "suspended" && roster && !roster.position_id))
    )
      refuse("SUBJECT_INACTIVE");
    if (
      r.operation !== "retire" &&
      (bot.status === "revoked" ||
        !bot.verification_reference ||
        !admissible(role) ||
        !(await platformReady(tx, r.target, space)))
    )
      refuse("ADMISSION_FAILED");
    await tx.query(
      `INSERT INTO torchling_governance.public_roster(principal_id,version,position_id,request_id) VALUES($1,$2,$3,$4)
      ON CONFLICT(principal_id) DO UPDATE SET version=excluded.version,position_id=excluded.position_id,request_id=excluded.request_id`,
      [r.target, r.base_version + 1, r.position_id, r.id],
    );
    if (role) {
      const probe = await tx.query(
        `SELECT
        bool_and(torchling_governance.position_guard($1,$2,task,op)) AS permitted,
        bool_or(torchling_governance.position_guard($1,$2,task,'{"resource":"organization","tool":"roster","action":"admin"}')) AS overreach
        FROM torchling_governance.position_versions v CROSS JOIN unnest(v.tasks) task CROSS JOIN jsonb_array_elements(v.operations) op WHERE v.id=$3`,
        [r.target, r.base_version + 1, r.position_id],
      );
      if (probe.rows[0]?.permitted !== true || probe.rows[0].overreach !== false)
        refuse("ADMISSION_FAILED");
    }
    await tx.query(
      "UPDATE torchling_governance.principals SET status=$2 WHERE principal_id=$1 AND status<>'revoked'",
      [r.target, r.operation === "retire" ? "suspended" : "active"],
    );
  }
  const state = terminal;
  await tx.query("UPDATE torchling_governance.appointments SET state=$2 WHERE id=$1", [
    r.id,
    state,
  ]);
  return { digest: r.digest, state, replay: false, legacy: r.state === "approved" && cmd.action === "approve" };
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
      const h = await humanFor(tx, session);
      if (!h) {
        await tx.query("ROLLBACK");
        return c.json({ error: "Membership required" }, 403);
      }
      const space = session.actor.spaceId;
      if (botId.data !== undefined) {
        // Read the applied roster in the same space and organization as the appointment catalog.
        const { rows } = await tx.query(
          `SELECT v.name,v.revision FROM torchling_governance.principals p
           JOIN public.bots b ON b.id=p.bot_id
           JOIN public.spaces s ON s.id=b."spaceId"
           JOIN torchling_governance.rakazo_organization_binding o
             ON o.organization_id=p.organization_id AND o.platform_organization_id=s."organizationId"
           JOIN torchling_governance.public_roster r USING(principal_id)
           JOIN torchling_governance.position_versions v ON v.id=r.position_id
           WHERE p.platform='rakazo' AND p.kind='public_ai' AND p.status='active'
             AND ${await appointmentSpace(tx)}=$1 AND b.id=$2 AND b."archivedAt" IS NULL`,
          [space, botId.data],
        );
        await tx.query("COMMIT");
        return c.json({ botId: botId.data, position: rows[0] ?? null });
      }
      const choices = await tx.query(
        `SELECT p.principal_id AS id,b.name,coalesce(r.version,0) AS version,r.position_id AS "positionId" FROM torchling_governance.principals p
        JOIN public.bots b ON b.id=p.bot_id JOIN public.spaces s ON s.id=b."spaceId"
        JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id AND o.platform_organization_id=s."organizationId"
        LEFT JOIN torchling_governance.public_roster r USING(principal_id)
        WHERE p.platform='rakazo' AND p.kind='public_ai' AND p.status<>'revoked' AND ${await appointmentSpace(tx)}=$1 AND b."archivedAt" IS NULL
        ORDER BY b.name,p.principal_id`,
        [space],
      );
      const roles = await tx.query(
        "SELECT * FROM torchling_governance.position_versions ORDER BY name,revision DESC,id",
      );
      const queue = c.req.query("queue");
      if (queue && (!h.admin || !["pending", "processed"].includes(queue))) {
        await tx.query("ROLLBACK");
        return c.json({ error: "ADMIN_REQUIRED" }, 403);
      }
      const rows = (
        await tx.query(
          `SELECT a.id,a.digest,a.operation,a.state,a.justification,a.valid_until AS "validUntil",a.base_version AS "baseVersion",b.name AS bot,
        v.name AS position,v.revision FROM torchling_governance.appointments a
        JOIN torchling_governance.principals p ON p.principal_id=a.target LEFT JOIN public.bots b ON b.id=p.bot_id
        LEFT JOIN torchling_governance.position_versions v ON v.id=a.position_id
        WHERE (a.requested_by=$1 OR $4::boolean) AND a.space_id=$2 AND ($3::uuid IS NULL OR a.id>$3::uuid) AND ($5::text IS NULL OR (a.state IN ('applied','rejected'))=($5='processed')) ORDER BY a.id LIMIT 26`,
          [h.principal_id, space, after.data ?? null, Boolean(queue), queue || null],
        )
      ).rows;
      await tx.query("COMMIT");
      return c.json({
        subjects: choices.rows,
        positions: roles.rows.filter(admissible).map((r) => ({
          id: r.id,
          name: r.name,
          revision: r.revision,
          goal: r.goal,
          tasks: r.tasks,
          operations: r.operations,
        })),
        requests: rows.slice(0, 25),
        next: rows.length > 25 ? rows[24].id : null,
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
  app.get(path + "/:id", async (c) => {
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
            `SELECT a.id,a.operation,a.target,a.requested_by AS "applicant",a.position_id AS "positionId",a.justification,
       a.base_version AS "baseVersion",a.valid_until AS "validUntil",a.state,a.digest,to_jsonb(v) AS position,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('action',ev.action,'traceId',ev.trace_id,'mandate',ev.mandate,'time',ev.recorded_at)
        ORDER BY ev.recorded_at,ev.trace_id),'[]') FROM torchling_governance.appointment_audit ev WHERE ev.request_id=a.id AND ev.reason='ACCEPTED') AS timeline FROM torchling_governance.appointments a
       LEFT JOIN torchling_governance.position_versions v ON v.id=a.position_id
       WHERE a.id=$1 AND a.space_id=$2 AND (a.requested_by=$3 OR $4::boolean)`,
            [id.data, session.actor.spaceId, h.principal_id, h.admin],
          )
        : { rows: [] };
      await tx.query("COMMIT");
      return rows.length ? c.json(rows[0]) : c.json({ error: "Unavailable" }, 404);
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
    const parsed = commands.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
    const cmd = parsed.data;
    if (
      cmd.action !== "request" &&
      !(await auth.hasRecentIdentityConfirmation({
        userId: session.actor.userId,
        sessionId: session.sessionId,
      }))
    )
      return c.json({ error: "Confirm identity" }, 403);
    const tx = await pool.connect(),
      trace = randomUUID();
    let discard = false;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout='1s'");
      const human = await humanFor(tx, session);
      await tx.query("SAVEPOINT command");
      let result: Awaited<ReturnType<typeof transition>> | undefined, denial: Refusal | undefined;
      try {
        if (!human) refuse("HUMAN_MEMBERSHIP_REQUIRED");
        result = await transition(tx, cmd, human, session.actor.spaceId, origin);
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        await tx.query("ROLLBACK TO SAVEPOINT command");
        denial = e;
      }
      await tx.query(
        `INSERT INTO torchling_governance.appointment_audit(trace_id,request_id,actor,action,reason,digest,person_id,mandate,platform_user_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          trace,
          cmd.id,
          human?.principal_id ?? null,
          result && "legacy" in result && result.legacy ? "apply_legacy" : cmd.action,
          denial?.message ?? (result?.replay ? "REPLAY" : "ACCEPTED"),
          result?.digest ?? null,
          human?.person_id ?? null,
          human?.mandate ?? null,
          session.actor.userId,
        ],
      );
      await tx.query("COMMIT");
      return denial
        ? c.json({ traceId: trace, error: denial.message }, denial.status)
        : c.json({ traceId: trace, ...result });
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
}
