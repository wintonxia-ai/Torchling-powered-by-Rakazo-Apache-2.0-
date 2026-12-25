import type {
  HarnessCompilerInput,
  HarnessDynamic,
  HarnessSkill,
  PositionSixFields,
  Ref,
  Scope,
} from "@rakazo/contracts/stage-a";
import {
  clipHarnessInstructions,
  enterpriseNormDesigner,
  HarnessCompileError,
  HarnessEnvelopeCompiler,
  organizationCreator,
  ScopeSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError, dayZeroMode, legacyNeutral } from "@rakazo/core";
import { assertLibrarySeat, measurePosition, privatePosition } from "@rakazo/db";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import * as stageDb from "@rakazo/db/stage-a";
import { bindSchedule, loadEffectivePositionSix, officeSkillsFor } from "@rakazo/db/stage-a";
import { getLogger } from "@rakazo/logging";
import { cleanInstructions, platformFloor } from "../access/position.prompt.js";
import { digest, reference } from "../intent/digest.js";

import {
  cleanModelText,
  freezePersona,
  isPublicModelText,
  personaModeName,
} from "./persona-prompt.js";
import {
  activeSources,
  currentPolicy,
  guardSources,
  hasPublishedPolicy,
  policySlot,
  sourceBasis,
} from "./source-guard.js";

const COMPACT_UUID_SKILL_ID_RE =
  /^(?:uuid:)?([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/i;
const HYPHENATED_UUID_SKILL_ID_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function currentSkillId(value: unknown) {
  const trimmed = typeof value === "string" ? value.trim() : value;
  if (trimmed === organizationCreator.name) return organizationCreator.id;
  if (
    trimmed === enterpriseNormDesigner.id ||
    trimmed === enterpriseNormDesigner.slug ||
    trimmed === enterpriseNormDesigner.name
  )
    return enterpriseNormDesigner.id;
  if (typeof trimmed === "string") {
    if (HYPHENATED_UUID_SKILL_ID_RE.test(trimmed)) return trimmed.toLowerCase();
    const compactUuid = COMPACT_UUID_SKILL_ID_RE.exec(trimmed);
    if (compactUuid) {
      return `${compactUuid[1]}-${compactUuid[2]}-${compactUuid[3]}-${compactUuid[4]}-${compactUuid[5]}`.toLowerCase();
    }
  }
  const canonical = Reflect.get(stageDb, "canonicalSkillId");
  return typeof trimmed === "string" && typeof canonical === "function"
    ? (canonical(trimmed) as string)
    : trimmed;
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
type Skill = HarnessSkill & {
  revision: string;
  version: string;
  body: string;
};
export function explicitSkill<T extends { name: string } & ({ skill: string } | { ref: Ref })>(
  prompt: string,
  rows: readonly T[],
) {
  const slash = prompt.trimStart();
  if (!slash.startsWith("/")) return;
  const hits = rows.filter((x) => {
    const id = "skill" in x ? x.skill : x.ref.id;
    return [
      id,
      x.name,
      x.name.replace(/^【平台内置】/u, ""),
      ...(id === enterpriseNormDesigner.id ? [enterpriseNormDesigner.slug] : []),
    ].some(
      (name) =>
        slash.slice(1) === name ||
        slash.slice(1).startsWith(name + " ") ||
        slash.slice(1).startsWith(name + "\n"),
    );
  });
  return hits.length === 1 ? hits[0] : undefined;
}
export function projectRuntimeSkills(
  s: Scope,
  role: string | undefined,
  disabled: boolean,
  bindings: readonly Skill[],
  permissionMode?: PermissionMode,
  mainBot = false,
  organization = false,
  governance?: { enterpriseAdmin?: boolean; enterpriseEvolutionEnabled?: boolean },
) {
  if (disabled) return [];
  const terminal = permissionMode !== undefined;
  const context = {
    ...s,
    roleId: role,
    mainBot,
    enterpriseAdmin: governance?.enterpriseAdmin === true,
    enterpriseEvolutionEnabled: governance?.enterpriseEvolutionEnabled === true,
    spaceKind: (s.channel === "service" ? "service" : organization ? "organization" : "private") as
      | "service"
      | "organization"
      | "private",
    terminal,
    permissionMode,
    disabled,
  };
  // A and C ship independently. Never send an unprojected catalogue to a terminal.
  if (!terminal && mainBot && !organization && s.channel === "native")
    return stageDb.readableProjection(context, bindings);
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
  selection?: string | readonly Ref[],
  governance?: { enterpriseAdmin?: boolean; enterpriseEvolutionEnabled?: boolean },
) {
  if (row.owner_id && s.channel === "native") await assertLibrarySeat(db, s);
  const effective = await loadEffectivePositionSix(db, s, { fallback: row, runtime: true });
  const personal =
    effective.post || s.channel !== "native" ? undefined : await privatePosition(db, s, []);
  const role = personal?.job.id ?? effective.role;
  const bindings = effective.skills.flatMap((x) =>
    "body" in x && typeof x.body === "string" ? [{ ...x, body: x.body }] : [],
  );
  const project = (rows: readonly Skill[]) =>
    projectRuntimeSkills(
      s,
      effective.evolutionSkillRole ?? role,
      effective.post?.disabled ?? row.skill_disabled,
      rows,
      permissionMode,
      effective.main,
      !!effective.post,
      governance,
    );
  const skills = project(bindings);
  // Reorder only current ACL-filtered bindings, then repeat the full capability,
  // tenant, hash and shadow checks. Never lift a suspension by its reason text.
  const requested =
    typeof selection === "string"
      ? explicitSkill(selection, bindings)
      : bindings.find(
          (x) =>
            selection?.some(
              (ref) => ref.id === x.skill && ref.digest === x.version && ref.rev === x.revision,
            ) && !skills.some((k) => k.skill === x.skill),
        );
  const projected =
    requested && !skills.some((k) => k.skill === requested.skill)
      ? project([{ ...requested, priority: 2 }, ...bindings.filter((x) => x !== requested)])
      : skills;
  const six = (personal?.content ?? effective.before).six;
  const index = effective.before.six[4].filter((x) =>
    x.name === "platform:gov:router"
      ? !permissionMode && skills.some((k) => k.skill.startsWith("platform:gov:"))
      : !permissionMode && skills.some((k) => k.name === x.name && !k.skill.startsWith("builtin:")),
  );
  const router = index.findIndex((entry) => entry.name === "platform:gov:router");
  if (router >= 0 && projected.some((x) => x.skill === organizationCreator.id)) {
    const hasNormDesigner = projected.some((x) => x.skill === enterpriseNormDesigner.id);
    index[router] = {
      ...index[router]!,
      purpose: hasNormDesigner
        ? `${organizationCreator.index}${enterpriseNormDesigner.index}`
        : organizationCreator.index,
    };
  }
  const content = measurePosition([six[0], six[1], six[2], six[3], index, six[5]], 8192);
  return { effective, personal, role, skills: projected, content };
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

export const clipInstructions = clipHarnessInstructions;
export function compileRuntimeHarness(input: HarnessCompilerInput) {
  try {
    return HarnessEnvelopeCompiler.compile(input, (six) => measurePosition(six, 8192).text);
  } catch (error) {
    if (input.phase === "save")
      throw new ClientError(
        "BAD_REQUEST",
        "配置冲突或超出提示容量",
        error instanceof HarnessCompileError ? error.issues[0]?.code : "HCL-006",
      );
    getLogger().warn("harness.compilation_blocked", {
      target: input.target,
      codes: error instanceof HarnessCompileError ? error.issues.map((x) => x.code) : ["HCL-006"],
    });
    throw error;
  }
}
export function compileDefaults(input: {
  d1: string;
  six: PositionSixFields;
  style: string;
  compactStyle: string;
  instructions?: string;
  skills: readonly Skill[];
  basis: readonly Ref[];
  terminal: boolean;
  stage?: boolean;
  published?: boolean;
  policy?: HarnessCompilerInput["policy"];
  policyEpoch?: string;
  requestedSkill?: string;
  dynamic?: HarnessDynamic;
}) {
  const basis = [
    ...input.basis,
    reference("effective-position", "0", input.six),
    ...input.skills.map((x) => ({ id: x.skill, rev: x.revision, digest: x.version })),
  ];
  const instructions = input.instructions ?? "";
  const safe = cleanInstructions(
    isPublicModelText(instructions) &&
      !/\d{4}-?\d\d-?\d\d[T ]\d\d:?\d\d|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i.test(
        instructions,
      )
      ? instructions
      : cleanModelText(instructions),
  );
  const compiled = compileRuntimeHarness({
    target: input.terminal ? "terminal" : input.stage ? "stage-a" : "native",
    l0: platformFloor,
    d1: input.d1,
    published: input.published,
    six: input.six,
    style: input.style,
    compactStyle: input.compactStyle,
    instructions: safe,
    legacyTemplate: legacyNeutral,
    basis,
    policy: input.policy,
    policyEpoch: input.policyEpoch,
    requestedSkill: input.requestedSkill,
    dynamic: input.dynamic,
    skills: input.skills
      .filter((x) => !x.skill.startsWith("platform:gov:") && x.skill !== enterpriseNormDesigner.id)
      .map((x) => ({
        skill: x.skill,
        name: cleanModelText(x.name),
        mode: x.mode,
        description: cleanModelText(x.description ?? ""),
        priority: x.priority,
        runtime_capability: x.runtime_capability,
        slot_family: x.slot_family,
      })),
  });
  const [l0, d1, d2, d3, d4] = compiled.slots;
  const projection = { l0, d1, d2, d3, d4, prefix: compiled.prefix, basis };
  return { compiled, projection: { ...projection, digest: digest(projection) } };
}
export function fitDefaults(input: Parameters<typeof compileDefaults>[0]) {
  return compileDefaults(input).projection;
}

export async function resolveRuntimeHarness(
  scope: Scope,
  facts: { db: EvolutionDB; permissionMode?: PermissionMode; dynamic?: HarnessDynamic },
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
    facts.dynamic?.latest[0]?.body,
  );
  const mode = (await repo.currentMode()) ?? virtualMode(role);
  const persona = await privatePosition.persona(db, s);
  const sources = await activeSources(db, s);
  const instructions = withoutPlaceholder(effective.instructions, !!persona);
  const style = {
    mode: mode.dims,
    modeName: personaModeName(mode.dims, persona),
    persona,
    compact: mode.revision === "0",
    separatePlatform: true,
  };
  const identity = freezePersona(style, mode.revision);
  const compact = freezePersona({ ...style, persona: null, compact: true }, mode.revision);
  const enterprise = currentPolicy(sources);
  const { compiled, projection: result } = compileDefaults({
    d1: policySlot(sources, !!permissionMode),
    published: hasPublishedPolicy(sources),
    instructions,
    policy: {
      ...(enterprise ? { enterprise } : {}),
      ...(permissionMode ? { device: { readOnly: permissionMode === "read_only" } } : {}),
    },
    policyEpoch: row.epoch,
    dynamic: facts.dynamic,
    six: content.six,
    style: identity.text,
    compactStyle: compact.text,
    skills,
    requestedSkill: explicitSkill(facts.dynamic?.latest[0]?.body ?? "", skills)?.skill,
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
  guardSources(sources, [result.l0, result.d2, result.d3, result.d4, facts.dynamic]);
  return { compiled, projection: result };
}
// V1 consumes the strict legacy projection only.
export async function resolveRuntimeDefaults(...args: Parameters<typeof resolveRuntimeHarness>) {
  return (await resolveRuntimeHarness(...args)).projection;
}
