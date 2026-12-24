import { createHash, randomUUID } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import {
  evolutionSkillRole,
  loadEffectivePositionSix,
  memberFacts,
} from "../evolution/position-profile.js";
import { append, bindScope } from "../live/ledger.js";
import {
  isEnterpriseAdmin,
  isEnterpriseStandardEvolutionEnabled,
  isPlatformSkill,
  platformReadonly,
  platformSkills,
} from "./platform-default-skills.js";
import { privatePosition } from "./public-position.js";
import type { SkillContext } from "./skill-projection.js";
import { hasLocalSkillCode, projectSkills, readableProjection } from "./skill-projection.js";

type DB = Pick<PoolClient, "query">;
type Skill = { revision: string; skill: string; version: string; name: string; body: string };
type Entry = Skill & {
  sourceKind: string;
  state: string;
  paramOverrides?: Record<string, unknown>;
};
type Command = {
  action: string;
  skill: string;
  version: string;
  sourceKind: string;
  expectedRevision: number;
  paramOverrides?: Record<string, unknown>;
};
type Listing = { revision: number; items: Entry[]; catalog: Skill[] };
const stream = (s: Scope) => `shared-skills:${s.botId}`;
const args = (s: Scope) => [s.orgId, s.userId, s.spaceId, s.botId];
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
export async function equipped(db: DB, s: Scope) {
  if (s.channel !== "native") return [];
  const direct = (
    await db.query<Skill>(
      `SELECT revision::text,skill,version,item->>'name' AS name,item#>>'{files,SKILL.md}' AS body
 FROM torchling_governance.bot_skill_rows($1,$2,$3,$4)
 WHERE active AND state='enabled' AND source_kind IN ('custom','trained') ORDER BY skill`,
      args(s),
    )
  ).rows;
  const { catalog, items } = await shared(db, s);
  const mounted = catalog.flatMap((c) => {
    const item = items.find(
      (i) => i.active && i.state === "enabled" && i.skill === c.skill && i.version === c.version,
    );
    return item ? [{ ...c, revision: item.revision }] : [];
  });
  return [
    ...(await platformSkills(db, s)),
    ...new Map(
      [...direct, ...mounted]
        .filter(
          (v) =>
            !isPlatformSkill(v.skill) &&
            !/^builtin:/i.test(v.skill) &&
            v.body?.trim() &&
            createHash("sha256").update(v.body).digest("hex") === v.version,
        )
        .map((v) => [v.skill, v]),
    ).values(),
  ];
}
/** Re-read appointment and bindings inside the existing authorized transaction.
 * memberFacts reads team.id only. A NULL team with attach restricts it to an
 * unassigned, owned Bot. Never use an input name or client supplied role. */
export async function liveSkillProjection(db: DB, s: Scope) {
  if (s.channel !== "native")
    return { projection: projectSkills(s, []), readable: readableProjection(s, []) };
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
  const context: SkillContext = {
    ...s,
    roleId,
    mainBot,
    governanceEligible: eligible,
    enterpriseAdmin,
    enterpriseEvolutionEnabled,
    disabled: actor?.disabledBuiltinTools.includes("skill_read"),
    spaceKind: actor ? (teamId ? "organization" : "private") : "service",
  };
  return {
    projection: projectSkills(context, mounted),
    readable: readableProjection({ ...context, governanceIntent: true }, mounted),
  };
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
  if (cmd && isPlatformSkill(cmd.skill, cmd.sourceKind)) return platformReadonly;
  if (cmd && /^builtin:/i.test(cmd.skill.trim()))
    return { code: "SKILL_UNAVAILABLE", error: "岗位默认技能暂不支持持久化变更。" };
  const extra = await shared(db, s);
  const revision = base.revision + extra.revision;
  if (!cmd) {
    const { projection } = await liveSkillProjection(db, s);
    const summary = ({ skill, name, version, revision }: Skill) => ({
      skill,
      name,
      version,
      revision,
    });
    return {
      projection: {
        active: projection.active.map(summary),
        suspended: projection.suspended.map((x) => ({ ...summary(x), reason: x.reason })),
        governance: projection.governance.map(summary),
        limit: projection.limit,
        reason: projection.reason,
      },
      ...base,
      revision,
      items: [...base.items, ...extra.items],
      catalog: [
        ...base.catalog,
        ...extra.catalog
          .filter((c) => !extra.items.some((i) => i.skill === c.skill))
          .map(({ skill, version, name }) => ({ skill, version, name, sourceKind: "custom" })),
      ],
    };
  }
  if (cmd.expectedRevision !== revision) return { code: "VERSION_CONFLICT" };
  const current = extra.items.find((i) => i.skill === cmd.skill);
  const candidate = extra.catalog.find((c) => c.skill === cmd.skill);
  if (
    candidate &&
    cmd.action !== "unbind" &&
    cmd.action !== "pause" &&
    hasLocalSkillCode(candidate.body)
  )
    return { code: "SKILL_UNAVAILABLE" };
  if (!candidate && !current) {
    const result = await run({ ...cmd, expectedRevision: base.revision });
    if (!result?.revision) return result;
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
    return { ...result, revision: result.revision + extra.revision };
  }
  if (
    cmd.sourceKind !== "custom" ||
    (cmd.action !== "unbind" && candidate?.version !== cmd.version)
  )
    return { code: "SKILL_UNAVAILABLE" };
  if (
    (cmd.action === "mount" ? !!current : !current || current.version !== cmd.version) ||
    (cmd.action === "pause" && current?.state !== "enabled") ||
    (cmd.action === "resume" && current?.state !== "paused")
  )
    return { code: "INVALID_TRANSITION" };
  const state =
    cmd.action === "unbind"
      ? "unbound"
      : cmd.action === "pause"
        ? "paused"
        : cmd.action === "update_params"
          ? current?.state
          : "enabled";
  await append(
    db,
    s,
    stream(s),
    randomUUID(),
    "shared-skill",
    { id: cmd.skill, rev: String(extra.revision + 1), digest: cmd.version },
    JSON.stringify({ state, paramOverrides: cmd.paramOverrides ?? current?.paramOverrides ?? {} }),
  );
  return { revision: revision + 1, state };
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
