import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { env } from "node:process";
import { parseArgs } from "node:util";
import { tsImport } from "tsx/esm/api";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const { z } = createRequire(new URL("../../../packages/contracts/package.json", import.meta.url))(
  "zod",
);
export const { externalId, externalClient, taskPolicy, externalRoles } = await tsImport(
  "../../../packages/contracts/src/external-ai-org/index.ts",
  import.meta.url,
);
export { z };

const text = z.string().trim().min(1).max(120);
const skill = z.strictObject({
  id: externalId.refine((id) => !/^(platform|builtin):/i.test(id)),
  name: text,
  path: z.string().min(1),
});
const botSchema = z.strictObject({
  name: text,
  skills: z.array(skill).min(1).max(2),
  internalDiskRead: z.boolean().default(false),
  authorizeExternal: z.boolean().default(false),
});
const generic = z.strictObject({ actor: externalId, bots: z.array(botSchema).min(1).max(100) });

export function options(args, nexus = false) {
  const string = { type: "string" },
    flag = { type: "boolean" };
  const { values: v } = parseArgs({
    args,
    options: {
      database: string,
      org: string,
      manifest: string,
      custodian: string,
      ...(nexus ? {} : { space: string }),
      "dry-run": flag,
      apply: flag,
    },
  });
  if (
    !v.database?.trim() ||
    !v.manifest?.trim() ||
    (v.apply && v["dry-run"]) ||
    ["postgres", "template0", "template1"].includes(v.database)
  )
    throw Error("Invalid target or mode");
  externalId.parse(v.org);
  externalId.parse(v.custodian);
  if (!nexus) externalId.parse(v.space);
  return { ...v, apply: v.apply === true };
}

export function target(url, database) {
  const u = new URL(url);
  if (
    !["postgresql:", "postgres:"].includes(u.protocol) ||
    !u.hostname ||
    u.hash ||
    decodeURIComponent(u.username) !== "tlowner" ||
    decodeURIComponent(u.pathname.slice(1)) !== database ||
    [...u.searchParams.keys()].some(
      (k) => !["sslmode", "sslrootcert", "sslcert", "sslkey"].includes(k),
    )
  )
    throw Error("Wrong migration target");
  return u.href;
}

export async function loadBots(bots, base) {
  const ids = new Set(),
    names = new Set();
  return Promise.all(
    bots.map(async (input) => {
      const bot = botSchema.parse(input);
      if (names.has(bot.name)) throw Error("Duplicate Bot");
      names.add(bot.name);
      const skills = await Promise.all(
        bot.skills.map(async (spec) => {
          if (ids.has(spec.id)) throw Error("Duplicate skill");
          ids.add(spec.id);
          const content = await readFile(resolve(base, spec.path), "utf8");
          if (!content.trim() || content.includes("\0") || Buffer.byteLength(content) > 131072)
            throw Error("Invalid skill file");
          return {
            id: spec.id,
            name: spec.name,
            content,
            digest: createHash("sha256").update(content).digest("hex"),
          };
        }),
      );
      return { ...bot, id: randomUUID(), skills };
    }),
  );
}

export async function nativeBot(db, ctx, bot, computer = null) {
  const { space, custodian } = ctx;
  await db.query(
    `INSERT INTO public.bots(id,"spaceId","userId",name,color,"computerId","crossSpaceCommunication","dailyCheckIns","fleetManagement","updatedAt")
 VALUES($1,$2,$3,$4,'blue',$5,false,false,false,now())`,
    [bot.id, space, custodian, bot.name, computer],
  );
  await db.query('INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES($1,$2,$3,$4)', [
    randomUUID(),
    space,
    custodian,
    bot.id,
  ]);
}

export async function provisionBots(db, ctx, bots) {
  const { org, space, custodian, actor } = ctx;
  const result = [];
  for (const bot of bots) {
    await nativeBot(db, ctx, bot);
    await db.query("SELECT register_project_public_bot($1,$2,$3,$4,$5,$6,$7)", [
      org,
      space,
      bot.id,
      custodian,
      bot.authorizeExternal,
      actor,
      bot.internalDiskRead,
    ]);
    for (const [index, s] of bot.skills.entries()) {
      await db.query(
        `INSERT INTO public.agent_skills(id,"spaceId","userId",name,description,content,source,"allSpaces","organizationId","updatedAt")
 VALUES($1,$2,$3,$4,$4,$5,'user',false,NULL,now())`,
        [s.id, space, custodian, s.name, s.content],
      );
      await db.query(
        `INSERT INTO bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,revision)
 VALUES($1,$2,$3,$4,$5,$6,'custom','direct','enabled',$7)`,
        [org, space, custodian, bot.id, s.id, s.digest, index + 1],
      );
      await db.query(
        `INSERT INTO bot_skill_events(org,space_id,bot_id,skill,version,action,actor_id,reason,revision)
 VALUES($1,$2,$3,$4,$5,'mount',$6,'project provisioning',$7)`,
        [org, space, bot.id, s.id, s.digest, actor, index + 1],
      );
    }
    result.push({
      botId: bot.id,
      name: bot.name,
      boundSkills: bot.skills.map((s) => s.id),
      authorized: bot.authorizeExternal,
      internalDiskRead: bot.internalDiskRead,
    });
  }
  return result;
}

export async function transact(db, ctx, work) {
  await db.query("BEGIN");
  try {
    await db.query(
      "SET LOCAL lock_timeout='4s'; SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp",
    );
    const {
      rows: [identity],
    } = await db.query(
      "SELECT current_database() AS db, session_user AS login, current_user AS role",
    );
    if (
      identity.db !== ctx.database ||
      identity.login !== "tlowner" ||
      identity.role !== identity.login
    )
      throw Error("Target mismatch");
    await db.query(
      `SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.space_id',$3,true),set_config('app.rls_bypass','off',true)`,
      [ctx.org, ctx.custodian, ctx.space],
    );
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1160))", [ctx.org]);
    const summary = await work(db, ctx);
    await db.query(ctx.apply ? "COMMIT" : "ROLLBACK");
    return { mode: ctx.apply ? "apply" : "dry-run", projectSpaceId: ctx.space, ...summary };
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  }
}

export async function runProvision(nexus) {
  const v = options(process.argv.slice(2), !!nexus);
  const connectionString = target(env.DATABASE_MIGRATION_URL, v.database);
  const manifest = JSON.parse(await readFile(v.manifest, "utf8"));
  const base = dirname(resolve(v.manifest));
  const plan = nexus ? await nexus.prepare(manifest, base, v.custodian) : generic.parse(manifest);
  const bots = nexus ? plan.bots : await loadBots(plan.bots, base);
  const ctx = { ...v, actor: plan.actor, space: v.space ?? randomUUID() };
  const db = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  try {
    await db.connect();
    const result = await transact(db, ctx, async (tx, scope) =>
      nexus ? nexus.create(tx, scope, plan) : { bots: await provisionBots(tx, scope, bots) },
    );
    console.log(JSON.stringify(result));
  } finally {
    await db.end();
  }
}

export function failed() {
  console.error("建档失败，请核对迁移库、管理员、在职项目成员、清单及标识冲突。");
  process.exitCode = 1;
}
if (import.meta.main) runProvision().catch(failed);
