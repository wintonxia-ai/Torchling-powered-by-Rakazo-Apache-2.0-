import type { PrismaClient } from "@rakazo/db";
import { runAsSystemInTransaction, runAsTenant } from "@rakazo/db";
import { proactiveClient } from "../../../../../packages/adapters/src/proactive/briefing-digest.js";
import { gateProactiveDelivery } from "../../../../../packages/adapters/src/proactive/proactive-gate.js";
import {
  lockProactive,
  proactiveReady,
} from "../../../../../packages/adapters/src/proactive/proactive-store.js";

type DocChange = {
  org: string;
  userId: string;
  spaceId: string;
  docId: string;
  revisionId: string;
  subscribed: boolean;
};

// Post-commit hook for the subscription owner. Subscription is a server
// signal, never an HTTP parameter. It does not grant read access. Re-check
// current revision and document fences via the reader's FORCE RLS policy.
export async function emitProactiveDocChange(
  prisma: PrismaClient,
  change: DocChange,
  now = new Date(),
) {
  if (change.subscribed !== true) return false;
  const { org, userId, spaceId, docId, revisionId } = change;
  try {
    return await runAsTenant({ userId, spaceId }, () =>
      prisma.$transaction(
        async (tx) => {
          const client = proactiveClient(tx);
          if (!(await proactiveReady(client))) return false;
          await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('TimeZone','UTC',true)`;
          const [asset] = await tx.$queryRaw<{ id: string }[]>`
        SELECT a.id FROM torchling_governance.a_doc_assets a
        JOIN public.space_members sm ON sm."organizationId"=a.org AND sm."spaceId"=${spaceId}
          AND sm."userId"=${userId}
        WHERE a.org=${org} AND a.id=${docId}::uuid AND a.current_revision_id=${revisionId}::uuid
          AND (a.space_id IS NULL OR a.space_id=sm."spaceId")
          AND a.owner_kind IN ('private_disk','company_disk','project_disk','ai_org_disk')
          AND a.deleted_at IS NULL AND a.security_state='verified'
          AND current_setting('app.rls_bypass',true)='off'
          AND current_setting('app.user_id',true)=${userId}`;
          if (!asset) return false;
          return runAsSystemInTransaction(
            tx,
            "buffer an authorized drive revision for its subscriber",
            async () => {
              // Serialize the rolling debounce check with the gate insert. A
              // revision fingerprint also suppresses a retry after the window.
              await lockProactive(client, { org, userId });
              const [home] = await tx.$queryRaw<{ space: string; main: string }[]>`
          SELECT h.space,h.main_bot AS main FROM torchling_governance.personal_workspaces h
          WHERE h.org=${org} AND h.uid=${userId} AND h.main_bot IS NOT NULL
          AND NOT EXISTS (SELECT FROM torchling_governance.a_proactive_digest_queue q
            WHERE q.org_id=h.org AND q.recipient_user_id=h.uid AND q.source_kind='drive_doc_change'
              AND q.ref_kind='doc' AND q.ref_id=${asset.id}
              AND q.created_at>${now}::timestamptz - interval '10 minutes')`;
              if (!home) return false;
              const result = await gateProactiveDelivery(client, {
                org,
                userId,
                spaceId: home.space,
                sourceBotId: home.main,
                now,
                source: "drive_doc_change",
                refKind: "doc",
                refId: asset.id,
                dedupeKey: `doc:${asset.id}:${revisionId.toLowerCase()}`,
                title: "订阅的微盘文档有更新，请查看最新版本。",
              });
              return result.tier === "L1";
            },
          );
        },
        { maxWait: 500, timeout: 2000 },
      ),
    );
  } catch {
    // The committed upload is authoritative even if a policy is unavailable.
    return false;
  }
}
