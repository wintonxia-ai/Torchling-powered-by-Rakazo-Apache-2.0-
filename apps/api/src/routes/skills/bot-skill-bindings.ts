import type { Pool } from "@rakazo/db";
import { botSkillCommand, isMountableBuiltinSkill } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { z } from "zod";
import type { BrowserSession } from "../organization/personal-positions.js";
import { key, mountManagement } from "../organization/personal-positions.js";

const fields = {
  botId: key,
  skill: key.refine(
    (value) => !/^builtin:/i.test(value.trim()) || isMountableBuiltinSkill(value.trim()),
    "岗位默认技能不能通过挂载接口修改。",
  ),
  version: key,
  sourceKind: z.enum(["official", "custom", "trained", "platform_builtin"]),
  expectedRevision: z.int32().nonnegative(),
  reason: z.string().trim().max(500).optional(),
};
const input = z.discriminatedUnion("action", [
  z.strictObject({
    ...fields,
    action: z.enum(["mount", "update_params"]),
    paramOverrides: z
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
      .optional(),
  }),
  z.strictObject({ ...fields, action: z.enum(["pause", "resume", "unbind"]) }),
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
    (tx, actor, orgId, sid, botId, cmd) =>
      botSkillCommand(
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
      ),
  );
}
