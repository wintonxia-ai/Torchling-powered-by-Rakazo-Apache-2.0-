import { LIVE_MEETING_SKILL_ID } from "@rakazo/contracts/live-meetings";
import type { Pool } from "@rakazo/db";
import { botSkillCommand, isMountableBuiltinSkill, isPlatformSkill } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { z } from "zod";
import { notifyLiveMeetingRevocation } from "../../../../../packages/db/src/live-meetings/revocation-listener.js";
import type { BrowserSession } from "../organization/personal-positions.js";
import { key, mountManagement } from "../organization/personal-positions.js";

const paramOverridesSchema = z
  .record(
    z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
    z.union([z.string().max(200), z.boolean(), z.number()]),
  )
  .refine(
    (v) =>
      Object.keys(v).length <= 16 &&
      !Object.hasOwn(v, "constructor") &&
      !Object.hasOwn(v, "prototype"),
  )
  .optional();

const sourceKindSchema = z.enum(["official", "custom", "trained", "platform_builtin"]);
const skillKey = key.refine(
  (value) =>
    !/^builtin:/i.test(value.trim()) ||
    isMountableBuiltinSkill(value.trim()) ||
    isPlatformSkill(value.trim()),
  "岗位默认技能不能通过挂载接口修改。",
);

const fields = {
  botId: key,
  skill: skillKey,
  version: key,
  sourceKind: sourceKindSchema,
  expectedRevision: z.int32().nonnegative(),
  reason: z.string().trim().max(500).optional(),
};
const input = z.discriminatedUnion("action", [
  z.strictObject({
    ...fields,
    action: z.literal("mount"),
    initialState: z.enum(["enabled", "paused"]).optional(),
    paramOverrides: paramOverridesSchema,
  }),
  z.strictObject({
    ...fields,
    action: z.literal("update_params"),
    paramOverrides: paramOverridesSchema,
  }),
  z.strictObject({ ...fields, action: z.enum(["pause", "resume", "unbind"]) }),
  z.strictObject({
    action: z.literal("swap"),
    botId: key,
    expectedRevision: z.int32().nonnegative(),
    reason: z.string().trim().max(500).optional(),
    evict: z.strictObject({
      skill: skillKey,
      version: key,
      sourceKind: sourceKindSchema,
    }),
    target: z.strictObject({
      skill: skillKey,
      version: key,
      sourceKind: sourceKindSchema,
      mode: z.enum(["mount", "resume"]),
      paramOverrides: paramOverridesSchema,
    }),
  }),
]);
export function mountBotSkillBindings(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: BrowserSession,
) {
  mountManagement(
    app,
    pool,
    origin,
    sessionFor,
    "/api/v1/torchling/bot-skills",
    input,
    (cmd, bot, sid) => {
      const chosen = key.safeParse(cmd?.botId ?? bot);
      return chosen.success
        ? {
            text: "SELECT torchling_governance.bot_skill_command($1,$2,$3::jsonb) AS value",
            values: [sid, chosen.data, JSON.stringify(cmd ?? { action: "list" })],
          }
        : null;
    },
    async (tx, actor, orgId, sid, botId, cmd) => {
      const result = await botSkillCommand(
        tx,
        {
          orgId,
          botId,
          userId: actor.userId,
          spaceId: actor.spaceId,
          channel: "native",
          threadId: botId,
        },
        sid,
        cmd,
      );
      if (
        result &&
        !("code" in result && result.code) &&
        cmd &&
        (cmd.action === "swap"
          ? cmd.evict.skill === LIVE_MEETING_SKILL_ID
          : (cmd.action === "pause" || cmd.action === "unbind") &&
            cmd.skill === LIVE_MEETING_SKILL_ID)
      )
        await notifyLiveMeetingRevocation(tx, {
          orgId,
          spaceId: actor.spaceId,
          botId,
          reason: "skill",
        });
      return result;
    },
  );
}
