import { createPrivateKey } from "node:crypto";
import type { Signer } from "@rakazo/adapters/external-ai-org";
import { runMicrogridGates } from "@rakazo/adapters/external-ai-org";
import {
  ActorSchema,
  AnswerWorkDecisionInputSchema,
  DecisionKeySchema,
  isIdentityConfirmationRequired,
  WorkDecisionQuerySchema,
} from "@rakazo/contracts";
import {
  ExternalError,
  externalDecisionRequest,
  gateRequest,
  noPrecheckedDisclaimer,
} from "@rakazo/contracts/external-ai-org";
import type { ContentKeyRing, Pool } from "@rakazo/db";
import { decisionSource, recordGates } from "@rakazo/db/external-ai-org";
import type { Hono } from "hono";
import { z } from "zod";
import { requireIdentityConfirmation } from "../../auth/identity-confirmation.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { authorizeReadOnly } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, WorkError } from "../../routes/torchling-work/model.js";
import type { DecisionDelivery } from "./work-decisions.js";
import {
  answerWorkDecision,
  createExternalDecision,
  DecisionError,
  getWorkDecision,
  listWorkDecisions,
  recordDecisionDeliveries,
  sendDecision,
} from "./work-decisions.js";

type Services = {
  pool: Pool;
  auth?: Parameters<typeof requireIdentityConfirmation>[0];
  signer?: Signer;
  org: string;
  origin: string;
  ring: ContentKeyRing | undefined;
  session: (
    request: Request,
  ) => Promise<{ actor: { userId: string; spaceId: string }; sessionId: string } | null>;
  send: DecisionDelivery;
};
async function transaction<T>(
  deps: Services,
  request: Request,
  fn: (ctx: Context, session: NonNullable<Awaited<ReturnType<Services["session"]>>>) => Promise<T>,
) {
  const session = await deps.session(request);
  check(session?.sessionId, 401);
  const { spaceId, userId } = session.actor;
  const header = request.headers.get("x-rakazo-space-id");
  check(header === null || header === spaceId, 403);
  const tx = await deps.pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    await tx.query("SET LOCAL ROLE rakazo_app");
    await tx.query("SET LOCAL TIME ZONE 'UTC'");
    const ctx = await authorizeReadOnly(tx, { org: deps.org, userId, spaceId }, deps.ring);
    const live = await tx.query(
      `SELECT 1 FROM public.session WHERE id=$1 AND "userId"=$2 AND "expiresAt">now() AND ("activeOrganizationId" IS NULL OR "activeOrganizationId"=$3)`,
      [session.sessionId, userId, deps.org],
    );
    check(live.rowCount, 403);
    const result = await fn(ctx, session);
    await tx.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await tx.query("ROLLBACK");
    } catch (rollback) {
      discard = true;
      throw new AggregateError([e, rollback]);
    }
    throw e;
  } finally {
    tx.release(discard);
  }
}

function failure(e: unknown) {
  if (isIdentityConfirmationRequired(e))
    return Response.json({ ok: false, code: "IDENTITY_CONFIRMATION_REQUIRED" }, { status: 403 });
  if (
    e instanceof Error &&
    "code" in e &&
    e.code === "23514" &&
    e.message === "MICROGRID_GATE_INCOMPLETE"
  )
    return Response.json({ ok: false, code: e.message }, { status: 400 });
  if (e instanceof Error && "code" in e && e.code === "23505")
    return Response.json({ ok: false, code: "VERSION_CONFLICT" }, { status: 409 });
  if (e instanceof DecisionError || e instanceof WorkError || e instanceof ExternalError)
    return Response.json(
      {
        ok: false,
        code: e.code,
        error: e.message,
        ...(e instanceof DecisionError && e.currentVersion
          ? { currentVersion: e.currentVersion }
          : {}),
      },
      { status: e.status },
    );
  if (e instanceof Error && "code" in e && e.code === "42501")
    return Response.json(
      { ok: false, code: "FORBIDDEN", error: "无权操作此决策。" },
      { status: 403 },
    );
  throw e;
}
export function mountWorkDecisions(app: Hono, deps: Services) {
  const prefix = "/api/v1/torchling/work-decisions";
  const signer = () => {
    if (deps.signer) return deps.signer;
    const { EXTERNAL_AI_SIGNING_KEY: pem, EXTERNAL_AI_SIGNING_KID: kid } = process.env;
    if (!pem || !kid) throw new ExternalError(503, "SERVICE_OFFLINE");
    return { kid, key: createPrivateKey(pem) };
  };
  app.use(prefix + "/*", async (c, next) => {
    if (c.req.header("x-bot-token") !== undefined || c.req.header("x-api-key") !== undefined)
      return c.json({ ok: false, code: "FORBIDDEN" }, 403);
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  app.get(prefix + "/:decisionId", async (c) => {
    try {
      const id = z.uuid().safeParse(c.req.param("decisionId"));
      check(id.success, 400);
      return c.json(await transaction(deps, c.req.raw, (ctx) => getWorkDecision(ctx, id.data)));
    } catch (e) {
      return failure(e);
    }
  });
  for (const path of ["/external", "/microgrid/gates"]) {
    app.post(prefix + path, requestBodyLimit(512 * 1024), async (c) => {
      try {
        const req = c.req.raw;
        check(req.headers.get("origin") === deps.origin, 403);
        check(
          req.headers.get("content-type")?.split(";")[0]?.trim() === "application/json" &&
            req.headers.get("x-rakazo-space-id")?.trim(),
          400,
        );
        const data = await c.req.json().catch(() => null);
        check(noPrecheckedDisclaimer(data), 400);
        if (path === "/external") {
          const input = externalDecisionRequest.safeParse(data);
          check(input.success, 400);
          return c.json(
            await transaction(deps, req, (ctx) => createExternalDecision(ctx, input.data)),
          );
        }
        const input = gateRequest.safeParse(data);
        check(input.success, 400);
        const { dispatchId, script } = input.data;
        const source = await transaction(deps, req, (ctx) => decisionSource(ctx, dispatchId));
        check(source.kind === "microgrid_control", 400);
        const result = await runMicrogridGates(
          source.config,
          script,
          { signer: signer(), signal: req.signal },
          (report) => transaction(deps, req, (ctx) => recordGates(ctx, dispatchId, report)),
        );
        return c.json({ ok: true, ...result });
      } catch (e) {
        return failure(e);
      }
    });
  }
  app.get(prefix, async (c) => {
    try {
      const params = new URL(c.req.url).searchParams;
      const data: Record<string, unknown> = Object.create(null);
      for (const name of new Set(params.keys())) {
        const values = params.getAll(name);
        if (name === "spaceId" || name === "messageId") data[name] = values;
        else {
          check(values.length === 1, 400);
          data[name] = values[0];
        }
      }
      const q = WorkDecisionQuerySchema.safeParse(data);
      check(q.success, 400);
      return c.json(await transaction(deps, c.req.raw, (ctx) => listWorkDecisions(ctx, q.data)));
    } catch (e) {
      return failure(e);
    }
  });
  app.post(prefix + "/:decisionId/answer", requestBodyLimit(16 * 1024), async (c) => {
    try {
      if (c.req.header("origin") !== deps.origin) throw new DecisionError(403, "INVALID_ORIGIN");
      if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ ok: false, code: "JSON_REQUIRED" }, 415);
      if (!c.req.header("x-rakazo-space-id")?.trim())
        throw new DecisionError(400, "INVALID_SPACE_HEADER");
      const key = DecisionKeySchema.safeParse(c.req.header("Idempotency-Key"));
      if (!key.success) throw new DecisionError(400, "INVALID_IDEMPOTENCY_KEY");
      const id = z.uuid().safeParse(c.req.param("decisionId"));
      check(id.success, 400);
      const body = AnswerWorkDecisionInputSchema.safeParse(await c.req.json().catch(() => null));
      if (!body.success) throw new DecisionError(400, "INVALID_DECISION_SCHEMA");
      const result = await transaction(deps, c.req.raw, (ctx, session) =>
        answerWorkDecision(ctx, id.data, key.data, body.data, {
          signer,
          confirm: async () => {
            const actor = ActorSchema.safeParse(session.actor);
            if (!deps.auth || !actor.success)
              throw new DecisionError(403, "IDENTITY_CONFIRMATION_REQUIRED");
            await requireIdentityConfirmation(deps.auth, {
              actor: actor.data,
              sessionId: session.sessionId,
            });
          },
        }),
      );
      const refs = await sendDecision(result, deps.send);
      return c.json(
        await transaction(deps, c.req.raw, (ctx) => recordDecisionDeliveries(ctx, result, refs)),
      );
    } catch (e) {
      return failure(e);
    }
  });
}
