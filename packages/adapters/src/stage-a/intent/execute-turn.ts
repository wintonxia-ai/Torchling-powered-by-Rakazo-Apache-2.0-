import type { AdapterContext, AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { STEERING_CONTINUATION_PROMPT } from "@rakazo/core";
import {
  companyWorkspaceOrg,
  confirmTeamWorkflow,
  executionTaskRoles as effectiveTaskRoles,
  pinnedTaskRole,
  startPrivateWorkflow,
  taskSkillContext,
} from "@rakazo/db";
import { leaderLetter } from "../../messaging/owner-leader-letter.js";
import {
  invalidReference,
  withDirectBindings,
} from "../../models/torchling-router/composer-skill.js";
import { askedForPeer } from "../../models/torchling-router/conversation.js";
import { delegateEngineering, openHandsRequest } from "../../models/torchling-router/delegation.js";
import type { EvidenceSource } from "../../models/torchling-router/dispatch-evidence.js";
import { withDispatchEvidence } from "../../models/torchling-router/dispatch-evidence.js";
import { roleRequest } from "../../models/torchling-router/role-model.js";
import {
  aiOrgRoutingPeers,
  privateRoutingPeers,
} from "../../models/torchling-router/routing-peers.js";
import type { Scope as BaseScope, Deps } from "../../models/torchling-router/turn-routing.js";
import { authorizedModel, reply } from "../../models/torchling-router/turn-routing.js";
import {
  designWorkflow,
  workflowDesignCommand,
  workflowFollowup,
  workflowStepEdit,
} from "../../models/torchling-router/workflow-designer.js";
import type { EvolutionGate } from "../evolution/evolution-tools.js";
import { evolutionProposalTools } from "../evolution/evolution-tools.js";

type Scope = BaseScope & { modelPinned?: boolean };
export async function* executeTurn(
  deps: Deps,
  scope: Scope,
  request: AgentRunRequest,
  message: string,
  ctx: Partial<AdapterContext>,
  evolution?: EvolutionGate,
): AsyncIterable<AgentRuntimeEvent> {
  const org = companyWorkspaceOrg();
  if (!org) {
    yield* deps.runtime.run(request, ctx);
    return;
  }
  if (
    scope.trigger === "follow_up" &&
    message === STEERING_CONTINUATION_PROMPT &&
    request.claimSteering
  ) {
    // message queues another continuation indefinitely. Keep the original
    // trigger, sender boundaries and coordination permissions.
    const claim = request.claimSteering;
    const batch = await claim([]);
    if (!batch.length || batch.some((m) => m.origin !== "user")) {
      yield* reply("未取得可核验的本人补充指令，请重新发送。");
      return;
    }
    message = batch.map((m) => m.text).join("\n\n");
    if (!message.trim()) {
      yield* reply("请补充本轮任务的文字说明。");
      return;
    }
    const images = batch.flatMap((m) => m.images ?? []);
    request = {
      ...request,
      prompt: request.prompt.includes(STEERING_CONTINUATION_PROMPT)
        ? request.prompt.replace(STEERING_CONTINUATION_PROMPT, () => message)
        : message,
      currentTurnImages: [...(request.currentTurnImages ?? []), ...images],
      claimSteering: (seen) => claim([...new Set([...batch.map((m) => m.id), ...seen])]),
    };
  }
  if (/^确认(?:发布|启动|绑定例行任务)工作流\s/.test(message.trim())) {
    if (
      !scope.allowHandoff ||
      scope.publicConversation ||
      scope.peerMessage ||
      scope.trigger === "follow_up"
    ) {
      yield* reply("请由本人在组织负责人会话中单独发送确认指令。");
      return;
    }
    yield* reply(
      await confirmTeamWorkflow(deps.prisma, org, scope, request.threadId, message.trim()),
    );
    return;
  }
  const letter = scope.allowHandoff && scope.forwardLetter ? leaderLetter(message) : null;
  if (letter && scope.forwardLetter) {
    yield* reply(await scope.forwardLetter(letter));
    return;
  }
  const assignedRequest = !scope.allowHandoff && scope.peerMessage?.intent === "request";
  if (assignedRequest && scope.peerMessage) {
    message = scope.peerMessage.text;
    request = { ...request, prompt: message, history: [] };
  }
  const sources: EvidenceSource[] = [];
  request = await withDispatchEvidence(deps.prisma, org, scope, request, sources);
  if (request.onProviderDispatch)
    sources.push({ kind: "用户输入", id: scope.messageRef, text: message });
  const signal = ctx.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const returned =
    !scope.allowHandoff &&
    (
      await deps.prisma.$queryRaw<
        { executor: string; name: string | null }[]
      >`SELECT d.executor,coalesce(b.name,d.role_name) AS name FROM torchling_governance.task_delegations d
  LEFT JOIN public.bots b ON b.id=d.executor AND b."spaceId"=coalesce(d.executor_space,d.space)
  WHERE d.org=${org} AND d.uid=${scope.userId} AND d.space=${scope.spaceId} AND d.initiator=${scope.botId} AND d.thread=${request.threadId} AND d.return_run=${request.runId}`
    )[0];
  if (returned) {
    if (!(await authorizedModel(deps, scope, request.model))) {
      yield* reply("委派结果已送达本会话，汇总模型尚未授权。");
      return;
    }
    yield* deps.runtime.run(
      {
        ...request,
        instructions:
          request.instructions +
          "\n本轮只汇总刚送达的委派结果。说明执行者、完成或失败状态及成果位置。\n本次执行者数据=" +
          JSON.stringify(returned),
        tools: [],
        executeTool: undefined,
        searchTools: undefined,
      },
      ctx,
    );
    return;
  }
  if (scope.peerMessage?.repliesToQuestion) {
    yield* reply(scope.peerMessage.text);
    return;
  }
  if (scope.peerMessage?.intent === "question") {
    if (!(await authorizedModel(deps, scope, request.model))) {
      yield* reply("尚未授权咨询答复模型。");
      return;
    }
    const bot = await deps.prisma.bot.findFirst({
      where: { id: scope.botId, spaceId: scope.spaceId, userId: scope.userId, archivedAt: null },
      select: { name: true, description: true },
    });
    if (!bot) {
      yield* reply("当前 Bot 无法接受这次咨询。");
      return;
    }
    const roles = await effectiveTaskRoles(deps.prisma, org, scope);
    const privatePeers = await privateRoutingPeers(deps.prisma, org, scope);
    const directory = privatePeers.some((peer) => peer.self)
      ? privatePeers
      : await aiOrgRoutingPeers(deps.prisma, org, scope);
    const isMain = directory.some((peer) => peer.self && peer.main);
    if (!directory.some((peer) => peer.self)) {
      yield* reply("当前 Bot 已无法接收本次私人咨询。");
      return;
    }
    yield* deps.runtime.run(
      {
        botId: request.botId,
        threadId: request.threadId,
        runId: request.runId,
        onUsage: request.onUsage,
        onProviderDispatch: request.onProviderDispatch,
        captureVisibleOutput: request.captureVisibleOutput,
        model: request.model,
        tools: [],
        history: [],
        instructions: [
          "你正在回答其他 Bot 的咨询。只回答问题。涉及职责时依据随附的名片和任职。缺乏依据就说明。不能执行操作或派工。",
        ]
          .filter(Boolean)
          .join("\n\n"),
        prompt: JSON.stringify({
          question: scope.peerMessage.text,
          bot,
          mainBot: isMain,
          coordination: isMain ? "澄清目标、派工、跟踪进度并汇总结果" : undefined,
          roles: roles.map(({ name, duties }) => ({ name, duties })),
        }),
      },
      ctx,
    );
    return;
  }
  const coordinator =
    scope.allowHandoff &&
    !scope.publicConversation &&
    !scope.peerMessage &&
    scope.trigger === "user";
  const stepEdit = scope.allowHandoff && !scope.publicConversation && workflowStepEdit(message);
  const followupId = stepEdit
    ? await workflowFollowup(deps.prisma, org, scope, request.threadId)
    : undefined;
  if (coordinator && scope.allowHandoff && (workflowDesignCommand(message) || followupId)) {
    if (!(await authorizedModel(deps, scope, request.model)))
      throw Error("请先确认流程设计使用的模型");
    const draft = await designWorkflow(
      deps.prisma,
      deps.runtime,
      org,
      scope,
      request,
      message,
      signal,
      followupId,
    );
    if (draft !== null) {
      yield* reply(draft);
      return;
    }
  }
  const privateWorkspace =
    coordinator &&
    scope.allowHandoff &&
    (
      await deps.prisma.$queryRaw<
        unknown[]
      >`SELECT 1 FROM torchling_governance.personal_workspaces h JOIN public.threads t ON t."botId"=h.main_bot AND t."spaceId"=h.space AND t."userId"=h.uid WHERE h.org=${org} AND h.main_bot=${scope.botId} AND h.uid=${scope.userId} AND h.space=${scope.spaceId} AND t.id=${request.threadId}`
    ).length > 0;
  const aiOrgPeers =
    !privateWorkspace && !scope.publicConversation && !scope.order
      ? (await aiOrgRoutingPeers(deps.prisma, org, scope)).filter(
          (peer) => typeof peer?.id === "string" && typeof peer?.self === "boolean",
        )
      : [];
  const isAiOrgMember = aiOrgPeers.some((peer) => peer.self);
  const hasAiOrgTeammates = isAiOrgMember && aiOrgPeers.some((peer) => !peer.self);
  if (privateWorkspace) {
    const engineering = openHandsRequest.exec(message.trim());
    if (engineering) {
      yield* reply(await delegateEngineering(deps.prisma, org, scope, request, engineering[1]!));
      return;
    }
    const peers = (await privateRoutingPeers(deps.prisma, org, scope)).filter((p) => !p.self);
    const explicit = /^(?:请)?(?:委派给?|交给|让)\s*(.+?)[：:]\s*([\s\S]+)$/u.exec(message.trim());
    if (explicit) {
      const requestedName = explicit[1]?.trim();
      const named = requestedName
        ? peers.filter((bot) => bot.name === requestedName || bot.id === requestedName)
        : peers;
      if (!named.length) {
        yield* reply("未找到可用的执行 Bot，请先在私人工作台配置执行 Bot，或指定已有 Bot 的名称。");
        return;
      }
      if (named.length !== 1) {
        yield* reply("请选择执行 Bot：" + named.map((bot) => bot.name).join("、"));
        return;
      }
      const send = request.executeTool ?? scope.dispatchTool;
      if (!send || !request.tools.some((t) => t.name === "message_bot")) {
        yield* reply("本轮没有可用的 Bot 委派工具。");
        return;
      }
      const result = await send(
        "message_bot",
        {
          bot_id: named[0]!.id,
          message: explicit[2]!.trim(),
          intent: "request",
        },
        "delegate-" + request.runId,
      );
      const r = result as { ok?: boolean; error?: string; note?: string } | undefined;
      yield* reply(
        r?.ok
          ? "已交给「" + named[0]!.name + "」，结果会回到本会话。"
          : (r?.error ?? "尚未确认派发，请查看待批准事项或委派记录。"),
      );
      return;
    }
    // A direct request must name exactly one currently available peer.
    // Neither quoted data nor a classifier's proposed recipient authorizes contact.
    const named = peers.filter((p) => message.includes(p.name) || message.includes(p.id));
    const peer = named.length === 1 ? named[0] : undefined;
    if (scope.consult && peer && askedForPeer(message, peers, peer.id)) {
      const decision = await startPrivateWorkflow.intent.checkEntry({
        kind: "delegation",
        phase: "execute",
        trigger: "04",
        org,
        actor: scope.userId,
        space: scope.spaceId,
        fromBot: scope.botId,
        targetBot: peer.id,
        data: { runId: request.runId, message, kind: "consult", messageRef: scope.messageRef },
      });
      if (!decision) throw Error("咨询未获审查许可");
      signal.throwIfAborted();
      const available = await privateRoutingPeers(deps.prisma, org, scope);
      if (!available.some((p) => p.id === peer.id && !p.self && p.name === peer.name))
        throw Error("咨询对象已变化");
      const sent = await scope.consult(peer.id, message);
      yield* reply(
        sent.ok
          ? "已向「" + peer.name + "」提问。答复会回到这个会话。"
          : (sent.error ?? "咨询没有送达，请重新确认目标。"),
      );
      return;
    }
  } else if (coordinator && scope.allowHandoff && isAiOrgMember) {
    const peers = aiOrgPeers.filter((p) => !p.self);
    const explicit = /^(?:请)?(?:委派给?|交给|让)\s*(.+?)[：:]\s*([\s\S]+)$/u.exec(message.trim());
    if (explicit) {
      const requestedName = explicit[1]?.trim();
      const named = requestedName
        ? peers.filter((bot) => bot.name === requestedName || bot.id === requestedName)
        : peers;
      if (!named.length) {
        yield* reply("未找到同 AI 组织内可用的协作席位 Bot，请指定已有席位的名称或 bot_id。");
        return;
      }
      if (named.length !== 1) {
        yield* reply("请选择协作席位 Bot：" + named.map((bot) => bot.name).join("、"));
        return;
      }
      const send = request.executeTool ?? scope.dispatchTool;
      if (!send || !request.tools.some((t) => t.name === "message_bot")) {
        yield* reply("本轮没有可用的 Bot 协作工具。");
        return;
      }
      const result = await send(
        "message_bot",
        {
          bot_id: named[0]!.id,
          message: explicit[2]!.trim(),
          intent: "request",
        },
        "delegate-" + request.runId,
      );
      const r = result as { ok?: boolean; error?: string; note?: string } | undefined;
      yield* reply(
        r?.ok
          ? "已交给「" + named[0]!.name + "」，结果会回到本会话。"
          : (r?.error ?? "尚未确认派发，请查看待批准事项或委派记录。"),
      );
      return;
    }
  }
  const current = withDirectBindings(
    await taskSkillContext(deps.prisma, org, scope, request.tools, message),
    scope.botId,
  );
  const pinned = await pinnedTaskRole(deps.prisma, org, scope);
  if (pinned) {
    current.skills = current.skills.filter((s) => s.role === pinned.key);
    if (
      pinned.key &&
      !(await effectiveTaskRoles(deps.prisma, org, scope)).some((r) => r.key === pinned.key)
    )
      throw Error("本次任务的任职已结束");
  }
  if (invalidReference(message, scope.botId, current))
    throw Error("所选技能已更新、停用或不属于当前 Bot，请从 / 重新选择");
  const selected = await roleRequest(deps, scope, request);
  const equip = evolutionProposalTools(deps, org, scope, evolution);
  // Explicit delegation is handled above. Private conversations cannot infer a new dispatch,
  // while active AI organization members retain message_bot to collaborate with same-org seats.
  const turnTools = hasAiOrgTeammates
    ? selected.tools
    : selected.tools.filter((t) => t.name !== "message_bot");
  yield* deps.runtime.run(await equip({ ...selected, tools: turnTools }), ctx);
}
