import { sanitizeBotAvatarColor } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import {
  BotAvatarSetSchema,
  BotAvatarValueSchema,
  BotVoiceIdSchema,
  resolveSkillGovernanceMeta,
  skillMountDenial,
} from "@rakazo/contracts";
import type { Pool, PoolClient } from "@rakazo/db";
import { companyWorkspaceOrg, runAsTenant } from "@rakazo/db";
import { isPlatformSkill, platformReadonly } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

class AvatarInvalidError extends Error {
  readonly status = 400;
}

export type BrowserSession = (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>;
export const key = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((s) => !s.includes("\0"));
const fields = {
  name: key.pipe(z.string().max(80)),
  duties: z.string().trim().min(1).max(1500),
  rolePrompt: z.string().max(16000).default(""),
  defaultModelConnection: key.nullable().default(null),
  workflowRef: z
    .strictObject({ id: z.uuid(), revision: z.int32().positive() })
    .nullable()
    .default(null),
  skillRefs: z
    .array(
      z.strictObject({
        skill: key,
        version: key,
        sourceKind: z.enum(["official", "custom", "trained"]).default("official"),
        paramOverrides: z
          .record(
            z
              .string()
              .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/)
              .refine((k) => !["constructor", "prototype"].includes(k)),
            z.union([z.boolean(), z.number(), z.string().max(200)]),
          )
          .refine((o) => Object.keys(o).length <= 16)
          .default({}),
      }),
    )
    .max(50)
    .default([]),
};
const stamp = { id: z.uuid(), expectedRevision: z.int32().positive() };
const schema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), ...fields, assignBotId: key.optional() }),
  z.strictObject({ action: z.literal("update"), ...fields, ...stamp }),
  z.strictObject({ action: z.enum(["pause", "resume", "archive"]), ...stamp }),
]);

export function mountManagement<T>(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: BrowserSession,
  path: string,
  input: z.ZodType<T>,
  query: (
    cmd: T | null,
    bot: string | undefined,
    sid: string,
  ) => { text: string; values: unknown[] } | null,
  execute?: (
    db: PoolClient,
    actor: Actor,
    org: string,
    sid: string,
    bot: string,
    cmd: T | null,
  ) => Promise<unknown>,
  bodyLimit = 96000,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.use(path, requestBodyLimit(bodyLimit));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const r = c.req.raw,
      h = r.headers,
      post = r.method === "POST";
    if (
      !h.get("cookie") ||
      ["authorization", "x-api-key", "x-bot-token"].some((k) => h.has(k)) ||
      ((post || h.has("origin")) && h.get("origin") !== new URL(origin).origin) ||
      (post && h.get("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ error: "来源无效" }, 403);
    const session = await sessionFor(r);
    if (!session?.sessionId) return c.json({ error: "请先登录" }, 401);
    const { actor, sessionId } = session;
    if (
      !actor.userId ||
      !actor.spaceId ||
      actor.spaceId !== h.get("x-rakazo-space-id") ||
      companyWorkspaceOrg() !== org
    )
      return c.json({ error: "无权管理此空间" }, 403);
    const raw = post ? parseJson(await c.req.text()) : null;
    const reserved = (item: unknown) =>
      !!item &&
      typeof item === "object" &&
      isPlatformSkill(
        "skill" in item ? item.skill : undefined,
        "sourceKind" in item ? item.sourceKind : undefined,
      );
    if (
      reserved(raw) ||
      (raw &&
        typeof raw === "object" &&
        "skillRefs" in raw &&
        Array.isArray(raw.skillRefs) &&
        raw.skillRefs.some(reserved))
    )
      return c.json(platformReadonly, 403);
    const value = post ? input.safeParse(raw) : null;
    if (value && !value.success) return c.json({ error: "参数无效" }, 400);
    const command = value?.data;
    if (
      command &&
      typeof command === "object" &&
      "skillRefs" in command &&
      Array.isArray(command.skillRefs)
    ) {
      for (const ref of command.skillRefs) {
        // A personal position cannot grant a reserved skill. Private IDs still need the scoped list.
        const meta = resolveSkillGovernanceMeta({ id: ref.skill, sourceKind: ref.sourceKind });
        if (meta.mountPolicy === "private_space") continue;
        const denied = skillMountDenial(meta, "mount");
        if (denied) return c.json(denied, 403);
      }
    }
    const statement = query(command ?? null, c.req.query("bot"), sessionId);
    if (!statement) return c.json({ error: "参数无效" }, 400);
    try {
      const result = await runAsTenant(actor, async () => {
        if (execute) {
          const tx = await pool.connect();
          try {
            await tx.query("BEGIN");
            const outcome = await execute(
              tx,
              actor,
              org,
              sessionId,
              String(statement.values[1]),
              value?.data ?? null,
            );
            await tx.query("COMMIT");
            return { rows: [{ value: outcome }] };
          } catch (error) {
            await tx.query("ROLLBACK");
            throw error;
          } finally {
            tx.release();
          }
        }
        return pool.query(
          statement.text +
            " WHERE EXISTS(SELECT FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$" +
            (statement.values.length + 1) +
            ")",
          [...statement.values, org],
        );
      });
      const data = result.rows[0]?.value;
      if (!data) return c.json({ error: "无权管理此项目" }, 403);
      if (data.code === "PLATFORM_SKILL_READONLY" || data.code === "MOUNT_POLICY_DENIED")
        return c.json(data, 403);
      if (data.code)
        return c.json(
          {
            ...data,
            error:
              data.code === "POSITION_IN_USE"
                ? "请先迁移任职、未结工作单及引用工作流"
                : data.code === "REQUIRED_BY_ROLE"
                  ? "岗位必需技能不可单 Bot 停用"
                  : "配置已变化或不可用，请刷新",
          },
          409,
        );
      return c.json(data);
    } catch (e) {
      const code = e instanceof Error && "code" in e ? String(e.code) : "";
      if (e instanceof AvatarInvalidError) return c.json({ error: e.message }, 400);
      if (code === "42501") return c.json({ error: "无权修改此任职" }, 403);
      if (["23505", "55P03", "40P01", "40001"].includes(code))
        return c.json({ error: code === "23505" ? "同名岗位已存在" : "请刷新后重试" }, 409);
      if (["22021", "22P05", "23514"].includes(code)) return c.json({ error: "内容无效" }, 400);
      throw new Error("管理请求失败");
    }
  });
}
export function mountPersonalPositions(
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
    "/api/v1/torchling/positions/workflow",
    z
      .strictObject({
        action: z.literal("set"),
        botId: key,
        stamp: z.int().nonnegative(),
        draft: z.uuid().nullable(),
        revision: z.int32().positive().nullable(),
      })
      .refine((v) => (v.draft === null) === (v.revision === null)),
    (cmd, bot, sid) => {
      const id = key.safeParse(cmd?.botId ?? bot);
      return id.success
        ? {
            text: "SELECT torchling_governance.profile_workflow($1,$2,$3::jsonb) AS value",
            values: [sid, id.data, JSON.stringify(cmd ?? { action: "read" })],
          }
        : null;
    },
  );
  const identity = { botId: key, baseline: key };
  const profile = z.discriminatedUnion("action", [
    z.strictObject({
      ...identity,
      action: z.literal("serviceNote"),
      section: z.enum(["workflow", "memory"]),
      content: z.string().trim().min(1).max(6000),
      revision: z.int().nonnegative(),
    }),
    z.strictObject({
      ...identity,
      action: z.literal("card"),
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(4000),
      color: BotAvatarValueSchema.optional(),
      avatarSet: BotAvatarSetSchema.optional(),
      voiceId: BotVoiceIdSchema.nullable().optional(),
    }),
    z.strictObject({
      ...identity,
      action: z.literal("persona"),
      instructions: z.string().trim().max(20000),
    }),
    z.strictObject({ ...identity, action: z.literal("restore"), version: z.uuid() }),
  ]);
  mountManagement(
    app,
    pool,
    origin,
    sessionFor,
    "/api/v1/torchling/positions/enterprise",
    profile,
    (cmd, bot, sid) => {
      const id = key.safeParse(cmd?.botId ?? bot);
      return id.success
        ? {
            text: "SELECT torchling_governance.enterprise_bot_profile($1,$2,$3::jsonb) AS value",
            values: [sid, id.data, JSON.stringify(cmd ?? { action: "read" })],
          }
        : null;
    },
    async (db, _actor, org, sid, bot, cmd) => {
      const payload: Record<string, unknown> =
        cmd && typeof cmd === "object"
          ? { ...(cmd as Record<string, unknown>) }
          : { action: "read" };
      if (typeof payload.color === "string") {
        const sanitized = await sanitizeBotAvatarColor(payload.color);
        if ("error" in sanitized) throw new AvatarInvalidError(sanitized.error);
        payload.color = sanitized.color;
      }
      const result = await db.query(
        "SELECT torchling_governance.enterprise_bot_profile($1,$2,$3::jsonb) AS value WHERE EXISTS(SELECT FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$4)",
        [sid, bot, JSON.stringify(payload), org],
      );
      return result.rows[0]?.value;
    },
    240_000,
  );
  mountManagement(
    app,
    pool,
    origin,
    sessionFor,
    "/api/v1/torchling/personal-positions",
    schema,
    (cmd, _bot, sid) => ({
      text: "SELECT torchling_governance.personal_command($1,$2::jsonb) AS value",
      values: [sid, JSON.stringify(cmd ?? { action: "list" })],
    }),
    async (db, actor, org, sid, _bot, cmd) => {
      type Ref = { skill: string; sourceKind: string };
      const run = async (body: object) =>
        (
          await db.query(
            `SELECT torchling_governance.personal_command($1,$2::jsonb) AS value
         WHERE EXISTS(SELECT FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$3 AND e.user_id=$4 AND e.scope_id=$5)`,
            [sid, JSON.stringify(body), org, actor.userId, actor.spaceId],
          )
        ).rows[0]?.value;
      if (cmd && cmd.action !== "resume" && (!("skillRefs" in cmd) || !cmd.skillRefs.length))
        return run(cmd);
      const current = await run({ action: "list" });
      if (!current) return null;
      const restricted = new Set(
        (
          await db.query<{ skill: string }>(
            `SELECT DISTINCT v.skill FROM torchling_governance.skill_center_versions v WHERE v.org=$1
         AND coalesce(v.package#>'{manifest,metadata,tags}','[]'::jsonb) ? 'restricted_role_only'`,
            [org],
          )
        ).rows.map((r) => r.skill),
      );
      const catalog: Ref[] = current.catalog ?? [];
      function check(ref: Ref) {
        if (isPlatformSkill(ref.skill, ref.sourceKind)) return platformReadonly;
        const sourceKind = catalog.find((c) => c.skill === ref.skill)?.sourceKind;
        return skillMountDenial(
          resolveSkillGovernanceMeta({
            id: ref.skill,
            sourceKind: sourceKind ?? ref.sourceKind,
            restrictedRoleOnly: restricted.has(ref.skill),
          }),
          "mount",
          { privateAuthorized: !!sourceKind && sourceKind === ref.sourceKind },
        );
      }
      if (!cmd) return { ...current, catalog: catalog.filter((ref) => !check(ref)) };
      const refs: Ref[] =
        "skillRefs" in cmd
          ? cmd.skillRefs
          : (current.positions?.find((p: { id: string }) => p.id === cmd.id)?.skillRefs ?? []);
      for (const ref of refs) {
        const denied = check(ref);
        if (denied) return denied;
      }
      return run(cmd);
    },
  );
}
