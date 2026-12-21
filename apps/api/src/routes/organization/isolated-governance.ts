import { randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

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
    const { userId } = session.actor;
    if (!(await auth.hasRecentIdentityConfirmation({ userId, sessionId: session.sessionId })))
      return c.json({ error: "Confirm identity" }, 403);
    // Evaluate current project ownership, current platform membership and visible
    // evidence in one database snapshot. Return decision metadata only.
    const { rows } = await pool.query("SELECT * FROM torchling_governance.gov_decisions($1,$2)", [
      session.sessionId,
      id.data,
    ]);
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
    const parsed = command.safeParse(parseJson(await c.req.text()));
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
      } = await tx.query("SELECT principal_id FROM torchling_governance.gov_identity($1)", [
        sessionId,
      ]);
      if (!human) return c.json({ error: "Not authorized" }, 403);
      // Global mutations require a separately verified high-assurance session.
      let reason = request.scope === "global" ? "HIGH_ASSURANCE_REQUIRED" : "HOLD_SCOPE_DENIED",
        eventId: string | null = null,
        status: 200 | 403 | 409 = 403;
      if (human.principal_id && request.scope !== "global") {
        await tx.query("SAVEPOINT hold_command");
        try {
          const result = await tx.query(
            "SELECT torchling_governance.gov_hold($1,$2,$3,$4,$5,$6,$7) AS id",
            [
              sessionId,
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
      await tx.query("SELECT torchling_governance.gov_hold_log($1,$2,$3,$4,$5,$6)", [
        sessionId,
        trace,
        request.scope,
        request.target,
        reason,
        eventId,
      ]);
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
