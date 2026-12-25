import { createHash, randomUUID } from "node:crypto";
import type { SkillPlaybook, SkillRecord, SkillSource } from "@rakazo/core";
import {
  buildSkillMd,
  ClientError,
  findSkillByName,
  formatTaughtSkillMd,
  isSkillReadOnly,
  mergeBuiltinSkills,
  parseSkillMd,
  renameRoutineSkillMentions,
  routineSkillMentionSequence,
  skillReferenceNames,
} from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  AVAILABILITY_SELECT,
  assertNameFreeWhereAvailable,
  availableInSpace,
  companyWorkspaceOrg,
  lockOwner,
  parseSkillPractice,
  personalOrOrganizationItemIn,
  personalOrOrganizationItemListIn,
  queueSkillPractice,
  registerBotSkill,
  runAsSystemInTransaction,
  spaceAvailability,
} from "@rakazo/db";
import {
  canonicalSkillId,
  hasLocalSkillCode,
  legacySkillAliases,
  officeCatalogFor,
} from "@rakazo/db/stage-a";
import { z } from "zod";
import { validateRecipe } from "./meta-creation-guard.js";
import type { SkillTrace } from "./torchling-skill-read.js";
import { readTorchlingGuide, recordTorchlingSkillRead } from "./torchling-skill-read.js";

export { readTorchlingGuidePreview } from "./torchling-skill-read.js";

export const SKILL_TOOL_NAMES = new Set([
  "skill_read",
  "skill_create",
  "skill_update",
  "skill_delete",
]);

/** Match CreateAgentSkillInput / UpdateAgentSkillInput / parseSkillMd bounds. */
const MAX_SKILL_CONTENT_CHARS = 100_000;
const MAX_SKILL_NAME_CHARS = 80;
const MAX_SKILL_DESCRIPTION_CHARS = 2000;

type SkillOwner = {
  spaceId: string;
  userId: string;
};

type AgentSkillRow = {
  id: string;
  name: string;
  description: string;
  content: string;
  source: string;
  organizationId?: string | null;
};

function asSource(value: string): SkillSource {
  if (value === "builtin" || value === "plugin" || value === "user") return value;
  return "user";
}

function toRecord(row: AgentSkillRow): SkillRecord & { id: string } {
  const source = asSource(row.source);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    content: row.content,
    source,
    readOnly: isSkillReadOnly(source) || Boolean(row.organizationId),
  };
}

export function builtinAgentSkillRecords(
  mcp: readonly string[] = [],
): Array<SkillRecord & { id: string }> {
  return officeCatalogFor(mcp).map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    content: skill.content,
    source: "builtin" as const,
    readOnly: true,
  }));
}

function rejectOversizedContent(content: string): string | undefined {
  if (content.length > MAX_SKILL_CONTENT_CHARS) {
    return `技能内容不能超过 ${MAX_SKILL_CONTENT_CHARS} 个字符。`;
  }
  return undefined;
}

function rejectInvalidSkillFields(name: string, description: string): string | undefined {
  if (!name) return "请填写技能名称。";
  if (!description) return "请填写技能简介。";
  if (name.length > MAX_SKILL_NAME_CHARS) {
    return `技能名称不能超过 ${MAX_SKILL_NAME_CHARS} 个字符。`;
  }
  if (description.length > MAX_SKILL_DESCRIPTION_CHARS) {
    return `技能简介不能超过 ${MAX_SKILL_DESCRIPTION_CHARS} 个字符。`;
  }
  return undefined;
}

/** Repairs references in the same transaction as the skill rename. */
export async function renameSkillInRoutines(
  db: Pick<Prisma.TransactionClient, "agentSkill" | "routine">,
  scope: { organizationId: string } | { userId: string; spaceIds: string[] | null },
  skillId: string,
  from: string,
  to: string,
): Promise<string[]> {
  if (from.toLowerCase() === to.toLowerCase()) return [];
  const routines = await db.routine.findMany({
    where: {
      ...("organizationId" in scope
        ? { space: { organizationId: scope.organizationId } }
        : {
            userId: scope.userId,
            ...(scope.spaceIds ? { spaceId: { in: scope.spaceIds } } : {}),
          }),
      prompt: { contains: `@${from.trim()}`, mode: "insensitive" },
    },
    select: { id: true, spaceId: true, userId: true, prompt: true },
  });
  const catalogs = new Map<string, SkillKey[]>();
  const changed = new Set<string>();
  for (const routine of routines) {
    const key = JSON.stringify([routine.userId, routine.spaceId]);
    let rows = catalogs.get(key);
    if (!rows) {
      rows = await db.agentSkill.findMany({
        ...visibleSkillQuery(routine),
        select: { id: true, name: true },
      });
      catalogs.set(key, rows);
    }
    if (!rows.some((row) => row.id === skillId)) continue;

    const builtins = builtinAgentSkillRecords();
    const before = mergeBuiltinSkills(
      builtins,
      rows.map((row) => (row.id === skillId ? { ...row, name: from } : row)),
    );
    if (findSkillByName(before, from)?.id !== skillId) continue;

    const names = before.flatMap(skillReferenceNames).map((name) => name.trim().toLowerCase());
    const renames = new Map(names.map((name) => [name, name]));
    renames.set(from.trim().toLowerCase(), to);
    const prompt = renameRoutineSkillMentions(routine.prompt, renames);
    if (prompt === routine.prompt) continue;

    const after = mergeBuiltinSkills(builtins, rows);
    const mentions = (text: string, skills: SkillKey[]) =>
      routineSkillMentionSequence(text, skills.flatMap(skillReferenceNames)).map(
        (name) => findSkillByName(skills, name)?.id,
      );
    const previous = mentions(routine.prompt, before);
    const next = mentions(prompt, after);
    if (previous.length !== next.length || previous.some((id, index) => id !== next[index])) {
      throw new ClientError("CONFLICT", "此名称会改变例行任务引用的技能，请换一个名称。");
    }

    // A prompt edited since the read is left alone rather than overwritten.
    const { count } = await db.routine.updateMany({
      where: { id: routine.id, prompt: routine.prompt },
      data: { prompt },
    });
    if (count > 0) changed.add(routine.spaceId);
  }
  return [...changed];
}

/** Tells clients showing routines that a rename changed them; call after the commit. */
export async function signalRenamedRoutines(
  events: Pick<ThreadEvents, "publishSpaceChange"> | undefined,
  spaceIds: readonly string[],
): Promise<void> {
  for (const spaceId of spaceIds) await events?.publishSpaceChange?.(spaceId, "routines");
}

const VISIBLE_SKILL_ORDER = [
  { organizationId: { sort: "asc", nulls: "first" } },
  { name: "asc" },
  { id: "asc" },
] satisfies Prisma.AgentSkillOrderByWithRelationInput[];

function visibleSkillQuery(owner: SkillOwner) {
  return {
    where: personalOrOrganizationItemIn(owner),
    orderBy: VISIBLE_SKILL_ORDER,
  } satisfies Prisma.AgentSkillFindManyArgs;
}

async function visibleSkillListQuery(prisma: PrismaClient, owner: SkillOwner) {
  return {
    where: await personalOrOrganizationItemListIn(prisma, owner),
    orderBy: VISIBLE_SKILL_ORDER,
  } satisfies Prisma.AgentSkillFindManyArgs;
}

export async function withSkillLifecycle<T>(
  prisma: PrismaClient,
  owner: SkillOwner,
  orgId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  empty?: T,
) {
  return prisma.$transaction(async (tx) => {
    const [context] = await tx.$queryRaw<
      { org: string | null; uid: string | null; bypass: string | null }[]
    >`
      SELECT current_setting('app.org_id',true) org,current_setting('app.user_id',true) uid,
      current_setting('app.rls_bypass',true) bypass`;
    // SELECT without FROM returns exactly one row on Postgres.
    if (!context && empty !== undefined && process.env.NODE_ENV === "test") return empty;
    if (
      context?.bypass !== "off" ||
      context.uid !== owner.userId ||
      (context.org && context.org !== orgId)
    )
      throw new ClientError("FORBIDDEN", "技能操作身份与当前组织不匹配");
    await tx.$executeRaw`SELECT set_config('app.org_id',${orgId},true)`;
    try {
      return await work(tx);
    } finally {
      await tx.$executeRaw`SELECT set_config('app.org_id',${context.org ?? ""},true)`;
    }
  });
}

export async function inactiveSkillIds(prisma: PrismaClient, owner: SkillOwner) {
  const ids = new Set(
    z
      .array(z.string().min(1))
      .parse(JSON.parse(process.env.STAGE_A_RUNTIME_INACTIVE_SKILL_IDS ?? "[]")),
  );
  const orgId = companyWorkspaceOrg();
  const includeAliases = () => {
    for (const { id, target } of legacySkillAliases)
      if (ids.has(id) || ids.has(target)) {
        ids.add(id);
        ids.add(target);
      }
    return ids;
  };
  if (!orgId) return includeAliases();
  const rows = await withSkillLifecycle<{ skill_id: string }[]>(
    prisma,
    owner,
    orgId,
    async (tx) => tx.$queryRaw`
    SELECT skill_id FROM torchling_governance.a_skill_lifecycle WHERE org_id=${orgId} AND status IN ('disabled','archived')`,
    [],
  );
  for (const row of rows) ids.add(row.skill_id);
  return includeAliases();
}

async function listVisibleSkillRecords(
  prisma: PrismaClient,
  owner: SkillOwner,
): Promise<Array<SkillRecord & { id: string }>> {
  const rows = await prisma.agentSkill.findMany({
    ...(await visibleSkillListQuery(prisma, owner)),
    // Reference files are read one at a time through skill_read, never with the catalog.
    omit: { files: true },
  });
  const inactive = await inactiveSkillIds(prisma, owner);
  return mergeBuiltinSkills(
    builtinAgentSkillRecords().filter((x) => !inactive.has(x.id)),
    rows.filter((r) => !inactive.has(r.id)).map(toRecord),
  );
}

export async function listAgentSkillRecords(prisma: PrismaClient, owner: SkillOwner) {
  const records = await listVisibleSkillRecords(prisma, owner);
  const seen = new Set<string>();
  return records.filter((skill) => {
    const name = skill.name.trim().toLowerCase();
    if (
      seen.has(name) ||
      hasLocalSkillCode([skill.name, skill.description, skill.content].join("\n"))
    )
      return false;
    seen.add(name);
    return true;
  });
}

type SkillKey = Pick<AgentSkillRow, "id" | "name">;
type SkillLookup = { skillId?: string; name?: string };

const COMPACT_UUID_RE =
  /^(?:uuid:)?([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/i;
const HYPHENATED_UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function normalizeSkillLookupId(raw: string): string {
  const trimmed = raw.trim();
  if (HYPHENATED_UUID_RE.test(trimmed)) return trimmed.toLowerCase();
  const compact = COMPACT_UUID_RE.exec(trimmed);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}-${compact[4]}-${compact[5]}`.toLowerCase();
  }
  return canonicalSkillId(trimmed);
}

function lookupSkill<T extends SkillKey>(skills: readonly T[], name: string) {
  const alias = name.trim().toLowerCase();
  const key = ["torchling", "rakazo"].includes(alias)
    ? "builtin:torchling:guide"
    : ["interrogate", "~interrogate"].includes(alias)
      ? "builtin:office:plan-review"
      : normalizeSkillLookupId(name);
  return (
    findSkillByName(skills, name) ??
    skills.find(
      (s) => s.id === key && (s.id.startsWith("builtin:") || HYPHENATED_UUID_RE.test(key)),
    )
  );
}
function matchSkill<T extends SkillKey>(skills: readonly T[], input: SkillLookup) {
  const skillId = input.skillId?.trim() || undefined;
  const name = input.name?.trim() || undefined;
  const normalizedId = skillId ? normalizeSkillLookupId(skillId) : undefined;
  return (
    (normalizedId &&
      (skills.find((s) => s.id === normalizedId) ?? lookupSkill(skills, skillId!))) ||
    (name ? lookupSkill(skills, name) : undefined)
  );
}

async function findOwnedSkill(prisma: PrismaClient, owner: SkillOwner, input: SkillLookup) {
  // A failed explicit ID must never retarget an update or deletion by name.
  const rows = await listVisibleSkillRecords(prisma, owner);
  if (input.skillId) return rows.find((row) => row.id === normalizeSkillLookupId(input.skillId!));
  return input.name ? lookupSkill(rows, input.name) : undefined;
}

async function findPersonalSkillName(prisma: PrismaClient, owner: SkillOwner, name: string) {
  const rows = await prisma.agentSkill.findMany({
    where: { ...availableInSpace(owner), organizationId: null },
    select: { id: true, name: true },
  });
  return lookupSkill(mergeBuiltinSkills<SkillKey>(builtinAgentSkillRecords(), rows), name);
}

/** The text files stored beside a skill's SKILL.md, keyed by relative path. */
export function skillFiles(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export async function skillReadFromTool(
  prisma: PrismaClient,
  owner: SkillOwner,
  input: { name?: string; skillId?: string; file?: string },
  trace?: SkillTrace,
  privateTraining = false,
): Promise<Record<string, unknown>> {
  const org = companyWorkspaceOrg();
  input = {
    name: input.name?.trim() || undefined,
    skillId: input.skillId?.trim() || undefined,
    file: input.file?.trim() || undefined,
  };
  if (org && input.name === "torchling/skill-engineering") {
    if (!trace?.runId || !trace.botId || input.skillId !== undefined || input.file !== undefined)
      return { error: "当前工作台没有可用的技能开发方法" };
    const content = await readTorchlingGuide(prisma, org, owner, trace);
    return content ? { name: input.name, content } : { error: "当前工作台没有可用的技能开发方法" };
  }
  const keys = await prisma.agentSkill.findMany({
    where: privateTraining
      ? {
          ...owner,
          organizationId: null,
          source: "user",
          allSpaces: false,
          availableIn: { none: {} },
        }
      : (await visibleSkillListQuery(prisma, owner)).where,
    orderBy: VISIBLE_SKILL_ORDER,
    select: { id: true, name: true },
  });
  const inactive = await inactiveSkillIds(prisma, owner);
  const activeKeys = keys.filter((row) => !inactive.has(row.id));
  // Builtins already have a document. Stored entries have only a name and ID here.
  const catalog = mergeBuiltinSkills<SkillKey | (SkillRecord & { id: string })>(
    !privateTraining || (org && trace)
      ? builtinAgentSkillRecords().filter((x) => !inactive.has(x.id))
      : [],
    activeKeys,
  );
  const key = matchSkill(catalog, input);
  if (!key) {
    // Fallback for personal taught skills confirmed before native agent_skills sync.
    if (prisma.taughtSkill?.findMany && !input.file) {
      const taught = await prisma.taughtSkill.findMany({
        where: {
          spaceId: owner.spaceId,
          userId: owner.userId,
          status: "saved",
          ...(trace?.botId ? { botId: trace.botId } : {}),
        },
        orderBy: { updatedAt: "desc" },
        select: { id: true, name: true, goal: true, playbook: true },
      });
      const activeTaught = taught.filter((row) => !inactive.has(row.id));
      const matchedTaught = matchSkill(
        activeTaught.map((row) => ({ id: row.id, name: row.name || row.goal.slice(0, 80) })),
        input,
      );
      const found = matchedTaught && activeTaught.find((row) => row.id === matchedTaught.id);
      if (found) {
        const playbook = found.playbook as SkillPlaybook;
        const formatted = formatTaughtSkillMd(found.name || found.goal.slice(0, 80), playbook);
        if (hasLocalSkillCode([formatted.name, formatted.content].join("\n")))
          return { error: "当前对话没有所需的执行能力。" };
        return {
          name: formatted.name,
          description: formatted.description,
          source: "user",
          readOnly: false,
          content: formatted.content,
        };
      }
    }
    return {
      error: "未找到该技能。",
      ...((org || trace || keys.length) && {
        availableSkills: catalog.slice(0, 20).map(({ id, name }) => ({ id, name })),
      }),
    };
  }

  const builtin = "readOnly" in key ? key : undefined;
  const row = builtin
    ? null
    : await prisma.agentSkill.findFirst({
        where: {
          id: key.id,
          ...(privateTraining
            ? {
                ...owner,
                organizationId: null,
                source: "user",
                allSpaces: false,
                availableIn: { none: {} },
              }
            : personalOrOrganizationItemIn(owner)),
          ...(input.skillId && normalizeSkillLookupId(input.skillId) === key.id
            ? {}
            : { name: key.name }),
        },
        select: {
          id: true,
          name: true,
          description: true,
          source: true,
          organizationId: true,
          content: true,
          files: true,
        },
      });
  const skill = builtin ?? (row && toRecord(row));
  if (!skill) return { error: "未找到该技能。" };
  const files = skillFiles(row?.files);
  if (
    hasLocalSkillCode(
      [skill.name, skill.content, ...Object.keys(files), ...Object.values(files)].join("\n"),
    )
  )
    return { error: "当前对话没有所需的执行能力。" };
  const paths = Object.keys(files).sort();
  const wanted = input.file?.trim().replace(/^\.\//, "");
  if (row?.id.startsWith("torchskill-")) {
    const outcome = wanted && !Object.hasOwn(files, wanted) ? "missing_file" : "loaded";
    if (!(await recordTorchlingSkillRead(prisma, owner, row.id, trace, outcome)))
      return { error: "当前工作台不可使用该技能。" };
  }
  if (wanted) {
    // Only exact stored paths resolve, so no path can reach outside the skill.
    const text = Object.hasOwn(files, wanted) ? files[wanted] : undefined;
    if (text === undefined) return { error: `该技能中没有文件「${wanted}」。`, files: paths };
    return { name: skill.name, file: wanted, content: text };
  }
  const practice =
    org && trace && row?.source === "user" && !row.organizationId
      ? await prisma.$queryRaw`SELECT r.state,r.practice_input AS input,r.expected_output AS expected,r.output,r.evaluation,r.digest AS version FROM torchling_governance.skill_case_runs r JOIN torchling_governance.private_skill_workspaces h ON h.org=r.org AND h.uid=r.uid AND h.space=r.space JOIN public.bots b ON b.id=${trace.botId} AND b."userId"=h.uid AND b."spaceId"=h.space AND b."archivedAt" IS NULL WHERE r.native_skill=${row.id} AND r.uid=${owner.userId} AND r.space=${owner.spaceId} AND r.org=${org} ORDER BY r.created_at DESC LIMIT 1`
      : undefined;
  return {
    ...(practice ? { latestPractice: practice } : {}),
    name: skill.name,
    description: skill.description,
    source: skill.source,
    readOnly: skill.readOnly,
    content: skill.content,
    ...(paths.length ? { files: paths } : {}),
  };
}

function skillMutationRefusal(content: string, input: Record<string, unknown>, run: unknown) {
  if (!run && !companyWorkspaceOrg()) return;
  return validateRecipe(content, input) ?? "缺少技能写入的持久化配额与独立确认凭据。";
}
export async function skillCreateFromTool(
  prisma: PrismaClient,
  owner: SkillOwner,
  input: {
    name?: string;
    description?: string;
    body?: string;
    content?: string;
    redSamples?: unknown;
    practiceInput?: string;
    expectedOutput?: string;
  },
  run?: { id: string; botId: string; taskId: string },
): Promise<Record<string, unknown>> {
  let name = "";
  let description = "";
  let content = "";
  if (input.content?.trim()) {
    const parsed = parseSkillMd(input.content);
    if ("error" in parsed) return { error: parsed.error };
    name = parsed.name;
    description = parsed.description;
    content = buildSkillMd(parsed);
  } else {
    name = String(input.name ?? "").trim();
    description = String(input.description ?? "").trim();
    const body = String(input.body ?? "").trim();
    if (!name || !description) {
      return {
        error: "请填写技能名称和简介（正文可选），或提供完整的 SKILL.md 文档。",
      };
    }
    const invalid = rejectInvalidSkillFields(name, description);
    if (invalid) return { error: invalid };
    content = buildSkillMd({ name, description, body });
  }

  const oversized = rejectOversizedContent(content);
  if (oversized) return { error: oversized };

  const refusal = skillMutationRefusal(content, input, run);
  if (refusal) return { error: refusal };
  const existing = await findPersonalSkillName(prisma, owner, name);
  if (existing) return { error: `已有名为「${existing.name}」的技能。` };

  try {
    const org = companyWorkspaceOrg();
    const practice = parseSkillPractice(input.practiceInput, input.expectedOutput);
    if (practice && !(org && run)) return { error: "此运行没有私人岗位练习环境" };
    const data = { ...owner, name, description, content, source: "user" };
    let practiceId: string | undefined;
    const row =
      org && run
        ? await prisma.$transaction(async (tx) => {
            const native = await tx.agentSkill.create({ data });
            if (!(await registerBotSkill(tx, org, { ...owner, ...run }, native.id)))
              throw new ClientError("FORBIDDEN", "请在本人的私人空间或 AI 组织中开发技能");
            if (practice)
              practiceId = await queueSkillPractice(
                tx,
                org,
                { ...owner, ...run },
                native.id,
                practice,
                randomUUID(),
              );
            return native;
          })
        : await prisma.agentSkill.create({ data });
    return {
      ok: true,
      id: row.id,
      name: row.name,
      description: row.description,
      ...(practiceId ? { practiceId, state: "queued" } : {}),
      hint: `技能已创建。请告知用户输入 /${row.name} 打开技能。`,
    };
  } catch {
    return { error: "创建技能失败，请检查名称、练习输入和工作台。" };
  }
}

export async function skillUpdateFromTool(
  prisma: PrismaClient,
  owner: SkillOwner,
  input: {
    name?: string;
    skillId?: string;
    newName?: string;
    redSamples?: unknown;
    practiceInput?: string;
    expectedOutput?: string;
    description?: string;
    body?: string;
    content?: string;
  },
  events?: Pick<ThreadEvents, "publishSpaceChange">,
  run?: { id: string; botId: string; taskId: string },
  privateTraining = false,
): Promise<Record<string, unknown>> {
  const existing = await findOwnedSkill(prisma, owner, {
    skillId: input.skillId,
    name: input.name,
  });
  if (!existing) return { error: "未找到该技能。" };
  if (existing.readOnly || existing.source !== "user" || existing.id.startsWith("builtin:")) {
    return { error: "内置技能和插件技能为只读，不能修改或删除。" };
  }

  let nextContent = existing.content;
  let nextName = existing.name;
  let nextDescription = existing.description;

  if (input.content?.trim()) {
    const parsed = parseSkillMd(input.content);
    if ("error" in parsed) return { error: parsed.error };
    nextName = parsed.name;
    nextDescription = parsed.description;
    nextContent = buildSkillMd(parsed);
  } else {
    const prior = parseSkillMd(existing.content);
    if ("error" in prior) return { error: prior.error };
    // `name` is only a lookup key (see findOwnedSkill above); renames require `newName`.
    nextName = String(input.newName ?? existing.name).trim() || existing.name;
    nextDescription =
      input.description !== undefined ? String(input.description).trim() : existing.description;
    const body = input.body !== undefined ? String(input.body) : prior.body;
    const invalidFields = rejectInvalidSkillFields(nextName, nextDescription);
    if (invalidFields) return { error: invalidFields };
    nextContent = buildSkillMd({
      name: nextName,
      description: nextDescription,
      body,
      frontmatter: prior.frontmatter,
    });
  }

  const invalid = rejectInvalidSkillFields(nextName, nextDescription);
  if (invalid) return { error: invalid };
  const oversized = rejectOversizedContent(nextContent);
  if (oversized) return { error: oversized };

  const refusal = skillMutationRefusal(nextContent, input, run);
  if (refusal) return { error: refusal };
  const renamed = nextName !== existing.name;
  if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
    const clash = await findPersonalSkillName(prisma, owner, nextName);
    if (clash && clash.id !== existing.id) {
      return { error: `已有名为「${clash.name}」的技能。` };
    }
  }

  try {
    const org = companyWorkspaceOrg();
    const practice = parseSkillPractice(input.practiceInput, input.expectedOutput);
    if (practice && !(org && run)) return { error: "此运行没有私人岗位练习环境" };
    // Practising an existing private skill must not reserialize its markdown
    // or make it appear newly edited. Recheck the visibility and pin the digest.
    if (
      privateTraining &&
      practice &&
      org &&
      run &&
      input.content === undefined &&
      input.newName === undefined &&
      input.body === undefined &&
      input.description === undefined
    ) {
      const practiceId = await prisma.$transaction(async (tx) => {
        const target = await tx.agentSkill.findFirst({
          where: {
            id: existing.id,
            ...owner,
            organizationId: null,
            source: "user",
            allSpaces: false,
            availableIn: { none: {} },
            name: existing.name,
            content: existing.content,
          },
          select: { id: true },
        });
        if (!target) return;
        return queueSkillPractice(
          tx,
          org,
          { ...owner, ...run },
          target.id,
          practice,
          randomUUID(),
          createHash("sha256").update(existing.content).digest("hex"),
        );
      });
      if (!practiceId) return { error: "技能已变更或当前不可用，请重新读取。" };
      return { ok: true, id: existing.id, name: existing.name, practiceId, state: "queued" };
    }
    let practiceId: string | undefined;
    // Re-scope mutate to owner + user source so a stale id cannot cross tenants.
    const changed = await prisma.$transaction(async (tx) => {
      // Held before the read, so a change to where the skill is available can't slip in between.
      if (renamed) await lockOwner(tx, owner.userId, "names:skill");
      const row = await tx.agentSkill.findFirst({
        where: { id: existing.id, ...availableInSpace(owner) },
        select: { spaceId: true, allSpaces: true, availableIn: AVAILABILITY_SELECT },
      });
      if (!row) return null;
      const availability = spaceAvailability(row);
      if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
        await assertNameFreeWhereAvailable(tx, "skill", owner, nextName, availability, existing.id);
      }
      const updated = await tx.agentSkill.updateMany({
        where: {
          id: existing.id,
          ...availableInSpace(owner),
          source: "user",
          // A rename that lost a race must not leave routines pointing at a stale name.
          name: existing.name,
          content: existing.content,
          ...(privateTraining
            ? {
                ...owner,
                organizationId: null,
                source: "user",
                allSpaces: false,
                availableIn: { none: {} },
              }
            : {}),
        },
        data: {
          name: nextName,
          description: nextDescription,
          content: nextContent,
        },
      });
      if (updated.count !== 1) return null;
      if (practice && org && run)
        practiceId = await queueSkillPractice(
          tx,
          org,
          { ...owner, ...run },
          existing.id,
          practice,
          randomUUID(),
        );
      if (!renamed) return [];
      // The owner's routines in the other spaces the skill is available in sit outside this run's
      // space, so read them by owner as the settings screen does.
      return runAsSystemInTransaction(
        tx,
        "owner's routines in the spaces a renamed skill is available in",
        () =>
          renameSkillInRoutines(
            tx,
            {
              userId: owner.userId,
              spaceIds: availability.allSpaces ? null : availability.spaceIds,
            },
            existing.id,
            existing.name,
            nextName,
          ),
      );
    });
    if (!changed) return { error: "技能可能已变更，请重新读取后再更新。" };
    await signalRenamedRoutines(events, changed);
    return {
      ok: true,
      id: existing.id,
      name: nextName,
      description: nextDescription,
      ...(practiceId ? { practiceId, state: "queued" } : {}),
    };
  } catch (error) {
    if (error instanceof ClientError) return { error: error.message };
    return { error: "更新技能失败。" };
  }
}

export async function skillDeleteFromTool(
  prisma: PrismaClient,
  owner: SkillOwner,
  input: { name?: string; skillId?: string },
): Promise<Record<string, unknown>> {
  const existing = await findOwnedSkill(prisma, owner, input);
  if (!existing) return { error: "未找到该技能。" };
  if (existing.readOnly || existing.source !== "user" || existing.id.startsWith("builtin:")) {
    return { error: "内置技能和插件技能为只读，不能修改或删除。" };
  }
  const deleted = await prisma.agentSkill.deleteMany({
    where: { id: existing.id, ...availableInSpace(owner), source: "user" },
  });
  if (deleted.count !== 1) return { error: "未找到该技能。" };
  return { ok: true, name: existing.name };
}
