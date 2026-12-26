import type {
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  SecretStore,
} from "@rakazo/adapter-kit";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import type { Constraint, ExecutionContext, Ref } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import {
  boundTorchSkills,
  companyWorkspaceOrg,
  effectiveTaskRoles,
  matchesSkillTask,
  torchRoleSkillIssue,
} from "@rakazo/db";
import type { leaderLetter } from "../../messaging/owner-leader-letter.js";
import type { PersonalTurn } from "../../stage-a/composition/personal-tools.js";
import { modelAiRecipient } from "../model-ai-recipient.js";
import { delegateEngineering, openHandsRequest } from "./delegation.js";
import type { Plan, RouterContext } from "./plan.js";
import { bindingKey } from "./plan.js";
import type { RouteLease } from "./route-plan.js";
import { delegationGuidance } from "./routing-guide.js";
import { designWorkflow, workflowRunEntry } from "./workflow-designer.js";

export type Scope = {
  personalTurn?: PersonalTurn;
  paidTurn?: import("../../stage-a/composition/paid-tools.js").PaidTurn;
  order?: {
    delegation?: Readonly<{
      ancestors: readonly string[];
      maxHops: 1;
      dispatchId: string;
      stepId: string;
      delegateTool?: NonNullable<AgentRunRequest["executeTool"]>;
      skillRead?: (call: string, skill: Ref) => Promise<void>;
      usage?: (cost: string) => void;
      denyDepth?: () => never;
    }>;
    goal: Ref;
    criteria: Ref;
    review: Ref;
    constraints: readonly Constraint[];
    pin: (ctx: ExecutionContext, personality: Ref) => Promise<void>;
  };
  supervision?: true;
  discussion?: true;
  trigger?: string;
  userId: string;
  spaceId: string;
  botId: string;
  taskId: string;
  messageRef: string;
  directModel?: boolean;
  workflowMethods?: string[];
  peerMessage?: { intent?: string; text: string; repliesToQuestion?: boolean };
  forwardLetter?: (letter: NonNullable<ReturnType<typeof leaderLetter>>) => Promise<string>;
  consult?: (
    target: string,
    question: string,
  ) => Promise<{ ok: boolean; name?: string; error?: string }>;
  allowHandoff?: boolean;
  cleanOwnerTurn?: () => Promise<boolean>;
  publicConversation?: string;
  dmHolder?: string;
  dmTurnId?: string;
  dmFence?: string;
  /** Legacy caller shape only. Never accepted as proof. */
  dmClaimXid?: string;
  skillCase?: boolean;
  dispatchTool?: AgentRunRequest["executeTool"];
};
export type Deps = {
  runLease?: RouteLease;
  prisma: PrismaClient;
  secretStore: SecretStore;
  runtime: AgentRuntime;
  mcpAllowPrivateEndpoint?: boolean;
};

export async function roleContext(
  db: Pick<PrismaClient, "$queryRaw" | "$executeRaw">,
  org: string,
  scope: Scope,
  tools: AgentRunRequest["tools"],
  taskText: string,
): Promise<RouterContext> {
  const roles = await effectiveTaskRoles(db, org, scope);
  const bindings = await boundTorchSkills(db, scope);
  const skills = bindings
    .filter((s) => !torchRoleSkillIssue(s) && matchesSkillTask(s, taskText))
    .map((s) => ({
      id: s.skill,
      version: s.version,
      role: s.role,
      required: s.mode === "required",
      name: s.item.name,
      description: s.item.description,
      capabilities: s.item.manifest.tool_requirements.required,
    }));
  return {
    roles: roles.map(({ id, name, duties, key }) => ({ id, name, duties, key })),
    skills,
    unavailableRequiredRoles: bindings
      .filter((s) => s.mode === "required" && !!torchRoleSkillIssue(s))
      .map((s) => s.role),
    tools: tools.map((t) => t.name),
  };
}
export async function authorizedModel(deps: Deps, scope: Scope, model: AgentRunRequest["model"]) {
  if (deps.runtime.describe().capabilities.scripted) return true;
  const recipient = await modelAiRecipient(deps, scope, model);
  if (!recipient) return model.provider === "scripted";
  if (scope.publicConversation) {
    const matches = await deps.prisma.$queryRaw<
      { ok: number }[]
    >`SELECT 1 AS ok FROM torchling_governance.bot_dm d
      JOIN torchling_governance.bot_dm_model_consents c ON c.conversation=d.id
      JOIN public.member m ON m.id=c.membership AND m."organizationId"=d.org AND m."userId"=d.member_id
      WHERE d.id=${scope.publicConversation}::uuid AND d.bot=${scope.botId} AND d.member_id=${scope.userId}
        AND d.org=${companyWorkspaceOrg()} AND c.space=${scope.spaceId} AND c.recipient=${recipient.key} AND c.version=${AI_DISCLOSURE_VERSION}`;
    if (matches.length) return true;
  }
  return !!(await deps.prisma.aiDataConsent.findFirst({
    where: {
      userId: scope.userId,
      spaceId: scope.spaceId,
      recipientKey: recipient.key,
      version: AI_DISCLOSURE_VERSION,
    },
    select: { recipientKey: true },
  }));
}
export async function* reply(text: string): AsyncIterable<AgentRuntimeEvent> {
  yield { type: "text", text };
  yield { type: "done", text };
}
export function matchesNow(plan: Plan, context: RouterContext) {
  return (
    !context.unavailableRequiredRoles?.includes(bindingKey(plan.role) ?? "") &&
    (!plan.role || context.roles.some((r) => r.id === plan.role)) &&
    plan.skills.every((s) =>
      context.skills.some(
        (a) => a.role === bindingKey(plan.role) && a.id === s.id && a.version === s.version,
      ),
    ) &&
    context.skills
      .filter((s) => s.role === bindingKey(plan.role) && s.required)
      .every((s) => plan.skills.some((a) => s.id === a.id && s.version === a.version)) &&
    plan.capabilities.every((c) => context.tools.includes(c))
  );
}

export async function* coordinateTurn(
  deps: Deps,
  scope: Scope,
  request: AgentRunRequest,
  plan: Plan,
  context: RouterContext,
  options: {
    org: string;
    message: string;
    signal: AbortSignal;
    followupId: string | undefined;
    charterText: string;
  },
): AsyncIterable<AgentRuntimeEvent> {
  const { org, message, signal, followupId, charterText } = options;
  if (!scope.allowHandoff) {
    yield* reply(delegationGuidance);
    return;
  }
  if (plan.mode === "COLLABORATION") {
    const target = context.peers?.find((peer) => peer.id === plan.contactId);
    if (!target || !plan.contactText || !scope.consult) {
      yield* reply("请确认要咨询的 Bot 和问题。");
      return;
    }
    const sent = await scope.consult(target.id, plan.contactText);
    yield* reply(
      sent.ok
        ? "已向「" + target.name + "」提问。答复会回到这个会话。"
        : (sent.error ?? "咨询没有送达，请重新确认目标。"),
    );
    return;
  }
  if (!context.coordinator) {
    yield* reply(delegationGuidance);
    return;
  }
  if (plan.mode === "WORKFLOW") {
    if (plan.workflowAction === "run") {
      yield* reply(await workflowRunEntry(deps.prisma, org, scope, message));
      return;
    }
    if (!(await authorizedModel(deps, scope, request.model))) {
      yield* reply("请先确认流程设计模型的数据使用授权。");
      return;
    }
    yield* reply(
      (await designWorkflow(
        deps.prisma,
        deps.runtime,
        org,
        scope,
        request,
        message,
        signal,
        followupId,
        charterText,
      )) ?? delegationGuidance,
    );
    return;
  }
  if (plan.contactId === "openhands") {
    yield* reply(
      await delegateEngineering(
        deps.prisma,
        org,
        scope,
        request,
        openHandsRequest.exec(message.trim())?.[1] ?? message,
      ),
    );
    return;
  }
  const target = context.peers?.find((peer) => peer.id === plan.contactId);
  const send = request.executeTool ?? scope.dispatchTool;
  if (
    !target ||
    !send ||
    !plan.contactText ||
    !request.tools.some((tool) => tool.name === "message_bot")
  ) {
    yield* reply("尚未派工。请确认目标 Bot 可用，并在主 Bot 设置中启用 Bot 消息工具。");
    return;
  }
  const result = (await send(
    "message_bot",
    { bot_id: target.id, message: plan.contactText, intent: "request" },
    "delegate-" + request.runId,
  )) as { ok?: boolean; error?: string } | undefined;
  yield* reply(
    result?.ok
      ? "已交给「" + target.name + "」，结果会回到本会话。"
      : (result?.error ?? "尚未收到派工回执，请查看待批准事项。"),
  );
  return;
}
