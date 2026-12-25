import { sanitizeBotAvatarColor } from "@rakazo/adapters";
import {
  BOT_AVATAR_VALUE_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BotAvatarSetSchema,
  BotAvatarValueSchema,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

export const profileLimit = BOT_AVATAR_VALUE_MAX_LENGTH + 2048;
const target = { botId: z.string().min(1).max(160), spaceId: z.string().min(1).max(160) };
export const profileInput = z
  .strictObject({
    ...target,
    name: z.string().trim().min(1).max(BOT_NAME_MAX_LENGTH).optional(),
    color: BotAvatarValueSchema.optional(),
    avatarSet: BotAvatarSetSchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined || value.color !== undefined || value.avatarSet !== undefined,
  );

export async function updateSupervisedProfile(
  prisma: PrismaClient,
  org: string,
  actor: { userId: string; spaceId: string },
  sessionId: string,
  assignment: string,
  input: z.infer<typeof profileInput>,
) {
  let color = input.color;
  if (color !== undefined) {
    const sanitized = await sanitizeBotAvatarColor(color);
    if ("error" in sanitized)
      throw new HTTPException(400, {
        res: Response.json({ error: sanitized.error }, { status: 400 }),
      });
    color = sanitized.color;
  }
  // gov_employee locks the active login and membership through commit. Inspection
  // alone can also be granted to a project lead, so require both checks.
  return runAsTenant(actor, () =>
    prisma.$transaction(async (tx) => {
      const [grant] = await tx.$queryRaw<{ bot: string; space: string }[]>`
        SELECT t.bot,t.space FROM torchling_governance.gov_employee(${sessionId}) e
        JOIN torchling_governance.workbench_targets(${org},${sessionId}) t ON t.mode='supervision'
        JOIN torchling_governance.workbench_service(${org},${sessionId},${input.botId}) s ON s.resource=t.space
        WHERE e.org_id=${org} AND e.scope_id=${actor.spaceId} AND e.user_id=${actor.userId}
          AND e.admin AND e.mandate IN ('owner','admin')
          AND t.assignment=${assignment} AND t.bot=${input.botId} AND t.space=${input.spaceId}`;
      if (!grant) return false;
      // Public posts live in a distinct resource space. Keep RLS enabled and
      // switch only this transaction, to the space returned by the grant.
      await tx.$queryRaw`SELECT set_config('app.space_id',${grant.space},true)`;
      const result = await tx.bot.updateMany({
        where: {
          id: grant.bot,
          spaceId: grant.space,
          archivedAt: null,
          parentBotId: null,
          spawnKey: null,
        },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(color !== undefined ? { color } : {}),
          ...(input.avatarSet ? { avatarSet: input.avatarSet, avatarSetPinned: true } : {}),
        },
      });
      return result.count === 1;
    }),
  );
}
