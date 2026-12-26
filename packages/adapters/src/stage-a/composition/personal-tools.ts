import { isDeepStrictEqual } from "node:util";
import type { ConnectorTool } from "@rakazo/adapter-kit";
import type { ExecutionContext, Scope, StepRequest } from "@rakazo/contracts/stage-a";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { Scope as TurnScope } from "../../models/torchling-router/turn-routing.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { isRunTainted } from "../../runs/assembly/run-context.js";
import { withTaskFollowUp } from "../../runs/assembly/run-instructions.prompt.js";
import { isPersonalVaultScope } from "../../secrets/vault/vault-access.js";
import { privateWriteDisk } from "../../storage/run-storage.js";
import { readOnlyStorageNames, spaceTools } from "../../storage/storage.tool-definition.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { searchHistoryThisChat } from "../../tools/builtin-memory.tool-definition.js";
import { scheduleCreateWithTeammates } from "../../tools/builtin-work.tool-definition.js";
import {
  nativeReads,
  nativeTools,
  nativeWrites,
} from "../../tools/native-work/native-work.tool-definition.js";
import { MANAGED_DESKTOP_ACTION_TOOLS, MANAGED_DESKTOP_READ_ONLY_TOOLS } from "./paid-tools.js";

// Only these reads can cross the one-level background delegation boundary.
const helperReads = new Set([
  "web_search",
  "web_fetch",
  "schedule_list",
  "scratchpad_list",
  "recall_memory",
  "reflect_memory",
  "search_history",
  "read_history",
]);
export const personalReads: ReadonlySet<string> = new Set([
  ...helperReads,
  ...nativeReads,
  "ask_user",
  "message_user",
  "render_plot",
  "run_subagent",
  // Names only. Never add this to helperReads: a background helper must not enumerate credentials.
  "list_secrets",
]);
export const personalWrites: ReadonlySet<string> = new Set([
  ...nativeWrites,
  "schedule_create",
  "schedule_update",
  "schedule_cancel",
  "remember",
  "save_memory",
  "forget_memory",
  "update_preferences",
  "scratchpad_add",
  "scratchpad_update",
  "scratchpad_complete",
  "scratchpad_remove",
  "space_write",
  "request_secret",
  "forget_secret",
]);
export const localComputerTools: ReadonlySet<string> = new Set([
  "user_computer_list",
  "user_computer_shell",
  "user_computer_observe",
  "user_computer_act",
]);
// Cloud, creation, media and external operations stay on their dedicated gates.
export function isPersonalTool(name: string) {
  if (name.startsWith("scratchpad_") && companyWorkspaceOrg()) return false;
  return personalReads.has(name) || personalWrites.has(name) || localComputerTools.has(name);
}
export function needsTaintConfirmation(name: string) {
  return (
    personalWrites.has(name) ||
    localComputerTools.has(name) ||
    MANAGED_DESKTOP_ACTION_TOOLS.has(name)
  );
}
export function isStageRead(name: string) {
  return (
    (isPersonalTool(name) && personalReads.has(name)) ||
    readOnlyStorageNames.has(name) ||
    MANAGED_DESKTOP_READ_ONLY_TOOLS.has(name) ||
    ["read", "policy_read", "skill_read"].includes(name)
  );
}
export function isHelperRead(name: string) {
  return isPersonalTool(name) && helperReads.has(name);
}
export function isOutsideRead(name: string) {
  return [
    "torchling_mail_list",
    "web_search",
    "web_fetch",
    "space_read",
    "attachment_read",
  ].includes(name);
}

type Definition = Pick<ConnectorTool, "name" | "inputSchema" | "description"> & { route?: unknown };
function canonical(def: Definition) {
  if (def.route || !isPersonalTool(def.name)) return false;
  const matches = (tool: ConnectorTool) =>
    def.name === tool.name &&
    def.description === tool.description &&
    isDeepStrictEqual(def.inputSchema, tool.inputSchema);
  return (
    nativeTools.some(
      (tool) =>
        matches(tool) || (tool.name === "torchling_task_create" && matches(withTaskFollowUp(tool))),
    ) ||
    builtinAgentTools.some(matches) ||
    spaceTools.some(matches) ||
    matches(searchHistoryThisChat) ||
    matches(scheduleCreateWithTeammates)
  );
}

export function mountedPersonalTool(ctx: ExecutionContext, step: StepRequest, name: string) {
  return (
    ctx.scope.channel === "native" &&
    ctx.purpose === "chat" &&
    isPersonalTool(name) &&
    step.tools.some((t) => t.name === name && canonical(t))
  );
}

export function personalScope(scope: TurnScope, s: Scope) {
  return (
    s.channel === "native" &&
    !scope.order &&
    !scope.skillCase &&
    !("ownPromptOnly" in scope && scope.ownPromptOnly) &&
    !scope.publicConversation &&
    !scope.dmHolder &&
    !scope.dmTurnId &&
    !scope.discussion &&
    !scope.supervision &&
    !scope.peerMessage &&
    (scope.trigger === "user" ||
      scope.trigger === "follow_up" ||
      scope.trigger === BACKGROUND_HELPER_TRIGGER)
  );
}

export function explicitLocalIntent(prompt: string) {
  const affirmative = prompt.replace(
    /(?:不要|别|勿|无需|不用|不需要|禁止|严禁|不必|\b(?:do not|don't|never|without)\b)[^，,。；;！？!?\n]*/giu,
    " ",
  );
  return /(?:本机|本地(?:电脑|计算机|命令|终端|浏览器|桌面)|我的电脑|这台电脑|谷歌浏览器|chrome\b|\b(?:my|local) (?:computer|pc|desktop|shell|terminal|machine)\b|user_computer_)/iu.test(
    affirmative,
  );
}

export function markMailRead(ctx: RunContext) {
  ctx.state.tainted = true;
  ctx.state.taintedBeyondOwnComputer = true;
  ctx.state.markedOutsideContent = true;
  ctx.state.taintSource = "external_mail";
}

// Constructed by the authenticated worker only. Neither prompt markers nor model
// arguments establish main-bot ownership, pairing, a tool offer or a disk grant.
export function personalTurn(ctx: RunContext, paired: boolean, files: boolean) {
  const { run, bot, thread, source, tools } = ctx;
  if (!run || !bot || !thread || !source) return;
  const helper = run.trigger === BACKGROUND_HELPER_TRIGGER;
  if (
    !source.ownerStartedRun ||
    source.ownerComputerRoutine ||
    source.messagingChannelRun ||
    thread.groupId ||
    thread.externalConversationId ||
    bot.userId !== run.userId ||
    bot.id !== run.botId ||
    bot.spaceId !== run.spaceId ||
    bot.parentBotId !== null ||
    bot.spawnKey !== null ||
    thread.userId !== run.userId ||
    thread.id !== run.threadId ||
    thread.spaceId !== run.spaceId ||
    (helper
      ? !run.delegatedFromRunId || thread.helperBotId !== run.botId || thread.botId !== null
      : !!run.delegatedFromRunId ||
        !!thread.helperBotId ||
        thread.botId !== run.botId ||
        (run.trigger !== "user" && run.trigger !== "follow_up"))
  )
    return;

  const local =
    !helper &&
    paired &&
    source.userComputerOwner === run.userId &&
    !!ctx.deps.userDevices &&
    explicitLocalIntent(ctx.task.prompt);
  const offered = tools.offered.filter(
    (t) =>
      canonical(t) &&
      !tools.disabled.has(t.name) &&
      !bot.disabledBuiltinTools.includes(t.name) &&
      !tools.connector.has(t.name) &&
      (!helper || isHelperRead(t.name)) &&
      (!localComputerTools.has(t.name) || local),
  );

  const authorize = (s: Scope, runId: string, trigger: string | undefined) => {
    if (
      s.orgId !== companyWorkspaceOrg() ||
      run.id !== runId ||
      runId !== ctx.runId ||
      run.trigger !== trigger ||
      s.channel !== "native" ||
      s.botId !== run.botId ||
      s.userId !== run.userId ||
      s.spaceId !== run.spaceId ||
      s.threadId !== run.threadId
    )
      return;
    const { prisma } = ctx.deps;
    const helperThread = helper
      ? async (scope: Scope, id: string) =>
          id === runId &&
          isDeepStrictEqual(s, scope) &&
          !!(await prisma.run.findFirst({
            where: {
              id,
              trigger: BACKGROUND_HELPER_TRIGGER,
              delegatedFromRunId: run.delegatedFromRunId,
              userId: s.userId,
              spaceId: s.spaceId,
              botId: s.botId,
              threadId: s.threadId,
              thread: {
                userId: s.userId,
                spaceId: s.spaceId,
                helperBotId: s.botId,
                botId: null,
                groupId: null,
                externalConversationId: null,
              },
            },
            select: { id: true },
          }))
      : undefined;
    return {
      helperThread,
      async bind(main: boolean): Promise<PersonalTools | undefined> {
        if (!main || !offered.length || !(await isPersonalVaultScope(prisma, s))) return;
        const disk = offered.some((t) => t.name === "space_write")
          ? await bestEffort("verify private disk grant", privateWriteDisk(prisma, s.orgId, run))
          : undefined;
        const accepts = (def: Definition) =>
          canonical(def) &&
          (def.name !== "space_write" || !!disk) &&
          offered.some(
            (t) => t.name === def.name && isDeepStrictEqual(t.inputSchema, def.inputSchema),
          );
        return {
          accepts,
          async current(name: string, args: unknown, client: Prisma.TransactionClient = prisma) {
            if (!offered.some((t) => t.name === name && accepts(t))) return false;
            if (
              name === "space_write" &&
              (!disk ||
                !args ||
                typeof args !== "object" ||
                !("space" in args) ||
                args.space !== disk ||
                (await privateWriteDisk(client, s.orgId, run)) !== disk)
            )
              return false;
            const live = await client.bot.findFirst({
              where: {
                id: s.botId,
                userId: s.userId,
                spaceId: s.spaceId,
                archivedAt: null,
                parentBotId: null,
                spawnKey: null,
              },
              select: { disabledBuiltinTools: true },
            });
            return (
              !!live &&
              !live.disabledBuiltinTools.includes(name) &&
              (await isPersonalVaultScope(client, s))
            );
          },
          tainted: async () =>
            files ||
            ctx.trust.externalMail ||
            source.replaysOutsideContent ||
            (await isRunTainted(ctx)),
        };
      },
    };
  };
  return Object.assign(authorize, { markMailRead: () => markMailRead(ctx) });
}
export type PersonalTurn = NonNullable<ReturnType<typeof personalTurn>>;
export type PersonalTools = {
  accepts: (def: Definition) => boolean;
  current: (name: string, args: unknown, client?: Prisma.TransactionClient) => Promise<boolean>;
  tainted: () => Promise<boolean>;
};
