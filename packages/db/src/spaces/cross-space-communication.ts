import { ClientError } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import type { Prisma, PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";

type Tx = Pick<Prisma.TransactionClient, "$queryRaw">;
type Bot = {
  id: string;
  spaceId: string;
  crossSpaceCommunication: boolean;
  archivedAt: Date | null;
};
type Pair = { sender: Bot; target: Bot; sameSpace: boolean };
type Entry =
  | "agent_connect"
  | "agent_respond"
  | "agent_message"
  | "messaging_delivery_invite"
  | "messaging_delivery_peer_skip"
  | "messaging_delivery_peer"
  | "thread_event"
  | "messaging_route"
  | "messaging_inbound";
export async function lockCrossSpaceBots(
  tx: Tx,
  senderBotId: string,
  targetBotId: string,
  preview = false,
  connectionId?: string,
): Promise<Pair | null> {
  const bots = connectionId
    ? await tx.$queryRaw<
        Bot[]
      >`SELECT b.id,b."spaceId",b."archivedAt",b."crossSpaceCommunication" FROM bots b CROSS JOIN (SELECT set_config('lock_timeout','4s',true)) limits JOIN agent_connections c ON b.id IN (c."requesterBotId",c."targetBotId") WHERE c.id=${connectionId} AND c."targetBotId"=${targetBotId} AND c."requesterBotId"=${senderBotId} ORDER BY b.id FOR NO KEY UPDATE OF b`
    : preview
      ? await tx.$queryRaw<
          Bot[]
        >`SELECT id,"spaceId","crossSpaceCommunication","archivedAt" FROM bots WHERE id=${senderBotId} OR id=${targetBotId}`
      : await tx.$queryRaw<
          Bot[]
        >`SELECT id,"spaceId","crossSpaceCommunication","archivedAt" FROM bots CROSS JOIN (SELECT set_config('lock_timeout','4s',true)) limits WHERE id=${senderBotId} OR id=${targetBotId} ORDER BY id FOR NO KEY UPDATE OF bots`;
  // With a connection the join binds the recipient and exactly one requester.
  const sender =
      connectionId && bots.length === 2
        ? bots.find((b) => b.id !== targetBotId)
        : bots.find((b) => b.id === senderBotId),
    target = bots.find((b) => b.id === targetBotId);
  if (!sender || !target || sender === target || sender.archivedAt || target.archivedAt)
    return null;
  const sameSpace = sender.spaceId === target.spaceId;
  return sameSpace ||
    (sender.crossSpaceCommunication === true && target.crossSpaceCommunication === true)
    ? { sender, target, sameSpace }
    : null;
}

// The locking statement and the authorization query must take separate READ COMMITTED snapshots.
// Resolve the enterprise from both locked endpoints, never from the caller's current space.
export async function verifyCrossSpaceGrantUnderPairLock(
  tx: Tx,
  pair: Pair | null,
  preview = false,
) {
  if (!pair) return false;
  if (pair.sameSpace) return true;
  const { sender, target } = pair;
  if (!preview)
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('cwf:pair:'||sp."organizationId"||':'||s."spaceId"||'->'||t."spaceId",0))::text
 FROM bots s JOIN public.spaces sp ON sp.id=s."spaceId" JOIN public.spaces tp ON tp."organizationId"=sp."organizationId"
 JOIN public.bots t ON t."spaceId"=tp.id WHERE s.id=${sender.id} AND t.id=${target.id}`;
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT s.id FROM bots s JOIN public.spaces sp ON sp.id=s."spaceId"
JOIN public.bots t ON t.id=${target.id} JOIN public.spaces tp ON tp.id=t."spaceId" AND tp."organizationId"=sp."organizationId"
WHERE s.id=${sender.id} AND s."crossSpaceCommunication" AND t."crossSpaceCommunication" AND s."archivedAt" IS NULL AND t."archivedAt" IS NULL
AND EXISTS (
   SELECT 1
   FROM torchling_governance.a_cross_space_edge_grants g
   JOIN torchling_governance.a_cross_org_workflows w
     ON w.org = g.org AND w.id = g.workflow_id
    AND w.status = 'active'
    AND w.auth_version = g.workflow_auth_version
    AND w.graph_digest = g.graph_digest
   WHERE g.org = sp."organizationId"
     AND g.source_space_id = s."spaceId"
     AND g.target_space_id = t."spaceId"
     AND (
       SELECT count(DISTINCT sp.id) FROM public.spaces sp
       WHERE sp."organizationId" = w.org
         AND sp.id = ANY(w.involved_space_ids)
         AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
     ) = cardinality(w.involved_space_ids)
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(w.canonical_graph_json->'nodes') AS jn(node)
       WHERE jn.node->>'assigneeBotId' IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.bots nb
           JOIN public.spaces nsp ON nsp.id = nb."spaceId" AND nsp."organizationId" = w.org
           WHERE nb.id = jn.node->>'assigneeBotId'
             AND nb."spaceId" = jn.node->>'spaceId'
             AND nb."archivedAt" IS NULL
         )
     )
   LIMIT 1
)`;
  return rows.some((r) => r.id === sender.id);
}
export async function crossSpaceCommunicationAllowed(
  tx: Tx,
  sender: string,
  target: string,
  connectionId?: string,
) {
  const pair = await lockCrossSpaceBots(tx, sender, target, false, connectionId);
  if (pair && connectionId) {
    const rows = await tx.$queryRaw<
      unknown[]
    >`SELECT id FROM agent_connections WHERE id=${connectionId} AND "requesterBotId"=${sender} AND "targetBotId"=${target} AND status='pending' FOR UPDATE`;
    if (!rows.length) return false;
  }
  return verifyCrossSpaceGrantUnderPairLock(tx, pair);
}
export class CrossSpaceCommunicationBlockedError extends ClientError {
  constructor() {
    super(
      "FORBIDDEN",
      "两个空间之间尚未启用跨组织工作流连线，禁止跨空间对话与数据流转",
      "CROSS_SPACE_FLOW_REQUIRED",
    );
    this.name = "CrossSpaceCommunicationBlockedError";
  }
}

// A single autocommit statement, always on the root client after a rejected write rolled back.
export async function recordCrossSpaceBlock(
  db: PrismaClient,
  sender: string,
  target: string,
  entry: Entry,
) {
  await bestEffort(
    "record cross-space refusal",
    runAsSystem("record refused cross-space delivery", async () => {
      await db.$executeRaw`WITH endpoints AS (
SELECT s.id AS actor,s."spaceId" AS src,sp."organizationId" AS org,t.id AS peer,t."spaceId" AS dst,tp."organizationId" AS other_org
FROM (SELECT 1) x LEFT JOIN public.bots s ON s.id=${sender} LEFT JOIN public.spaces sp ON sp.id=s."spaceId"
LEFT JOIN public.bots t ON t.id=${target} LEFT JOIN public.spaces tp ON tp.id=t."spaceId"
), evidence AS (
SELECT *,actor IS NULL OR peer IS NULL OR org IS NULL AS missing FROM endpoints
)
INSERT INTO torchling_governance.a_cross_space_block_events
(event_id,org,source_space_id,target_space_id,actor_bot_id,entry_point,reason_code,summary_zh,dedupe_key)
SELECT gen_random_uuid(),coalesce(org,other_org),CASE WHEN NOT missing THEN src END,
CASE WHEN NOT missing AND org=other_org THEN dst END,CASE WHEN NOT missing THEN actor END,
CASE WHEN missing THEN 'bot_missing_unattributed' ELSE ${entry} END,
CASE WHEN missing THEN 'BOT_NOT_FOUND_OR_DELETED' ELSE 'CROSS_SPACE_FLOW_REQUIRED' END,
'跨空间消息已拦截，未发送数据',gen_random_uuid()::text FROM evidence WHERE coalesce(org,other_org) IS NOT NULL`;
    }),
  );
}
export async function preflightCrossSpace(
  db: PrismaClient,
  sender: string,
  target: string,
  entry: Entry,
) {
  const pair = await lockCrossSpaceBots(db, sender, target, true);
  if (await verifyCrossSpaceGrantUnderPairLock(db, pair, true)) return null;
  await recordCrossSpaceBlock(db, sender, target, entry);
  return pair ? "跨空间未启用工作流连线，无法发起连接" : "no agent can be reached at that address";
}

export function skipUnlinkedPeer(db: PrismaClient, sender: string, target: string) {
  return preflightCrossSpace(db, sender, target, "messaging_delivery_peer_skip");
}
export async function peerDeliveryFailure(
  error: unknown,
  db: PrismaClient,
  sender: string,
  target: string,
) {
  if (!(error instanceof CrossSpaceCommunicationBlockedError)) throw error;
  await recordCrossSpaceBlock(db, sender, target, "messaging_delivery_peer");
  return null;
}
export function recordBlockedInvite(
  db: PrismaClient,
  pair: { requesterBotId: string; targetBotId: string },
) {
  return recordCrossSpaceBlock(
    db,
    pair.requesterBotId,
    pair.targetBotId,
    "messaging_delivery_invite",
  );
}
