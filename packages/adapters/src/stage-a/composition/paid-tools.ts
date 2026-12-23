import { isDeepStrictEqual } from "node:util";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { enterpriseFundsAvailable, managedDesktop } from "@rakazo/db";
import { enterpriseComputerChoice } from "../../models/model-roles.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { isRunTainted } from "../../runs/assembly/run-context.js";
import { computerModeToolDefinition } from "../../tools/builtin.tool-definition.js";
import { computerTools } from "../../tools/builtin-computer.tool-definition.js";

const media = new Set(["generate_image", "generate_video"]);
const screen = new Set(["computer_observe", "computer_act"]);
type Tool = AgentRunRequest["tools"][number];

// Only the authenticated run assembler has this context. Connector tools, RPC
// inputs and a saved checkpoint cannot opt themselves into an enterprise seat.
export function paidTurn(ctx: RunContext, request: AgentRunRequest) {
  const { run, bot, thread } = ctx;
  if (
    !run ||
    !thread ||
    !bot ||
    run.trigger !== "user" ||
    run.delegatedFromRunId ||
    !ctx.source.ownerStartedRun ||
    thread.groupId ||
    thread.externalConversationId ||
    thread.helperBotId ||
    bot.userId !== run.userId ||
    thread.userId !== run.userId ||
    thread.botId !== run.botId ||
    thread.id !== run.threadId ||
    thread.spaceId !== run.spaceId
  )
    return;
  return async (scope: Scope, pool: Pool) => {
    if (
      scope.channel !== "native" ||
      scope.userId !== run.userId ||
      scope.botId !== run.botId ||
      scope.spaceId !== run.spaceId ||
      scope.threadId !== run.threadId
    )
      return;
    const prisma = ctx.deps.prisma;
    const available = request.tools.filter(
      (t) =>
        (media.has(t.name) || screen.has(t.name)) &&
        computerTools.some(
          (def) => def.name === t.name && isDeepStrictEqual(t.inputSchema, def.inputSchema),
        ),
    );
    const model = request.computerModel;
    const desktop = async () => {
      if (
        model?.billing !== "organization" ||
        !model.acceptsImages ||
        !model.connectionId?.startsWith("organization:computer:") ||
        !(await managedDesktop(prisma, run, run.botId))?.enabled
      )
        return false;
      const choice = await enterpriseComputerChoice(prisma, run);
      return (
        choice?.role === "computer" &&
        choice.supportsImages &&
        choice.provider === model.provider &&
        choice.modelId === model.id &&
        choice.credentialId === model.connectionId
      );
    };
    const computer = (await desktop()) ? model : undefined;
    const offered = available.filter((t) =>
      media.has(t.name)
        ? Boolean(
            t.name === "generate_image" ? ctx.providers.media.image : ctx.providers.media.video,
          )
        : !!computer,
    );
    if (!offered.length && !computer) return;
    const spent = () => ctx.state.tainted === true;
    const current = async () => {
      if ((await isRunTainted(ctx)) || !(await enterpriseFundsAvailable(scope.orgId, pool)))
        return false;
      const [home] = await prisma.$queryRaw<
        { ok: boolean }[]
      >`SELECT TRUE AS ok FROM torchling_governance.personal_workspaces h
     JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
     WHERE h.org=${scope.orgId} AND h.space=${scope.spaceId} AND h.uid=${scope.userId} AND b.id=${scope.botId}
     AND b."archivedAt" IS NULL AND b."spawnKey" IS NULL AND b."parentBotId" IS NULL
     AND NOT EXISTS(SELECT FROM public.space_members p WHERE p."spaceId"=h.space AND p."userId"<>h.uid)`;
      return home?.ok === true && (!computer || (await desktop()));
    };
    if (!(await current())) return;
    const main = offered.filter((t) => media.has(t.name));
    const gui = offered.filter((t) => screen.has(t.name));
    const enter = computerModeToolDefinition(true);
    const leave = computerModeToolDefinition(false);
    let viewing = false;
    return {
      main,
      gui,
      enter,
      leave,
      computer,
      desktopRunning: computer !== undefined && ctx.computer.stored.state === "running",
      current,
      spent,
      withdrawn: (name: string) =>
        spent() && (media.has(name) || screen.has(name) || name === enter.name),
      accepts: (tool: Tool) => main.includes(tool) || (tool === enter && !!computer),
      permits: (name: string) =>
        main.some((t) => t.name === name) || (viewing && gui.some((t) => t.name === name)),
      target: () => (viewing ? computer : undefined),
      async switchModel(provider: string, id: string, active?: boolean) {
        const next = active ? computer : request.model;
        if (
          !computer ||
          !next ||
          active === undefined ||
          active === viewing ||
          provider !== next.provider ||
          id !== next.id ||
          (active && !(await current()))
        )
          throw Error("托管电脑授权已变化");
        viewing = active;
      },
    };
  };
}
export type PaidTurn = NonNullable<ReturnType<typeof paidTurn>>;
export type PaidTools = NonNullable<Awaited<ReturnType<PaidTurn>>>;
