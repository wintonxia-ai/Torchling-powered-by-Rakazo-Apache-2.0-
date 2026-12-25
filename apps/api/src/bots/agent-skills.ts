import { isPlatformSkill, platformReadonly } from "@rakazo/db/stage-a";

function rejectBuiltin(id: string, input?: unknown) {
  if (
    isPlatformSkill(
      id,
      input && typeof input === "object" && "sourceKind" in input ? input.sourceKind : null,
    )
  )
    throw new ORPCError(platformReadonly.code, {
      status: 403,
      message: platformReadonly.error,
      data: platformReadonly,
    });
}

import { ORPCError } from "@orpc/server";
import {
  BUILTIN_AGENT_SKILLS,
  inactiveSkillIds,
  MAX_SKILL_FILES,
  MAX_SKILL_FILES_BYTES,
  renameSkillInRoutines,
  signalRenamedRoutines,
  withSkillLifecycle,
} from "@rakazo/adapters";
import type { Actor, AgentSkill, AgentSkillSource } from "@rakazo/contracts";
import { UpdateAgentSkillInput } from "@rakazo/contracts";
import type { SkillSource } from "@rakazo/core";
import {
  buildSkillMd,
  ClientError,
  findSkillByName,
  isSkillReadOnly,
  mergeBuiltinSkills,
  parseSkillMd,
} from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  AVAILABILITY_SELECT,
  assertNameFreeWhereAvailable,
  companyWorkspaceOrg,
  IsolationError,
  isUniqueViolation,
  JsonObject,
  managedOrganizationId,
  Prisma,
  personalOrManagedOrganizationItemIn,
  personalOrOrganizationItemIn,
  personalOrOrganizationItemListIn,
  readJsonColumn,
  requireManagedOrganizationId,
  runAsSystemInTransaction,
  spaceAvailability,
  TransactionConflictError,
  withTransactionRetry,
} from "@rakazo/db";
import { z } from "zod";
import { userAddedAvailability } from "../spaces/name-claims.js";
import { signalOrganizationCapabilities } from "../spaces/organization-capabilities.js";

type AgentSkillRow = {
  id: string;
  spaceId: string | null;
  organizationId?: string | null;
  installId?: string | null;
  allSpaces: boolean;
  availableIn?: Array<{ spaceId: string }>;
  name: string;
  description: string;
  content: string;
  source: string;
  createdAt: Date;
  updatedAt: Date;
};

function asSource(value: string): AgentSkillSource {
  if (value === "builtin" || value === "plugin" || value === "user") return value;
  return "user";
}

export function mapAgentSkill(row: AgentSkillRow, managedId?: string | null): AgentSkill {
  const source = asSource(row.source);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    content: row.content,
    source,
    ...(row.installId ? { installId: row.installId } : {}),
    readOnly:
      isSkillReadOnly(source as SkillSource) ||
      Boolean(row.organizationId && row.organizationId !== managedId),
    ...(row.organizationId ? { organization: true } : { availability: spaceAvailability(row) }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function builtinCatalog(): AgentSkill[] {
  return BUILTIN_AGENT_SKILLS.map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    content: skill.content,
    source: "builtin" as const,
    readOnly: true,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  }));
}

export function resolveSkillContent(input: {
  content?: string;
  name?: string;
  description?: string;
  body?: string;
  prior?: { content: string };
}): { name: string; description: string; content: string } {
  const ensureContentLimit = (content: string): string => {
    if (content.length > 100_000) {
      throw new ORPCError("BAD_REQUEST", {
        message: "技能内容不能超过 100000 个字符。",
      });
    }
    return content;
  };

  if (input.content?.trim()) {
    const parsed = parseSkillMd(input.content);
    if ("error" in parsed) {
      throw new ORPCError("BAD_REQUEST", { message: parsed.error });
    }
    return {
      name: parsed.name,
      description: parsed.description,
      content: ensureContentLimit(buildSkillMd(parsed)),
    };
  }

  const priorParsed = input.prior ? parseSkillMd(input.prior.content) : null;
  if (priorParsed && "error" in priorParsed) {
    throw new ORPCError("BAD_REQUEST", { message: priorParsed.error });
  }

  const name = (input.name ?? priorParsed?.name ?? "").trim();
  const description = (input.description ?? priorParsed?.description ?? "").trim();
  const body = input.body ?? priorParsed?.body ?? "";
  if (!name || !description) {
    throw new ORPCError("BAD_REQUEST", {
      message: "请填写技能名称和简介（正文可选），或提供完整的 SKILL.md 文档。",
    });
  }
  const content = buildSkillMd({
    name,
    description,
    body,
    frontmatter: priorParsed && !("error" in priorParsed) ? priorParsed.frontmatter : undefined,
  });
  const validated = parseSkillMd(content);
  if ("error" in validated) {
    throw new ORPCError("BAD_REQUEST", { message: validated.error });
  }
  return {
    name: validated.name,
    description: validated.description,
    content: ensureContentLimit(buildSkillMd(validated)),
  };
}

// Preserve the original keys. A record parser can silently drop "__proto__".
const StoredSkillFiles = z.custom<Record<string, string>>((value) => {
  const parsed = JsonObject.safeParse(value);
  return (
    parsed.success &&
    !Object.hasOwn(parsed.data, "__proto__") &&
    Object.values(parsed.data).every((content) => typeof content === "string")
  );
});

// The skill-center mount shares the RPC client's capability publisher.
const publishers = new WeakMap<PrismaClient, Pick<ThreadEvents, "publishSpaceChange">>();
export function createAgentSkillsService(
  prisma: PrismaClient,
  events?: Pick<ThreadEvents, "publishSpaceChange">,
) {
  if (events?.publishSpaceChange) publishers.set(prisma, events);
  // A company may have no native default Space. Check the selected Space and
  // the employee again in the catalog query, keeping pending deletion closed.
  function catalogScope(actor: Actor, org: string): Prisma.AgentSkillWhereInput {
    return {
      organizationId: org,
      userId: null,
      spaceId: null,
      organization: {
        spaces: {
          none: { isDefault: true, deletingAt: { not: null } },
          some: {
            id: actor.spaceId,
            pausedAt: null,
            deletingAt: null,
            memberships: {
              some: {
                userId: actor.userId,
                organizationId: org,
                member: {
                  role: { in: ["owner", "admin", "member"] },
                  user: { deactivatedAt: null },
                },
              },
            },
          },
        },
      },
    };
  }

  function findVisible(
    actor: Actor,
    id: string,
    db: Prisma.TransactionClient,
    catalogOrg?: string,
  ) {
    return db.agentSkill.findFirst({
      where: {
        id,
        ...(catalogOrg ? catalogScope(actor, catalogOrg) : personalOrOrganizationItemIn(actor)),
      },
      omit: { files: true },
      include: { availableIn: AVAILABILITY_SELECT },
    });
  }

  async function visible(actor: Actor, skillId: string, db: Prisma.TransactionClient = prisma) {
    const row = await findVisible(actor, skillId, db);
    if (!row) throw new IsolationError();
    return row;
  }

  async function availableCatalog(actor: Actor, catalogOrg?: string) {
    const rows = await prisma.agentSkill.findMany({
      where: catalogOrg
        ? catalogScope(actor, catalogOrg)
        : await personalOrOrganizationItemListIn(prisma, actor),
      omit: { files: true },
      include: { availableIn: AVAILABILITY_SELECT },
      orderBy: [
        { organizationId: { sort: "asc", nulls: "first" } },
        { name: "asc" },
        { id: "asc" },
      ],
    });
    const inactive = await inactiveSkillIds(prisma, actor);
    return {
      rows: rows.filter(
        (row) =>
          !inactive.has(row.id) && !row.id.startsWith("builtin:") && row.source !== "builtin",
      ),
      builtins: builtinCatalog().filter((row) => !inactive.has(row.id)),
    };
  }

  async function view(actor: Actor, row: AgentSkillRow) {
    return mapAgentSkill(
      row,
      row.organizationId ? await managedOrganizationId(prisma, actor) : null,
    );
  }

  async function updateFile(
    actor: Actor,
    skillId: string,
    file: NonNullable<UpdateAgentSkillInput["file"]>,
  ): Promise<AgentSkill> {
    const { skill, organizationId } = await withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const existing = await tx.agentSkill.findFirst({
          where: { id: skillId, ...personalOrOrganizationItemIn(actor) },
          include: { availableIn: AVAILABILITY_SELECT },
        });
        if (!existing) throw new IsolationError();
        const managedId = existing.organizationId
          ? await requireManagedOrganizationId(tx, actor)
          : null;
        const where = { id: skillId, ...personalOrManagedOrganizationItemIn(actor, managedId) };
        if (existing.source !== "user") {
          throw new ClientError("BAD_REQUEST", "只能更新自建技能的附件。");
        }
        const current =
          existing.files === null
            ? {}
            : readJsonColumn(
                StoredSkillFiles,
                existing.files,
                { table: "agent_skills", column: "files", id: skillId },
                "reject",
              );
        if (Object.hasOwn(current, file.path) && current[file.path] === file.content) {
          return {
            skill: mapAgentSkill(existing, managedId),
            organizationId: existing.organizationId,
          };
        }

        const files = { ...current, [file.path]: file.content };
        const contents = Object.values(files);
        if (contents.length > MAX_SKILL_FILES) {
          throw new ClientError("BAD_REQUEST", `每项技能最多可添加 ${MAX_SKILL_FILES} 个附件。`);
        }
        if (
          contents.reduce((bytes, text) => bytes + Buffer.byteLength(text), 0) >
          MAX_SKILL_FILES_BYTES
        ) {
          throw new ClientError(
            "BAD_REQUEST",
            `技能附件总计不能超过 ${MAX_SKILL_FILES_BYTES} 字节（UTF-8 编码）。`,
          );
        }

        // Compare the file map itself. Document edits can commit without invalidating this write.
        const updated = await tx.agentSkill.updateMany({
          where: {
            ...where,
            source: "user",
            files: { equals: existing.files ?? Prisma.AnyNull },
          },
          data: { files },
        });
        if (updated.count !== 1) {
          throw new TransactionConflictError("保存附件时技能已变更，请重试。");
        }
        return {
          skill: mapAgentSkill(await visible(actor, skillId, tx), managedId),
          organizationId: existing.organizationId,
        };
      }),
    );
    await signalOrganizationCapabilities(prisma, events, organizationId);
    return skill;
  }

  return {
    async setLifecycle(
      actor: Actor,
      input: { skillId: string; status: "active" | "disabled" | "archived"; reason?: string },
    ) {
      rejectBuiltin(input.skillId);
      const orgId = companyWorkspaceOrg();
      if (!orgId) throw new ClientError("FORBIDDEN", "当前环境未启用技能中心");
      const result = await withSkillLifecycle(prisma, actor, orgId, async (tx) => {
        const skill = await visible(actor, input.skillId, tx);
        if (
          skill.source === "builtin" ||
          (skill.organizationId
            ? skill.organizationId !== orgId ||
              (await requireManagedOrganizationId(tx, actor)) !== orgId
            : skill.userId !== actor.userId)
        )
          throw new ClientError("FORBIDDEN", "无权更改该技能");
        const [saved] = await tx.$queryRaw<{ skillId: string; status: string; version: number }[]>`
          INSERT INTO torchling_governance.a_skill_lifecycle AS l(org_id,skill_id,status,reason,updated_by)
          VALUES(${orgId},${skill.id},${input.status},${input.reason?.trim() || null},${actor.userId})
          ON CONFLICT(org_id,skill_id) DO UPDATE SET status=excluded.status,reason=excluded.reason,
            updated_by=excluded.updated_by,version=l.version+1,updated_at=clock_timestamp()
          RETURNING skill_id AS "skillId",status,version`;
        if (!saved) throw new IsolationError();
        return saved;
      });
      await signalOrganizationCapabilities(prisma, events ?? publishers.get(prisma), orgId);
      return result;
    },
    async list(actor: Actor, catalogOrg?: string): Promise<Omit<AgentSkill, "content">[]> {
      const { rows, builtins } = await availableCatalog(actor, catalogOrg);
      const managedId =
        !catalogOrg && rows.some((row) => row.organizationId)
          ? await managedOrganizationId(prisma, actor)
          : null;
      return mergeBuiltinSkills(
        builtins,
        rows.map((row) => mapAgentSkill(row, managedId)),
      ).map(({ content: _content, ...entry }) => entry);
    },

    async listWithContent(actor: Actor): Promise<AgentSkill[]> {
      const { rows, builtins } = await availableCatalog(actor);
      const managedId = rows.some((row) => row.organizationId)
        ? await managedOrganizationId(prisma, actor)
        : null;
      return mergeBuiltinSkills(
        builtins,
        rows.map((row) => mapAgentSkill(row, managedId)),
      );
    },

    async get(
      actor: Actor,
      input: { skillId?: string; name?: string },
      catalogOrg?: string,
      diagnostic?: { reasonCode?: string },
    ): Promise<AgentSkill> {
      const unavailable = (reasonCode: string): never => {
        if (diagnostic) diagnostic.reasonCode = reasonCode;
        if (catalogOrg || companyWorkspaceOrg())
          throw new ClientError("FORBIDDEN", "当前空间权限不允许此操作");
        throw new IsolationError();
      };
      if (input.skillId) {
        if ((await inactiveSkillIds(prisma, actor)).has(input.skillId))
          return unavailable("SKILL_INACTIVE");
        if (input.skillId.startsWith("builtin:")) {
          return (
            builtinCatalog().find((skill) => skill.id === input.skillId) ??
            unavailable("UNKNOWN_BUILTIN")
          );
        }
        const row = await findVisible(actor, input.skillId, prisma, catalogOrg);
        if (!row || row.source === "builtin") return unavailable("SKILL_NOT_VISIBLE");
        return catalogOrg ? mapAgentSkill(row) : view(actor, row);
      }
      const name = input.name?.trim() ?? "";
      const { rows, builtins } = await availableCatalog(actor, catalogOrg);
      const row = findSkillByName(rows, name);
      if (row) return catalogOrg ? mapAgentSkill(row) : view(actor, row);
      return findSkillByName(builtins, name) ?? unavailable("SKILL_NAME_UNAVAILABLE");
    },

    async create(
      actor: Actor,
      input: {
        content?: string;
        name?: string;
        description?: string;
        body?: string;
        organization?: boolean;
      },
    ): Promise<AgentSkill> {
      const resolved = resolveSkillContent(input);
      if (findSkillByName(builtinCatalog(), resolved.name)) {
        throw new ORPCError("CONFLICT", { message: "已有同名技能，请更换名称。" });
      }
      try {
        const row = await prisma.$transaction(async (tx) => {
          const organizationId = input.organization
            ? await requireManagedOrganizationId(tx, actor)
            : null;
          const org = companyWorkspaceOrg();
          const local =
            !!org &&
            !organizationId &&
            (
              await tx.$queryRaw<
                unknown[]
              >`SELECT 1 FROM torchling_governance.ai_organizations WHERE org=${org} AND space_id=${actor.spaceId} AND owner_id=${actor.userId}`
            ).length === 1;
          if (!organizationId)
            await assertNameFreeWhereAvailable(
              tx,
              "skill",
              actor,
              resolved.name,
              local
                ? { allSpaces: false, spaceIds: [actor.spaceId] }
                : userAddedAvailability(actor),
            );
          return tx.agentSkill.create({
            include: { availableIn: AVAILABILITY_SELECT },
            data: {
              organizationId,
              spaceId: organizationId ? null : actor.spaceId,
              userId: organizationId ? null : actor.userId,
              name: resolved.name,
              description: resolved.description,
              content: resolved.content,
              source: "user",
              allSpaces: !organizationId && !local,
              ...(local
                ? { availableIn: { create: { spaceId: actor.spaceId, userId: actor.userId } } }
                : {}),
            },
          });
        });
        await signalOrganizationCapabilities(prisma, events, row.organizationId);
        return mapAgentSkill(row, row.organizationId);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ClientError("CONFLICT", "已有同名技能，请更换名称。");
        }
        throw error;
      }
    },

    async update(actor: Actor, input: UpdateAgentSkillInput): Promise<AgentSkill> {
      rejectBuiltin(input.skillId, input);
      if (input.file !== undefined) {
        const validated = UpdateAgentSkillInput.safeParse(input);
        if (!validated.success || !validated.data.file) {
          throw new ClientError(
            "BAD_REQUEST",
            validated.error?.issues[0]?.message ?? "技能附件格式无效。",
          );
        }
        return updateFile(actor, validated.data.skillId, validated.data.file);
      }
      const existing = await visible(actor, input.skillId);
      if (isSkillReadOnly(asSource(existing.source) as SkillSource)) {
        throw new ORPCError("BAD_REQUEST", {
          message: "内置技能和插件技能为只读，不能修改或删除。",
        });
      }
      const resolved = resolveSkillContent({ ...input, prior: existing });
      const renamed = !findSkillByName([existing], resolved.name);
      const previousName = existing.name;
      if (renamed && findSkillByName(builtinCatalog(), resolved.name)) {
        throw new ORPCError("CONFLICT", { message: "已有同名技能，请更换名称。" });
      }
      // Mutate only owner-scoped user rows (never builtin/plugin), even if source was tampered.
      let renamedRoutineSpaces: string[] = [];
      try {
        const updated = await prisma.$transaction(async (tx) => {
          const managedId = existing.organizationId
            ? await requireManagedOrganizationId(tx, actor)
            : null;
          if (renamed && !managedId)
            await assertNameFreeWhereAvailable(
              tx,
              "skill",
              actor,
              resolved.name,
              spaceAvailability(existing),
              existing.id,
            );
          const result = await tx.agentSkill.updateMany({
            where: {
              id: existing.id,
              ...personalOrManagedOrganizationItemIn(actor, managedId),
              source: "user",
              // A rename that lost a race must not leave routines pointing at a stale name.
              name: previousName,
              ...(input.expectedUpdatedAt ? { updatedAt: new Date(input.expectedUpdatedAt) } : {}),
            },
            data: {
              name: resolved.name,
              description: resolved.description,
              content: resolved.content,
            },
          });
          if (result.count === 0) {
            throw new ClientError("CONFLICT", "技能已变更，请刷新后重试。");
          }
          if (result.count === 1 && renamed) {
            const { allSpaces, spaceIds } = spaceAvailability(existing);
            renamedRoutineSpaces = await runAsSystemInTransaction(
              tx,
              "routines in the spaces a renamed skill is available in",
              () =>
                renameSkillInRoutines(
                  tx,
                  existing.organizationId
                    ? { organizationId: existing.organizationId }
                    : { userId: actor.userId, spaceIds: allSpaces ? null : spaceIds },
                  existing.id,
                  previousName,
                  resolved.name,
                ),
            );
          }
          return result;
        });
        if (updated.count !== 1) throw new IsolationError();
      } catch (error) {
        if (error instanceof IsolationError) throw error;
        if (isUniqueViolation(error)) {
          throw new ClientError("CONFLICT", "已有同名技能，请更换名称。");
        }
        throw error;
      }
      await signalRenamedRoutines(events, renamedRoutineSpaces);
      await signalOrganizationCapabilities(prisma, events, existing.organizationId);
      return view(actor, await visible(actor, existing.id));
    },

    async remove(actor: Actor, skillId: string): Promise<{ ok: true }> {
      rejectBuiltin(skillId);
      const existing = await visible(actor, skillId);
      if (isSkillReadOnly(asSource(existing.source) as SkillSource)) {
        throw new ORPCError("BAD_REQUEST", {
          message: "内置技能和插件技能为只读，不能修改或删除。",
        });
      }
      const deleted = await prisma.$transaction(async (tx) => {
        const managedId = existing.organizationId
          ? await requireManagedOrganizationId(tx, actor)
          : null;
        const removed = await tx.agentSkill.deleteMany({
          where: {
            id: existing.id,
            ...personalOrManagedOrganizationItemIn(actor, managedId),
            source: "user",
          },
        });
        if (removed.count === 1 && !existing.organizationId && tx.taughtSkill?.deleteMany) {
          await tx.taughtSkill.deleteMany({
            where: { id: existing.id, userId: actor.userId, spaceId: actor.spaceId },
          });
        }
        return removed;
      });
      if (deleted.count !== 1) throw new IsolationError();
      await signalOrganizationCapabilities(prisma, events, existing.organizationId);
      return { ok: true };
    },
  };
}
