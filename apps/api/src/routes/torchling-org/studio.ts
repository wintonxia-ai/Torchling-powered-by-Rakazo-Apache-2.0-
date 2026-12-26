import type { phaseOneRuntime } from "@rakazo/adapters/stage-a";
import { getLogger } from "@rakazo/logging";

type BindReview = ReturnType<typeof phaseOneRuntime>;

import { resolveBotAvatarSet } from "@rakazo/contracts";
import type { AiTeamLifecycle, Pool, Prisma, PrismaClient } from "@rakazo/db";
import {
  appointOnCreate,
  createAiMemberBot,
  enqueueBotTorchLinkLifecycle,
  ensureTeamComputers,
  personalEvolutionState,
  projectBot,
  runAsTenant,
} from "@rakazo/db";
import { Hono } from "hono";
import { z } from "zod";
import { proposeTeamMember } from "../organization/ai-team-members.js";
import { activateBlueprintInEvolutionTx } from "../stage-a/evolution/blueprint-activate.js";
import type { Session, SessionFor } from "../torchling-customer/http.js";
import { body, internal, reject, respond } from "../torchling-customer/http.js";
import { ensureOrganizationGroup } from "../torchling-groups/index.js";
import { botSeed, design, family, platformCatalog, validDesign } from "./catalog.js";
import { compatible, guardLegacy, libraryCommand } from "./public-library/apply.js";
import { v2 } from "./public-library/schema.js";
import { submitBlueprint } from "./public-library/workflow.js";
import { templateAvailable, templateRef } from "./template-source.js";

const key = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((s) => !s.includes("\0"));
const revision = z.int().nonnegative().max(2147483646);
const team = z.strictObject({
  id: z.uuid(),
  revision: revision.positive(),
  memberRevision: revision.positive(),
});
const legacyCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("catalog") }),
  z.strictObject({
    action: z.literal("history"),
    id: z.uuid(),
    family,
    revision: revision.positive().optional(),
  }),
  z.strictObject({ action: z.literal("roster") }),
  z.strictObject({
    action: z.literal("archiveService"),
    bot: key,
    retirement: z.uuid(),
    confirm: z.literal(true),
  }),
  z.strictObject({ action: z.literal("specIndex") }),
  z.strictObject({ action: z.literal("detail"), bot: key }),
  z.strictObject({
    action: z.literal("derive"),
    family,
    source: key,
    version: revision.positive(),
  }),
  z.strictObject({ action: z.literal("save"), family, id: z.uuid().optional(), revision, design }),
  z.strictObject({
    action: z.literal("archive"),
    family,
    id: z.uuid(),
    revision: revision.positive(),
    archived: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("create"),
    requestId: z.uuid(),
    template: botSeed.nullable(),
    appointTemplateRole: z.literal(true).optional(),
    templateRef: templateRef.optional(),
    name: key.pipe(
      z
        .string()
        .max(80)
        .refine((s) => !/[\r\n]/.test(s)),
    ),
    instructions: z
      .string()
      .trim()
      .min(0)
      .max(20000)
      .refine((s) => !s.includes("\0")),
    team: team.optional(),
  }),
]);
export const command = z.union([legacyCommand, v2]);
type Tx = Prisma.TransactionClient;
type Row = { value: unknown };
export function unarchivedPrivateTeams(
  tx: Tx,
  org: string,
  session: { actor: { userId: string } },
) {
  return tx.$queryRaw<
    (AiTeamLifecycle & { id: string; is_default: boolean })[]
  >`SELECT id,is_default,paused_at AS "pausedAt" FROM torchling_governance.ai_organizations WHERE org=${org} AND owner_id=${session.actor.userId} AND archived_at IS NULL AND service_scope = 'internal'`;
}

export async function studio(tx: Tx, org: string, session: Session, op: z.infer<typeof command>) {
  async function invoke(input: object) {
    const [row] = await tx.$queryRaw<
      Row[]
    >`SELECT torchling_governance.org_studio(${org},${session.sessionId},${JSON.stringify(input)}::jsonb) AS value`;
    const result = row?.value;
    if (!result || typeof result !== "object" || Array.isArray(result)) reject("CLOSED");
    if ("code" in result) reject(result.code === "CONFLICT" ? "CONFLICT" : "FORBIDDEN");
    return result;
  }
  const context = { tx, org, session, invoke };
  async function attachLooks<T extends { id: string }>(rows: T[]) {
    if (!rows.length) return rows;
    const looks = await tx.bot.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      select: { id: true, color: true, avatarSet: true, voiceId: true, autoSpeak: true },
    });
    const byId = new Map(looks.map((row) => [row.id, row]));
    return rows.map((row) => {
      const look = byId.get(row.id);
      return look
        ? {
            ...row,
            color: look.color,
            avatarSet: resolveBotAvatarSet(look.avatarSet),
            voiceId: look.voiceId ?? null,
            autoSpeak: look.autoSpeak ?? false,
          }
        : row;
    });
  }
  switch (op.action) {
    case "catalogV2":
    case "previewV2":
    case "deriveV2":
    case "saveV2":
    case "applyV2":
      // A new personal appointment can only use a preview-bound, versioned V2
      // position. Legacy create flags still cannot enter the modern write path.
      if (
        op.action !== "catalogV2" &&
        op.target.type === "bot" &&
        op.target.position &&
        (op.target.team ||
          op.ref.family !== "bot-templates" ||
          (op.action !== "previewV2" && op.action !== "applyV2"))
      )
        reject("INVALID_REQUEST");
      return libraryCommand(context, op);
    case "roster":
    case "archiveService": {
      const listing = op.action === "roster" ? await invoke(op) : null;
      const target = op.action === "archiveService" ? op.bot : null;
      const retirement = op.action === "archiveService" ? op.retirement : null;
      const [row] = await tx.$queryRaw<
        Row[]
      >`SELECT torchling_governance.org_retired_services(${org},${session.sessionId},${target}::text,${retirement}::uuid) AS value`;
      if (listing) {
        const data = z
          .object({
            teams: z.array(z.looseObject({ id: z.uuid() })).default([]),
            bots: z.array(
              z.looseObject({
                id: key,
                kind: z.enum(["private", "team", "project", "public"]),
                roles: z.array(key),
                pending: z.boolean().optional(),
                linked: z.boolean().optional(),
                main: z.boolean().optional(),
              }),
            ),
          })
          .safeParse(listing);
        if (!data.success) reject("CLOSED");
        const teams = await unarchivedPrivateTeams(tx, org, session);
        const byId = new Map(teams.map((t) => [t.id, t]));
        const ids = data.data.bots
          .filter(
            (b) =>
              b.kind === "team" &&
              !b.roles.length &&
              !b.linked &&
              !b.pending &&
              typeof b.team === "string" &&
              byId.get(b.team)?.is_default,
          )
          .map((b) => b.id);
        const evolution = new Map<string, { id: string; space: string }>();
        if (ids.length) {
          const origins = await tx.agentImport.findMany({
            where: { userId: session.actor.userId, botId: { in: ids }, source: "template" },
            select: { botId: true, spaceId: true, created: true },
            orderBy: { createdAt: "asc" },
          });
          for (const row of origins) {
            const origin = z
              .object({
                templateOrigin: z.object({ templateId: key, role: z.object({ id: key }) }),
              })
              .safeParse(row.created).data?.templateOrigin;
            if (!row.botId || !origin || evolution.has(row.botId)) continue;
            if (
              (origin.templateId === "BOT-E01" && origin.role.id === "ROLE-011") ||
              (origin.templateId === "BOT-E02" && origin.role.id === "ROLE-012")
            )
              evolution.set(row.botId, { id: origin.role.id, space: row.spaceId });
          }
        }
        return {
          ...listing,
          evolutionInitState: await personalEvolutionState(tx, org, session.actor.userId),
          teams: data.data.teams
            .filter((t) => byId.has(t.id))
            .map((t) => ({
              ...t,
              isDefault: byId.get(t.id)?.is_default,
              pausedAt: byId.get(t.id)?.pausedAt?.toISOString() ?? null,
            })),
          bots: await attachLooks(
            data.data.bots.map((b) => {
              const visible = projectBot(b);
              if (!visible.roles.length && !visible.archived && !b.pending && !b.linked) {
                if (b.kind === "private" && b.main) visible.roles.push("ROLE-001");
                if (
                  b.kind === "team" &&
                  typeof b.team === "string" &&
                  byId.get(b.team)?.is_default
                ) {
                  const role = evolution.get(b.id);
                  if (role && b.space === role.space) visible.roles.push(role.id);
                }
              }
              return { ...b, ...visible };
            }),
          ),
          retired: row?.value,
        };
      }
      if (row?.value === "CONFLICT") reject("CONFLICT");
      if (row?.value !== true) reject("FORBIDDEN");
      if (target)
        await enqueueBotTorchLinkLifecycle(tx, {
          ...session.actor,
          orgId: org,
          botId: target,
          action: "archive",
        });
      return { archived: true };
    }
    case "catalog":
      return compatible(context, false);
    case "derive": {
      const item = platformCatalog.find(
        (t) => t.family === op.family && t.id === op.source && t.revision === op.version,
      );
      if (!item) reject("CONFLICT");
      return invoke({
        action: "derive",
        family: item.family,
        revision: 0,
        origin: { id: item.id, version: item.revision, name: item.design.name },
        design: item.design,
      });
    }
    case "save":
      if (op.id) await guardLegacy(context, op.id);
      if (!validDesign(op.family, op.design) || Boolean(op.id) !== op.revision > 0)
        reject("INVALID_REQUEST");
      return invoke(op);
    case "create": {
      const modern = process.env.TORCHLING_PUBLIC_LIBRARY_READ !== "0";
      if (op.appointTemplateRole && (!op.template || op.team)) reject("INVALID_REQUEST");
      if (op.template && !op.templateRef) reject("CONFLICT");
      if (!op.template && op.templateRef) reject("INVALID_REQUEST");
      if (!(await templateAvailable(tx, op.templateRef, "bot-templates", op.template ?? undefined)))
        reject("CONFLICT");
      const { actor } = session;
      const { requestId, action, ...spec } = op;
      const request = { requestId, spec };
      const claim = z
        .object({
          bot: key.optional(),
          team: z.uuid().nullable(),
          replayed: z.boolean().optional(),
        })
        .parse(await invoke({ ...request, action: "reserve" }));
      if (claim.team !== (op.team?.id ?? null)) reject("FORBIDDEN");
      // A matching historical receipt can be read, but never initialized a second time.
      if (claim.bot) return claim;
      if (modern) {
        if (op.templateRef?.kind === "platform") reject("CONFLICT");
        if (op.appointTemplateRole) reject("INVALID_REQUEST");
      }
      if (op.templateRef?.kind === "enterprise") await guardLegacy(context, op.templateRef.id);
      if (!op.template && op.team) reject("INVALID_REQUEST");
      const base = { spaceId: actor.spaceId, userId: actor.userId };
      const instance = op.template
        ? await createAiMemberBot(tx, actor.spaceId, actor.userId, {
            template: op.template,
            name: op.name,
          })
        : {
            bot: (
              await tx.bot.create({
                data: {
                  ...base,
                  name: op.name,
                  instructions: op.instructions,
                  color: "#0e7490",
                  fleetManagement: false,
                  crossSpaceCommunication: false,
                  dailyCheckIns: false,
                  threads: { create: { ...base, isHome: true } },
                },
                select: { id: true },
              })
            ).id,
          };
      if (op.template)
        await tx.bot.update({
          where: { id: instance.bot },
          data: { instructions: op.instructions },
        });
      if (
        !modern &&
        op.appointTemplateRole &&
        !claim.team &&
        "role" in instance &&
        typeof instance.role === "string"
      ) {
        await appointOnCreate(
          tx,
          { org, space: actor.spaceId, uid: actor.userId, bot: instance.bot, role: instance.role },
          { kind: "studio", session: session.sessionId },
        );
      }
      if (!claim.team)
        await ensureTeamComputers(tx, org, actor.userId, actor.spaceId, "private", instance.bot);
      const result = await invoke({ ...request, action: "record", bot: instance.bot });
      await enqueueBotTorchLinkLifecycle(tx, {
        ...actor,
        orgId: org,
        botId: instance.bot,
        action: "create",
      });
      if (op.team) {
        const proposal = await proposeTeamMember(tx, session, {
          ...op.team,
          action: "proposeMember",
          change: { op: "attach", bot: instance.bot },
        });
        return { ...result, proposal };
      }
      return result;
    }
    default: {
      const result = await invoke(op);
      if (
        op.action === "detail" &&
        result &&
        typeof result === "object" &&
        "id" in result &&
        typeof result.id === "string"
      ) {
        const [enriched] = await attachLooks([result as { id: string }]);
        return enriched ?? result;
      }
      return result;
    }
  }
}
export async function executeStudio(
  db: PrismaClient,
  org: string,
  session: Session,
  input: z.infer<typeof command>,
  evolutionDb?: PrismaClient,
  bindReview?: BindReview,
  groupPool?: Pool,
) {
  const result = await db.$transaction((tx) => studio(tx, org, session, input), { timeout: 30000 });
  if (
    input.action !== "applyV2" ||
    !(input.target.type === "team" || (input.target.type === "configure" && input.target.enabled))
  )
    return result;
  const { id, space } =
    input.target.type === "team"
      ? z.object({ id: z.uuid(), space: key }).parse(result)
      : { id: input.target.team, space: session.actor.spaceId };
  if (input.target.type === "team" && groupPool) {
    try {
      await ensureOrganizationGroup(
        groupPool,
        db,
        { org, spaceId: space, userId: session.actor.userId },
        id,
      );
    } catch (error) {
      getLogger().warn("ai_organization.default_group_failed", {
        teamId: id,
        reason: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  const pending = {
    ...result,
    id,
    space,
    stage: "created",
    activationPending: true,
    activationError: "岗位与流程激活未完成，请在组织页点击一键重试激活。",
  };
  if (!evolutionDb) return pending;
  const actor = { ...session.actor, spaceId: space };
  try {
    return await runAsTenant(actor, async () => {
      const plan = await db.$transaction(
        async (tx) =>
          submitBlueprint(
            { tx, org, session: { ...session, actor }, invoke: async () => reject("FORBIDDEN") },
            id,
            input.requestId,
            input.ref,
          ),
        { timeout: 30000 },
      );
      // The initial HTTP request came from home. Rebind intent review to the verified
      // team and original session, without creating another database pool.
      const activate = () =>
        plan.active
          ? Promise.resolve(plan.workflowVersion)
          : activateBlueprintInEvolutionTx(evolutionDb, plan);
      const workflowVersion = bindReview
        ? await bindReview(activate, async () => ({ sessionId: session.sessionId, actor }))
        : await activate();
      return {
        ...plan.result,
        stage: "active",
        activatedPositions: 4,
        workflowVersion,
        workflowEnabled: true,
      };
    });
  } catch (error) {
    getLogger().warn("blueprint.activation_pending", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return pending;
  }
}
export function studioRoutes(
  origin: string,
  sessionFor: SessionFor,
  db: PrismaClient,
  org: string,
  evolutionDb?: PrismaClient,
  bindReview?: BindReview,
  groupPool?: Pool,
) {
  const router = new Hono();
  router.post("/api/v1/torchling/org/studio", (c) =>
    respond(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) => {
        const input = await body(c.req.raw, command, 220000);
        return executeStudio(db, org, session, input, evolutionDb, bindReview, groupPool);
      }),
    ),
  );
  return router;
}
