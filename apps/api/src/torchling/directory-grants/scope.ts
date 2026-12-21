import type { PoolClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { z } from "zod";
import { action, DirectoryError, isolatedOrg, parse, uuid, version } from "./model.js";

const id = z
  .string()
  .min(1)
  .max(160)
  .refine((v) => v.trim() === v && !/[\0\p{Surrogate}]/u.test(v));
const target = z.strictObject({
  botId: id,
  deviceId: id,
  bindingId: uuid,
  bindingVersion: version,
  grantId: uuid,
  grantVersion: version,
  rootRef: z.uuidv4().refine((v) => v === v.toLowerCase()),
  action,
});

/**
 * Server-side predicate only. The caller holds T14/T25/T17 and supplies the
 * pinned assignment and its independently authorized actions, never request
 * data. A match is neither host authentication nor permission to dispatch.
 */
export async function checkDirectoryAction(
  tx: PoolClient,
  sessionId: string,
  input: z.infer<typeof target>,
  taskActions: readonly z.infer<typeof action>[],
) {
  const org = isolatedOrg();
  const tenant = currentDbContext();
  if (!org || tenant?.kind !== "tenant" || !tenant.spaceId || !tenant.userId || !sessionId)
    throw new DirectoryError("FORBIDDEN");
  const t = parse(target, input);
  const closed = { matches: false, runtimeEnabled: false } as const;
  if (!Array.isArray(taskActions) || !taskActions.includes(t.action)) return closed;
  const result = await tx.query<{ matches: boolean }>(
    `SELECT torchling_governance.directory_matches($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS matches
       WHERE nullif(current_setting('app.user_id',true),'')=$12`,
    [
      org,
      tenant.spaceId,
      sessionId,
      t.botId,
      t.deviceId,
      t.bindingId,
      t.bindingVersion,
      t.grantId,
      t.grantVersion,
      t.rootRef,
      t.action,
      tenant.userId,
    ],
  );
  return { matches: result.rows[0]?.matches === true, runtimeEnabled: false as const };
}
