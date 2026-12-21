import type {
  A1Ports,
  ClientCommand,
  Effect,
  Ref,
  Scope,
  StageATx,
  Trace,
} from "@rakazo/contracts/stage-a";
import { ClientCommandSchema, RejectionSchema, sameRef } from "@rakazo/contracts/stage-a";
import { AccessCommitDenied, OperationKeyConflict } from "@rakazo/db";
import { Hono } from "hono";
import type { Session, SessionFor } from "../../torchling-customer/http.js";
import { body, internal, reject, respond } from "../../torchling-customer/http.js";

type Plan = {
  scope: Scope;
  organization?: { owner: string; kind: "default" | "custom" };
  trace: Trace;
  task?: Ref;
  effect: Effect;
  tx: StageATx;
  commit: () => Promise<{ id: string }>;
};
export interface AccessRoute {
  ports: Pick<A1Ports, "resolveExecutionContext" | "checkAction">;
  transaction: (
    session: Session,
    input: ClientCommand,
    run: (plan: Plan) => Promise<{ id: string }>,
  ) => Promise<{ id: string }>;
}
// The transaction resolves the target and session before exposing a plan. Only return the receipt.
export function accessRoutes(origin: string, sessionFor: SessionFor, service: AccessRoute) {
  const router = new Hono();
  router.post("/api/v1/torchling/stage-a/access", (c) => {
    c.header("Cache-Control", "no-store");
    return respond(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) => {
        const request = c.req.raw;
        const command = await body(request, ClientCommandSchema, 64000);
        try {
          return await service.transaction(session, command, async (plan) => {
            const { scope, trace, task, effect, tx } = plan;
            if (
              (plan.organization && plan.organization.owner !== session.actor.userId) ||
              session.actor.userId !== scope.userId ||
              session.actor.spaceId !== scope.spaceId ||
              effect.operationId !== command.operationId ||
              !sameRef(effect.target, command.target)
            )
              reject("FORBIDDEN");
            const ctx = await service.ports.resolveExecutionContext(
              scope,
              trace,
              request.signal,
              task,
            );
            if ("code" in ctx) reject("FORBIDDEN");
            const permission = await service.ports.checkAction(ctx, effect, tx, request.signal);
            if (
              !("allowed" in permission) ||
              !permission.allowed ||
              Date.parse(permission.validUntil) <= Date.now()
            )
              reject("FORBIDDEN");
            request.signal.throwIfAborted();
            const { id } = await plan.commit();
            return { id };
          });
        } catch (error) {
          // Catch outside the transaction so every rejected commit rolls back first.
          if (error instanceof AccessCommitDenied) reject("FORBIDDEN");
          if (!(error instanceof OperationKeyConflict)) throw error;
          c.status(409);
          return RejectionSchema.parse({
            code: "CONFLICT",
            reason: error.message,
            nextAction: "核对原回执，变更内容请另建操作。",
            safeToRetry: false,
          });
        }
      }),
    );
  });
  return router;
}
