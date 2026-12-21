import type { PoolClient } from "pg";
import type { Binding, Change, T23Transaction } from "./binding.js";
import { changeBinding } from "./binding.js";

type Tenant = { org: string; spaceId: string; userId: string };
type Profile = Omit<Binding, "botId" | "bindingId" | "bindingRevision"> & { proofRef: string };
export type Access = {
  tenant: Tenant;
  sessionDigest: Buffer;
  saveProfile?(id: string, version: string, deviceId: string): Promise<void>;
  // The runtime route already holds the bot and open binding in this transaction.
  alreadyLocked?: true;
  allowLegacyUnbind?: boolean;
  authorize(bot: string): Promise<void>;
  currentProof(proof: string): Promise<Profile>;
  pairing(device: string): Promise<Profile>;
  pending(
    bot: string,
  ): Promise<Awaited<ReturnType<T23Transaction["lockAuthorizedBot"]>>["pending"]>;
  prepare: T23Transaction["prepare"];
  consumeConfirmation: T23Transaction["consumeConfirmation"];
  invalidateTicketsAndDelayed: T23Transaction["invalidateTicketsAndDelayed"];
};
// Only called inside a restricted service transaction. Access callbacks share
// that transaction and must lock the paired proof, attempts and one-use ticket.
export async function nativeT23(
  db: PoolClient,
  access: Access,
  change: Change,
  confirmation?: string,
) {
  const { org, spaceId, userId } = access.tenant;
  const bot = change.botId;
  const scope = [org, spaceId, userId, bot];
  let previous: string | null = null,
    paired: Profile | null = null;
  return changeBinding(
    {
      async lockAuthorizedBot() {
        if (!access.alreadyLocked) {
          const locked = await db.query(
            'SELECT id FROM public.bots WHERE id=$1 AND "archivedAt" IS NULL FOR UPDATE',
            [bot],
          );
          if (locked.rowCount !== 1) throw Error("unavailable bot");
        }
        await access.authorize(bot);
        const current = await db.query<{
          id: string;
          proof_ref: string;
          device_id: string;
          revision: string;
          owned: boolean;
        }>(
          `SELECT id,proof_ref,device_id,binding_version::text AS revision,
 (org=$1 AND space_id=$2 AND user_id=$3 AND ((harness_host_id IS NULL AND harness_bot_id IS NULL AND to_jsonb(b)->>'instance_key' IS NULL AND to_jsonb(b)->>'orca_bot_key' IS NULL) OR $5)) AS owned
 FROM torchling_governance.bot_device_binding b WHERE bot_id=$4 AND ends_at IS NULL${access.alreadyLocked ? "" : " FOR UPDATE"}`,
          [...scope, change.deviceId === null && access.allowLegacyUnbind === true],
        );
        const row = current.rows[0];
        if (current.rows.length > 1 || (row && !row.owned)) throw Error("other binding");
        const last = await db.query<{ revision: string }>(
          `SELECT coalesce(max(version),0)::text AS revision FROM torchling_governance.device_binding_events WHERE bot_id=$1 AND action<>'prepare-replace'`,
          [bot],
        );
        const revision = last.rows[0]?.revision;
        if (!revision) throw Error("missing revision");
        previous = row?.id ?? null;
        const profile = row ? await access.currentProof(row.proof_ref) : null;
        if (row && profile?.deviceId !== row.device_id) throw Error("wrong proof");
        if (!row && change.deviceId === null) throw Error("not bound");
        const binding =
          row && profile
            ? { ...profile, botId: bot, bindingId: row.id, bindingRevision: row.revision }
            : null;
        return { binding, revision, pending: await access.pending(bot) };
      },
      async pairing(device) {
        paired = await access.pairing(device);
        return paired;
      },
      prepare: (c, p) => access.prepare(c, p),
      consumeConfirmation: (c, id, p) => access.consumeConfirmation(c, id, p),
      async replaceAndAppendEvent(c, profile, next) {
        if (previous) {
          const ended = await db.query(
            "UPDATE torchling_governance.bot_device_binding SET ends_at=clock_timestamp() WHERE id=$1 AND ends_at IS NULL AND binding_version=$2",
            [previous, c.revision],
          );
          if (ended.rowCount !== 1) throw Error("binding raced");
        }
        let id: string | null = null;
        if (profile) {
          if (!paired?.proofRef || paired.deviceId !== profile.deviceId)
            throw Error("missing device proof");
          const inserted = await db.query<{ id: string }>(
            `INSERT INTO torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref)
 VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [...scope, profile.deviceId, next, paired.proofRef],
          );
          id = inserted.rows[0]?.id ?? null;
          if (!id) throw Error("binding failed");
          if (c.deviceId !== null) await access.saveProfile?.(id, next, c.deviceId);
        }
        const action = id ? (previous ? "replace" : "bind") : "unbind";
        await db.query(
          `INSERT INTO torchling_governance.device_binding_events
 (org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            ...scope,
            c.requestId,
            action,
            next,
            previous,
            id,
            c.deviceId,
            action === "replace" ? confirmation : null,
            access.sessionDigest,
          ],
        );
      },
      invalidateTicketsAndDelayed: (b, r) => access.invalidateTicketsAndDelayed(b, r),
    },
    change,
    confirmation,
  );
}
export async function lockRoutingRows(db: PoolClient, tenant: Tenant, workId: string) {
  const args = [tenant.org, tenant.spaceId, workId];
  const locked = await db.query(
    "SELECT id FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=$3 FOR UPDATE",
    args,
  );
  if (locked.rowCount !== 1) throw Error("unknown work");
  const occupied = await db.query<{ legacy: boolean; local: boolean }>(
    `SELECT
 EXISTS(SELECT FROM torchling_governance.execution_route WHERE org=$1 AND space_id=$2 AND work_id=$3 AND closed_at IS NULL)
 OR EXISTS(SELECT FROM torchling_governance.execution_attempt WHERE org=$1 AND space_id=$2 AND work_id=$3 AND state IN ('registered','unknown')) AS legacy,
 EXISTS(SELECT FROM torchling_governance.a_local_run WHERE org=$1 AND space_id=$2 AND work_id=$3 AND state NOT IN ('stopped','failed','completed')) AS local`,
    args,
  );
  return {
    legacyClear: occupied.rows[0]?.legacy === false,
    openAttempt: occupied.rows[0]?.local !== false,
  };
}
