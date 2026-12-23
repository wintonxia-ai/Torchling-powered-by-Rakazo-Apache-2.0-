import { ORPCError } from "@orpc/server";
import type {
  Actor,
  AgentImportPlan,
  BotTemplate,
  BotTemplateListing,
  ConnectionCatalogItem,
  CreateRoutineInput as CreateRoutineInputType,
  MessageBlock,
} from "@rakazo/contracts";
import {
  BOT_TEMPLATE_CHANGED,
  BOT_TEMPLATE_IMPORT_KEY_PREFIX,
  BotTemplateOriginSchema,
  CreateRoutineInput,
} from "@rakazo/contracts";
import {
  appConnectCard,
  BOT_TEMPLATES,
  botTemplateApps,
  botTemplateOrigin,
  buildSkillMd,
  findBotTemplate,
  presetRoleName,
  renameRoutineSkillMentions,
  renameSkillMd,
} from "@rakazo/core";
import { appointOnCreate, availableInSpace, companyWorkspaceOrg, Prisma } from "@rakazo/db";
import type { AgentImportServices, Built } from "./agent-import.js";
import { requestDigest, savedTimeZone, writeImportedBot } from "./agent-import.js";
import { permitsPrivateAppointment } from "./private-role-scope.js";

/** One bot per template: creating it again returns the bot it made, until that bot is archived or deleted. */
function importKey(templateId: string): string {
  return `${BOT_TEMPLATE_IMPORT_KEY_PREFIX}${templateId}`;
}

/** @deprecated Legacy listings remain readable for imports and retries. */
export async function listBotTemplates(
  services: Pick<AgentImportServices, "prisma">,
  actor: Actor,
): Promise<BotTemplateListing[]> {
  const made = await services.prisma.agentImport.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      importKey: { in: BOT_TEMPLATES.map((template) => importKey(template.id)) },
      source: "template",
      bot: { archivedAt: null },
    },
    select: { importKey: true, botId: true, createdAt: true, created: true },
  });
  const bots = new Map(made.map((row) => [row.importKey, row]));
  const modern = companyWorkspaceOrg() && process.env.TORCHLING_PUBLIC_LIBRARY_READ !== "0";
  return BOT_TEMPLATES.filter(
    (t) => !modern || t.id === "BOT-001" || bots.has(importKey(t.id)),
  ).map((template) => {
    const row = bots.get(importKey(template.id));
    const record = row?.created;
    const saved =
      record && typeof record === "object" && !Array.isArray(record)
        ? BotTemplateOriginSchema.safeParse(record.templateOrigin)
        : undefined;
    return {
      ...template,
      botId: row?.botId ?? null,
      ...(row && saved?.success
        ? {
            createdFrom: {
              ...saved.data,
              name: presetRoleName(saved.data.templateId, saved.data.name),
              role: {
                ...saved.data.role,
                name: presetRoleName(saved.data.role.id, saved.data.role.name),
              },
              createdAt: row.createdAt.toISOString(),
            },
          }
        : {}),
    };
  });
}

/** The same plan an agent import writes: instructions, skills, and routines that start paused. */
export function templatePlan(template: BotTemplate, timezone: string): Built {
  const routineInputs = new Map<string, CreateRoutineInputType>();
  const routines = template.routines.map((routine, index) => {
    const id = `routine-${index}`;
    routineInputs.set(
      id,
      CreateRoutineInput.parse({
        // Replaced by the new bot's id when the routine is written.
        botId: "pending",
        name: routine.name,
        prompt: routine.prompt,
        crons: routine.crons,
        timezone,
        active: false,
      }),
    );
    return {
      id,
      title: routine.name,
      content: `${routine.crons.join(", ")} (${timezone})\n\n${routine.prompt}`,
      warnings: [],
      status: { kind: "needs_setup" as const, needs: [{ kind: "turn_on" as const }] },
    };
  });
  const plan: AgentImportPlan = {
    source: "template",
    suggestedName: template.name,
    suggestedDescription: template.description,
    instructions: [
      {
        id: "instructions",
        title: template.name,
        content: template.instructions,
        role: "working",
        stock: false,
        mentions: [],
      },
    ],
    memory: [],
    skills: template.skills.map((skill) => ({
      id: skill.name,
      title: skill.name,
      name: skill.name,
      description: skill.description,
      content: buildSkillMd(skill),
      warnings: [],
      status: { kind: "ready" },
    })),
    model: null,
    mcpServers: [],
    routines,
    apiKeys: [],
    leftovers: [],
    skipped: [],
  };
  return {
    plan,
    settings: null,
    routineInputs,
    mcpConfigs: new Map(),
    connectedKeyIds: new Set(),
  };
}

/** Cards for the template's apps that aren't connected yet; apps this server lacks are skipped. */
export function templateAppCards(
  template: BotTemplate,
  catalog: ConnectionCatalogItem[],
): MessageBlock[] {
  return botTemplateApps(template, catalog)
    .filter((entry) => !entry.connected)
    .map(appConnectCard);
}

/**
 * Creates the template's bot like an agent import: one transaction, paused routines, a setup
 * checklist, and cards for missing apps. Nothing is connected or run for the user.
 */
/** @deprecated Use the public library for new members. */
export async function createBotFromTemplate<PreparedKey>(
  services: AgentImportServices<PreparedKey>,
  appCatalog: () => Promise<ConnectionCatalogItem[]>,
  actor: Actor,
  input: { templateId: string; version: number; name?: string },
  signal?: AbortSignal,
  sessionId?: string,
) {
  const template = findBotTemplate(input.templateId);
  if (!template) throw new ORPCError("NOT_FOUND", { message: "No template has that id." });
  // Skills the plan reuses instead of adding, checked again when the bot is written.
  let reusedRows: { id: string; name: string; content: string }[] = [];
  const request: Parameters<typeof writeImportedBot>[2] = {
    importKey: importKey(template.id),
    // The same for every version, so an existing bot is returned whatever changed since.
    digest: requestDigest({ templateId: template.id }),
    name: input.name ?? template.name,
    description: template.description,
    templateOrigin: botTemplateOrigin(template),
    selection: {
      instructions: ["instructions"],
      memory: [],
      skills: template.skills.map((skill) => skill.name),
      model: false,
      mcpServers: [],
      routines: template.routines.map((_, index) => `routine-${index}`),
      apiKeys: [],
      leftovers: [],
    },
    build: async () => {
      if (
        process.env.TORCHLING_PUBLIC_LIBRARY_READ !== "0" &&
        companyWorkspaceOrg() &&
        template.id !== "BOT-001"
      )
        throw new ORPCError("CONFLICT", { message: "请从工作方式目录创建新成员。" });
      if (template.version !== input.version) {
        throw new ORPCError("PRECONDITION_FAILED", {
          message: "This template changed. Look at it again before creating the bot.",
          data: { reason: BOT_TEMPLATE_CHANGED },
        });
      }
      request.cards = templateAppCards(template, template.apps.length ? await appCatalog() : []);
      const built = templatePlan(
        template,
        template.routines.length ? await savedTimeZone(services.prisma, actor) : "UTC",
      );
      if (!template.skills.length) return built;
      // A skill an earlier copy of this bot added, still unchanged (perhaps renamed on a clash),
      // is reused rather than added again; the routines' mentions are pointed at it.
      const kept = await services.prisma.agentSkill.findMany({
        where: {
          AND: [
            availableInSpace(actor),
            {
              OR: template.skills.map((skill) => ({
                name: { startsWith: skill.name, mode: "insensitive" as const },
              })),
            },
          ],
        },
        select: { id: true, name: true, content: true },
        orderBy: { createdAt: "asc" },
      });
      const reused = new Map<string, string>();
      reusedRows = [];
      for (const skill of template.skills) {
        const copy = new RegExp(`^${escapeRegExp(skill.name)}(?:-\\d+)?$`, "i");
        const row = kept.find(
          (item) =>
            copy.test(item.name) && item.content === renameSkillMd(buildSkillMd(skill), item.name),
        );
        if (row) {
          reused.set(skill.name, row.name);
          reusedRows.push(row);
        }
      }
      built.plan.skills = built.plan.skills.filter((skill) => !reused.has(skill.id));
      request.selection.skills = built.plan.skills.map((skill) => skill.id);
      for (const [id, routine] of built.routineInputs) {
        built.routineInputs.set(id, {
          ...routine,
          prompt: renameRoutineSkillMentions(routine.prompt, reused),
        });
      }
      return built;
    },
    afterTemplateCreate: async (tx, botId) => {
      const org = companyWorkspaceOrg();
      // Personal assistants retain their system appointment. Ordinary imports are not appointments.
      if (process.env.TORCHLING_PUBLIC_LIBRARY_READ !== "0" && template.id !== "BOT-001") return;
      const role = template.profile?.role.id;
      if (!org || !role || !permitsPrivateAppointment(role)) return;
      // Seed a real private appointment in the creation transaction. Shared seats use public governance.
      if (!sessionId) throw new ORPCError("UNAUTHORIZED");
      await appointOnCreate(
        tx,
        { bot: botId, role, org, uid: actor.userId, space: actor.spaceId },
        { kind: "import", session: sessionId },
      );
    },
    // Release the active key in the same transaction, keeping the archived Bot's original provenance.
    beforeWrite: async (tx) => {
      // A reused skill stays as planned until the bot is written: deleting or editing it waits.
      if (reusedRows.length) {
        const locked = await tx.$queryRaw<{ id: string; name: string; content: string }[]>`
          SELECT id, name, content FROM agent_skills
          WHERE id IN (${Prisma.join(reusedRows.map((row) => row.id))}) FOR SHARE`;
        const unchanged = reusedRows.every((row) =>
          locked.some(
            (item) => item.id === row.id && item.name === row.name && item.content === row.content,
          ),
        );
        if (!unchanged) {
          throw new ORPCError("CONFLICT", {
            message: "A skill this bot uses just changed. Try again.",
            data: { reason: "skill_changed" },
          });
        }
      }
      await tx.agentImport.updateMany({
        data: { importKey: null },
        where: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          importKey: importKey(template.id),
          bot: { archivedAt: { not: null } },
        },
      });
    },
  };
  return writeImportedBot(services, actor, request, signal);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
