import type { ArtifactStore, RealtimeFanout } from "@rakazo/adapter-kit";
import { afterCommit, digest, reference, statusUpgrade } from "@rakazo/adapters/stage-a";
import type { Scope, StatusFrame } from "@rakazo/contracts/stage-a";
import { ScopeSchema } from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { bindScope, listenLive } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { z } from "zod";
import type { requestSessions } from "../../auth/request-session.js";
import type { StatusPort } from "../../routes/stage-a/live/subscription.js";
import { subscribe } from "../../routes/stage-a/live/subscription.js";

type Sessions = ReturnType<typeof requestSessions>;

import type { RuntimeService } from "../stage-a-gateway/runtime.js";
export type LiveOptions = {
  native?: RuntimeService;
  nativeDb?: Pool;
  listenPool?: Pool;
  artifacts?: ArtifactStore;
  policies?: unknown;
  realtime: RealtimeFanout;
  signal: AbortSignal;
  key: string;
};
export type Mount = {
  pool: Pool;
  org: string;
  origin: string;
  sessions: Pick<Sessions, "requestSession" | "readSession">;
  session: (req: Request) => ReturnType<Sessions["requestSession"]>;
  live: LiveOptions;
};
export async function transact<T>(pool: Pool, scope: Scope, work: (db: PoolClient) => Promise<T>) {
  return runAsTenant({ userId: scope.userId, spaceId: scope.spaceId }, async () => {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await bindScope(db, scope);
      const value = await work(db);
      await db.query("COMMIT");
      return value;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  });
}
export function statusService(app: Hono, m: Mount) {
  const { org, origin, pool, sessions, live } = m;
  const key = (sid: string, uid: string) => digest(["workspace", org, sid, uid]);
  // The shell subscribes from home even when a signed debug grant is for an
  // organization. Relay only revocation, never content or changes from that space.
  const grants = z
    .object({ org: z.literal(org), approvals: z.array(z.object({ scope: ScopeSchema })) })
    .safeParse(live.policies);
  async function remoteRevocation(scope: Scope, hint: string) {
    if (!grants.success) return false;
    const spaces = new Set(
      grants.data.approvals
        .filter(
          ({ scope: s }) =>
            s.orgId === org && s.userId === scope.userId && s.spaceId !== scope.spaceId,
        )
        .map(({ scope: s }) => s.spaceId),
    );
    for (const spaceId of spaces) {
      const result = await transact(pool, { ...scope, spaceId }, (db) =>
        db.query(
          "select 1 from torchling_governance.a_event where event_id::text=$1 and org=$2 and space_id=$3 and recipient_ref=$4 and stream_id=$5 and kind='debug-revoked'",
          [hint, org, spaceId, scope.userId, "access:debug:" + scope.userId],
        ),
      );
      if (result.rowCount === 1) return true;
    }
    return false;
  }
  const watchers = new Set<(id: string) => void>();
  const lost = new AbortController();
  let listener: ReturnType<typeof listenLive> | undefined;
  function listen() {
    listener ??= listenLive(
      live.listenPool ?? pool,
      (id) => {
        for (const w of watchers) w(id);
      },
      () => lost.abort(),
    );
    return listener;
  }
  live.signal.addEventListener(
    "abort",
    () => {
      lost.abort();
      void listener?.then(
        (l) => l.close(),
        () => lost.abort(),
      );
    },
    { once: true },
  );
  app.use("/api/v1/torchling/workspaces", async (c, next) => {
    await next();
    const session = c.req.method === "GET" && c.res.ok && (await m.session(c.req.raw));
    if (session) c.header("X-Torchling-Live", key(session.sessionId, session.actor.userId));
  });
  const session = async (req: Request) => {
    const user = await sessions.readSession(req, true);
    return user?.user.id && user.session.id ? key(user.session.id, user.user.id) : null;
  };
  const accept = statusUpgrade(origin, session, async (req, input, signal, send) => {
    const port: StatusPort = {
      origin,
      session,
      async authorize(sid, id, space) {
        if (!space || sid !== id) return null;
        const current = await sessions.requestSession(req, true, space);
        if (
          !current ||
          current.actor.spaceId !== space ||
          key(current.sessionId, current.actor.userId) !== id
        )
          return null;
        const userId = current.actor.userId;
        const ok = await runAsTenant(current.actor, () =>
          pool.query(
            'select 1 from public.member m join public.spaces s on s."organizationId"=m."organizationId" join public."user" u on u.id=m."userId" where m."organizationId"=$1 and u.id=$2 and s.id=$3 and u."deactivatedAt" is null and s."deletingAt" is null and s."pausedAt" is null and m.role in (\'owner\',\'admin\',\'member\')',
            [org, userId, space],
          ),
        );
        if (ok.rowCount !== 1) return null;
        return {
          orgId: org,
          spaceId: space,
          userId,
          channel: "native",
          threadId: id,
          botId: "workspace",
        };
      },
      async *subscribe(scope, id, ack, abort) {
        await listen();
        const combined = AbortSignal.any([abort, live.signal, lost.signal]);
        let next = BigInt(ack);
        const frame = (kind: "snapshot" | "changed"): StatusFrame => ({
          subscriptionId: id,
          kind,
          accessEpoch: "1",
          seq: String(++next),
          object: reference("workspace", String(next), [id, scope.spaceId, String(next)]),
        });
        yield* afterCommit<StatusFrame>(
          combined,
          (push) => {
            let pending = Promise.resolve();
            const fire = (hint: string) => {
              pending = pending
                .then(async () => {
                  let kind = await transact(
                    pool,
                    scope,
                    async (db) =>
                      (
                        await db.query(
                          "select kind from torchling_governance.a_event where event_id::text=$1 and org=$2 and space_id=$3 and recipient_ref=$4 union all select 'message' from torchling_governance.a_turn_control where conversation_id=$1 and org=$2 and space_id=$3 and sender_id=$4 union all select 'message' from torchling_governance.bot_dm d where d.id::text=$1 and d.org=$2 and d.member_id=$4 limit 1",
                          [hint, org, scope.spaceId, scope.userId],
                        )
                      ).rows[0]?.kind,
                  );
                  if (!kind && !combined.aborted && (await remoteRevocation(scope, hint)))
                    kind = "debug-revoked";
                  if (combined.aborted || !kind) return;
                  if (
                    kind === "debug-revoked" ||
                    kind === "execution-revoked" ||
                    kind === "conversation-revoked"
                  )
                    push({
                      kind: "revoked",
                      subscriptionId: id,
                      seq: String(++next),
                      accessEpoch: "1",
                      domain:
                        kind === "debug-revoked"
                          ? "debug"
                          : kind === "execution-revoked"
                            ? "execution"
                            : "conversation",
                    });
                  else push(frame("changed"));
                })
                .catch(() =>
                  push({
                    kind: "revoked",
                    domain: "conversation",
                    seq: String(++next),
                    accessEpoch: "1",
                    subscriptionId: id,
                  }),
                );
            };
            const refresh = (uid: string) => {
              if (uid === scope.userId && !combined.aborted) push(frame("changed"));
            };
            live.native?.watchers.add(refresh);
            watchers.add(fire);
            return () => {
              watchers.delete(fire);
              live.native?.watchers.delete(refresh);
            };
          },
          async () => [frame("snapshot")],
        );
      },
    };
    await subscribe(port, req, input, signal, send);
  });
  return { accept, listen, watchers };
}
