import type { Pool } from "@rakazo/db";
import { fenceSource } from "@rakazo/db/doc-engine";
import { z } from "zod";
import { configured } from "./torchling-documents/acl-and-tickets.js";

const id = z.string().trim().min(1).max(160);
const base = { space: id, requestId: z.uuid(), expectedVersion: z.int32().positive() };
const confirmed = {
  ...base,
  confirmed: z.literal(true),
  reason: z.string().trim().min(1).max(240),
};
export const projectActions = [
  z.strictObject({ ...base, action: z.literal("share"), members: z.array(id).min(1).max(100) }),
  z.strictObject({ ...confirmed, action: z.literal("removeMember"), userId: id, period: id }),
  z.strictObject({ ...confirmed, action: z.literal("archive"), bots: z.array(id).max(1000) }),
  z.strictObject({
    ...confirmed,
    action: z.literal("restore"),
    bots: z.array(id).max(1000),
    jobs: z.array(id).max(1000),
  }),
] as const;
type Command = z.infer<(typeof projectActions)[number]>;
type Tx = Pick<Pool, "query">;
export async function projectLifecycle(
  tx: Tx,
  org: string,
  user: string,
  sid: string,
  cmd: Command,
) {
  const { space, action } = cmd;
  const {
    rows: [row],
  } = await tx.query<{ result: { version: number; replay: boolean } }>(
    "SELECT torchling_governance.project_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS result",
    [
      org,
      space,
      sid,
      action,
      cmd.requestId,
      cmd.expectedVersion,
      action === "removeMember" ? cmd.userId : null,
      action === "removeMember" ? cmd.period : null,
      action === "share" ? "share" : cmd.reason,
      "bots" in cmd ? cmd.bots : [],
      action === "restore" ? cmd.jobs : [],
      action === "share" ? cmd.members : [],
    ],
  );
  if (!row) throw Error("Project lifecycle receipt missing");
  if (
    !row.result.replay &&
    action !== "share" &&
    (configured(org) || process.env.DOC_ENGINE_DATABASE_URL)
  ) {
    await fenceSource(
      tx,
      org,
      action === "removeMember"
        ? [
            ["space", space],
            ["project", space],
            ["role_subject", cmd.userId],
            ["user_all", cmd.userId],
          ]
        : [
            ["space", space],
            ["project", space],
          ],
      user,
      "project_" + action,
    );
  }
  return row.result;
}
