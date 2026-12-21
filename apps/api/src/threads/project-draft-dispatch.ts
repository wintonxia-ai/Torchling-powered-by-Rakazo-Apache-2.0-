import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";

export const dispatchPrefix = "torchling-draft:";
export function isolatedDraftMode() {
  return process.env.NODE_ENV === "test" && process.env.TORCHLING_ISOLATED_DRAFTS === "1";
}

// The surrounding native message transaction owns the task, the run and both writes below.
export async function bindProjectDispatch(
  tx: Prisma.TransactionClient,
  nonce: string,
  actor: Actor,
  botId: string,
  text: string,
  taskId: string,
) {
  const id = nonce.slice(dispatchPrefix.length);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new ORPCError("FORBIDDEN");
  const digest = createHash("sha256").update(text).digest("hex");
  const [receipt] = await tx.$queryRaw<{ bound: boolean }[]>`
    SELECT torchling_governance.pi_bind_project_dispatch(
      ${id}::uuid, ${actor.userId}::text, ${actor.spaceId}::text,
      ${botId}::text, ${digest}::text, ${taskId}::text
    ) AS bound`;
  if (receipt?.bound !== true)
    throw new ORPCError("FORBIDDEN", { message: "Project dispatch unavailable" });
}
