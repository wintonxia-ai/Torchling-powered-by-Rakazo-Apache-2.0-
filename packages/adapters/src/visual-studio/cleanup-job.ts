import type { BackgroundJobPayloads, JobPublisher, JobTransaction } from "@rakazo/adapter-kit";
import { parseBackgroundJob } from "@rakazo/adapter-kit";
import type { Pool, PoolClient } from "@rakazo/db";
import { withVisualSessionStore } from "@rakazo/db/visual-studio";
import { auditVisual } from "./audit.js";
import { sha256 } from "./media.js";
import type { VisualStudioUpstreamPort } from "./upstream-client.js";

type Payload = BackgroundJobPayloads["visual_studio.commit_cleanup"];
type CleanupDeps = {
  pool: Pool;
  upstream: VisualStudioUpstreamPort;
  jobs: Pick<JobPublisher, "enqueueIn" | "cancelIn">;
};
const key = (payload: Payload) => `visual_studio.commit_cleanup:${payload.sessionId}`;
function jobTx(tx: PoolClient): JobTransaction {
  return { $executeRawUnsafe: (query, ...values) => tx.query(query, values) };
}
// GraphileJobPublisher adds the crash backup in the same commit as the approved card.
// A failed synchronous attempt brings its run time forward. Graphile backs off retries.
export async function scheduleCleanup(
  tx: PoolClient,
  jobs: CleanupDeps["jobs"],
  payload: Payload,
  delayMs = 60000,
) {
  await jobs.enqueueIn(jobTx(tx), {
    name: "visual_studio.commit_cleanup",
    payload,
    replaceKey: key(payload),
    maxAttempts: 10,
    availableAt: new Date(Date.now() + delayMs),
  });
}
export function createVisualStudioCleanupHandler(deps: CleanupDeps) {
  return async (input: Payload) => {
    const job = parseBackgroundJob("visual_studio.commit_cleanup", input);
    if (job.name !== "visual_studio.commit_cleanup") throw new Error("Unexpected cleanup type");
    const { orgId, spaceId, sessionId, cleanupToken } = job.payload;
    const scope = { orgId, spaceId, userId: "" };
    async function pending(tx: PoolClient, lock: boolean) {
      const {
        rows: [row],
      } = await tx.query<{ approved_by: string; upstream_cleanup_state: "pending" | "acked" }>(
        `SELECT approved_by,upstream_cleanup_state
 FROM torchling_governance.visual_studio_sessions
 WHERE org_id=$1 AND space_id=$2 AND session_id=$3 AND status='approved' AND cleanup_token_sha256=$4 ${lock ? "FOR UPDATE" : ""}`,
        [orgId, spaceId, sessionId, sha256(cleanupToken)],
      );
      if (!row?.approved_by) throw new Error("Invalid cleanup authorization");
      return row.upstream_cleanup_state === "pending" ? row.approved_by : null;
    }
    const bind = (tx: PoolClient) =>
      tx.query("SELECT set_config('app.visual_cleanup_sha256',$1,true)", [sha256(cleanupToken)]);
    const authorized = await withVisualSessionStore(deps.pool, scope, async (_store, tx) => {
      await bind(tx);
      return pending(tx, false);
    });
    if (!authorized) return;
    await deps.upstream.commitCleanup(sessionId, cleanupToken);
    await withVisualSessionStore(deps.pool, scope, async (store, tx) => {
      await bind(tx);
      const userId = await pending(tx, true);
      if (!userId) return;
      await store.markCleanupAcked(sessionId, cleanupToken);
      const approved = await store.getSession(sessionId);
      await deps.jobs.cancelIn(jobTx(tx), key(job.payload));
      await auditVisual(tx, { orgId, spaceId, userId }, "cleanup_acked", approved);
    });
  };
}
