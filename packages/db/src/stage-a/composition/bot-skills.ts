import { createHash, randomUUID } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { SkillPlaybook } from "@rakazo/core";
import { formatTaughtSkillMd } from "@rakazo/core";
import type { PoolClient } from "pg";
import {
  evolutionSkillRole,
  loadEffectivePositionSix,
  memberFacts,
} from "../evolution/position-profile.js";
import { append, bindScope } from "../live/ledger.js";
import { isMountableBuiltinSkill, mountableBuiltinSkills } from "./office-skills.prompt.js";
import {
  isEnterpriseAdmin,
  isEnterpriseStandardEvolutionEnabled,
  isPlatformSkill,
  platformReadonly,
  platformSkills,
} from "./platform-default-skills.js";
import { privatePosition } from "./public-position.js";
import type { SkillContext, SlotSummary } from "./skill-projection.js";
import {
  computeSlotSummary,
  hasLocalSkillCode,
  projectSkills,
  readableProjection,
  roleDefaultSkillIds,
} from "./skill-projection.js";

type DB = Pick<PoolClient, "query">;
type Skill = {
  revision: string;
  skill: string;
  version: string;
  name: string;
  body: string;
  description?: string;
  sourceKind?: string;
  priority?: number;
  orgId?: string;
  spaceId?: string;
  ownerId?: string;
  botId?: string;
};
type RawEquippedRow = {
  revision: string;
  skill: string;
  version: string | null;
  name: string;
  body: string;
  description?: string | null;
  source_kind?: string | null;
  org_id?: string | null;
  space_id?: string | null;
  owner_id?: string | null;
  bot_id?: string | null;
};
type Entry = Skill & {
  sourceKind: string;
  state: string;
  role?: string;
  kind?: string;
  active?: boolean;
  canToggle?: boolean;
  lockReason?: string;
  reason?: string;
  botParams?: Record<string, unknown>;
  paramOverrides?: Record<string, unknown>;
  lifecycleState?: LifecycleState;
  canEvict?: boolean;
};
type LifecycleState = "active" | "paused" | "overflow_suspended";
type BuiltinItem = {
  revision: string;
  skill: string;
  version: string;
  name: string;
  sourceKind: "official";
  kind: "direct" | "role_optional";
  role: string;
  state: string;
  active: boolean;
  canToggle: boolean;
  botParams?: Record<string, unknown>;
  paramOverrides?: Record<string, unknown>;
  roleDefault?: boolean;
};
type SingleCommand = {
  action: string;
  skill: string;
  version: string;
  sourceKind: string;
  expectedRevision: number;
  initialState?: "enabled" | "paused";
  paramOverrides?: Record<string, unknown>;
  reason?: string;
};
type SwapCommand = {
  action: "swap";
  expectedRevision: number;
  reason?: string;
  evict: {
    skill: string;
    version: string;
    sourceKind: string;
  };
  target: {
    skill: string;
    version: string;
    sourceKind: string;
    mode: "mount" | "resume";
    paramOverrides?: Record<string, unknown>;
  };
};
type Command = SingleCommand | SwapCommand;
type Listing = {
  revision: number;
  items: Entry[];
  catalog: Skill[];
  affectedTasks?: number;
  slotSummary?: SlotSummary;
};
function isSwapCommand(cmd: Command): cmd is SwapCommand {
  return cmd.action === "swap" && "evict" in cmd && "target" in cmd;
}
const stream = (s: Scope) => `shared-skills:${s.botId}`;
const builtinStream = (s: Scope) => `builtin-skills:${s.botId}`;
const args = (s: Scope) => [s.orgId, s.userId, s.spaceId, s.botId];
async function builtinMounts(db: DB, s: Scope) {
  const catalog = mountableBuiltinSkills();
  const rows = (
    await db.query<{ skill: string; version: string; detail: string; revision: string }>(
      `SELECT DISTINCT ON(object_ref) object_ref skill,digest version,detail_ref detail,rev_after::text revision
 FROM torchling_governance.a_event WHERE org=$1 AND actor=$2 AND space_id=$3 AND stream_id=$4 AND kind='builtin-skill'
 ORDER BY object_ref,seq DESC`,
      [s.orgId, s.userId, s.spaceId, builtinStream(s)],
    )
  ).rows;
  const changes = rows.filter(
    (c) =>
      typeof c?.skill === "string" &&
      typeof c?.version === "string" &&
      typeof c?.detail === "string",
  );
  const revision = Math.max(0, ...changes.map((c) => Number(c.revision) || 0));
  const items: BuiltinItem[] = changes.flatMap((c) => {
    let parsed: {
      state?: string;
      paramOverrides?: Record<string, unknown>;
      roleDefault?: boolean;
    };
    try {
      parsed = JSON.parse(c.detail);
    } catch {
      return [];
    }
    const { state, paramOverrides, roleDefault } = parsed;
    if (!state || state === "unbound") return [];
    const live = catalog.find((v) => v.id === c.skill && v.version === c.version);
    const matched = live ?? catalog.find((v) => v.id === c.skill);
    return [
      {
        revision: c.revision,
        skill: c.skill,
        version: c.version,
        name: matched?.name ?? "内置技能版本已变化",
        sourceKind: "official" as const,
        kind: roleDefault ? ("role_optional" as const) : ("direct" as const),
        role: roleDefault ? "岗位默认" : "单 Bot 挂载",
        state,
        active: !!live,
        canToggle: true,
        botParams: paramOverrides,
        paramOverrides,
        ...(roleDefault ? { roleDefault: true } : {}),
      },
    ];
  });
  return { revision, items, catalog };
}
// An all-spaces default is not consent to bind a private skill to an AI organization.
async function shared(db: DB, s: Scope) {
  const values = args(s);
  const catalog = (
    await db.query<Skill>(
      `SELECT '0' AS revision,n.id skill,n.name,n.content body,encode(sha256(convert_to(n.content,'UTF8')),'hex') AS version
 FROM torchling_governance.ai_organizations a
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=$4
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=$3 AND b."userId"=$2 AND b."archivedAt" IS NULL
 JOIN torchling_governance.personal_workspaces h ON h.org=a.org AND h.uid=a.owner_id
 JOIN public.agent_skill_spaces g ON g."spaceId"=$3 AND g."userId"=$2
 JOIN public.agent_skills n ON n.id=g."skillId" AND n."userId"=$2 AND n."spaceId"=h.space
 WHERE a.org=$1 AND a.owner_id=$2 AND a.space_id=$3 AND n.source='user' AND NOT n."allSpaces" AND n."organizationId" IS NULL
 AND NOT EXISTS(SELECT 1 FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
 ORDER BY n.id`,
      values,
    )
  ).rows;
  const changes = (
    await db.query<{ skill: string; version: string; detail: string; revision: string }>(
      `SELECT DISTINCT ON(object_ref) object_ref skill,digest version,detail_ref detail,rev_after::text revision
 FROM torchling_governance.a_event WHERE org=$1 AND actor=$2 AND space_id=$3 AND stream_id=$4 AND kind='shared-skill'
 ORDER BY object_ref,seq DESC`,
      [...values.slice(0, 3), stream(s)],
    )
  ).rows;
  const revision = Math.max(0, ...changes.map((c) => Number(c.revision)));
  const items = changes.flatMap((c) => {
    const { state, paramOverrides } = JSON.parse(c.detail);
    const live = catalog.find((v) => v.skill === c.skill && v.version === c.version);
    if (state === "unbound") return [];
    return [
      {
        revision: c.revision,
        skill: c.skill,
        version: c.version,
        name: live?.name ?? "共享已撤回或版本已变化",
        sourceKind: "custom",
        kind: "direct",
        role: "单 Bot 挂载",
        state,
        active: !!live,
        canToggle: true,
        botParams: paramOverrides,
        paramOverrides,
      },
    ];
  });
  return { revision, items, catalog };
}
function parseTaughtPlaybook(raw: string, fallbackGoal: string): SkillPlaybook | null {
  try {
    const parsed = JSON.parse(raw) as Partial<SkillPlaybook> | null;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      whenToUse: typeof parsed.whenToUse === "string" ? parsed.whenToUse : fallbackGoal,
      inputs: Array.isArray(parsed.inputs)
        ? parsed.inputs.filter((item): item is string => typeof item === "string")
        : [],
      steps: Array.isArray(parsed.steps)
        ? parsed.steps.filter((item): item is string => typeof item === "string")
        : [],
      howToCheck: typeof parsed.howToCheck === "string" ? parsed.howToCheck : "",
      whatToReturn: typeof parsed.whatToReturn === "string" ? parsed.whatToReturn : "",
      approvalBoundaries:
        typeof parsed.approvalBoundaries === "string" ? parsed.approvalBoundaries : "",
      failureHandling: typeof parsed.failureHandling === "string" ? parsed.failureHandling : "",
    };
  } catch {
    return null;
  }
}

function normalizeEquippedRow(row: RawEquippedRow): Skill | null {
  if (!row.skill || !row.name || !row.body) return null;
  let name = row.name;
  let description = row.description ?? undefined;
  let body = row.body;
  let version = row.version;
  if (version === null) {
    const playbook = parseTaughtPlaybook(row.body, row.description ?? row.name);
    if (!playbook) return null;
    const formatted = formatTaughtSkillMd(row.name, playbook);
    name = formatted.name;
    description = formatted.description;
    body = formatted.content;
    version = createHash("sha256").update(body, "utf8").digest("hex");
  }
  const cleanDescription = description?.replace(/[\r\n]+/g, " ").trim();
  const indexedDescription =
    cleanDescription && row.source_kind === "trained"
      ? Array.from(cleanDescription).slice(0, 240).join("").trim()
      : cleanDescription;
  return {
    revision: row.revision ?? "1",
    skill: row.skill,
    version,
    name: name.replace(/[\r\n]+/g, " ").trim(),
    body,
    ...(indexedDescription ? { description: indexedDescription } : {}),
    ...(row.source_kind ? { sourceKind: row.source_kind } : {}),
    ...(row.org_id ? { orgId: row.org_id } : {}),
    ...(row.space_id ? { spaceId: row.space_id } : {}),
    ...(row.owner_id ? { ownerId: row.owner_id } : {}),
    ...(row.bot_id ? { botId: row.bot_id } : {}),
  };
}

export async function equipped(db: DB, s: Scope) {
  if (s.channel !== "native") return [];
  const rawDirect = (
    await db.query<RawEquippedRow>(
      `SELECT revision,skill,version,name,body,description,source_kind,org_id,space_id,owner_id,bot_id
 FROM (
   SELECT revision::text AS revision,skill,version,item->>'name' AS name,item#>>'{files,SKILL.md}' AS body,
     item->>'description' AS description,source_kind,NULL::text AS org_id,NULL::text AS space_id,NULL::text AS owner_id,NULL::text AS bot_id,
     0 AS ord,skill AS tie
   FROM torchling_governance.bot_skill_rows($1,$2,$3,$4)
   WHERE active AND state='enabled' AND source_kind IN ('custom','trained')
   UNION ALL
   SELECT greatest(t.revision,1)::text,n.id,encode(sha256(convert_to(n.content,'UTF8')),'hex'),n.name,n.content,
     n.description,'trained'::text,h.org,h.space,h.uid,b.id,
     1 AS ord,to_char(t.created_at,'YYYYMMDDHH24MISSUS')||':'||n.id
   FROM torchling_governance.private_skill_workspaces h
   JOIN public.spaces w ON w.id=h.space AND w."organizationId"=h.org AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL
   JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
   JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
   JOIN public.bots b ON b.id=$4 AND b."spaceId"=h.space AND b."userId"=h.uid AND b."archivedAt" IS NULL
   JOIN torchling_governance.personal_skill_training t
     ON t.org=h.org AND t.uid=h.uid AND t.space=h.space AND t.author_bot=b.id
   JOIN public.agent_skills n
     ON n.id=t.skill AND n."userId"=h.uid AND n."spaceId"=h.space AND n.source='user' AND n."organizationId" IS NULL
   WHERE h.org=$1 AND h.uid=$2 AND h.space=$3
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_skill_lifecycle l WHERE l.org_id=h.org AND l.skill_id=n.id AND l.status IN ('disabled','archived'))
   UNION ALL
   SELECT '1'::text,k.id,NULL::text,k.name,k.playbook::text,
     k.goal,'trained'::text,h.org,h.space,h.uid,b.id,
     2 AS ord,to_char(k."updatedAt",'YYYYMMDDHH24MISSUS')||':'||k.id
   FROM torchling_governance.private_skill_workspaces h
   JOIN public.spaces w ON w.id=h.space AND w."organizationId"=h.org AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL
   JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
   JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
   JOIN public.bots b ON b.id=$4 AND b."spaceId"=h.space AND b."userId"=h.uid AND b."archivedAt" IS NULL
   JOIN public.taught_skills k
     ON k."spaceId"=h.space AND k."userId"=h.uid AND k."botId"=b.id AND k.status='saved' AND k.personal_scope
   WHERE h.org=$1 AND h.uid=$2 AND h.space=$3
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
     AND NOT EXISTS (SELECT 1 FROM public.agent_skills n WHERE n.id=k.id AND n."userId"=h.uid AND n."spaceId"=h.space)
     AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_skill_lifecycle l WHERE l.org_id=h.org AND l.skill_id=k.id AND l.status IN ('disabled','archived'))
 ) q
 ORDER BY ord, tie DESC`,
      args(s),
    )
  ).rows;
  const direct = rawDirect.flatMap((row) => {
    const normalized = normalizeEquippedRow(row);
    return normalized ? [normalized] : [];
  });
  const { catalog, items } = await shared(db, s);
  const mounted = catalog.flatMap((c) => {
    const item = items.find(
      (i) => i.active && i.state === "enabled" && i.skill === c.skill && i.version === c.version,
    );
    return item ? [{ ...c, revision: item.revision }] : [];
  });
  const builtinExtra = await builtinMounts(db, s);
  const mountedBuiltins: Skill[] = builtinExtra.items.flatMap((item) => {
    if (!item.active || item.state !== "enabled") return [];
    const recipe = builtinExtra.catalog.find(
      (v) => v.id === item.skill && v.version === item.version,
    );
    if (!recipe) return [];
    return [
      {
        revision: item.revision,
        skill: recipe.id,
        version: recipe.version,
        name: recipe.name,
        description: recipe.description,
        body: recipe.body,
        sourceKind: "official",
        priority: recipe.priority,
        orgId: s.orgId,
        spaceId: s.spaceId,
        ownerId: s.userId,
        botId: s.botId,
      },
    ];
  });
  return [
    ...(await platformSkills(db, s)),
    ...new Map(
      [
        ...[...direct, ...mounted].filter(
          (v) =>
            !isPlatformSkill(v.skill) &&
            !/^builtin:/i.test(v.skill) &&
            v.body?.trim() &&
            createHash("sha256").update(v.body).digest("hex") === v.version,
        ),
        ...mountedBuiltins,
      ].map((v) => [v.skill, v]),
    ).values(),
  ];
}
/** Re-read appointment and bindings inside the existing authorized transaction.
 * memberFacts reads team.id only. A NULL team with attach restricts it to an
 * unassigned, owned Bot. Never use an input name or client supplied role. */
async function liveSkillProjectionWithMeta(
  db: DB,
  s: Scope,
  preloadedBuiltinExtra?: Awaited<ReturnType<typeof builtinMounts>>,
) {
  if (s.channel !== "native")
    return {
      projection: projectSkills(s, []),
      readable: readableProjection(s, []),
      roleId: undefined as string | undefined,
      roleDefaults: [] as string[],
      spaceKind: "service" as const,
    };
  const effective = await loadEffectivePositionSix(db, s, { fallback: { name: "当前助手" } });
  const teamId = effective.post?.team;
  const facts = await memberFacts(
    {
      db,
      s,
      team: { id: teamId ?? null } as Parameters<typeof memberFacts>[0]["team"],
      policies: null,
    },
    teamId ? undefined : s.botId,
  );
  const actor = facts.find((x) => x.bot === s.botId && !x.link_space_id);
  const job = actor && !teamId ? await privatePosition(db, s, []) : undefined;
  const mounted = [...effective.skills].filter(
    (x): x is Skill => "body" in x && typeof x.body === "string",
  );
  const eligible = mounted.some((x) => isPlatformSkill(x.skill));
  const mainBot = !!actor && !teamId && eligible;
  const roles = actor?.roles ?? [];
  const roleId =
    (teamId ? evolutionSkillRole(actor) : undefined) ??
    (roles.includes("ROLE-012")
      ? "ROLE-012"
      : (job?.job.id ?? (roles.length === 1 ? roles[0] : undefined)));
  const enterpriseAdmin =
    mainBot && process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS === "1"
      ? await isEnterpriseAdmin(db, s)
      : false;
  const enterpriseEvolutionEnabled = enterpriseAdmin
    ? await isEnterpriseStandardEvolutionEnabled(db, s)
    : false;
  const spaceKind = actor ? (teamId ? "organization" : "private") : "service";
  const allowBuiltinPause = spaceKind !== "service" && roleId !== "ROLE-012";
  const builtinExtra = allowBuiltinPause
    ? (preloadedBuiltinExtra ?? (await builtinMounts(db, s)))
    : undefined;
  const inactiveIds = allowBuiltinPause
    ? (builtinExtra?.items ?? [])
        .filter(
          (item) =>
            item.state === "paused" &&
            item.active &&
            isMountableBuiltinSkill(item.skill) &&
            !isPlatformSkill(item.skill, item.sourceKind),
        )
        .map((item) => item.skill)
    : [];
  const context: SkillContext = {
    ...s,
    roleId,
    mainBot,
    governanceEligible: eligible,
    enterpriseAdmin,
    enterpriseEvolutionEnabled,
    disabled: actor?.disabledBuiltinTools.includes("skill_read"),
    spaceKind,
    ...(inactiveIds.length ? { inactiveIds } : {}),
  };
  return {
    projection: projectSkills(context, mounted),
    readable: readableProjection({ ...context, governanceIntent: true }, mounted),
    roleId,
    roleDefaults: roleDefaultSkillIds(context),
    spaceKind,
  };
}

export async function liveSkillProjection(db: DB, s: Scope) {
  const { projection, readable } = await liveSkillProjectionWithMeta(db, s);
  return { projection, readable };
}

type MutationState = {
  baseRev: number;
  baseItems: Entry[];
  extra: Awaited<ReturnType<typeof shared>>;
  builtinExtra: Awaited<ReturnType<typeof builtinMounts>>;
  projection: ReturnType<typeof projectSkills>;
  roleDefaults: Set<string>;
  canManageBuiltins: boolean;
};

async function withSavepoint<T>(
  db: DB,
  name: string,
  fn: () => Promise<{ ok: true; value: T } | { ok: false; value: T }>,
): Promise<T> {
  await db.query(`SAVEPOINT ${name}`);
  try {
    const res = await fn();
    if (!res.ok) {
      await db.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await db.query(`RELEASE SAVEPOINT ${name}`);
      return res.value;
    }
    await db.query(`RELEASE SAVEPOINT ${name}`);
    return res.value;
  } catch (err) {
    await db.query(`ROLLBACK TO SAVEPOINT ${name}`).catch(() => {});
    throw err;
  }
}

function totalRevision(state: MutationState) {
  return state.baseRev + state.extra.revision + state.builtinExtra.revision;
}

async function applySingleStep(
  db: DB,
  s: Scope,
  run: (action: object) => Promise<Record<string, unknown> | undefined>,
  state: MutationState,
  cmd: SingleCommand,
  options: { allowOverflowResume?: boolean } = {},
): Promise<Record<string, unknown> | undefined> {
  if (isPlatformSkill(cmd.skill, cmd.sourceKind)) return platformReadonly;
  const trimmedSkill = cmd.skill.trim();
  const isBuiltinTarget = /^builtin:/i.test(trimmedSkill);
  if (isBuiltinTarget && !isMountableBuiltinSkill(trimmedSkill))
    return { code: "SKILL_UNAVAILABLE", error: "岗位默认技能暂不支持持久化变更。" };

  if (isBuiltinTarget) {
    if (!state.canManageBuiltins) return { code: "SKILL_UNAVAILABLE" };
    const current = state.builtinExtra.items.find((i) => i.skill === trimmedSkill);
    const candidate = state.builtinExtra.catalog.find((c) => c.id === trimmedSkill);
    const isRoleDefault = state.roleDefaults.has(trimmedSkill);

    if (isRoleDefault) {
      if (
        cmd.sourceKind !== "official" ||
        candidate?.version !== cmd.version ||
        cmd.action === "mount"
      )
        return { code: "SKILL_UNAVAILABLE" };
      if (cmd.action === "pause") {
        if (current?.state === "paused") return { code: "INVALID_TRANSITION" };
        const nextBuiltinRev = state.builtinExtra.revision + 1;
        await append(
          db,
          s,
          builtinStream(s),
          randomUUID(),
          "builtin-skill",
          { id: trimmedSkill, rev: String(nextBuiltinRev), digest: cmd.version },
          JSON.stringify({ state: "paused", paramOverrides: {}, roleDefault: true }),
        );
        state.builtinExtra.revision = nextBuiltinRev;
        state.builtinExtra.items = [
          ...state.builtinExtra.items.filter((i) => i.skill !== trimmedSkill),
          {
            revision: String(nextBuiltinRev),
            skill: trimmedSkill,
            version: cmd.version,
            name: candidate.name,
            sourceKind: "official",
            kind: "role_optional",
            role: "岗位默认",
            state: "paused",
            active: true,
            canToggle: true,
            botParams: {},
            paramOverrides: {},
            roleDefault: true,
          },
        ];
        return { revision: totalRevision(state), state: "paused" };
      }
      if (cmd.action === "resume") {
        if (current?.state === "paused" && current.version === cmd.version) {
          const nextBuiltinRev = state.builtinExtra.revision + 1;
          await append(
            db,
            s,
            builtinStream(s),
            randomUUID(),
            "builtin-skill",
            { id: trimmedSkill, rev: String(nextBuiltinRev), digest: cmd.version },
            JSON.stringify({ state: "unbound", paramOverrides: {}, roleDefault: true }),
          );
          state.builtinExtra.revision = nextBuiltinRev;
          state.builtinExtra.items = state.builtinExtra.items.filter(
            (i) => i.skill !== trimmedSkill,
          );
          return { revision: totalRevision(state), state: "enabled" };
        }
        if (
          options.allowOverflowResume &&
          !current &&
          state.projection.suspended.some((x) => x.skill === trimmedSkill)
        ) {
          return { revision: totalRevision(state), state: "enabled" };
        }
        return { code: "INVALID_TRANSITION" };
      }
      return { code: "INVALID_TRANSITION" };
    }

    if (
      cmd.sourceKind !== "official" ||
      (cmd.action !== "unbind" && candidate?.version !== cmd.version)
    )
      return { code: "SKILL_UNAVAILABLE" };

    if (
      cmd.action === "resume" &&
      options.allowOverflowResume &&
      current &&
      current.version === cmd.version &&
      current.state === "enabled" &&
      current.active &&
      state.projection.suspended.some((x) => x.skill === trimmedSkill)
    ) {
      return { revision: totalRevision(state), state: "enabled" };
    }

    if (
      (cmd.action === "mount" ? !!current : !current || current.version !== cmd.version) ||
      (cmd.action === "pause" && current?.state !== "enabled") ||
      (cmd.action === "resume" && current?.state !== "paused")
    )
      return { code: "INVALID_TRANSITION" };

    const nextState =
      cmd.action === "unbind"
        ? "unbound"
        : cmd.action === "pause"
          ? "paused"
          : cmd.action === "update_params"
            ? current?.state
            : cmd.action === "mount" && cmd.initialState === "paused"
              ? "paused"
              : "enabled";
    const nextBuiltinRev = state.builtinExtra.revision + 1;
    const nextParams = cmd.paramOverrides ?? current?.paramOverrides ?? {};
    await append(
      db,
      s,
      builtinStream(s),
      randomUUID(),
      "builtin-skill",
      { id: trimmedSkill, rev: String(nextBuiltinRev), digest: cmd.version },
      JSON.stringify({
        state: nextState,
        paramOverrides: nextParams,
      }),
    );
    state.builtinExtra.revision = nextBuiltinRev;
    if (nextState === "unbound") {
      state.builtinExtra.items = state.builtinExtra.items.filter((i) => i.skill !== trimmedSkill);
    } else if (nextState) {
      state.builtinExtra.items = [
        ...state.builtinExtra.items.filter((i) => i.skill !== trimmedSkill),
        {
          revision: String(nextBuiltinRev),
          skill: trimmedSkill,
          version: cmd.version,
          name: candidate?.name ?? current?.name ?? "内置技能版本已变化",
          sourceKind: "official",
          kind: "direct",
          role: "单 Bot 挂载",
          state: nextState,
          active: !!candidate && candidate.version === cmd.version,
          canToggle: true,
          botParams: nextParams,
          paramOverrides: nextParams,
        },
      ];
    }
    return { revision: totalRevision(state), state: nextState };
  }

  const current = state.extra.items.find((i) => i.skill === cmd.skill);
  const candidate = state.extra.catalog.find((c) => c.skill === cmd.skill);
  if (
    candidate &&
    cmd.action !== "unbind" &&
    cmd.action !== "pause" &&
    hasLocalSkillCode(candidate.body)
  )
    return { code: "SKILL_UNAVAILABLE" };

  if (!candidate && !current) {
    if (cmd.action === "resume" && options.allowOverflowResume) {
      const baseItem = state.baseItems.find(
        (i) =>
          i.skill === cmd.skill && i.version === cmd.version && i.sourceKind === cmd.sourceKind,
      );
      if (
        baseItem &&
        baseItem.state === "enabled" &&
        baseItem.active !== false &&
        state.projection.suspended.some((x) => x.skill === cmd.skill)
      ) {
        return { revision: totalRevision(state), state: "enabled" };
      }
    }
    const { initialState, ...sqlCmd } = cmd;
    if (cmd.action === "mount" && initialState === "paused") {
      return await withSavepoint(db, "bot_skill_mount_paused", async () => {
        const mounted = await run({ ...sqlCmd, action: "mount", expectedRevision: state.baseRev });
        if (!mounted || typeof mounted.revision !== "number") {
          return { ok: false, value: mounted };
        }
        const paused = await run({
          action: "pause",
          skill: cmd.skill,
          version: cmd.version,
          sourceKind: cmd.sourceKind,
          expectedRevision: mounted.revision,
          ...(cmd.reason ? { reason: cmd.reason } : {}),
        });
        if (!paused || typeof paused.revision !== "number") {
          return { ok: false, value: paused };
        }
        state.baseRev = paused.revision;
        if (cmd.sourceKind === "custom" || cmd.sourceKind === "trained") {
          await append(db, s, `skill-bindings:${s.botId}`, randomUUID(), "skill-binding-changed", {
            id: s.botId,
            rev: String(paused.revision),
            digest: createHash("sha256")
              .update(JSON.stringify(["mount", "pause", cmd.skill, cmd.version]))
              .digest("hex"),
          });
        }
        return { ok: true, value: { ...paused, revision: totalRevision(state) } };
      });
    }
    const result = await run({ ...sqlCmd, expectedRevision: state.baseRev });
    if (!result || typeof result.revision !== "number") return result;
    state.baseRev = result.revision;
    // Direct bindings use a separate ledger. Publish a scoped, post-commit status
    // notification for native reads just as shared binding changes already do.
    if (cmd.sourceKind === "custom" || cmd.sourceKind === "trained") {
      await append(db, s, `skill-bindings:${s.botId}`, randomUUID(), "skill-binding-changed", {
        id: s.botId,
        rev: String(result.revision),
        digest: createHash("sha256")
          .update(JSON.stringify([cmd.action, cmd.skill, cmd.version]))
          .digest("hex"),
      });
    }
    return { ...result, revision: totalRevision(state) };
  }

  if (
    cmd.sourceKind !== "custom" ||
    (cmd.action !== "unbind" && candidate?.version !== cmd.version)
  )
    return { code: "SKILL_UNAVAILABLE" };

  if (
    cmd.action === "resume" &&
    options.allowOverflowResume &&
    current &&
    current.version === cmd.version &&
    current.state === "enabled" &&
    current.active &&
    state.projection.suspended.some((x) => x.skill === cmd.skill)
  ) {
    return { revision: totalRevision(state), state: "enabled" };
  }

  if (
    (cmd.action === "mount" ? !!current : !current || current.version !== cmd.version) ||
    (cmd.action === "pause" && current?.state !== "enabled") ||
    (cmd.action === "resume" && current?.state !== "paused")
  )
    return { code: "INVALID_TRANSITION" };

  const nextState =
    cmd.action === "unbind"
      ? "unbound"
      : cmd.action === "pause"
        ? "paused"
        : cmd.action === "update_params"
          ? current?.state
          : cmd.action === "mount" && cmd.initialState === "paused"
            ? "paused"
            : "enabled";
  const nextExtraRev = state.extra.revision + 1;
  const nextParams = cmd.paramOverrides ?? current?.paramOverrides ?? {};
  await append(
    db,
    s,
    stream(s),
    randomUUID(),
    "shared-skill",
    { id: cmd.skill, rev: String(nextExtraRev), digest: cmd.version },
    JSON.stringify({ state: nextState, paramOverrides: nextParams }),
  );
  state.extra.revision = nextExtraRev;
  if (nextState === "unbound") {
    state.extra.items = state.extra.items.filter((i) => i.skill !== cmd.skill);
  } else if (nextState) {
    state.extra.items = [
      ...state.extra.items.filter((i) => i.skill !== cmd.skill),
      {
        revision: String(nextExtraRev),
        skill: cmd.skill,
        version: cmd.version,
        name: candidate?.name ?? current?.name ?? "共享已撤回或版本已变化",
        sourceKind: "custom",
        kind: "direct",
        role: "单 Bot 挂载",
        state: nextState,
        active: !!candidate && candidate.version === cmd.version,
        canToggle: true,
        botParams: nextParams,
        paramOverrides: nextParams,
      },
    ];
  }
  return { revision: totalRevision(state), state: nextState };
}

export const RESTRICTED_ROLE_ONLY_TAG = "restricted_role_only";

export function filterRestrictedOfficialCatalog<T extends { skill: string; sourceKind?: string }>(
  catalog: readonly T[],
  restrictedSkillIds: ReadonlySet<string>,
  authorizedRoleSkillIds: ReadonlySet<string>,
  isAdmin: boolean,
): T[] {
  if (!restrictedSkillIds.size || isAdmin) return [...catalog];
  return catalog.filter(
    (entry) =>
      entry.sourceKind !== "official" ||
      !restrictedSkillIds.has(entry.skill) ||
      authorizedRoleSkillIds.has(entry.skill),
  );
}

export function canMutateRestrictedOfficialSkill(input: {
  skill: string;
  sourceKind?: string;
  action: string;
  restrictedSkillIds: ReadonlySet<string>;
  authorizedRoleSkillIds: ReadonlySet<string>;
  isAdmin: boolean;
}): boolean {
  if (input.sourceKind !== "official" || !input.restrictedSkillIds.has(input.skill)) return true;
  if (input.isAdmin) return true;
  if (input.action === "mount") return false;
  return input.authorizedRoleSkillIds.has(input.skill);
}

async function loadRestrictedOfficialSkillIds(db: DB, orgId: string): Promise<Set<string>> {
  const rows = (
    await db.query<{ skill: string }>(
      `SELECT DISTINCT v.skill
 FROM torchling_governance.skill_center_versions v
 WHERE v.org=$1
   AND coalesce(v.package#>'{manifest,metadata,tags}','[]'::jsonb) ? 'restricted_role_only'`,
      [orgId],
    )
  ).rows;
  return new Set(rows.map((r) => r.skill).filter((id): id is string => typeof id === "string"));
}

export async function botSkillCommand(db: DB, s: Scope, sid: string, cmd: Command | null) {
  await bindScope(db, s);
  const run = async (action: object) =>
    (
      await db.query(
        `SELECT torchling_governance.bot_skill_command($1,$2,$3::jsonb) AS value
 WHERE EXISTS(SELECT 1 FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$4 AND e.user_id=$5 AND e.scope_id=$6)`,
        [sid, s.botId, JSON.stringify(action), s.orgId, s.userId, s.spaceId],
      )
    ).rows[0]?.value;
  // The guarded list locks the live Bot and verifies employee, workspace and management rights.
  const base: Listing | undefined = await run({ action: "list" });
  if (!base) return null;

  const restrictedOfficialSkills = await loadRestrictedOfficialSkillIds(db, s.orgId);
  const restrictedAdmin =
    restrictedOfficialSkills.size > 0 ? await isEnterpriseAdmin(db, s) : false;
  const roleAuthorizedOfficialSkills = new Set(
    base.items
      .filter((i) => i.sourceKind === "official" && i.kind !== "direct")
      .map((i) => i.skill),
  );

  if (cmd) {
    if (isSwapCommand(cmd)) {
      if (
        isPlatformSkill(cmd.evict.skill, cmd.evict.sourceKind) ||
        isPlatformSkill(cmd.target.skill, cmd.target.sourceKind)
      )
        return platformReadonly;
      const evictSkill = cmd.evict.skill.trim();
      const targetSkill = cmd.target.skill.trim();
      if (
        !canMutateRestrictedOfficialSkill({
          skill: targetSkill,
          sourceKind: cmd.target.sourceKind,
          action: cmd.target.mode,
          restrictedSkillIds: restrictedOfficialSkills,
          authorizedRoleSkillIds: roleAuthorizedOfficialSkills,
          isAdmin: restrictedAdmin,
        })
      ) {
        return { code: "SKILL_UNAVAILABLE", error: "受限岗位技能仅限管理员或指定授权岗位配置。" };
      }
      if (
        (/^builtin:/i.test(evictSkill) && !isMountableBuiltinSkill(evictSkill)) ||
        (/^builtin:/i.test(targetSkill) && !isMountableBuiltinSkill(targetSkill))
      )
        return { code: "SKILL_UNAVAILABLE", error: "岗位默认技能暂不支持持久化变更。" };
      if (evictSkill === targetSkill) return { code: "INVALID_TRANSITION" };
    } else if (cmd.action === "swap") {
      return { code: "INVALID_TRANSITION" };
    } else {
      if (isPlatformSkill(cmd.skill, cmd.sourceKind)) return platformReadonly;
      const trimmedSkill = cmd.skill.trim();
      if (
        !canMutateRestrictedOfficialSkill({
          skill: trimmedSkill,
          sourceKind: cmd.sourceKind,
          action: cmd.action,
          restrictedSkillIds: restrictedOfficialSkills,
          authorizedRoleSkillIds: roleAuthorizedOfficialSkills,
          isAdmin: restrictedAdmin,
        })
      ) {
        return { code: "SKILL_UNAVAILABLE", error: "受限岗位技能仅限管理员或指定授权岗位配置。" };
      }
      if (/^builtin:/i.test(trimmedSkill) && !isMountableBuiltinSkill(trimmedSkill))
        return { code: "SKILL_UNAVAILABLE", error: "岗位默认技能暂不支持持久化变更。" };
    }
  }

  const extra = await shared(db, s);
  const builtinExtra = await builtinMounts(db, s);
  const revision = base.revision + extra.revision + builtinExtra.revision;

  if (!cmd) {
    const { projection, roleDefaults, roleId } = await liveSkillProjectionWithMeta(
      db,
      s,
      builtinExtra,
    );
    const summary = ({ skill, name, version, revision }: Skill) => ({
      skill,
      name,
      version,
      revision,
    });
    const canManageBuiltins =
      projection.reason !== "公共服务" && projection.limit !== 3 && roleId !== "ROLE-012";
    const roleDefaultSet = new Set(roleDefaults);
    const activeIds = new Set(projection.active.map((x) => x.skill));
    const suspendedById = new Map(projection.suspended.map((x) => [x.skill, x]));
    const slotSummary = computeSlotSummary(projection);

    const builtinItems: Omit<BuiltinItem, "roleDefault">[] = [];
    const seenBuiltin = new Set<string>();
    for (const item of builtinExtra.items) {
      const isDefault = roleDefaultSet.has(item.skill);
      if (!isDefault && item.roleDefault) continue;
      seenBuiltin.add(item.skill);
      const { roleDefault: _ignored, ...rest } = item;
      builtinItems.push({
        ...rest,
        kind: isDefault ? "role_optional" : "direct",
        role: isDefault ? "岗位默认" : "单 Bot 挂载",
        canToggle: canManageBuiltins && isMountableBuiltinSkill(item.skill),
      });
    }
    if (canManageBuiltins) {
      const baseAndExtraIds = new Set([
        ...base.items.map((i) => i.skill),
        ...extra.items.map((i) => i.skill),
        ...seenBuiltin,
      ]);
      for (const defaultId of roleDefaults) {
        if (
          baseAndExtraIds.has(defaultId) ||
          !isMountableBuiltinSkill(defaultId) ||
          isPlatformSkill(defaultId)
        )
          continue;
        const recipe = builtinExtra.catalog.find((c) => c.id === defaultId);
        if (!recipe) continue;
        builtinItems.push({
          revision: "1",
          skill: recipe.id,
          version: recipe.version,
          name: recipe.name,
          sourceKind: "official",
          kind: "role_optional",
          role: "岗位默认",
          state: "enabled",
          active: activeIds.has(recipe.id),
          canToggle: true,
        });
      }
    }

    const combinedItems = [...base.items, ...extra.items, ...builtinItems].map((item) => {
      const isPlatform = isPlatformSkill(item.skill, item.sourceKind);
      const isBuiltin = /^builtin:/i.test(item.skill.trim());
      const suspended = suspendedById.get(item.skill);
      const isLiveActive =
        item.state !== "paused" && item.active !== false && activeIds.has(item.skill) && !suspended;
      const lifecycleState: LifecycleState =
        item.state === "paused" ? "paused" : isLiveActive ? "active" : "overflow_suspended";
      const canToggle =
        item.canToggle === true &&
        !isPlatform &&
        (!isBuiltin || (canManageBuiltins && isMountableBuiltinSkill(item.skill)));
      const canEvict =
        lifecycleState === "active" && canToggle && roleId !== "ROLE-012" && projection.limit !== 3;
      return {
        ...item,
        active: isLiveActive,
        canToggle,
        lifecycleState,
        canEvict,
        ...(suspended?.reason ? { reason: suspended.reason } : {}),
      };
    });

    const existingSkills = new Set([
      ...combinedItems.map((i) => i.skill),
      ...projection.active.map((i) => i.skill),
      ...projection.suspended.map((i) => i.skill),
      ...roleDefaults,
    ]);
    return {
      projection: {
        active: projection.active.map(summary),
        suspended: projection.suspended.map((x) => ({ ...summary(x), reason: x.reason })),
        governance: projection.governance.map(summary),
        limit: projection.limit,
        reason: projection.reason,
      },
      slotSummary,
      ...base,
      revision,
      items: combinedItems,
      catalog: [
        ...filterRestrictedOfficialCatalog(
          base.catalog,
          restrictedOfficialSkills,
          roleAuthorizedOfficialSkills,
          restrictedAdmin,
        ),
        ...extra.catalog
          .filter((c) => !extra.items.some((i) => i.skill === c.skill))
          .map(({ skill, version, name }) => ({ skill, version, name, sourceKind: "custom" })),
        ...(canManageBuiltins
          ? builtinExtra.catalog
              .filter((c) => !existingSkills.has(c.id))
              .map(({ id, version, name }) => ({
                skill: id,
                version,
                name,
                sourceKind: "official",
              }))
          : []),
      ],
    };
  }

  if (cmd.expectedRevision !== revision) return { code: "VERSION_CONFLICT" };

  const { projection, roleDefaults, roleId } = await liveSkillProjectionWithMeta(
    db,
    s,
    builtinExtra,
  );
  const canManageBuiltins =
    projection.reason !== "公共服务" && projection.limit !== 3 && roleId !== "ROLE-012";
  const mutationState: MutationState = {
    baseRev: base.revision,
    baseItems: base.items,
    extra,
    builtinExtra,
    projection,
    roleDefaults: new Set(roleDefaults),
    canManageBuiltins,
  };

  if (isSwapCommand(cmd)) {
    if (roleId === "ROLE-012" || projection.limit === 3) return { code: "SKILL_UNAVAILABLE" };
    const evictSkill = cmd.evict.skill.trim();
    const targetSkill = cmd.target.skill.trim();
    if (!projection.active.some((x) => x.skill === evictSkill))
      return { code: "INVALID_TRANSITION" };
    if (projection.active.some((x) => x.skill === targetSkill))
      return { code: "INVALID_TRANSITION" };

    return await withSavepoint(db, "bot_skill_atomic", async () => {
      const evicted = await applySingleStep(db, s, run, mutationState, {
        action: "pause",
        skill: evictSkill,
        version: cmd.evict.version,
        sourceKind: cmd.evict.sourceKind,
        expectedRevision: totalRevision(mutationState),
        reason: cmd.reason,
      });
      if (!evicted || typeof evicted.revision !== "number") {
        return { ok: false, value: evicted };
      }
      const activated = await applySingleStep(
        db,
        s,
        run,
        mutationState,
        {
          action: cmd.target.mode,
          skill: targetSkill,
          version: cmd.target.version,
          sourceKind: cmd.target.sourceKind,
          expectedRevision: totalRevision(mutationState),
          ...(cmd.target.mode === "mount" && cmd.target.paramOverrides !== undefined
            ? { paramOverrides: cmd.target.paramOverrides }
            : {}),
          reason: cmd.reason,
        },
        { allowOverflowResume: cmd.target.mode === "resume" },
      );
      if (!activated || typeof activated.revision !== "number") {
        return { ok: false, value: activated };
      }
      return {
        ok: true,
        value: {
          revision: totalRevision(mutationState),
          state: "enabled",
          evicted: { skill: evictSkill, version: cmd.evict.version, state: "paused" },
          activated: { skill: targetSkill, version: cmd.target.version, state: "enabled" },
        },
      };
    });
  }

  return await applySingleStep(db, s, run, mutationState, cmd);
}

// Never return names or alternatives to this public caller.
export function dedicatedProcedures(bundle: unknown, ids: string[]) {
  if (
    !Array.isArray(bundle) ||
    ids.length < 1 ||
    ids.length > 2 ||
    new Set(ids).size !== ids.length
  )
    return [];
  const result: string[] = [];
  for (const id of ids) {
    const item = bundle.find((v) => v?.skill === id);
    if (
      !item ||
      isPlatformSkill(id, item.sourceKind) ||
      /^(?:builtin|platform):/i.test(id) ||
      !["custom", "trained"].includes(item.sourceKind) ||
      typeof item.body !== "string" ||
      !item.body.trim() ||
      hasLocalSkillCode(item.body) ||
      createHash("sha256").update(item.body).digest("hex") !== item.version
    )
      return [];
    result.push(item.body);
  }
  return result;
}
