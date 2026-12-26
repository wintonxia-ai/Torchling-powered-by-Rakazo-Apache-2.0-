import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { Context } from "@earendil-works/pi-ai";
import type {
  A1Ports,
  Effect,
  ExecutionContext,
  PermissionFourLayerCheck,
  StageATx,
  StepRequest,
} from "@rakazo/contracts/stage-a";
import { StepRequestSchema } from "@rakazo/contracts/stage-a";
import type { Prisma } from "@rakazo/db";
import { z } from "zod";
import type { TurnCheckpoint } from "../../runs/turn/turn-checkpoint.js";
import type { StageAPiHooks } from "../../runtime/pi/stage-a-bridge/hooks.js";
import { serializedEvidence } from "../../runtime/pi/stage-a-bridge/hooks.js";
import { readOnlyStorageNames } from "../../storage/storage.tool-definition.js";
import {
  isProjectDefinition,
  isProjectTask,
  isProjectTool,
} from "../../tools/project-work/project-work.tool-definition.js";
import { isMeetingRead } from "../composition/effective-policy.js";
import { exitActionAccess } from "./check-action.js";
import { cleanHistory, guardSystem, hasPositionCopy, systemSlot } from "./position.prompt.js";

export type ActionPhase = "read" | "tool" | "dispatch" | "retry" | "commit";
export async function authorizeOperation<T>(
  ports: A1Ports,
  ctx: ExecutionContext,
  effect: Effect,
  tx: StageATx,
  signal: AbortSignal,
  write: (decision: PermissionFourLayerCheck) => Promise<T>,
) {
  const decision = await ports.checkAction(ctx, effect, tx, signal);
  signal.throwIfAborted();
  if (
    !("allowed" in decision) ||
    !decision.allowed ||
    Date.parse(decision.validUntil) <= Date.now()
  )
    throw Error(decision.reason);
  return write(decision);
}

type Target = { modelId: string; provider: string };
type Wire = { ctx: ExecutionContext; step: StepRequest; system: string };
export type AuthorizedTurn = {
  ports: A1Ports;
  sent?: (body: string) => Promise<void>;
  onWire?: StageAPiHooks["onWire"];
  initial: Wire;
  meetingDiskId?: string;
  computerTarget?: () => { id: string; provider: string } | undefined;
  // A3 decodes the provider-specific attempt and validates tools, history and latest.
  decode: (
    body: string,
    target: Target,
    signal: AbortSignal,
    attempt?: {
      api: string;
      tail: Context["messages"];
      replay?: string[][];
      live?: string[][];
      runId?: string;
      emptyReasoning?: boolean;
      acceptsImages?: boolean;
    },
  ) => Promise<Wire>;
  // A2 returns a classification over the actual arguments. Binding to A4's transaction is server-only.
  bindClaimTransaction?: (client: Prisma.TransactionClient) => StageATx;
  releaseClaimTransaction?: (tx: StageATx) => void;
  classify: (
    phase: ActionPhase,
    name: string,
    args: unknown,
    id: string,
    claimTx?: StageATx,
  ) => Promise<{ ctx: ExecutionContext; effect: Effect; tx: StageATx }>;
  signal: AbortSignal;
};
const storage = new AsyncLocalStorage<AuthorizedTurn>();
// Background work must acquire its own turn, calendar target and approval.
export function exitAuthorizedTurn<T>(work: () => T): T {
  return storage.exit(() => exitActionAccess(work));
}
export function currentAccess(runId?: string) {
  const a = storage.getStore();
  if (a && runId !== undefined && a.initial.ctx.trace.runId !== runId)
    throw Error("会话与执行不匹配");
  a?.signal.throwIfAborted();
  return a;
}
export function withAuthorizedTurn<T>(turn: AuthorizedTurn, work: () => T) {
  const step = cleanHistory(turn.initial.step);
  guardSystem(systemSlot(turn.initial.ctx, step), turn.initial.system);
  return storage.run({ ...turn, initial: { ...turn.initial, step } }, work);
}
function checkTarget(a: AuthorizedTurn, wire: Wire, target: Target) {
  const c = wire.ctx;
  const secondary = a.computerTarget?.();
  if (
    !target.provider ||
    (secondary
      ? secondary.id !== target.modelId || secondary.provider !== target.provider
      : c.selectedModel?.id !== target.modelId) ||
    !isDeepStrictEqual(c.scope, a.initial.ctx.scope) ||
    c.trace.runId !== a.initial.ctx.trace.runId ||
    c.trace.turnId !== a.initial.ctx.trace.turnId
  )
    throw Error("模型或会话不符");
  guardSystem(systemSlot(c, wire.step), wire.system);
}
export const stageAHooks: StageAPiHooks = {
  onWire(evidence, signal) {
    currentAccess()?.onWire?.(evidence, signal);
  },
  refreshSession({ runId }, signal) {
    signal.throwIfAborted();
    const a = currentAccess(runId);
    if (!a) throw Error("缺少执行上下文");
    return a.initial.system;
  },
  beforeOutbound({ runId, systemPrompt, ...target }, signal) {
    signal.throwIfAborted();
    const a = currentAccess(runId);
    if (!a) throw Error("缺少核权信息");
    checkTarget(a, { ...a.initial, system: systemPrompt }, target);
    return true;
  },
};

// Decode only the system locations supported by Pi. The provider decoder still checks
// the complete protocol, registered tools, input order and exact routing target.
export function checkSerializedSystem(raw: string, expected: string) {
  const body: unknown = JSON.parse(raw);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Error("无法验证系统位");
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(body));
  const slots: unknown[] = [];
  function parts(value: unknown): string {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(parts).join("");
    if (value && typeof value === "object" && "text" in value && typeof value.text === "string")
      return value.text;
    throw Error("不支持的系统位");
  }
  for (const key of ["system", "instructions", "systemInstruction"]) {
    const item = record[key];
    if (item === undefined) continue;
    slots.push(item && typeof item === "object" && "parts" in item ? item.parts : item);
  }
  for (const list of [record.messages, record.input]) {
    if (!Array.isArray(list)) continue;
    for (const message of list)
      if (message?.role === "system" || message?.role === "developer") slots.push(message.content);
  }
  if (slots.length !== 1) throw Error(slots.length ? "重复系统位" : "系统位缺失");
  guardSystem(expected, parts(slots[0]));
  let copies = 0;
  JSON.parse(raw, (_key, value: unknown) => {
    if (typeof value === "string" && hasPositionCopy(value)) copies++;
    return value;
  });
  if (copies !== Number(hasPositionCopy(expected))) throw Error("系统位外重复岗位");
}

// A single reservation can span many async iterator entries. Keep the verified
// advertisements on its execution context, never in a process-wide run ID cache.
const rounds = new WeakMap<ExecutionContext, { replay: string[][]; live: string[][] }>();
function toolRounds(ctx: ExecutionContext) {
  let entry = rounds.get(ctx);
  if (!entry) {
    entry = { replay: [], live: [] };
    rounds.set(ctx, entry);
  }
  return entry;
}
export function checkpointTools(runId: string) {
  const access = currentAccess(runId);
  if (!access) return;
  const { replay, live } = toolRounds(access.initial.ctx);
  return [...replay, ...live];
}

export function restoreAuthorizedTail(runId: string, saved: TurnCheckpoint) {
  const access = currentAccess(runId);
  if (!access || !saved.pendingToolCallId) return;
  const from = saved.messages.findLastIndex((m) => m.role === "user");
  const tail = saved.messages.slice(from + 1);
  const sent = saved.sentToolNames;
  if (from < 0 || !Array.isArray(sent)) throw Error("缺少检查点派发凭据");
  const seen = new Set<string>(),
    pending = new Map<string, string>();
  let round = 0;
  for (const message of tail) {
    if (message.role === "assistant") {
      const offered = sent[round++];
      if (
        pending.size ||
        !Array.isArray(offered) ||
        !offered.every((t) => typeof t === "string") ||
        new Set(offered).size !== offered.length
      )
        throw Error("检查点工具轮次不一致");
      for (const call of message.content) {
        if (call.type !== "toolCall") continue;
        if (
          !call.id ||
          seen.has(call.id) ||
          !offered.includes(call.name) ||
          !access.initial.step.tools.some((t) => t.name === call.name)
        )
          throw Error("检查点工具未获授权");
        seen.add(call.id);
        pending.set(call.id, call.name);
      }
      if (!pending.size) throw Error("检查点缺少工具调用");
    } else if (message.role === "toolResult") {
      if (
        pending.get(message.toolCallId) !== message.toolName ||
        !pending.delete(message.toolCallId)
      )
        throw Error("检查点结果不匹配");
    } else if (message.role !== "system" || message.content !== "") throw Error("检查点消息不匹配");
  }
  if (round !== sent.length || !pending.has(saved.pendingToolCallId))
    throw Error("检查点待处理调用不匹配");
  toolRounds(access.initial.ctx).replay = structuredClone(sent);
  return tail;
}

export function wireGuard(
  target: Target,
  unsupported: boolean,
  api?: string,
  messages?: Context["messages"],
  emptyReasoning = false,
  acceptsImages = true,
) {
  const a = currentAccess();
  if (!a) return undefined;
  if (unsupported) throw Error("无法核验最终请求");
  const attempt =
    api && messages
      ? {
          api,
          runId: a.initial.ctx.trace.runId,
          ...toolRounds(a.initial.ctx),
          emptyReasoning,
          acceptsImages,
          tail: structuredClone(
            messages.slice(messages.findLastIndex((m) => m.role === "user") + 1),
          ),
        }
      : undefined;
  return async (body: unknown, signal: AbortSignal) => {
    if (typeof body !== "string") throw Error("无法核验请求正文");
    stageAHooks.onWire?.(serializedEvidence(body), signal);
    checkSerializedSystem(body, a.initial.system);
    const wire = await a.decode(body, target, signal, attempt);
    const step = StepRequestSchema.parse(wire.step);
    checkTarget(a, { ...wire, step }, target);
    guardSystem(a.initial.system, wire.system);
    const verdict = await a.ports.verifyOutbound(wire.ctx, step, signal);
    signal.throwIfAborted();
    a.signal.throwIfAborted();
    if (!("allowed" in verdict) || !verdict.allowed || Date.parse(verdict.validUntil) <= Date.now())
      throw Error(verdict.reason);
    if (a.sent)
      return async () => {
        await a.sent?.(body);
        toolRounds(a.initial.ctx).live.push(step.tools.map((tool) => tool.name));
      };
  };
}

// Absence of space means "catalogue of every accessible disk" to the storage
// backend. Supply the pinned disk even for a list with no arguments.
export function meetingReadArgs(name: string, args: unknown, diskId: string | undefined) {
  if (!diskId || !isMeetingRead(name)) throw Error("在线会议仅允许当前微盘只读工具");
  const text = z.string().trim().min(1).max(200);
  const id = z.string().regex(/^[\w-]{1,200}$/);
  const space = z.literal(diskId).optional();
  const result = (
    name === "space_list"
      ? z.strictObject({ space, parent: id.optional(), q: text.optional() })
      : z.strictObject({ space, id, offset: z.number().int().nonnegative().optional() })
  ).safeParse(args);
  if (!result.success) throw Error("在线会议读取范围无效");
  return { name, args: { ...result.data, space: diskId } };
}

import { isPersonalTool, mountedPersonalTool } from "../composition/personal-tools.js";

export async function toolDecision(
  a: AuthorizedTurn,
  name: string,
  args: unknown,
  id: string,
  phase: "tool" | "commit",
  claimTx?: StageATx,
) {
  if (a.initial.ctx.scope.channel === "group") throw Error("群讨论禁用工具");
  const channel = a.initial.ctx.scope.channel;
  const project = isProjectTask(name) || (channel === "service" && isProjectTool(name));
  if (
    project &&
    (!(channel === "service" || channel === "supervision") ||
      !a.initial.step.tools.some((t) => t.name === name && isProjectDefinition(t)))
  )
    throw Error("项目工具未绑定");
  if (channel === "supervision" && !project && !readOnlyStorageNames.has(name))
    throw Error("督导通道禁用工具");
  if (isPersonalTool(name) && !mountedPersonalTool(a.initial.ctx, a.initial.step, name))
    throw Error("个人工具未绑定");
  const meeting = a.initial.ctx.scope.channel === "live_meeting";
  if (meeting) {
    const bounded = meetingReadArgs(name, args, a.meetingDiskId);
    if (
      !isDeepStrictEqual(args, bounded.args) ||
      !a.initial.step.tools.some((t) => t.name === name)
    )
      throw Error("在线会议工具未绑定");
  }
  const { ctx, effect, tx } = await a.classify(phase, name, args, id, claimTx);
  if (claimTx && claimTx !== tx) return undefined;
  if (
    !isDeepStrictEqual(ctx.scope, a.initial.ctx.scope) ||
    ctx.trace.runId !== a.initial.ctx.trace.runId ||
    ((project || meeting || isPersonalTool(name) || isPersonalTool(effect.action)) &&
      effect.action !== name) ||
    effect.operationId !== id
  )
    throw Error("工具执行范围不匹配");
  const result = await a.ports.checkAction(ctx, effect, tx, a.signal);
  a.signal.throwIfAborted();
  if (
    !("allowed" in result) ||
    !(Date.parse(result.validUntil) > Date.now()) ||
    !isDeepStrictEqual(result.action, effect)
  )
    return undefined;
  return structuredClone(result);
}
