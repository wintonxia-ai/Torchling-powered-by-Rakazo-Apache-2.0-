import type {
  VisualApproveRequest,
  VisualCreateSessionRequest,
} from "@rakazo/contracts/visual-studio";
import { VisualApproveRequestSchema } from "@rakazo/contracts/visual-studio";
import type { PoolClient } from "@rakazo/db";
import { requireDoc } from "@rakazo/db/doc-engine";
import type { StoredVisualSession, VisualAsset } from "@rakazo/db/visual-studio";
import {
  VisualSessionError,
  visualApprovalKey,
  withVisualSessionStore,
} from "@rakazo/db/visual-studio";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import { getDocs, identify } from "../torchling-documents/acl-and-tickets.js";
import {
  diskRights,
  existingDisks,
  linkedFiles,
  publishLinked,
} from "../torchling-documents/resumable-uploads.js";
import { member } from "../torchling-groups/store.js";
import { auditVisual } from "./audit.js";
import { createVisualStudioCleanupHandler, scheduleCleanup } from "./cleanup-job.js";
import { writeCard } from "./group-visual-cards.js";
import type { Access, VisualActor } from "./rbac.js";
import { checkAccess, VisualDenied } from "./rbac.js";
import type { VisualRuntime } from "./routes.js";
import {
  sanitizeRecipe,
  sha256,
  VisualUpstreamError,
  validateFinal,
  visualSession,
} from "./sanitizer.js";
import { approvalReceipt } from "./upstream-client.js";

async function files(
  tx: PoolClient,
  a: VisualActor,
  operation: "catalog" | "upload",
  input: object,
) {
  const {
    rows: [row],
  } = await tx.query<{ data: unknown }>(
    "SELECT torchling_governance.files($1,$2,$3,$4::jsonb) AS data",
    [a.orgId, a.loginId, operation, JSON.stringify(input)],
  );
  return row?.data;
}
export async function targetDisk(
  tx: PoolClient,
  a: VisualActor,
  scope: VisualCreateSessionRequest["scopeType"],
) {
  // catalog may provision a disk. Only the approval path can create space_entries.
  const { spaces } = z
    .object({
      spaces: z.array(
        z.object({
          kind: z.string(),
          id: z.uuid(),
          native: z.string().nullable(),
          authority: z.boolean(),
          permission: z.string(),
        }),
      ),
    })
    .parse(await files(tx, a, "catalog", {}));
  if (scope === "bot_thread") {
    const privateDisk = spaces.find(
      (d) => d.kind === "private" && d.authority && d.permission === "manage",
    );
    if (!privateDisk) throw new VisualDenied();
    return privateDisk.id;
  }
  const project = spaces.find((d) => d.kind === "project" && d.native === a.spaceId);
  if (!project) {
    // Lack of visibility on a project disk must not redirect writes into a group.
    const projectSpace = await tx.query(
      "SELECT 1 FROM torchling_governance.visible_workspaces($1,$2) WHERE id=$3 AND kind='project'",
      [a.orgId, a.userId, a.spaceId],
    );
    if (projectSpace.rowCount) throw new VisualDenied();
  }
  return project?.id ?? null;
}

async function saveLinked(
  tx: PoolClient,
  a: VisualActor,
  access: Access,
  s: StoredVisualSession,
  name: string,
  bytes: Buffer,
): Promise<VisualAsset> {
  const docs = getDocs(a.orgId);
  const actor = await identify(docs, a.userId, a.loginId);
  const space = s.targetFileSpaceId;
  if (space) {
    const rights = () =>
      diskRights(
        docs,
        actor,
        space,
        true,
        () => existingDisks(tx, actor),
        s.groupId ? a.spaceId : undefined,
      );
    const disk = await rights();
    requireDoc(disk.ownerKind === (s.groupId ? "project_disk" : "private_disk"));
    const entry = z.object({ id: z.uuid() }).parse(
      await files(tx, a, "upload", {
        space,
        name,
        media: "application/x-torchling-document",
        content: "",
      }),
    );
    await publishLinked(
      docs,
      actor,
      { ...disk, legacyRef: entry.id },
      { name, bytes },
      async () => {
        await rights();
      },
    );
    return { entryId: entry.id };
  }
  const group = access.group;
  if (!group || !s.groupId || s.groupId !== group.g.group_id) throw new VisualDenied();
  const legacyRef = `visual:${s.approveIdempotencyKey}:${name}`;
  const projection = { layer: "group_participant", perm: "read" as const, download: true };
  // If the engine committed and the source DB disconnected before its checkpoint,
  // recover the original document using the unique (org,source_kind,legacy_ref).
  const prior = await linkedFiles(
    docs,
    actor,
    "group_file",
    [legacyRef],
    s.groupId,
    projection,
    async (asset) =>
      asset.source_group_id === s.groupId &&
      asset.space_id === a.spaceId &&
      asset.owner_kind === "group_chat",
  );
  const saved = prior.get(legacyRef);
  if (saved) {
    requireDoc(saved.sha256 === sha256(bytes));
    return { docAssetId: saved.docId };
  }
  const link = await publishLinked(
    docs,
    actor,
    {
      namespace: "torchling-attachments",
      ownerKind: "group_chat",
      ownerId: s.groupId,
      space_id: a.spaceId,
      source_group_id: s.groupId,
      sourceKind: "group_file",
      legacyRef,
      grant: { ...projection, perm: "edit" },
    },
    { name, bytes },
    async () => {
      await member(group.ctx, group.g);
    },
  );
  return { docAssetId: link.docId };
}

export async function approveVisual(
  deps: VisualRuntime,
  a: VisualActor,
  sessionId: string,
  input: VisualApproveRequest,
) {
  const { pool, upstream, prisma, jobs } = deps;
  const { targetRoundNo } = input;
  const key = visualApprovalKey(sessionId, targetRoundNo);
  // 1. The lock, live authorization and reservation use the same RLS connection.
  const { lease, access } = await withVisualSessionStore(pool, a, async (store, tx) => {
    const session = await store.getSession(sessionId, true);
    const access = await checkAccess(tx, prisma, a, session, "canApprove");
    const request = VisualApproveRequestSchema.parse(input);
    const lease = await store.reserveApproval({
      sessionId,
      displayName: access.displayName,
      request,
    });
    return { lease, access };
  });
  if (lease.replayed) return visualSession(lease.session, access.permissions);
  const fence = { sessionId, leaseToken: lease.leaseToken };
  async function checkpoint(kind: "final" | "recipe", bytes: Buffer) {
    return withVisualSessionStore(pool, a, async (store, tx) => {
      const session = await store.getSession(sessionId, true);
      const current = await checkAccess(tx, prisma, a, session, "canApprove");
      const valid = await tx.query(
        `SELECT 1 FROM torchling_governance.visual_studio_sessions
 WHERE org_id=$1 AND space_id=$2 AND session_id=$3 AND busy_by_user_id=$4
 AND busy_lease_token=$5 AND busy_expires_at>clock_timestamp() AND status='approving'`,
        [a.orgId, a.spaceId, sessionId, a.userId, fence.leaseToken],
      );
      if (!valid.rowCount) throw new VisualSessionError(409, "LEASE_LOST");
      const name = `${sessionId}-v${targetRoundNo}-${kind === "final" ? "final.png" : "recipe.json"}`;
      const asset = await saveLinked(tx, a, current, session, name, bytes);
      return kind === "final"
        ? store.markFinalAssetSaved(fence, asset)
        : store.markRecipeAssetSaved(fence, asset);
    });
  }
  async function commit() {
    // 2. No source transaction is held across upstream generation or downloads.
    const receipt = approvalReceipt.parse(
      await upstream.approve(
        sessionId,
        { expected_round_no: targetRoundNo, defer_cleanup: true },
        key,
      ),
    );
    if (receipt.round_no !== targetRoundNo) throw new VisualUpstreamError();
    // 3. Publish and checkpoint one file at a time. Never expose partial IDs.
    const s = lease.session;
    if (!s.finalEntryId && !s.finalDocAssetId) {
      const png = validateFinal(await upstream.download(sessionId, "final"), receipt.final_sha256);
      await checkpoint("final", png);
    }
    if (!s.recipeEntryId && !s.recipeDocAssetId) {
      const recipe = sanitizeRecipe(
        await upstream.download(sessionId, "recipe"),
        receipt.recipe_sha256,
        targetRoundNo,
      );
      await checkpoint("recipe", recipe);
    }
    const payload = {
      orgId: a.orgId,
      spaceId: a.spaceId,
      sessionId,
      cleanupToken: receipt.cleanup_token,
    };
    // 4. State, message, audit and crash backup are one commit.
    return withVisualSessionStore(pool, a, async (store, tx) => {
      const current = await checkAccess(
        tx,
        prisma,
        a,
        await store.getSession(sessionId, true),
        "canApprove",
      );
      const session = await store.commitApprovedFinal(fence, targetRoundNo, payload.cleanupToken);
      const signal = await writeCard(tx, prisma, a, current, session);
      await auditVisual(tx, a, "approved", session);
      await scheduleCleanup(tx, jobs, payload);
      return { signal, payload, result: visualSession(session, current.permissions) };
    });
  }
  const committed = await commit().catch(async (error: unknown) => {
    if (error instanceof VisualSessionError && error.code === "LEASE_LOST") throw error;
    await withVisualSessionStore(pool, a, async (store, tx) => {
      const failed = await store.markFailedCompensation(fence);
      await auditVisual(tx, a, "approval_failed", failed);
    });
    if (error instanceof VisualDenied || error instanceof VisualUpstreamError) throw error;
    throw new VisualUpstreamError("APPROVAL_RETRY_REQUIRED");
  });
  if (committed.signal)
    await bestEffort(
      "publish approved visual card",
      deps.events.notify(committed.signal.threadId, committed.signal.seq),
    );
  // 5. A failed ACK cannot roll back the approval. Keep the durable backup even
  // when rescheduling itself fails during an outage.
  try {
    await createVisualStudioCleanupHandler(deps)(committed.payload);
  } catch {
    await bestEffort(
      "expedite visual cache cleanup",
      withVisualSessionStore(pool, a, async (store, tx) => {
        const s = await store.getSession(sessionId, true);
        if (s.upstreamCleanupState !== "pending") return;
        await scheduleCleanup(tx, jobs, committed.payload, 5000);
        await auditVisual(tx, a, "cleanup_deferred", s);
      }),
    );
  }
  return committed.result;
}
