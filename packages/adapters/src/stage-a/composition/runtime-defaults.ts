import type { PositionSixFields, Ref, Scope } from "@rakazo/contracts/stage-a";
import { ScopeSchema } from "@rakazo/contracts/stage-a";
import { dayZeroMode, legacyNeutral } from "@rakazo/core";
import { assertLibrarySeat, measurePosition, privatePosition } from "@rakazo/db";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import * as stageDb from "@rakazo/db/stage-a";
import { bindSchedule, loadEffectivePositionSix, officeSkillsFor } from "@rakazo/db/stage-a";
import { platformFloor } from "../access/position.prompt.js";
import { digest, reference } from "../intent/digest.js";
import { estimateTokens } from "../intent/window.js";
import { cleanModelText, freezePersona, personaModeName } from "./persona-prompt.js";
import {
  activeSources,
  cloudPolicy,
  defaultPolicy,
  guardSources,
  sourceBasis,
} from "./source-guard.js";

export function currentSkillId(value: unknown) {
  const canonical = Reflect.get(stageDb, "canonicalSkillId");
  return typeof value === "string" && typeof canonical === "function"
    ? (canonical(value) as string)
    : value;
}

export function virtualMode(role?: string) {
  const { profile, dims } = dayZeroMode(role);
  return { revision: "0", dims, source: reference("system-default/" + profile, "0", dims) };
}

export async function runtimeBot(db: EvolutionDB, s: Scope) {
  const args = [s.orgId, s.userId, s.spaceId, s.botId];
  const row = (
    await db.query(
      `select 'skill_read'=ANY(b."disabledBuiltinTools") AS skill_disabled,b.name,b."userId" as owner,b.description,b.instructions,
 o.owner_id,o.revision,o.member_revision,am.link_revision,am.link_duties,
 (select coalesce(max(seq),0) from torchling_governance.a_event e where e.org=$1 and e.space_id=$3 and e.recipient_ref=$2 and e.stream_id='access:execution:'||$2 and e.kind in ('execution-granted','execution-revoked'))::text as epoch,
 (select kind from torchling_governance.a_event e where e.org=$1 and e.space_id=$3 and e.recipient_ref=$2 and e.stream_id='access:execution:'||$2 order by seq desc limit 1) as latest
 from public.bots b left join torchling_governance.ai_organizations o on o.space_id=b."spaceId" and o.org=$1
 left join torchling_governance.ai_org_members am on am.ai_org=o.id and am.bot=b.id
 where b.id=$4 and b."spaceId"=$3 and b."archivedAt" is null`,
      args,
    )
  ).rows[0];
  if (!row || row.latest === "execution-revoked") throw Error("执行授权已撤回");

  return row;
}

type PermissionMode = "read_only" | "full_access" | "approve_writes" | "workspace_write_approved";
type Skill = {
  skill: string;
  name: string;
  revision: string;
  version: string;
  body: string;
  mode?: "standard" | "readonly_audit";
};
export function projectRuntimeSkills(
  s: Scope,
  role: string | undefined,
  disabled: boolean,
  bindings: readonly Skill[],
  permissionMode?: PermissionMode,
  mainBot = false,
  organization = false,
) {
  if (disabled) return [];
  const terminal = permissionMode !== undefined;
  const context = {
    ...s,
    roleId: role,
    mainBot,
    spaceKind: (s.channel === "service" ? "service" : organization ? "organization" : "private") as
      | "service"
      | "organization"
      | "private",
    terminal,
    permissionMode,
    disabled,
  };
  // A and C ship independently. Never send an unprojected catalogue to a terminal.
  const projectSkills = Reflect.get(stageDb, "projectSkills");
  if (typeof projectSkills === "function") {
    const { active, governance } = projectSkills(context, bindings) as {
      active: Skill[];
      governance: Skill[];
    };
    if (!Array.isArray(active) || active.length > 5) throw Error("技能投影无效");
    return [...active, ...(terminal ? [] : governance)];
  }
  if (terminal) throw Error("终端技能投影未安装");
  if (s.channel !== "native") return [];
  const mounted = bindings.filter((x) => !x.skill.startsWith("platform:gov:"));
  const ids = new Set([
    "builtin:office:meeting-minutes",
    "builtin:office:task-breakdown",
    ...(role === "ROLE-001" ? ["builtin:Rakazo", "builtin:office:status-report"] : []),
  ]);
  const defaults = officeSkillsFor(s.channel, disabled, bindings).filter((x) => ids.has(x.skill));
  return [
    ...[...mounted, ...defaults].slice(0, 5),
    ...bindings.filter((x) => x.skill.startsWith("platform:gov:")),
  ];
}

export async function runtimePosition(
  db: EvolutionDB,
  s: Scope,
  row: Awaited<ReturnType<typeof runtimeBot>>,
  permissionMode?: PermissionMode,
) {
  if (row.owner_id && s.channel === "native") await assertLibrarySeat(db, s);
  const effective = await loadEffectivePositionSix(db, s, { fallback: row, runtime: true });
  const personal =
    effective.post || s.channel !== "native" ? undefined : await privatePosition(db, s, []);
  const role = personal?.job.id ?? effective.role;
  const skills = projectRuntimeSkills(
    s,
    role,
    effective.post?.disabled ?? row.skill_disabled,
    effective.skills.flatMap((x) =>
      "body" in x && typeof x.body === "string" ? [{ ...x, body: x.body }] : [],
    ),
    permissionMode,
    effective.main,
    !!effective.post,
  );
  const six = (personal?.content ?? effective.before).six;
  const index = effective.before.six[4].filter((x) =>
    x.name === "platform:gov:router"
      ? !permissionMode && skills.some((k) => k.skill.startsWith("platform:gov:"))
      : !permissionMode && skills.some((k) => k.name === x.name && !k.skill.startsWith("builtin:")),
  );
  const content = measurePosition([six[0], six[1], six[2], six[3], index, six[5]], 8192);
  return { effective, personal, role, skills, content };
}
async function ownedBot(db: EvolutionDB, s: Scope) {
  const row = await runtimeBot(db, s);
  if (
    s.channel !== "native" ||
    row.owner !== s.userId ||
    (row.owner_id && row.owner_id !== s.userId)
  )
    throw Error("当前会话无权读取助手配置");
  return row;
}
export async function readDefaultMode(db: EvolutionDB, s: Scope) {
  const { role } = await runtimePosition(db, s, await ownedBot(db, s));
  return virtualMode(role);
}
export function withoutPlaceholder(instructions: string, library: boolean) {
  return library && instructions === legacyNeutral ? "" : instructions;
}

export function clipInstructions(text: string) {
  if (estimateTokens(text) <= 400) return text;
  let cost = 0,
    clipped = "";
  for (const char of text) {
    cost += char.charCodeAt(0) > 127 ? 4 : 1;
    if (cost > 399 * 4) break;
    clipped += char;
  }
  return clipped + "…";
}
export function fitDefaults(input: {
  d1: string;
  six: PositionSixFields;
  style: string;
  compactStyle: string;
  clippedStyle?: string;
  skills: readonly Skill[];
  basis: readonly Ref[];
  terminal: boolean;
}) {
  const { d1, six, terminal } = input;
  const limit = terminal ? 3100 : 1600;
  const l0 = platformFloor;
  const projected = input.skills.filter((x) => !x.skill.startsWith("platform:gov:"));
  const index = (names: boolean) =>
    projected
      .map((x) =>
        [names ? cleanModelText(x.name) : "", x.skill, x.mode === "readonly_audit" ? "仅审阅" : ""]
          .filter(Boolean)
          .join(" · "),
      )
      .join("\n");
  let d4 = index(true);
  const indexLimit = terminal ? 1200 : 1600;
  const full = measurePosition(six, 8192);
  const basis = [
    ...input.basis,
    reference("effective-position", "0", full.contentDigest),
    ...input.skills.map((x) => ({ id: x.skill, rev: x.revision, digest: x.version })),
  ];
  let d2 = full.text,
    d3 = input.style;
  const prefix = () => [l0, d1, d2, d3, d4].filter(Boolean).join("\n\n");
  // D verifies UTF-8 length before signing, independently of the cloud estimate.
  const over = () =>
    estimateTokens(prefix()) > limit || (terminal && Buffer.byteLength(prefix(), "utf8") > limit);
  if (d4.length > indexLimit || over()) d4 = index(false);
  if (d4.length > indexLimit) throw Error("技能索引超出上限");
  if (over()) d3 = input.compactStyle;
  if (over() && input.clippedStyle) d3 = input.clippedStyle;
  if (over())
    d2 = measurePosition([six[0], [six[1][0]!], six[2], [six[3][0]!], six[4], six[5]], 8192).text;
  if (over()) throw Error("岗位边界与底线超出提示上限");
  const result = { l0, d1, d2, d3, d4, prefix: prefix(), basis };
  return { ...result, digest: digest(result) };
}

export async function resolveRuntimeDefaults(
  scope: Scope,
  facts: { db: EvolutionDB; permissionMode?: PermissionMode },
) {
  const s = ScopeSchema.parse(scope);
  const { db, permissionMode } = facts;
  const repo = await bindSchedule(db, s);
  const row = await ownedBot(db, s);
  const { content, effective, role, skills, personal } = await runtimePosition(
    db,
    s,
    row,
    permissionMode,
  );
  const mode = (await repo.currentMode()) ?? virtualMode(role);
  const persona = await privatePosition.persona(db, s);
  const sources = await activeSources(db, s);
  const instructions = withoutPlaceholder(effective.instructions, !!persona);
  const style = {
    mode: mode.dims,
    modeName: personaModeName(mode.dims, persona),
    persona,
    instructions,
    compact: mode.revision === "0",
    separatePlatform: true,
  };
  const identity = freezePersona(style, mode.revision);
  const compact = freezePersona({ ...style, persona: null, compact: true }, mode.revision);
  const clipped =
    estimateTokens(instructions) > 400
      ? freezePersona(
          { ...style, persona: null, compact: true, instructions: clipInstructions(instructions) },
          mode.revision,
        )
      : undefined;
  const result = fitDefaults({
    // Custom enterprise text is never forwarded to a terminal.
    d1: permissionMode ? defaultPolicy(sources) : cloudPolicy(sources),
    six: content.six,
    style: identity.text,
    compactStyle: compact.text,
    clippedStyle: clipped?.text,
    skills,
    basis: [
      ...sourceBasis(sources),
      mode.source,
      reference("persona", mode.revision, identity.text),
      reference("appointment", String(personal?.revision ?? effective.revision), [
        s.botId,
        role,
        personal?.key,
        effective.post?.membership_instance_id,
        row.link_revision,
        row.epoch,
      ]),
    ],
    terminal: permissionMode !== undefined,
  });
  guardSources(sources, [result.l0, result.d2, result.d3, result.d4]);
  return result;
}
