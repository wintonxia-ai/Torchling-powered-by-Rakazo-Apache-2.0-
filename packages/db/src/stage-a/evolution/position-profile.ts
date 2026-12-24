import { createHash } from "node:crypto";
import type { PositionSixFields, Scope } from "@rakazo/contracts/stage-a";
import { measurePosition, positionLabels } from "../access/positions.js";
import { equipped } from "../composition/bot-skills.js";
import {
  isPlatformSkill,
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
  platformSkills,
} from "../composition/platform-default-skills.js";
import type { EvolutionDB } from "./rollout.js";
import { consent, drift, EvolutionError } from "./rollout.js";

type LiveSkill = { name: string; skill: string; version: string; revision: string };
type Profile = {
  positioning: string;
  responsibilities: string[];
  boundaries: string[];
  acceptanceCriteria: string[];
  supplement: string;
};
export type PositionPatch = Partial<Profile>;
type Post = {
  name: string;
  description: string | null;
  instructions: string;
  disabled: boolean;
  link_duties: string | null;
  membership_instance_id: string;
  link_revision: number;
  membership_kind: "external_link" | "native";
  team: string;
  profile_revision: number | null;
  profile: Profile | null;
  sent_revision: number | null;
  sent_digest: string | null;
};
export function positionFields(six: PositionSixFields) {
  return [
    six[0],
    six[1].join("\n"),
    six[2].join("\n"),
    six[3].join("\n"),
    six[4].map((x) => x.name + " · " + x.purpose).join("\n"),
    six[5],
  ];
}
function measured(p: Profile, index: PositionSixFields[4]) {
  try {
    return measurePosition(
      [p.positioning, p.responsibilities, p.boundaries, p.acceptanceCriteria, index, p.supplement],
      8192,
    );
  } catch {
    const count = (text: string) => Array.from(text).length;
    const lines = index.map((x) => x.name + " · " + x.purpose);
    const platformCount = index.filter((x) => x.purpose.includes("（platform:gov:")).length;
    const platform = count(lines.slice(lines.length - platformCount).join("\n"));
    const user =
      count(lines.slice(0, lines.length - platformCount).join("\n")) +
      Number(platformCount > 0 && platformCount < lines.length);
    const body = count(
      positionFields([
        p.positioning,
        p.responsibilities,
        p.boundaries,
        p.acceptanceCriteria,
        [],
        p.supplement,
      ])
        .map((s, i) => "【" + positionLabels[i] + "】\n" + s)
        .join("\n"),
    );
    throw new EvolutionError(
      400,
      "INVALID_POSITION",
      `岗位正文 ${body} 字 + 平台内置索引 ${platform} 字 + 用户已挂技能 ${user} 字。请排除重复栏位，合计不得超过 8192 字。`,
    );
  }
}
// Only the bound confirmation transaction may read the scoped projection.
// As in equipped(), native rows precede shared rows. The last valid binding
// wins without moving a skill's first insertion position.
async function confirmedSkills(db: EvolutionDB, s: Scope) {
  if (s.channel !== "native") return [];
  const args = [s.orgId, s.userId, s.spaceId, s.botId];
  const native = await db.query<LiveSkill>(
    `SELECT skill,version,name,revision FROM torchling_governance.evolution_position_skills
 WHERE org=$1 AND owner_id=$2 AND space_id=$3 AND bot=$4 ORDER BY skill`,
    args,
  );
  const shared = await db.query<LiveSkill & { body: string }>(
    `WITH latest AS (
 SELECT DISTINCT ON(object_ref) object_ref AS skill,digest AS version,rev_after::text AS revision,detail_ref::jsonb->>'state' AS state
 FROM torchling_governance.a_event WHERE org=$1 AND actor=$2 AND space_id=$3
 AND stream_id='shared-skills:'||$4 AND kind='shared-skill' ORDER BY object_ref,seq DESC)
 SELECT n.name,n.id AS skill,n.content AS body,x.version,x.revision FROM torchling_governance.ai_organizations a
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=$4
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=$3 AND b."userId"=$2 AND b."archivedAt" IS NULL
 JOIN torchling_governance.personal_workspaces h ON h.org=a.org AND h.uid=a.owner_id
 JOIN public.agent_skill_spaces g ON g."spaceId"=$3 AND g."userId"=$2
 JOIN public.agent_skills n ON n.id=g."skillId" AND n."userId"=$2 AND n."spaceId"=h.space
 JOIN latest x ON x.skill=n.id AND x.state='enabled'
 WHERE a.org=$1 AND a.owner_id=$2 AND a.space_id=$3 AND n.source='user' AND NOT n."allSpaces" AND n."organizationId" IS NULL
 AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
 ORDER BY n.id`,
    args,
  );
  const result = new Map(native.rows.map((row) => [row.skill, row]));
  for (const { body, ...row } of shared.rows)
    if (body?.trim() && createHash("sha256").update(body, "utf8").digest("hex") === row.version)
      result.set(row.skill, row);
  return [...result.values()]
    .filter((x) => !isPlatformSkill(x.skill))
    .concat(...(await platformSkills(db, s)));
}

// Lesson IDs are UUIDs. Keep the exact ID on the actual tool reference, but
// render its compact form so the stable system prefix contains no UUID tokens.
function indexId(id: string) {
  return /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
    ? "uuid:" + id.replaceAll("-", "")
    : id;
}
export async function loadEffectivePositionSix(
  db: EvolutionDB,
  s: Scope,
  options: {
    fallback?: {
      name: string;
      description?: string | null;
      instructions?: string | null;
      skill_disabled?: boolean;
    };
    runtime?: boolean;
    confirmation?: boolean;
    changes?: PositionPatch;
    teamId?: string;
  } = {},
) {
  const { fallback, confirmation, changes } = options;
  const keys = [s.orgId, s.spaceId, s.userId, s.botId];
  const installed =
    !fallback ||
    (
      await db.query(
        "SELECT to_regclass('torchling_governance.a_bot_position_profiles') IS NOT NULL AS ready",
      )
    ).rows[0]?.ready;
  const post = installed
    ? (
        await db.query<Post>(
          `SELECT a.id team,b.name,b.description,b.instructions,'skill_read'=ANY(b."disabledBuiltinTools") AS disabled,
 m.membership_instance_id,m.link_revision,m.link_duties,CASE WHEN m.link_space_id IS NULL THEN 'native' ELSE 'external_link' END membership_kind,
 p.profile_revision,CASE WHEN p.profile_revision IS NOT NULL THEN jsonb_build_object('positioning',p.positioning,'responsibilities',p.responsibilities,
 'boundaries',p.boundaries,'acceptanceCriteria',p.acceptance_criteria,'supplement',p.supplement) END profile,
 v.revision::int AS sent_revision,v.digest AS sent_digest
 FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=coalesce(m.link_space_id,a.space_id) AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
 LEFT JOIN torchling_governance.a_bot_position_profiles p ON p.org=a.org AND p.space_id=a.space_id AND p.ai_org_id=a.id
 AND p.owner_id=a.owner_id AND p.bot_id=m.bot AND p.role_key='bot:'||m.bot
 AND p.membership_instance_id=m.membership_instance_id AND p.link_revision=m.link_revision
 LEFT JOIN LATERAL (SELECT revision,digest FROM torchling_governance.a_position_version WHERE org=a.org AND space_id=a.space_id
 AND subject_id=a.owner_id AND bot_id=m.bot AND role_key='bot:'||m.bot ORDER BY revision DESC LIMIT 1) v ON true
 WHERE a.org=$1 AND a.space_id=$2 AND a.owner_id=$3 AND m.bot=$4` +
            (confirmation ? " FOR UPDATE OF m,b" : ""),
          keys,
        )
      ).rows[0]
    : undefined;
  if ((!post && !fallback) || (options.teamId && post?.team !== options.teamId)) throw consent();
  const row = post ?? fallback!;
  const skills =
    s.channel !== "native" || (post?.disabled ?? fallback?.skill_disabled)
      ? []
      : confirmation
        ? await confirmedSkills(db, s)
        : await equipped(db, s);
  // Business skill versions stay on the authenticated tool refs. A short router
  // replaces the seven governance hashes in the model-facing read projection.
  const index = skills
    .filter((x) => !isPlatformSkill(x.skill))
    .map((x) => ({
      name: x.name,
      purpose: options.runtime ? indexId(x.skill) : indexId(x.skill) + " @ " + x.version,
    }))
    .sort((a, b) => a.purpose.localeCompare(b.purpose, "en"));
  if (!options.runtime) {
    // Preserve the versioned fifth field for proposal previews and confirmations.
    for (const x of PLATFORM_DEFAULT_GOVERNANCE_SKILLS)
      if (skills.some((v) => v.skill === x.skill))
        index.push({
          name: x.name,
          purpose: x.shortPurpose + "（" + x.skill + " @ " + x.version + "）",
        });
  } else if (skills.some((x) => isPlatformSkill(x.skill)))
    index.push({
      name: "platform:gov:router",
      purpose: "仅在明确要求治理时读取已授权的只读原件，修改须经负责人确认。",
    });
  const linked = post?.membership_kind === "external_link";
  const personal = s.channel === "native" && !linked;
  const member =
    options.runtime && personal && installed
      ? (
          await memberFacts(
            {
              db,
              s,
              team: { id: post?.team ?? null },
            },
            post ? undefined : s.botId,
          )
        ).find((m) => m.bot === s.botId)
      : undefined;
  const roles = member?.roles ?? [];
  const origin = member?.template;
  const template = origin && findBotTemplate(origin.templateId);
  const main = !!options.runtime && personal && !post && (await isCompanyMainBot(db, s));
  const role =
    roles.find((r) => r !== "ROLE-001") ??
    (main
      ? "ROLE-001"
      : post &&
          origin?.role?.id &&
          template?.profile?.role.id === origin.role.id &&
          template.version === origin.revision
        ? origin.role.id
        : undefined);
  const instructions = personal
    ? supplementalInstructions(row.instructions, (value) =>
        createHash("sha256").update(value).digest("hex"),
      )
    : "";
  const previous =
    post?.profile ??
    (options.runtime && personal && (!post || role)
      ? {
          ...defaultPosition(role),
          ...(!role ? { positioning: row.name + " · " + defaultPosition().positioning } : {}),
        }
      : {
          positioning: row.name,
          responsibilities: [
            post?.link_duties?.trim() || row.description?.trim() || "答复当前会话的请求",
          ],
          boundaries: ["仅在获准的数据范围内工作"],
          acceptanceCriteria: ["区分已核实信息和未决事项"],
          supplement: options.runtime ? "" : instructions,
        });
  const before = measured(previous, index);
  const merged = { ...previous, ...changes };
  const after = changes ? measured(merged, index) : before;
  const revision = Math.max(
    post?.profile_revision ?? 0,
    (post?.sent_revision ?? 0) +
      (post?.sent_revision && post.sent_digest !== before.contentDigest ? 1 : 0),
  );
  const fields = positionFields(before.six),
    next = positionFields(after.six);
  return {
    post,
    role,
    evolutionSkillRole: post ? evolutionSkillRole(member) : undefined,
    main,
    instructions,
    revision,
    profileRevision: post?.profile_revision ?? 0,
    previous,
    merged,
    before,
    after,
    skills,
    sixFieldsDiff: positionLabels.map((label, i) => ({
      index: i + 1,
      label,
      readonly: i === 4,
      changed: fields[i] !== next[i],
      before: fields[i]!,
      after: next[i]!,
    })),
  };
}
export type EffectivePosition = Awaited<ReturnType<typeof loadEffectivePositionSix>>;
export async function publishPosition(
  db: EvolutionDB,
  s: Scope,
  proposalId: string,
  p: EffectivePosition,
) {
  const m = p.post;
  if (!m) throw consent();
  const f = p.merged;
  const result = await db.query(
    `INSERT INTO torchling_governance.a_bot_position_profiles AS old
 (org,space_id,ai_org_id,bot_id,role_key,membership_kind,membership_instance_id,link_revision,owner_id,profile_revision,
 positioning,responsibilities,boundaries,acceptance_criteria,supplement,content_digest,updated_from_proposal_id)
 VALUES($1,$2,$3::uuid,$4,'bot:'||$4,$5,$6::uuid,$7::int,$8,$9::int,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14,$15,$16::uuid)
 ON CONFLICT(org,space_id,ai_org_id,bot_id,role_key) DO UPDATE SET
 membership_kind=excluded.membership_kind,membership_instance_id=excluded.membership_instance_id,link_revision=excluded.link_revision,
 profile_revision=excluded.profile_revision,positioning=excluded.positioning,responsibilities=excluded.responsibilities,boundaries=excluded.boundaries,
 acceptance_criteria=excluded.acceptance_criteria,supplement=excluded.supplement,content_digest=excluded.content_digest,
 updated_from_proposal_id=excluded.updated_from_proposal_id,updated_at=clock_timestamp()
 WHERE old.profile_revision=$17::int OR old.membership_instance_id<>excluded.membership_instance_id OR old.link_revision<>excluded.link_revision RETURNING bot_id`,
    [
      s.orgId,
      s.spaceId,
      m.team,
      s.botId,
      m.membership_kind,
      m.membership_instance_id,
      m.link_revision,
      s.userId,
      p.revision + 1,
      f.positioning,
      JSON.stringify(f.responsibilities),
      JSON.stringify(f.boundaries),
      JSON.stringify(f.acceptanceCriteria),
      f.supplement,
      p.after.contentDigest,
      proposalId,
      p.profileRevision,
    ],
  );
  if (result.rowCount !== 1) throw drift();
}

import { defaultPosition, findBotTemplate, supplementalInstructions } from "@rakazo/core";
import { z } from "zod";
import { isCompanyMainBot } from "../../spaces/private-ai-organizations.js";
import type { ProposalContext, ProposalInput } from "./proposal-store.js";

type MemberRow = {
  bot: string;
  name: string;
  link_space_id: string | null;
  disabledBuiltinTools: string[];
  flags: { fleetManagement: boolean; crossSpaceCommunication: boolean; dailyCheckIns: boolean };
  apps: number;
  access_digest: string;
  tools: string[];
  drive: string | null;
  roles: string[] | null;
  position_revision: number | null;
  template: { templateId: string; revision: number; role: { id: string } } | null;
  instructions: string;
  description: string | null;
};
// The evaluation boundary applies even when another job is listed first.
// Keep it independent of the position and personality selected for the turn.
export function evolutionSkillRole(member?: Pick<MemberRow, "roles" | "template">) {
  const roles = member?.roles ?? [];
  const origin = member?.template;
  const template = origin && findBotTemplate(origin.templateId);
  const valid =
    origin &&
    template &&
    template.version === origin.revision &&
    template.profile?.role.id === origin.role?.id;
  if (roles.includes("ROLE-012") || (valid && origin.templateId === "BOT-E02")) return "ROLE-012";
  if (roles.includes("ROLE-011") || (valid && origin.templateId === "BOT-E01" && !roles.length))
    return "ROLE-011";
  return undefined;
}
export async function memberFacts(
  {
    db,
    s,
    team,
    confirmation,
  }: Pick<ProposalContext, "db" | "s" | "confirmation"> & {
    team: { id: string | null };
    policies?: ProposalContext["policies"];
  },
  attach?: string,
) {
  return (
    await db.query<MemberRow>(
      `SELECT b.id bot,b.name,m.link_space_id,b."disabledBuiltinTools",b.instructions,b.description,
 jsonb_build_object('fleetManagement',b."fleetManagement",'crossSpaceCommunication',b."crossSpaceCommunication",'dailyCheckIns',b."dailyCheckIns") flags,
 ((SELECT count(*) FROM public.bot_mcp_servers g WHERE g."botId"=b.id)+(SELECT count(*) FROM public.vault_credential_bots v WHERE v."botId"=b.id))::int AS apps,
 encode(sha256(convert_to(jsonb_build_array(
 (SELECT jsonb_agg(jsonb_build_array(g.id,g."allowAllTools",g."allowedTools") ORDER BY g.id) FROM public.bot_mcp_servers g WHERE g."botId"=b.id),
 (SELECT jsonb_agg(v.id ORDER BY v.id) FROM public.vault_credential_bots v WHERE v."botId"=b.id))::text,'UTF8')),'hex') access_digest,
 ARRAY(SELECT DISTINCT CASE WHEN g."allowAllTools" THEN '该应用全部已授权工具' ELSE t.tool END
 FROM public.bot_mcp_servers g LEFT JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(g."allowedTools")='array' THEN g."allowedTools" ELSE '[]'::jsonb END) t(tool) ON true
 WHERE g."botId"=b.id AND (g."allowAllTools" OR t.tool IS NOT NULL) ORDER BY 1) tools,
 (SELECT role||':'||revision FROM torchling_governance.storage_delegations d WHERE d.bot=b.id AND d.org=$3 AND d.uid=$2) drive,
 p.roles,p.revision AS position_revision,
 (SELECT i.created->'templateOrigin' FROM public.agent_imports i WHERE i."botId"=b.id AND i."spaceId"=b."spaceId" AND i."userId"=$2 AND i.source='template' ORDER BY i."createdAt" LIMIT 1) AS template
 FROM public.bots b LEFT JOIN torchling_governance.ai_org_members m ON m.bot=b.id
 LEFT JOIN torchling_governance.private_bot_positions p ON p.bot=b.id AND p.owner_id=$2 AND p.space_id=$4
 WHERE b."userId"=$2 AND b."archivedAt" IS NULL AND b."spaceId"=coalesce(m.link_space_id,$4)
 AND (($5::text IS NULL AND m.ai_org=$1::uuid) OR ($5=b.id AND m.ai_org IS NULL)) ORDER BY b.id` +
        (confirmation ? " FOR UPDATE OF b" : ""),
      [team.id, s.userId, s.orgId, s.spaceId, attach ?? null],
    )
  ).rows;
}
const budget = z.object({
  billing: z.object({
    caps: z.object({
      root: z.object({
        currency: z.string(),
        costMicros: z.string().nullable(),
        tokens: z.number(),
      }),
      payerDay: z.object({ costMicros: z.string().nullable() }),
      payerMonth: z.object({ costMicros: z.string().nullable() }),
    }),
  }),
});
export function modelCostBoundary(orgName: string, policies: unknown) {
  const caps = budget.safeParse(policies).data?.billing.caps;
  return {
    orgName,
    payer: "组织负责人",
    modelPolicy: "遵循组织模型策略和统一额度池",
    quotaPolicy: {
      mode: caps ? "explicit_caps" : "inherited_org_limits",
      currency: caps?.root.currency ?? "USD",
      rootCostMicrosCap: caps?.root.costMicros ?? null,
      payerDayCostMicrosCap: caps?.payerDay.costMicros ?? null,
      payerMonthCostMicrosCap: caps?.payerMonth.costMicros ?? null,
      tokensCap: caps?.root.tokens ?? null,
      summaryText: caps ? "单次、每日与每月按组织核定限额扣减" : "沿用组织现行额度，不新增独立预算",
    },
  };
}
export async function memberDiff(c: ProposalContext, p: ProposalInput<"member_bot">) {
  const { team, s } = c;
  const members = await memberFacts(c);
  const attached = p.mode === "attach" ? (await memberFacts(c, p.existingBotId))[0] : undefined;
  if (p.mode === "attach" && !attached) throw consent();
  const t = findBotTemplate(
    p.mode === "add" ? p.templateId : (attached?.template?.templateId ?? ""),
  );
  if (!t?.profile || t.id === "BOT-001" || ["ROLE-009", "ROLE-010"].includes(t.profile.role.id))
    throw new EvolutionError(400, "INVALID_TEMPLATE", "请选择有效成员模板。");
  const role = t.profile.role;
  if (
    attached &&
    (t.version !== attached.template?.revision ||
      role.id !== attached.template.role.id ||
      (p.name && p.name !== attached.name))
  )
    throw drift();
  const name = attached?.name ?? p.name!;
  if (
    members.length >= 16 ||
    members.some((m) => m.name.trim().toLowerCase() === name.toLowerCase())
  )
    throw new EvolutionError(409, "MEMBER_CONFLICT", "成员已满或存在同名成员。");
  const flags = attached?.flags ?? {
    fleetManagement: false,
    crossSpaceCommunication: false,
    dailyCheckIns: false,
  };
  const actualTools = [
    ...(attached?.tools ?? []),
    ...(attached &&
    !attached.disabledBuiltinTools.includes("skill_read") &&
    (await (c.confirmation ? confirmedSkills : equipped)(c.db, { ...s, botId: attached.bot }))
      .length
      ? ["skill_read"]
      : []),
    ...(attached?.disabledBuiltinTools ?? []).map((x) => "已禁用 " + x),
  ];
  const dataAccessScope =
    "当前组织空间，外部应用与凭据 " +
    (attached?.apps ?? 0) +
    " 项，私人云盘" +
    (attached?.drive ? "已授权 " + attached.drive.split(":")[0] : "未授权");
  const existingPositionSummary = attached
    ? [attached.roles?.join("、"), attached.description, attached.instructions]
        .filter(Boolean)
        .join("\n") || null
    : null;
  const diff = {
    kind: "member_bot" as const,
    mode: p.mode,
    templateId: t.id,
    templateName: t.name,
    templateVersion: t.version,
    roleId: role.id,
    roleName: role.name,
    botId: attached?.bot ?? null,
    botName: name,
    initialDuties: p.initialDuties ?? attached?.description ?? t.description,
    dataAccessScope,
    actualTools,
    flags,
    existingPositionSummary,
    modelCostBoundary: modelCostBoundary(team.name, c.policies),
    targetOrganization: {
      teamId: team.id,
      teamName: team.name,
      spaceId: s.spaceId,
      currentMemberCount: members.length,
      memberRevision: team.member_revision,
    },
  };
  return {
    base: [attached, t.version, members.map((m) => m.bot)],
    revision: team.member_revision,
    diff,
    label: name,
  };
}
