// Default: the original disposable offline fixture. A cutover always requires an explicit
// operator-supplied target file. Connection material is read once from stdin, never argv.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const args = process.argv.slice(2);
const quote = (value) => `"${value.replaceAll('"', '""')}"`;
const one = (rows) => (rows.length === 1 ? rows[0] : null);
const protectedName =
  /(我的进化组织|示例|演示|demo|sample|example|production|正式|生产|真实|进化组织)/i;
const plainId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const sha = (data) => createHash("sha256").update(data).digest("hex");
const revision = sha(readFileSync(new URL(import.meta.url)));
const version = "torchling-qa-window-v1";
const minute = 60_000;
const auditWindow = 30 * minute;
const archivedWithin = 24 * 60 * minute;

function ensure(valid, reason) {
  if (!valid) throw Object.assign(new Error(reason), { reason });
}

function regularFile(path) {
  ensure(
    typeof path === "string" && isAbsolute(path) && resolve(path) === realpathSync.native(path),
    "FILE_PATH",
  );
  const stat = lstatSync(path);
  ensure(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, "FILE_TYPE");
  return stat;
}

function document(path) {
  const info = regularFile(path);
  ensure(info.size > 0 && info.size <= 8388608, "DOCUMENT_SIZE");
  const data = readFileSync(path);
  return { value: JSON.parse(data.toString("utf8").replace(/^\uFEFF/, "")), hash: sha(data) };
}

function options() {
  if (!args.length || isDeepStrictEqual(args, ["--apply", "--database=wave3a"]))
    return { apply: args.length > 0, target: null };
  const fields = new Map();
  for (const arg of args) {
    const pair =
      arg === "--apply"
        ? ["apply", true]
        : /^--(window|save|plan|approval)=(.+)$/.exec(arg)?.slice(1);
    ensure(pair && !fields.has(pair[0]), "ARGUMENTS");
    fields.set(pair[0], pair[1]);
  }
  const { window, save, apply, plan, approval } = Object.fromEntries(fields);
  ensure(window && (apply ? plan && approval && !save : !plan && !approval), "ARGUMENTS");
  if (save) ensure(isAbsolute(save), "SAVE_PATH");
  const { value: target } = document(window);
  ensure(
    target &&
      isDeepStrictEqual(Object.keys(target).sort(), [
        "database",
        "databaseOid",
        "databaseOwner",
        "host",
        "organizationId",
        "port",
        "systemIdentifier",
        "user",
      ]),
    "TARGET_FIELDS",
  );
  ensure(
    target.host === "127.0.0.1" &&
      Number.isInteger(target.port) &&
      target.port > 0 &&
      target.port <= 65535 &&
      plainId(target.database) &&
      !["postgres", "template0", "template1"].includes(target.database) &&
      plainId(target.user) &&
      target.user.toLowerCase() !== "rakazo_app" &&
      plainId(target.databaseOwner) &&
      typeof target.systemIdentifier === "string" &&
      /^[0-9]{16,20}$/.test(target.systemIdentifier) &&
      Number.isInteger(target.databaseOid) &&
      target.databaseOid > 0 &&
      plainId(target.organizationId),
    "TARGET_FIELDS",
  );
  return { target, save, apply: Boolean(apply), plan, approval };
}
function connection({ target }) {
  ensure(!process.stdin.isTTY, "INPUT");
  const uri = new URL(readFileSync(0, "utf8").trim());
  const host = target?.host ?? "127.0.0.1",
    database = target?.database ?? "wave3a",
    port = target?.port ?? 57961;
  const user = decodeURIComponent(uri.username),
    password = decodeURIComponent(uri.password);
  ensure(
    uri.protocol === "postgresql:" &&
      uri.hostname === host &&
      uri.port === String(port) &&
      uri.pathname === `/${database}` &&
      user &&
      user.toLowerCase() !== "rakazo_app" &&
      password &&
      (!target || target.user === user) &&
      !uri.search &&
      !uri.hash,
    "ENDPOINT",
  );
  return new Client({
    host,
    port,
    database,
    user,
    password,
    connectionTimeoutMillis: 3000,
    options: "-c timezone=UTC -c search_path=pg_catalog,public,pg_temp",
    application_name: target ? "torchling-reviewed-qa-cleanup" : "wave3a-qa-cleanup",
  });
}

async function verifyBackup(backup, target) {
  ensure(
    backup?.restoreVerified === true &&
      backup?.sourceVerified === true &&
      typeof backup.sha256 === "string" &&
      /^[0-9a-f]{64}$/.test(backup.sha256),
    "BACKUP_CONFIRMATION",
  );
  const stat = regularFile(backup.path);
  ensure(
    stat.size > 0 && stat.mtimeMs <= Date.now() && Date.now() - stat.mtimeMs <= archivedWithin,
    "BACKUP_AGE",
  );
  const digest = createHash("sha256");
  for await (const part of createReadStream(backup.path)) digest.update(part);
  ensure(digest.digest("hex") === backup.sha256, "BACKUP_DIGEST");
  const toc = execFileSync("pg_restore", ["--list", backup.path], {
    timeout: 30000,
    windowsHide: true,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  ensure(
    /^;\s+Format: CUSTOM\s*$/m.test(toc) &&
      /^;\s+dbname: ([^\r\n]+)$/m.exec(toc)?.[1]?.trim() === target.database,
    "BACKUP_DATABASE",
  );
  for (const table of [
    "public spaces",
    "public space_members",
    "public bots",
    "torchling_governance ai_organizations",
  ]) {
    ensure(
      toc.includes(` TABLE DATA ${table} `) && toc.includes(` TABLE ${table} `),
      "BACKUP_CONTENTS",
    );
  }
  const after = regularFile(backup.path);
  ensure(
    stat.size === after.size && stat.mtimeMs === after.mtimeMs && stat.ino === after.ino,
    "BACKUP_CHANGED",
  );
  return { stat, backup };
}

function approvedRows(results) {
  return results
    .filter((x) => x.action === "would-delete")
    .map(({ aiOrgId, spaceId, name }) => ({ aiOrgId, spaceId, name }));
}
function fresh(plan) {
  const time = Date.parse(plan.previewedAt);
  ensure(time <= Date.now() && Date.now() - time <= auditWindow, "PLAN_EXPIRED");
}
async function reviewed(config) {
  if (!config.target || !config.apply) return null;
  const { value: plan, hash } = document(config.plan);
  const { value: approval } = document(config.approval);
  ensure(
    plan?.mode === "preview" &&
      plan.version === version &&
      plan.scriptSha256 === revision &&
      isDeepStrictEqual(plan.target, config.target) &&
      isDeepStrictEqual(approval?.target, config.target),
    "PLAN_TARGET",
  );
  fresh(plan);
  ensure(approval.planSha256 === hash, "PLAN_DIGEST");
  ensure(
    approval.confirmation === "I VERIFIED THESE EMPTY QA ORGANIZATIONS" &&
      approval.exclusiveWindow === true &&
      isDeepStrictEqual(approval.organizations, approvedRows(plan.results)),
    "APPROVAL",
  );
  const archive = await verifyBackup(approval.backup, config.target);
  return { plan, hash, archive };
}

async function verifyIdentity(query, target) {
  if (!target) {
    const check =
      await query(`SELECT 1 WHERE current_database()='wave3a' AND inet_server_addr()='127.0.0.1'
    AND inet_server_port()=57961 AND current_setting('torchling.qa_clone',true)='offline'
    AND current_user <> 'rakazo_app' AND NOT pg_is_in_recovery()`);
    ensure(check.length === 1, "OFFLINE_TARGET");
    return;
  }
  const [identity] = await query(`SELECT current_database() AS database,d.oid::int8::text AS oid,
 pg_get_userbyid(d.datdba) AS owner,session_user AS operator,host(inet_server_addr()) AS host,
 inet_server_port() AS port,(pg_control_system()).system_identifier::text AS sysid,
 (current_user=session_user AND NOT pg_is_in_recovery() AND NOT d.datistemplate AND d.datallowconn
 AND current_setting('server_version_num')::int BETWEEN 150000 AND 159999
 AND current_setting('session_replication_role')='origin') AS ok
 FROM pg_database d WHERE d.datname=current_database()`);
  ensure(
    identity?.ok &&
      identity.database === target.database &&
      identity.oid === String(target.databaseOid) &&
      identity.owner === target.databaseOwner &&
      identity.operator === target.user &&
      identity.host === target.host &&
      identity.port === target.port &&
      identity.sysid === target.systemIdentifier,
    "DATABASE_IDENTITY",
  );
  const org = await query("SELECT 1 FROM public.organization WHERE id=$1", [target.organizationId]);
  ensure(org.length === 1, "ORGANIZATION_IDENTITY");
}
async function exclusive(query) {
  await query("SELECT pg_stat_clear_snapshot()");
  const other = await query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
 AND pid<>pg_backend_pid() AND backend_type NOT IN ('autovacuum worker','parallel worker')
 UNION ALL SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()`);
  ensure(!other.length, "OTHER_SESSIONS");
}

async function catalog(query) {
  const tables =
    await query(`SELECT n.nspname AS schema,c.relname AS "table",c.oid::text AS oid,c.relkind,
 c.relfilenode::text AS filenode FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind IN ('r','p','m','f') AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
 AND NOT c.relispartition ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"`);
  ensure(
    tables.length > 0 &&
      tables.every((x) => x.relkind === "r" || x.relkind === "p") &&
      !(await query("SELECT 1 FROM pg_foreign_table LIMIT 1")).length,
    "UNSUPPORTED_TABLE",
  );
  return tables;
}

// Fail closed on changed defaults or added fields. Only an untouched single QA Bot is eligible.
// Any template memberships, private positions, workflow records and conversations fail the
// separate full reference scan, even when an FK would otherwise cascade automatically.
function pristine(space, member, team, bot) {
  const defaults = (row, keys, expected) => {
    const values = { ...row };
    for (const key of keys) {
      if (values[key] === undefined || values[key] === null || values[key] === "") return false;
      delete values[key];
    }
    return isDeepStrictEqual(values, expected);
  };
  if (
    !team ||
    !bot ||
    !/^Q1[45]-\S.{0,54}$/u.test(space.name) ||
    protectedName.test(team.charter) ||
    !/^(?:QA(?:$|[- _])|Q1[45]-|测试)/u.test(bot.name)
  )
    return false;
  return (
    defaults(space, ["id", "organizationId", "name", "createdAt", "createdByUserId"], {
      isDefault: false,
      deletingAt: null,
      deletionClaimId: null,
      deletionAttemptId: null,
      computerSize: null,
      pausedAt: null,
    }) &&
    defaults(member, ["id", "spaceId", "organizationId", "userId", "createdAt"], {
      role: "owner",
      organizationModelConnectionId: null,
      organizationModelProvider: null,
      organizationModelId: null,
    }) &&
    defaults(
      team,
      [
        "id",
        "org",
        "owner_id",
        "space_id",
        "leader",
        "name",
        "charter",
        "request_id",
        "created_at",
      ],
      {
        kind: "custom",
        is_default: false,
        revision: 1,
        member_revision: 1,
        template_version: "V2.3",
      },
    ) &&
    defaults(bot, ["id", "spaceId", "userId", "name", "color", "createdAt", "updatedAt"], {
      description: "",
      instructions: "",
      notifyOnFinish: true,
      parentBotId: null,
      pinned: false,
      archivedAt: null,
      spawnKey: null,
      computerId: null,
      computerSwitching: false,
      voiceId: null,
      autoSpeak: false,
      sectionId: null,
      memoryScope: null,
      modelProvider: null,
      modelId: null,
      thinkingLevel: null,
      webhookSecretId: null,
      position: 0,
      teamChatAmbientEnabled: false,
      teamChatRules: "",
      screenGeneration: 0,
      disabledBuiltinTools: [],
      instructionHistory: [],
      fleetManagement: true,
      crossSpaceCommunication: true,
      avatarSet: "organic",
      dailyCheckIns: true,
      avatarSetPinned: false,
      replyMode: "chat",
      modelCredentialId: null,
    })
  );
}

async function inspectDeletes(query) {
  const triggers = await query(`SELECT n.nspname||'.'||c.relname AS relation,t.tgname,t.tgenabled,
 pg_get_triggerdef(t.oid) AS definition,pg_get_functiondef(t.tgfoid) AS body
 FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE t.tgrelid IN ('public.spaces'::regclass,'public.space_members'::regclass,'public.bots'::regclass,
 'torchling_governance.ai_organizations'::regclass) AND NOT t.tgisinternal AND (t.tgtype & 8)<>0
 ORDER BY 1,2`);
  const expected = new Set([
    "public.spaces/shred_space_keys",
    "public.space_members/close_old_group_membership",
    "public.space_members/space_members_schedule_calendar_disconnect",
  ]);
  ensure(
    triggers.length === expected.size &&
      triggers.every((t) => t.tgenabled === "O" && expected.has(`${t.relation}/${t.tgname}`)),
    "DELETE_TRIGGERS",
  );
  const rules = await query(`SELECT 1 FROM pg_rewrite WHERE ev_type='4' AND ev_class IN
 ('public.spaces'::regclass,'public.space_members'::regclass,'public.bots'::regclass,
 'torchling_governance.ai_organizations'::regclass) LIMIT 1`);
  ensure(!rules.length, "DELETE_RULES");
  return sha(JSON.stringify(triggers));
}

async function classify(query, tables, space, target) {
  const skip = (reason) => ({ name: space.name, spaceId: space.id, action: "skip", reason });
  if (
    !/^Q1[45]-\S.{0,54}$/u.test(space.name) ||
    protectedName.test(space.name) ||
    space.isDefault ||
    space.deletingAt ||
    space.deletionClaimId ||
    space.deletionAttemptId ||
    space.pausedAt ||
    !space.createdByUserId ||
    space.id.length < 16
  )
    return skip("受保护或归属待核实");
  if (target && space.organizationId !== target.organizationId) return skip("组织不在授权范围");
  const owner = space.createdByUserId;
  const members = await query('SELECT * FROM public.space_members WHERE "spaceId"=$1', [space.id]);
  const member = one(members);
  if (
    member?.role !== "owner" ||
    member.userId !== owner ||
    member.organizationId !== space.organizationId ||
    member.organizationModelConnectionId ||
    member.organizationModelProvider ||
    member.organizationModelId
  )
    return skip("所有者、成员或配置异常");
  const orgs = await query(
    "SELECT * FROM torchling_governance.ai_organizations WHERE space_id=$1",
    [space.id],
  );
  const bots = await query('SELECT * FROM public.bots WHERE "spaceId"=$1', [space.id]);
  const team = one(orgs);
  const bot = one(bots);
  if (orgs.length || bots.length) {
    if (
      !team ||
      !bot ||
      team.name !== space.name ||
      team.org !== space.organizationId ||
      team.owner_id !== owner ||
      team.kind !== "custom" ||
      team.is_default ||
      team.revision !== 1 ||
      team.member_revision !== 1 ||
      team.leader !== bot.id ||
      bot.userId !== owner ||
      bot.id.length < 16 ||
      bot.archivedAt ||
      bot.parentBotId ||
      bot.computerId ||
      bot.modelCredentialId ||
      bot.webhookSecretId ||
      bot.modelId ||
      bot.voiceId ||
      bot.pinned ||
      bot.instructions ||
      bot.description ||
      bot.instructionHistory?.length ||
      protectedName.test(bot.name) ||
      !/^(?:Q1[45]-|QA\b|测试)/iu.test(team.charter)
    )
      return skip("组织非初始测试骨架");
  }
  if (target) {
    if (!pristine(space, member, team, bot))
      return skip("缺少已确认的单 Bot 空测试组织或存在自定义配置");
    const ownership = await query(
      `SELECT 1 FROM public.member m JOIN public."user" u ON u.id=m."userId"
    WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('member','admin','owner')
    AND u."deactivatedAt" IS NULL`,
      [target.organizationId, owner],
    );
    if (ownership.length !== 1) return skip("所有者身份待确认");
  }
  // Include non-FK, JSON, audit and indirect references. Do not trust CASCADE to decide emptiness.
  // The only ignored rows are the four exact records validated above.
  const allowed = new Map([
    ["public.spaces", space.id],
    ["public.space_members", member.id],
  ]);
  if (team) {
    allowed.set("torchling_governance.ai_organizations", team.id);
    allowed.set("public.bots", bot.id);
  }
  const ids = [...allowed.values(), ...(team ? [team.request_id] : [])];
  if (ids.some((id) => typeof id !== "string" || id.length < 16)) return skip("标识不明确");
  for (const { schema, table } of tables) {
    const key = `${schema}.${table}`;
    const own = schema.includes(".") || table.includes(".") ? undefined : allowed.get(key);
    const found = await query(
      `SELECT 1 FROM ${quote(schema)}.${quote(table)} x WHERE
     ${own ? "x.id::text<>$2 AND " : ""}EXISTS (SELECT FROM unnest($1::text[]) ref WHERE strpos(to_jsonb(x)::text, ref)>0) LIMIT 1`,
      own ? [ids, own] : [ids],
    );
    if (found.length) return skip(`存在关联记录 ${key}`);
  }
  const snapshot = [];
  for (const [relation, id] of allowed) {
    // Only these four constant relation names are ever interpolated.
    const rows = await query(
      `SELECT x.xmin::text AS change,to_jsonb(x)::text AS content FROM ${relation} x WHERE x.id=$1`,
      [id],
    );
    if (rows.length !== 1) return skip("候选状态待核对");
    snapshot.push(rows[0]);
  }
  return {
    name: space.name,
    kind: team ? "ai-organization" : "empty-space",
    action: "would-delete",
    aiOrgId: team?.id ?? null,
    spaceId: space.id,
    ownerId: owner,
    botId: bot?.id ?? null,
    memberId: member.id,
    rowSha256: sha(JSON.stringify(snapshot)),
  };
}

async function remove(query, item) {
  const del = async (sql, values) => {
    const rows = await query(`DELETE FROM ${sql} RETURNING id`, values);
    ensure(rows.length === 1 && rows[0].id === values[0], "DELETE_MISMATCH");
  };
  if (item.aiOrgId) {
    await del(
      "torchling_governance.ai_organizations WHERE id=$1 AND space_id=$2 AND owner_id=$3 AND name=$4 AND leader=$5 AND kind='custom' AND NOT is_default",
      [item.aiOrgId, item.spaceId, item.ownerId, item.name, item.botId],
    );
    await del('public.bots WHERE id=$1 AND "spaceId"=$2 AND "userId"=$3', [
      item.botId,
      item.spaceId,
      item.ownerId,
    ]);
  }
  await del(
    'public.space_members WHERE id=$1 AND "spaceId"=$2 AND "userId"=$3 AND role=\'owner\'',
    [item.memberId, item.spaceId, item.ownerId],
  );
  await del('public.spaces WHERE id=$1 AND name=$2 AND "createdByUserId"=$3 AND NOT "isDefault"', [
    item.spaceId,
    item.name,
    item.ownerId,
  ]);
}

async function run() {
  const config = options();
  const { apply, target } = config;
  const client = connection(config);
  const approval = await reviewed(config);
  let inTransaction = false;
  let committing = false;
  try {
    await client.connect();
    const query = async (sql, values) => (await client.query(sql, values)).rows;
    await query("SET lock_timeout='2s'");
    await query("SET statement_timeout='20s'");
    await query("SET idle_in_transaction_session_timeout='60s'");
    await query("SET row_security=off");
    const begin = async (write) => {
      await query(`BEGIN ISOLATION LEVEL SERIALIZABLE ${write ? "READ WRITE" : "READ ONLY"}`);
      inTransaction = true;
    };
    const rollback = async () => {
      await query("ROLLBACK");
      inTransaction = false;
    };
    // No mutation or lock until the separately supplied target and server identity agree.
    await begin(false);
    await verifyIdentity(query, target);
    const tables = await catalog(query);
    if (apply) {
      await exclusive(query);
      await rollback();
      await begin(true);
      // Lock before the first SELECT in the serializable transaction, so no old
      // snapshot can miss a write between the catalog preflight and lock acquisition.
      const names = tables.map(({ schema, table }) => `${quote(schema)}.${quote(table)}`);
      await query(`LOCK TABLE ${names.join(",")} IN ACCESS EXCLUSIVE MODE NOWAIT`);
      const [guard] = await query("SELECT pg_try_advisory_xact_lock(321892064,1415) AS ok");
      ensure(guard?.ok, "BUSY");
      await exclusive(query);
      await verifyIdentity(query, target);
      ensure(isDeepStrictEqual(tables, await catalog(query)), "CATALOG_CHANGED");
    }
    const triggerSha256 = target ? await inspectDeletes(query) : null;
    const candidates = await query(
      `SELECT * FROM public.spaces WHERE name ~ '^Q1[45]-'
   AND ($1::text IS NULL OR "organizationId"=$1) ORDER BY name COLLATE "C",id COLLATE "C"`,
      [target?.organizationId ?? null],
    );
    const results = [];
    for (const space of candidates) results.push(await classify(query, tables, space, target));
    const preview = {
      version,
      mode: "preview",
      target,
      scriptSha256: revision,
      previewedAt: approval?.plan.previewedAt ?? new Date().toISOString(),
      tables: tables.length,
      catalogSha256: sha(JSON.stringify(tables)),
      triggerSha256,
      results,
    };
    if (!apply) {
      await rollback();
      const output = `${JSON.stringify(preview, null, 2)}\n`;
      if (config.save) writeFileSync(config.save, output, { flag: "wx", mode: 0o600 });
      process.stdout.write(output);
      return;
    }
    if (target) {
      ensure(approval && isDeepStrictEqual(preview, approval.plan), "STALE_PLAN");
      fresh(preview);
      const { stat, backup } = approval.archive;
      const latest = regularFile(backup.path);
      ensure(
        latest.size === stat.size &&
          latest.ino === stat.ino &&
          latest.mtimeMs === stat.mtimeMs &&
          Date.now() - latest.mtimeMs <= archivedWithin,
        "BACKUP_CHANGED",
      );
    }
    await exclusive(query);
    for (const row of results) {
      if (row.action !== "would-delete") continue;
      ensure(!target || row.kind === "ai-organization", "AMBIGUOUS_TARGET");
      await remove(query, row);
      row.action = "deleted";
    }
    await exclusive(query);
    if (target) fresh(preview);
    committing = true;
    await query("COMMIT");
    inTransaction = false;
    console.log(
      JSON.stringify(
        {
          mode: "apply",
          target,
          tables: tables.length,
          planSha256: approval?.hash,
          backupSha256: approval?.archive.backup.sha256,
          results,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    if (inTransaction && !committing) await client.query("ROLLBACK");
    if (committing) throw Object.assign(new Error("commit"), { reason: "VERIFY_COMMIT" });
    throw error;
  } finally {
    await client.end();
  }
}
run().catch((error) => {
  console.error(
    "清理中止，请核实目标、备份、预览清单和独占状态。",
    error.reason ?? error.code ?? "INVALID_INPUT",
  );
  process.exitCode = 1;
});
