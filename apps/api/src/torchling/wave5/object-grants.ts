import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  wave5GoalPermissions,
  wave5TaskPermissions,
} from "../../../../../packages/contracts/src/torchling-wave5-work.js";
import { activeReader } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, uuid } from "../../routes/torchling-work/model.js";
import { gate } from "./serial-allocator.js";

const common = {
  objectId: uuid,
  granteeUserId: z.string().trim().min(1).max(160),
  revoke: z.boolean(),
};
export const grantSchema = z.discriminatedUnion("objectType", [
  z.strictObject({
    ...common,
    objectType: z.literal("task"),
    permission: z.enum(wave5TaskPermissions),
  }),
  z.strictObject({
    ...common,
    objectType: z.literal("goal"),
    permission: z.enum(wave5GoalPermissions),
  }),
]);
export async function taskGate(ctx: Context, id: string) {
  await gate(ctx, `w5:task-gate:${ctx.org}:${id}`);
}
export async function changeGrant(ctx: Context, g: z.infer<typeof grantSchema>) {
  const { org, spaceId, userId, tx } = ctx;
  const task = g.objectType === "task";
  if (task) await taskGate(ctx, g.objectId);
  else await gate(ctx, `w5:goal-gate:${org}:${g.objectId}`);
  const owner = await tx.query(
    task
      ? "SELECT id FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=$3 AND creator_id=$4 FOR UPDATE"
      : "SELECT id FROM torchling_governance.goals WHERE org=$1 AND space_id=$2 AND id=$3 AND owner_id=$4 FOR UPDATE",
    [org, spaceId, g.objectId, userId],
  );
  check(owner.rowCount === 1, 404);
  if (task)
    check(
      (
        await tx.query(
          "SELECT work_id FROM torchling_governance.a_w5_work_extensions WHERE org=$1 AND space_id=$2 AND work_id=$3 FOR UPDATE",
          [org, spaceId, g.objectId],
        )
      ).rowCount === 1,
    );
  const args = [org, spaceId, g.objectType, g.objectId, g.granteeUserId, g.permission, userId];
  if (!g.revoke) check(await activeReader(ctx, g.granteeUserId), 403);
  const changed = await tx.query(
    g.revoke
      ? `UPDATE torchling_governance.a_w5_object_grants SET revoked_at=clock_timestamp(),revoked_by=$7
 WHERE org=$1 AND space_id=$2 AND object_type=$3 AND object_id=$4 AND grantee_user_id=$5 AND permission=$6 AND revoked_at IS NULL`
      : `INSERT INTO torchling_governance.a_w5_object_grants(org,space_id,object_type,object_id,grantee_user_id,permission,granted_by,id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    g.revoke ? args : [...args, randomUUID()],
  );
  check(changed.rowCount === 1);
  return { ok: true, revoked: g.revoke };
}
