import { z } from "zod";
import { fenceGroup } from "./members.js";
import type { Context, Group } from "./model.js";
import { check, uuid } from "./model.js";

const base = {
  requestId: uuid,
  expectedVersion: z.number().int().positive(),
  period: uuid,
  confirmed: z.literal(true),
};
export const lifecycleInput = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.literal("rename"),
    title: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((v) => !v.includes("\0")),
  }),
  z.strictObject({ ...base, action: z.literal("transfer"), target: uuid }),
  z.strictObject({
    ...base,
    action: z.literal("dissolve"),
    confirmation: z.string().min(1).max(80),
  }),
]);
export async function lifecycle(ctx: Context, g: Group, data: z.infer<typeof lifecycleInput>) {
  await ctx.tx.query("SELECT set_config('app.org_id',$1,true)", [ctx.org]);
  const {
    rows: [event],
  } = await ctx.tx.query<{ version: string }>(
    "SELECT torchling_governance.group_lifecycle($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS version",
    [
      ctx.org,
      ctx.spaceId,
      g.group_id,
      data.requestId,
      data.expectedVersion,
      data.action,
      data.period,
      data.action === "transfer" ? data.target : null,
      data.action === "rename" ? data.title : null,
      data.action === "dissolve" ? data.confirmation : null,
    ],
  );
  check(event);
  if (data.action === "dissolve" && !g.dissolved_at) await fenceGroup(ctx, g, ctx.userId);
  return { version: Number(event.version) };
}
