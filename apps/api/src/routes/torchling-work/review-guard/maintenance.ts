import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg, currentDbContext } from "@rakazo/db";
import { z } from "zod";
import { check, parse, uuid, WorkError } from "../model.js";

const common = {
  eventId: uuid,
  workId: uuid,
  deliveryId: uuid,
  criteriaVersion: z.int32().positive(),
  expectedRevision: z.int32().positive(),
};
const input = z.union([
  z.strictObject({ ...common, kind: z.enum(["failed", "conflict"]) }),
  z.strictObject({ ...common, kind: z.literal("recovered"), resolves: uuid }),
]);

type Receipt = { revision: number; late: boolean; replayed: boolean };

// Dedicated, explicitly granted maintenance connection only. A tenant session
// or deployment owner alone never grants EXECUTE. No HTTP producer or role field.
// The single SQL call locks T14 and commits the event and any revision atomically.
export async function recordReviewEvent(maintenance: Pick<Pool, "query">, value: unknown) {
  const org = companyWorkspaceOrg();
  const actor = currentDbContext();
  check(org && actor?.kind === "tenant" && actor.userId && actor.spaceId, 403);
  const event = parse(input, value);
  try {
    const { rows } = await maintenance.query<Receipt>(
      `SELECT * FROM torchling_governance.record_review_event($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        org,
        actor.spaceId,
        actor.userId,
        event.workId,
        event.deliveryId,
        event.criteriaVersion,
        event.expectedRevision,
        event.eventId,
        event.kind,
        event.kind === "recovered" ? event.resolves : null,
      ],
    );
    const receipt = rows[0];
    check(receipt && rows.length === 1);
    return { eventId: event.eventId, ...receipt };
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      if (error.code === "42501") throw new WorkError(403);
      if (["40001", "40P01", "55P03", "23505"].includes(String(error.code)))
        throw new WorkError(409);
    }
    throw error;
  }
}
