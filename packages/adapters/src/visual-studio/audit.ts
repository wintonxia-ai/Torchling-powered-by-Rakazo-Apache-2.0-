import { randomUUID } from "node:crypto";
import type { PoolClient, PrismaClient } from "@rakazo/db";
import { runAsSystemInTransaction } from "@rakazo/db";
import { append, bindScope } from "@rakazo/db/stage-a";
import type { StoredVisualSession, VisualStoreScope } from "@rakazo/db/visual-studio";
import { sha256 } from "./media.js";

// The existing ledger and session store use pg. These two helpers use Prisma tags.
// Keep the values bound on the caller's connection, including during scope restoration.
export function taggedClient(tx: PoolClient) {
  const query = (parts: TemplateStringsArray, values: unknown[]) =>
    tx.query(
      parts.reduce((sql, part, i) => `${sql}$${i}${part}`),
      values,
    );
  return {
    async $queryRaw<T>(parts: TemplateStringsArray, ...values: unknown[]) {
      return (await query(parts, values)).rows as T;
    },
    async $executeRaw(parts: TemplateStringsArray, ...values: unknown[]) {
      return (await query(parts, values)).rowCount ?? 0;
    },
  } as Pick<PrismaClient, "$queryRaw" | "$executeRaw">;
}
type Action =
  | "created"
  | "iterated"
  | "denied"
  | "approval_failed"
  | "approved"
  | "cleanup_acked"
  | "cleanup_deferred"
  | "iteration_failed";
export async function auditVisual(
  tx: PoolClient,
  actor: VisualStoreScope,
  action: Action,
  session?: StoredVisualSession,
  sid = "visual-studio",
) {
  const { orgId, userId, spaceId } = actor;
  const target = session?.sessionId ?? sid;
  const scope = {
    orgId,
    userId,
    spaceId,
    threadId: session?.threadId ?? session?.groupId ?? target,
    botId: session?.boundBotId ?? "visual-studio",
    channel: session?.groupId ? ("group" as const) : ("native" as const),
  };
  const operation = randomUUID();
  const kind = `visual_studio.${action}`;
  const detail = JSON.stringify({
    action,
    round: session?.currentRoundNo,
    approvedRound: session?.approvedRoundNo,
    stateVersion: session?.stateVersion,
  });
  // a_event is recipient-scoped. Each actor must see the whole stream used for max(seq).
  await bindScope(tx, scope);
  await append(
    tx,
    scope,
    `visual:${target}:${userId}`,
    operation,
    kind,
    { id: target, rev: String(session?.stateVersion ?? 0), digest: sha256(detail) },
    detail,
  );
  // The append-only public table has an audit_events_system policy. Scope the system
  // write to this single fixed INSERT. A failed statement aborts the caller's transaction.
  await runAsSystemInTransaction(
    taggedClient(tx),
    "append one organization visual-studio audit record",
    async () => {
      await tx.query(
        `INSERT INTO public.audit_events
 (id,"organizationId","spaceId","actorType","actorId",action,"targetType","targetId",outcome,metadata)
 VALUES ($1,$2,$3,'user',$4,$5,'visual_studio_session',$6,$7,$8::jsonb)`,
        [
          operation,
          orgId,
          spaceId,
          userId,
          kind,
          target,
          action === "denied" ? "denied" : action.endsWith("failed") ? "failure" : "success",
          detail,
        ],
      );
    },
  );
}
