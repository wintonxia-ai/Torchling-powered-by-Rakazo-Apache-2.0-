import { randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";

const command = z.strictObject({
  scope: z.enum(["bot", "project", "global"]),
  target: z.string().trim().min(1).max(200),
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  frozen: z.boolean(),
  reason: z.string().trim().min(1).max(500),
  approvalId: z.uuid().optional(),
});
// Only session identity can select the acting human. Appointments and independent
// approval receipts are managed in a separate trust domain.
export function mountHoldRoute(
  app: Hono,
  pool: Pool,
  origin: string,
  auth: Pick<Auth, "hasRecentIdentityConfirmation">,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
) {
  app.get("/api/v1/torchling/governance/decisions/:trace", async (c) => {
    c.header("cache-control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "Sign in required" }, 401);
    const id = z.uuid().safeParse(c.req.param("trace"));
    if (!id.success) return c.json({ error: "Decision unavailable" }, 404);
    const { userId, spaceId } = session.actor;
    if (!(await auth.hasRecentIdentityConfirmation({ userId, sessionId: session.sessionId })))
      return c.json({ error: "Confirm identity" }, 403);
    // Evaluate current project ownership, current platform membership and visible
    // evidence in one database snapshot. Return decision metadata only.
    const { rows } = await pool.query(
      `
      SELECT a.phase,a.reason,a.revision,a.epoch,a.recorded_at AS "recordedAt",r.trace_id AS "revocationTrace"
      FROM torchling_governance.bot_draft_jobs j
      JOIN torchling_governance.bot_draft_audit a ON a.trace_id=j.trace_id AND a.grant_id=j.grant_id
      JOIN torchling_governance.project_sources src ON src.project_id=j.project_id
      JOIN torchling_governance.principals p ON p.principal_id=src.owner_id
      JOIN public."user" u ON u.id=p.platform_account_id
      JOIN public.session ss ON ss."userId"=u.id AND ss.id=$4
      JOIN public.spaces s ON s.id=j.space_id
      JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=u.id
      JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=u.id
      JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id AND o.platform_organization_id=s."organizationId"
      LEFT JOIN torchling_governance.grant_revocations r ON r.grant_id=j.grant_id AND r.revocation_epoch=a.epoch
      WHERE j.trace_id=$1 AND u.id=$2 AND s.id=$3 AND ss."expiresAt">clock_timestamp()
      AND p.platform='rakazo' AND p.kind='human' AND p.status='active' AND u."deactivatedAt" IS NULL
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND src.enabled AND src.state='active'
      AND src.version=src.highest_seen AND src.valid_until>clock_timestamp()
      ORDER BY a.recorded_at,a.phase`,
      [id.data, userId, spaceId, session.sessionId],
    );
    if (!rows.length) return c.json({ error: "Decision unavailable" }, 404);
    return c.json({ traceId: id.data, events: rows });
  });
  const path = "/api/v1/torchling/governance/holds";
  app.use(path, requestBodyLimit(8192));
  app.post(path, async (c) => {
    if (
      c.req.header("origin") !== new URL(origin).origin ||
      !c.req.header("content-type")?.startsWith("application/json")
    )
      return c.json({ error: "Invalid request origin" }, 403);
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "Sign in required" }, 401);
    const { actor, sessionId } = session;
    if (!(await auth.hasRecentIdentityConfirmation({ userId: actor.userId, sessionId })))
      return c.json({ error: "Confirm identity" }, 403);
    const parsed = command.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid hold request" }, 400);
    const request = parsed.data,
      trace = randomUUID();
    const tx = await pool.connect();
    let discard = false;
    let committed = false;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout='1s'");
      const {
        rows: [human],
      } = await tx.query(
        `SELECT p.principal_id FROM torchling_governance.principals p
        JOIN public."user" u ON u.id=p.platform_account_id
        JOIN public.session ss ON ss."userId"=u.id AND ss.id=$3
        JOIN public.space_members sm ON sm."userId"=u.id
        JOIN public.spaces s ON s.id=sm."spaceId"
        JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=u.id
        JOIN torchling_governance.rakazo_organization_binding org ON org.platform_organization_id=s."organizationId" AND org.organization_id=p.organization_id
        WHERE p.platform='rakazo' AND p.kind='human' AND p.status='active' AND u."deactivatedAt" IS NULL
          AND u.id=$1 AND s.id=$2 AND ss."expiresAt">clock_timestamp() AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
        FOR SHARE OF p,u,ss,sm,s,m,org`,
        [actor.userId, actor.spaceId, sessionId],
      );
      // Global mutations require a separately verified high-assurance session.
      let reason = request.scope === "global" ? "HIGH_ASSURANCE_REQUIRED" : "HOLD_SCOPE_DENIED",
        eventId: string | null = null,
        status: 200 | 403 | 409 = 403;
      if (human && request.scope !== "global") {
        await tx.query("SAVEPOINT hold_command");
        try {
          const result = await tx.query(
            "SELECT torchling_governance.set_execution_hold($1,$2,$3,$4,$5,$6,$7) AS id",
            [
              human.principal_id,
              request.scope,
              request.target,
              request.version,
              request.frozen,
              request.reason,
              request.approvalId ?? null,
            ],
          );
          eventId = result.rows[0].id;
          reason = "APPLIED";
          status = 200;
        } catch (error) {
          await tx.query("ROLLBACK TO SAVEPOINT hold_command");
          const message = error instanceof Error ? error.message : "";
          if (
            ![
              "HOLD_STATE_CONFLICT",
              "HOLD_SCOPE_DENIED",
              "INDEPENDENT_THAW_APPROVAL_REQUIRED",
              "INVALID_HOLD",
              "UNEXPECTED_APPROVAL",
            ].includes(message)
          )
            throw error;
          reason = message;
          status = message === "HOLD_STATE_CONFLICT" ? 409 : 403;
        }
      }
      await tx.query(
        "INSERT INTO torchling_governance.hold_requests VALUES($1,$2,$3,$4,$5,$6,clock_timestamp())",
        [trace, actor.userId, request.scope, request.target, reason, eventId],
      );
      await tx.query("COMMIT");
      committed = true;
      return c.json(
        {
          traceId: trace,
          ...(eventId
            ? { eventId }
            : { error: status === 409 ? "State changed" : "Not authorized" }),
        },
        status,
        { "cache-control": "no-store" },
      );
    } finally {
      try {
        if (!committed) await tx.query("ROLLBACK");
      } catch {
        discard = true;
      } finally {
        tx.release(discard);
      }
    }
  });
}
