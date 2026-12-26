import type { AdapterContext, AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { LIVE_MEETING_SKILL_ID } from "@rakazo/contracts/live-meetings";
import type {
  A1Ports,
  A2Ports,
  A3Ports,
  ExecutionContext,
  Ref,
  StageATx,
  StepLayers,
  StepRequest,
  VisionBridgeAudit,
} from "@rakazo/contracts/stage-a";
import {
  ExecutionContextSchema,
  PermissionFourLayerCheckSchema,
  RefSchema,
  StepLayersSchema,
  StepRequestSchema,
  sameRef,
} from "@rakazo/contracts/stage-a";
import { parseSkillReference } from "@rakazo/core";
import { companyWorkspaceOrg, startPrivateWorkflow } from "@rakazo/db";
import { creatorGuide, enterpriseNormDesignerGuide } from "@rakazo/db/stage-a";
import type { DmVerifier } from "../../models/torchling-router/route-plan.js";
import { verifyDmTurn } from "../../models/torchling-router/route-plan.js";
import { aiOrgRoutingPeers } from "../../models/torchling-router/routing-peers.js";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import { reply } from "../../models/torchling-router/turn-routing.js";
import {
  bridgeTurnImages,
  hasTurnImageInput,
  modelSupportsVision,
} from "../../models/vision-bridge.js";
import { withdrawTool } from "../../runtime/pi/stage-a-bridge/hooks.js";
import { isReadOnlySpaceTool } from "../../storage/storage.tool-definition.js";
import {
  isProjectDefinition,
  projectTurnGuard,
} from "../../tools/project-work/project-work.tool-definition.js";
import { meetingReadArgs } from "../access/dispatch-guard.js";
import { systemSlot } from "../access/position.prompt.js";
import { isMeetingRead } from "../composition/effective-policy.js";
import type { PaidTools } from "../composition/paid-tools.js";
import type { EvolutionGate } from "../evolution/evolution-tools.js";
import { directEvolution } from "../evolution/evolution-tools.js";
import { isEvolution } from "../evolution/tool-definitions.js";
import { digest } from "./digest.js";
import { executeTurn } from "./execute-turn.js";
import { creatorSlash, loadStepSkills, skillReadResult } from "./skill-read.js";
import { skillReadTool } from "./skill-read.tool-definition.js";

type Binding = {
  isProjectBot?: boolean;
  meetingDiskId?: string;
  paid?: PaidTools;
  evolution?: EvolutionGate;
  inference?: (
    ctx: ExecutionContext,
    step: StepRequest,
    hold: Ref,
    signal: AbortSignal,
    run: () => AsyncIterable<AgentRuntimeEvent>,
  ) => AsyncIterable<AgentRuntimeEvent>;
  ctx: ExecutionContext;
  tx: StageATx;
  mainAcceptsVision?: boolean;
  recordVisionBridge?: (audit: VisionBridgeAudit) => void | Promise<void>;
  required: readonly Ref[];
  named?: Ref;
  model: (ref: Ref, signal: AbortSignal) => Promise<AgentRunRequest["model"]>;
  failedRead?: (call: string, args: Record<string, unknown>, denied: boolean) => Promise<void>;
  readReceipt?: (call: string, ref: Ref) => Promise<void>;
  toolSkill: (args: unknown) => Promise<{ ref: Ref; name: string }>;
  assemble: (
    request: AgentRunRequest,
    ctx: ExecutionContext,
    signal: AbortSignal,
    requiredRefs?: readonly Ref[],
  ) => Promise<{ layers: StepLayers; toolNames: readonly string[]; reserveOut: number }>;
  release?: () => void | Promise<void>;
  fit?: A2Ports["fitWindow"];
  build?: A3Ports["buildStepRequest"];
  encode: (step: StepRequest, request: AgentRunRequest) => AgentRunRequest;
  reserve: (ctx: ExecutionContext, signal: AbortSignal) => Promise<Ref>;
};
type RouterService = {
  ports: Pick<A2Ports, "readSkill" | "selectModel" | "fitWindow"> &
    Pick<A1Ports, "verifyOutbound"> &
    Pick<A3Ports, "buildStepRequest">;
  resolve: (
    scope: Scope,
    runId: string,
    thread: string,
    signal: AbortSignal,
    request: AgentRunRequest,
  ) => Promise<Binding>;
  verifyDm: DmVerifier;
};
let services: RouterService | undefined;
export function mountRouter(router: RouterService) {
  if (services) throw Error("重复挂载路由");
  services = Object.freeze(router);
}
export async function* dispatch(
  deps: Deps,
  scope: Scope & { modelPinned?: boolean },
  request: AgentRunRequest,
  message: string,
  context: Partial<AdapterContext>,
): AsyncIterable<AgentRuntimeEvent> {
  const org = companyWorkspaceOrg();
  if (!org) {
    if (scope.discussion) throw Error("群讨论缺少企业授权");
    yield* deps.runtime.run(request, context);
    return;
  }
  const installed = services;
  const signal = context.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  if (!installed) throw Error("企业路由尚未接通，请检查模型配置");
  const live = async () => {
    signal.throwIfAborted();
    if (scope.publicConversation)
      await verifyDmTurn(org, scope, request, installed.verifyDm, signal);
  };
  await live();
  const slashSkillId = parseSkillReference(message)?.id;
  const creatorMessage = creatorSlash(message, scope.botId);
  if (creatorMessage) {
    const prompt = creatorSlash(request.prompt, scope.botId);
    if (!prompt) throw Error("所选技能与当前消息不符");
    request = { ...request, prompt };
    message = creatorMessage;
  }
  const binding = await installed.resolve(scope, request.runId, request.threadId, signal, request);
  try {
    const ctx = ExecutionContextSchema.parse(binding.ctx);
    if (
      ctx.scope.orgId !== org ||
      ctx.scope.userId !== scope.userId ||
      ctx.scope.botId !== scope.botId ||
      ctx.scope.spaceId !== scope.spaceId ||
      ctx.scope.threadId !== request.threadId ||
      ctx.trace.runId !== request.runId ||
      request.botId !== scope.botId
    )
      throw Error("执行上下文与持有人不符");
    if (!ctx.permission.allowed || Date.parse(ctx.permission.validUntil) <= Date.now())
      throw Error("执行权限已撤回");
    const liveMeeting = ctx.scope.channel === "live_meeting";
    if (liveMeeting) {
      const skill = ctx.skills[0];
      if (
        !skill ||
        skill.id !== LIVE_MEETING_SKILL_ID ||
        ctx.skills.length !== 1 ||
        binding.required.length !== 1 ||
        !sameRef(skill, binding.required[0]!) ||
        binding.named ||
        scope.order ||
        scope.peerMessage ||
        scope.skillCase ||
        scope.discussion ||
        scope.publicConversation ||
        hasTurnImageInput(request)
      )
        throw Error("在线会议回合或技能无效");
      // Project from scratch: no checkpoint, model-switch callbacks, personal prompt or prior turns.
      request = {
        botId: request.botId,
        threadId: request.threadId,
        runId: request.runId,
        model: request.model,
        instructions: "",
        prompt: request.prompt,
        history: [],
        tools: request.tools.filter(
          (t) => binding.meetingDiskId && isMeetingRead(t.name) && isReadOnlySpaceTool(t),
        ),
        executeTool: request.executeTool,
      };
    }
    const expectedSlashGuide =
      slashSkillId === enterpriseNormDesignerGuide.skill
        ? enterpriseNormDesignerGuide
        : creatorGuide;
    if (
      creatorMessage &&
      (ctx.scope.channel !== "native" ||
        binding.named?.id !== expectedSlashGuide.skill ||
        binding.named.digest !== expectedSlashGuide.version)
    )
      throw Error("所选技能已更新、停用或不属于当前 Bot，请从 / 重新选择");
    const manual = scope.directModel || scope.modelPinned;
    if (manual && !ctx.selectedModel) throw Error("手选模型缺少当前版本");
    let bridgedBlock: string | undefined;
    const hasImages = hasTurnImageInput(request);
    const mainAcceptsVision = binding.mainAcceptsVision ?? modelSupportsVision(request.model);
    if (hasImages && !mainAcceptsVision) {
      const bridged = await bridgeTurnImages(deps, org, scope, request, signal);
      await binding.recordVisionBridge?.(bridged.audit);
      if (bridged.status !== "bridged") {
        yield* reply(bridged.reply);
        return;
      }
      bridgedBlock = bridged.block;
      request = bridged.request;
    }
    const vision = hasTurnImageInput(request);
    const route = await installed.ports.selectModel(
      ctx,
      vision ? "vision" : "text",
      binding.tx,
      signal,
    );
    if ("code" in route) throw Error(route.reason);
    if (
      !ctx.eligibleModels.some((m) => sameRef(m, route.modelRef)) ||
      (ctx.selectedModel && !sameRef(ctx.selectedModel, route.modelRef))
    )
      throw Error("所选模型与执行路径不兼容");
    const selected = ExecutionContextSchema.parse({ ...ctx, selectedModel: route.modelRef });
    let activeCtx = selected;
    const model = await binding.model(route.modelRef, signal);
    if (
      manual &&
      (model.id !== request.model.id ||
        model.provider !== request.model.provider ||
        model.connectionId !== request.model.connectionId)
    )
      throw Error("手选模型不兼容，请重新选择");
    const isWorkOrder = !!scope.order;
    const hop = scope.order?.delegation;
    const delegate =
      isWorkOrder &&
      hop?.maxHops === 1 &&
      ctx.ancestors.length === 1 &&
      ctx.ancestors[0] === scope.botId &&
      ctx.trace.runId === ctx.trace.dispatchId &&
      hop.delegateTool;
    const allowedTools = isWorkOrder
      ? request.tools.filter((t) => delegate && t.name === "delegate_member")
      : request.tools.filter(
          (t) =>
            !isEvolution(t.name) &&
            !t.name.startsWith("ai_org_workflow_") &&
            t.name !== "cross_org_workflow_start",
        );
    const evolution =
      !liveMeeting && directEvolution(scope, ctx.scope.channel) && !manual
        ? binding.evolution
        : undefined;
    const discussion = ctx.scope.channel === "group";
    if (
      scope.discussion &&
      (!discussion || !binding.inference || scope.order || scope.publicConversation)
    )
      throw Error("群讨论授权通道不符");
    const supervision = ctx.scope.channel === "supervision";
    const noTools = discussion || !!scope.skillCase || ctx.scope.channel === "consult";
    const skills = await loadStepSkills(
      selected,
      binding.required,
      binding.named,
      installed.ports.readSkill,
      signal,
    );
    const initial = request.executeTool ?? scope.dispatchTool;
    const execute: AgentRunRequest["executeTool"] = async (name, args, ...rest) => {
      await live();
      if (isWorkOrder && name !== "skill_read") {
        if (name === "delegate_member" && delegate) return delegate(name, args, ...rest);
        if (name === "delegate_member") hop?.denyDepth?.();
        throw Error("工作单禁止此工具");
      }
      if (name === "skill_read") {
        let denied = false;
        try {
          const item = await binding.toolSkill(args);
          denied = true;
          const skill = await installed.ports.readSkill(activeCtx, item.ref, signal);
          if ("code" in skill) throw Error(skill.reason);
          denied = false;
          await hop?.skillRead?.(rest[0], item.ref);
          if (!isWorkOrder) await binding.readReceipt?.(rest[0], item.ref);
          return skillReadResult(item, skill.body);
        } catch (error) {
          if (!isWorkOrder) await binding.failedRead?.(rest[0], args, denied);
          throw error;
        }
      }
      if (name === "message_bot" && args.intent === "request") {
        if (manual || scope.publicConversation || !scope.allowHandoff) throw Error("本轮禁止派发");
        const aiPeers = (await aiOrgRoutingPeers(deps.prisma, org, scope)).filter(
          (peer) => typeof peer?.id === "string" && typeof peer?.self === "boolean",
        );
        if (aiPeers.some((peer) => peer.self)) {
          const targetId = typeof args.bot_id === "string" ? args.bot_id.trim() : "";
          const targetName = typeof args.confirm_name === "string" ? args.confirm_name.trim() : "";
          const matched = aiPeers.filter(
            (peer) =>
              !peer.self &&
              ((targetId && peer.id === targetId) ||
                (!targetId && targetName && peer.name === targetName)),
          );
          if (matched.length !== 1) throw Error("目标 Bot 不在当前 AI 组织有效协作范围内");
        } else {
          if (typeof args.bot_id !== "string") throw Error("本轮禁止派发");
          await startPrivateWorkflow.intent.checkEntry({
            kind: "delegation",
            phase: "execute",
            trigger: "04",
            org,
            actor: scope.userId,
            space: scope.spaceId,
            fromBot: scope.botId,
            targetBot: args.bot_id,
            data: { runId: request.runId, message: args.message },
          });
        }
      }
      return initial?.(name, args, ...rest);
    };
    const paid = noTools || liveMeeting || supervision || isWorkOrder ? undefined : binding.paid;
    if (paid?.computer) allowedTools.push(paid.enter);
    const project =
      binding.isProjectBot === true && (supervision || ctx.scope.channel === "service");
    const projectGuard = project ? projectTurnGuard() : undefined;
    const restricted = supervision || liveMeeting || project;
    const accepts = project ? isProjectDefinition : isReadOnlySpaceTool;
    const restrictedTools = restricted ? allowedTools.filter(accepts) : [];
    const secured: AgentRunRequest = {
      ...request,
      model,
      tools: noTools
        ? []
        : restricted
          ? restrictedTools
          : selected.skills.length && selected.scope.channel === "native"
            ? [...allowedTools.filter((t) => t.name !== "skill_read"), skillReadTool]
            : allowedTools,
      prompt: scope.peerMessage
        ? bridgedBlock
          ? `${scope.peerMessage.text}\n\n${bridgedBlock}`
          : scope.peerMessage.text
        : request.prompt,
      history: liveMeeting || discussion || isWorkOrder || scope.peerMessage ? [] : request.history,
      fallbackModels: [],
      resolveFallbackModel: undefined,
      searchTools: undefined,
      executeTool: noTools
        ? undefined
        : restricted
          ? restrictedTools.length && initial
            ? async (name, args, ...rest) => {
                await live();
                if (liveMeeting)
                  return initial(
                    name,
                    meetingReadArgs(name, args, binding.meetingDiskId).args,
                    ...rest,
                  );
                if (!restrictedTools.some((t) => t.name === name)) throw Error("本轮工具未授权");
                return initial(name, args, ...rest);
              }
            : undefined
          : execute,
    };
    const runtime: Deps["runtime"] = {
      ...deps.runtime,
      describe: () => deps.runtime.describe(),
      async *run(step, adapter) {
        await live();
        const { layers, toolNames, reserveOut } = await binding.assemble(
          step,
          selected,
          signal,
          binding.named ? [...binding.required, binding.named] : binding.required,
        );
        if (noTools && toolNames.length) throw Error("该场景禁止工具");
        if (liveMeeting && toolNames.some((name) => !isMeetingRead(name)))
          throw Error("在线会议工具未授权");
        if (
          (project || supervision) &&
          toolNames.some((name) => !restrictedTools.some((t) => t.name === name))
        )
          throw Error("督导通道禁用工具");
        if (toolNames.some((name) => !step.tools.some((t) => t.name === name)))
          throw Error("工具未获授权");
        const [platform, identity, position, task, , memory, history, latest] = layers;
        const crossBot =
          liveMeeting ||
          discussion ||
          isWorkOrder ||
          scope.peerMessage ||
          ctx.scope.channel === "consult";
        if (
          selected.position &&
          JSON.stringify(position?.[4]) !== JSON.stringify(selected.position.six[4])
        )
          throw Error("岗位技能索引已变化");
        if (discussion && skills.length) throw Error("群讨论禁用技能");
        if (crossBot && (memory.length || history.length))
          throw Error("跨 Bot 不得转交记忆或私聊历史");
        const allowed = StepLayersSchema.parse([
          platform,
          identity,
          position,
          task,
          skills,
          memory,
          history,
          latest,
        ]);
        const fit = await (binding.fit ?? installed.ports.fitWindow)(
          route.modelRef,
          allowed,
          reserveOut,
          signal,
        );
        if ("code" in fit) throw Error(fit.reason);
        const built = await (binding.build ?? installed.ports.buildStepRequest)(
          fit.layers,
          toolNames,
          signal,
        );
        if ("code" in built) throw Error(built.reason);
        const payload = StepRequestSchema.parse(built);
        if (
          digest(payload.layers) !== digest(fit.layers) ||
          payload.tools.length !== toolNames.length ||
          payload.tools.some((t) => !toolNames.includes(t.name))
        )
          throw Error("工具白名单已变化");
        const meetingSystem = liveMeeting ? systemSlot(activeCtx, payload) : undefined;
        const gate = await installed.ports.verifyOutbound(activeCtx, payload, signal);
        if ("code" in gate || !PermissionFourLayerCheckSchema.parse(gate).allowed)
          throw Error(gate.reason);
        let expires = Math.min(Date.parse(gate.validUntil), Date.parse(ctx.permission.validUntil));
        if (expires <= Date.now()) throw Error("发送许可已过期");
        for (const tool of step.tools)
          if (isEvolution(tool.name) && (!evolution || !(await evolution.fresh(tool))))
            throw Error("提案授权已变化");
        const outbound = binding.encode(payload, step);
        if (
          outbound.model.id !== model.id ||
          outbound.model.provider !== model.provider ||
          outbound.model.connectionId !== model.connectionId ||
          outbound.tools.length !== payload.tools.length ||
          outbound.tools.some((t) => !toolNames.includes(t.name)) ||
          (noTools && outbound.tools.length) ||
          (liveMeeting &&
            (outbound.instructions !== meetingSystem ||
              outbound.history.length ||
              outbound.turnCheckpoint ||
              outbound.resumeFromCheckpoint ||
              hasTurnImageInput(outbound) ||
              outbound.executeTool !== secured.executeTool ||
              outbound.tools.some((t) => !isMeetingRead(t.name)))) ||
          (restricted && outbound.tools.some((t) => !accepts(t)))
        )
          throw Error("发送模型或工具发生变化");
        const hold = RefSchema.parse(await binding.reserve(selected, signal));
        await live();
        signal.throwIfAborted();
        if (expires <= Date.now()) throw Error("发送许可已过期");
        const invoke = () =>
          deps.runtime.run(
            {
              ...outbound,
              ...(paid && { [withdrawTool]: paid.withdrawn }),
              model,
              // Pi owns the transition implementation. The authorized step already
              // contains its exact definition, so supply only its backing GUI tools.
              computerModel: paid?.computer,
              tools: paid?.computer
                ? [...outbound.tools.filter((t) => t !== paid.enter), ...paid.gui]
                : outbound.tools,
              onModelChange: paid?.computer
                ? async (provider, id, active) => {
                    await live();
                    await paid.switchModel(provider, id, active);
                    await outbound.onModelChange?.(provider, id, active);
                  }
                : outbound.onModelChange,
              fallbackModels: [],
              resolveFallbackModel: undefined,
              executeTool:
                noTools || !outbound.executeTool
                  ? undefined
                  : async (name, ...args) => {
                      if (isWorkOrder && name === "delegate_member" && !delegate)
                        hop?.denyDepth?.();
                      if (
                        (!toolNames.includes(name) && !paid?.permits(name)) ||
                        (isEvolution(name) && !evolution)
                      )
                        return {
                          error: "未授权工具",
                          code:
                            isWorkOrder && name === "delegate_member"
                              ? "DELEGATION_DEPTH_LIMIT"
                              : "FORBIDDEN",
                        };
                      // Mark the run before any async revalidation can let a parallel write overtake the read.
                      const refused = projectGuard?.(name);
                      if (refused) return refused;
                      if (name === "torchling_mail_list") scope.personalTurn?.markMailRead();
                      await live();
                      if (paid?.permits(name) && !(await paid.current(name)))
                        throw Error("付费工具授权已失效");
                      if (expires <= Date.now()) {
                        const refreshed = await installed.ports.verifyOutbound(
                          activeCtx,
                          payload,
                          signal,
                        );
                        signal.throwIfAborted();
                        if ("code" in refreshed) throw Error(refreshed.reason);
                        const checked = PermissionFourLayerCheckSchema.parse(refreshed);
                        if (!checked.allowed) throw Error(checked.reason);
                        if (checked.actorMode !== activeCtx.permission.actorMode)
                          throw Error("执行上下文与持有人不符");
                        const nextExpires = Date.parse(checked.validUntil);
                        if (nextExpires <= Date.now()) throw Error("工具授权已过期");
                        expires = nextExpires;
                        activeCtx = ExecutionContextSchema.parse({
                          ...activeCtx,
                          permission: checked,
                        });
                      }
                      return outbound.executeTool!(name, ...args);
                    },
              searchTools: undefined,
            },
            adapter,
          );
        yield* binding.inference
          ? binding.inference(selected, payload, hold, signal, invoke)
          : invoke();
      },
    };
    if (noTools || restricted || isWorkOrder) {
      yield* runtime.run(secured, context);
      return;
    }
    yield* executeTurn(
      { ...deps, runtime },
      {
        ...scope,
        modelPinned: true,
        allowHandoff: scope.allowHandoff && !manual,
        dispatchTool: execute,
      },
      secured,
      message,
      context,
      evolution,
    );
  } finally {
    await binding.release?.();
  }
}
