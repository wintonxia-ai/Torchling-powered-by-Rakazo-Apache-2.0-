import type { AgentRunModel, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import { z } from "zod";
import { needsLocalAnswer } from "./conversation.js";
import type { compileRouter, Mode } from "./plugin.js";
import { modes } from "./plugin.js";
import { delegationGuidance } from "./routing-guide.js";

const name = z.string().trim().min(1).max(160);
const skillRef = z.strictObject({ id: name, version: name });
export const proposalSchema = z.strictObject({
  mode: z.enum(modes),
  intent: z.string().trim().min(1).max(320),
  confidence: z.number().min(0).max(1),
  role: name.nullable().default(null),
  requestKind: z.enum(["answer", "vision", "consult", "delegate", "workflow"]).optional(),
  contactId: z.string().trim().max(160).nullish(),
  contactText: z.string().trim().max(2000).nullish(),
  visual: z.boolean().nullish(),
  workflowAction: z.enum(["run", "design"]).optional(),
  skillAction: z.enum(["create", "revise", "practice", "inspect"]).optional(),
  privateMethods: z.array(name).max(12).optional(),
  skills: z.array(skillRef).max(30).default([]),
  capabilities: z.array(name).max(60).default([]),
  reason: z.string().trim().min(1).max(500),
  question: z
    .string()
    .max(300)
    .nullish()
    .transform((value) => value ?? ""),
});
export type Proposal = z.infer<typeof proposalSchema>;
export type RouterContext = {
  roles: { id: string; name: string; duties: string }[];
  skills: {
    id: string;
    version: string;
    required: boolean;
    readName?: string;
    name: string;
    capabilities: string[];
    role: string;
  }[];
  tools: string[];
  peers?: { id: string; name: string; main: boolean }[];
  coordinator?: boolean;
  assignedExecutor?: string;
  privateMethodInputs?: string[];
  privateRoleMethods?: { role: string; name: string; description: string }[];
  previousPrivateSkill?: string;
  previousAnswerAvailable?: boolean;
  imageAttached?: boolean;
  unavailableRequiredRoles?: string[];
};
export type Plan = Proposal & {
  schema: 1;
  status: "ready" | "clarify" | "blocked" | "coordinate";
  fallback: boolean;
  roleName: string | null;
};
/** Compatibility probe only. Production execution never calls this classifier. */
export async function classifyTurn(
  runtime: Pick<AgentRuntime, "run">,
  model: AgentRunModel,
  _instructions: string,
  _message: string,
  _context: RouterContext,
  request: AgentRunRequest,
  signal: AbortSignal,
): Promise<Proposal> {
  const runId = request.runId + "/legacy-probe";
  const stop = deadlineSignal(30000, signal);
  stop.throwIfAborted();
  const events = runtime.run(
    {
      botId: request.botId,
      threadId: runId,
      runId,
      model,
      instructions: "",
      prompt: "",
      history: [],
      tools: [],
      usageOperationKind: "setup",
      onProviderDispatch: request.onProviderDispatch,
      onUsage:
        request.onUsage &&
        ((e) => request.onUsage!({ ...e, operationKind: "setup", callId: e.callId || runId })),
    },
    { signal: stop },
  );
  let text = "";
  let finished = false;
  for await (const event of events) {
    stop.throwIfAborted();
    if (event.type === "usage" && !event.accounted)
      await request.onUsage?.({ ...event, operationKind: "setup", callId: event.callId || runId });
    if (event.type === "text") text += event.text;
    if (text.length > 10000 || ["tool", "takeover", "ask"].includes(event.type))
      throw Error("无效的路由响应");
    if (event.type === "done") {
      text = event.text || text;
      finished = true;
      break;
    }
  }
  stop.throwIfAborted();
  if (!finished || text.length > 10000) throw Error("路由未返回计划");
  return proposalSchema.parse(JSON.parse(text));
}
export function offlinePlan(message: string): Proposal {
  // Only a conversational answer can degrade into execution. No tool calls or delegation in fallback.
  const simple =
    /^(你好|您好|早上好|谢谢|hello|hi|thanks)[！!。.?？\s]*$/i.test(message.trim()) ||
    /^(什么是|请解释|解释一下|what is|explain )/i.test(message.trim());
  return {
    mode: simple ? "DIRECT" : "CLARIFY",
    intent: simple ? "普通问答" : "确认任务",
    confidence: 1,
    role: null,
    skills: [],
    capabilities: [],
    reason: "基础模型暂时未能返回有效的路由计划",
    question: simple ? "" : "任务尚未开始。请稍后重试，或请管理员检查路由基础模型。",
  };
}
// A request to apply an existing method is not permission to enqueue a practice run.
export function applySkillIntent(p: Proposal, message: string): Proposal {
  if (p.mode !== "DIRECT" && p.mode !== "ROLE_SWITCH") return p;
  if (
    !/(?:读取|使用|应用|调用|选用|选取|按岗位选择|skill_read)/iu.test(message) ||
    !/(?:技能|skill|只读|只使用)/iu.test(message)
  )
    return p;
  const positive = message.replace(
    /(?:不要|不需要|无需|不许|不得|禁止|不)(?:再|做|进行|提交|修改|保存|创建|训练|测试|练习|试练|调试|更新|完善|或|和|、)+/gu,
    "",
  );
  if (
    /(?:练习|试练|训练(?!的?技能)|调试|测试|试跑|试用一下|跑样例|演练|验证技能|试一下|试一试|试试|新建|生成技能|创建|修改|改写|保存|完善|优化|更新|开发|改进)/u.test(
      positive,
    )
  )
    return p;
  if (p.skillAction !== "practice") return p;
  const { skillAction: _action, ...read } = p;
  return {
    ...read,
    capabilities: [
      ...new Set([
        ...p.capabilities.filter((c) => c !== "skill_create" && c !== "skill_update"),
        "skill_read",
      ]),
    ],
    reason: "按现有技能完成业务任务，不修改技能或提交练习。",
  };
}

export function bindingKey(id: string | null) {
  if (!id) return null;
  if (id === "ROLE-001") return "personal-main";
  return id.startsWith("position/") ? id : `private/${id}`;
}
export function resolvePlanRole(roles: RouterContext["roles"], selected: string | null) {
  if (!selected) return roles.length === 1 ? roles[0] : undefined;
  const exact = roles.find((role) => role.id === selected);
  if (exact) return exact;
  // Accept a catalog key only if it maps uniquely to an active assignment.
  const keyed = roles.filter((role) => bindingKey(role.id) === selected);
  if (keyed.length === 1) return keyed[0];
  const named = roles.filter((role) => role.name === selected);
  return named.length === 1 ? named[0] : undefined;
}
// A question mark or a request to "only consult" cannot authorize a work order.
function asksForDelivery(text: string) {
  return text.split(/[，,；;。！？?!\n]/u).some((part) => {
    if (/(?:不用|无需|不必|不要|禁止|不得|不要求|不需要|不涉及|不安排|不派工|不执行)/u.test(part))
      return false;
    return /(?:指定复查人|逐项催办|承诺完成时间|回传交付件|(?:交给|安排|委托|请你|让它|替我|能否|能不能|可否|帮我|请把|请将).{0,60}(?:做完|改完|写完|交付给我|并交付|并回传|提交给我|完成并|负责执行|承接并))/u.test(
      part,
    );
  });
}

export function validatePlan(
  p: Proposal,
  context: RouterContext,
  plugin: ReturnType<typeof compileRouter>,
  fallback = false,
  message = "",
): Plan {
  const role = resolvePlanRole(context.roles, p.role);
  const mode: Mode = fallback
    ? p.mode
    : plugin.route({
        mode: p.mode,
        confidence: p.confidence,
        hasRole: !!role,
        needsTools: !!p.capabilities.length,
      });
  if (
    !(mode === "COLLABORATION" && !context.coordinator && asksForDelivery(message)) &&
    needsLocalAnswer({ ...p, mode }, message, context, mode === "CLARIFY")
  )
    return localAnswerPlan(p, context, fallback);
  const communication = mode === "COLLABORATION" || mode === "HANDOFF" || mode === "WORKFLOW";
  if (
    (p.requestKind === "delegate" || p.requestKind === "workflow") &&
    context.coordinator === false
  ) {
    return {
      ...p,
      mode,
      schema: 1,
      status: "blocked",
      role: null,
      roleName: null,
      skills: [],
      capabilities: [],
      fallback,
      reason:
        p.requestKind === "workflow"
          ? "当前 Bot 没有工作流协调权。请回到本空间的主 Bot 或 AI 组织负责人会话，由它统一安排工作流。"
          : delegationGuidance,
      question: "",
    };
  }
  if (
    mode === "COLLABORATION" &&
    (asksForDelivery(message) || asksForDelivery(p.contactText ?? ""))
  ) {
    // Never promote an ambiguous consultation to an automatic dispatch.
    const denied = !context.coordinator;
    return {
      ...p,
      mode: denied ? "HANDOFF" : "CLARIFY",
      requestKind: "delegate",
      schema: 1,
      status: denied ? "blocked" : "clarify",
      role: null,
      roleName: null,
      skills: [],
      capabilities: [],
      fallback,
      reason: denied ? delegationGuidance : "咨询内容包含交付要求，尚未发送。",
      question: denied
        ? ""
        : "这条咨询包含交付要求。请确认是要正式派工，还是只了解对方的职责或进度？",
    };
  }
  const expected =
    mode === "HANDOFF" ? "delegate" : mode === "COLLABORATION" ? "consult" : "workflow";
  if (communication && p.requestKind && p.requestKind !== expected) {
    return {
      ...p,
      mode: "CLARIFY",
      schema: 1,
      status: "clarify",
      role: null,
      roleName: null,
      skills: [],
      capabilities: [],
      fallback,
      reason: "意图与执行动作不一致",
      question: "你想向另一个 Bot 了解情况，还是请它承担并交付一项任务？",
    };
  }
  if (communication && context.peers !== undefined) {
    const peer = context.peers.find((candidate) => candidate.id === p.contactId);
    const delegate = mode !== "COLLABORATION";
    const denied = delegate && !context.coordinator;
    const ambiguous =
      !denied &&
      mode !== "WORKFLOW" &&
      !(delegate && p.contactId === "openhands") &&
      (!peer || !p.contactText?.trim());
    return {
      ...p,
      mode,
      schema: 1,
      role: null,
      roleName: null,
      skills: [],
      capabilities: [],
      fallback,
      status: denied ? "blocked" : ambiguous ? "clarify" : "coordinate",
      reason: denied ? delegationGuidance : p.reason,
      question: ambiguous
        ? context.peers.length
          ? "请指定要联系的 Bot 和希望它处理的问题。当前可以联系：" +
            context.peers.map((bot) => bot.name).join("、")
          : "当前会话没有可联系的其他 Bot。请在私人空间确认 Bot 配置。"
        : p.question,
    };
  }
  return actionPlan(p, context, mode, fallback, message);
}

export function localAnswerPlan(p: Proposal, context: RouterContext, fallback: boolean): Plan {
  return actionPlan(
    {
      mode: "DIRECT",
      requestKind: "answer",
      role: resolvePlanRole(context.roles, p.role)?.id ?? null,
      intent: "本轮由当前 Bot 直接答复",
      confidence: p.confidence,
      reason: "结合当前会话答复，未授权跨 Bot 操作。",
      question: "",
      skills: [],
      capabilities: [],
    },
    context,
    "DIRECT",
    fallback,
  );
}

function actionPlan(
  p: Proposal,
  context: RouterContext,
  mode: Mode,
  fallback: boolean,
  message = "",
): Plan {
  const role = resolvePlanRole(context.roles, p.role);
  const key = bindingKey(role?.id ?? null);
  const candidates = context.skills.filter((s) => s.role === key);
  const required = candidates.filter((s) => s.required);
  const requested = p.skills.map((s) =>
    candidates.find((a) => a.id === s.id && a.version === s.version),
  );
  const skills = [
    ...new Map(
      [...required, ...requested].flatMap((s) => (s ? [[`${s.id}/${s.version}`, s] as const] : [])),
    ).values(),
  ];
  const proposed = mode === "CLARIFY" ? [] : [...new Set(p.privateMethods ?? [])];
  // Some classifiers repeat the editing target as a business method. Only normalize
  // one explicit, unambiguous target already available in the selected role.
  const target = proposed[0];
  const editingTarget =
    !!target &&
    proposed.length === 1 &&
    !fallback &&
    !!role &&
    (mode === "DIRECT" || mode === "ROLE_SWITCH") &&
    (!p.requestKind || p.requestKind === "answer") &&
    p.skillAction === "revise" &&
    /修改|改写|更新|完善|修订/u.test(message) &&
    !/(?:不要|不用|禁止|不许|不得|无需|不能|别|不需要|不)\s*(?:再|做|进行|实际|直接)?\s*(?:修改|改写|更新|完善|修订|保存)/u.test(
      message,
    ) &&
    message.toLowerCase().includes(target.toLowerCase()) &&
    context.privateRoleMethods?.filter((m) => m.role === key && m.name === target).length === 1;
  const methods = editingTarget ? [] : proposed;
  const invalidMethod =
    methods.length > 0 &&
    (fallback ||
      !!p.skillAction ||
      !role ||
      (mode !== "DIRECT" && mode !== "ROLE_SWITCH") ||
      methods.some(
        (name) => !context.privateRoleMethods?.some((m) => m.role === key && m.name === name),
      ));
  const authoring =
    !fallback && (mode === "DIRECT" || mode === "ROLE_SWITCH") && p.skillAction
      ? p.skillAction === "inspect"
        ? ["skill_read"]
        : ["skill_read", p.skillAction === "create" ? "skill_create" : "skill_update"]
      : [];
  const capabilities = [
    ...new Set([
      ...p.capabilities,
      ...authoring,
      ...(methods.length ? ["skill_read"] : []),
      ...skills.flatMap((s) => s.capabilities),
    ]),
  ];
  const denied = capabilities.filter((c) => !context.tools.includes(c));
  const reason =
    key && context.unavailableRequiredRoles?.includes(key)
      ? "岗位必需技能当前不可用"
      : invalidMethod
        ? "所选私人技能与本次任职不匹配，请按岗位拆分任务或重新选择技能"
        : fallback && capabilities.length
          ? "基础模型暂不可用，无法执行工具操作"
          : (p.role && !role) || (mode === "ROLE_SWITCH" && !role)
            ? "岗位任职已失效或不属于当前 Bot"
            : requested.includes(undefined)
              ? "请求的技能版本当前不可用"
              : denied.length
                ? `缺少所需能力：${denied.join("、")}`
                : null;
  const status = reason
    ? "blocked"
    : (context.roles.length > 1 && !role) || mode === "CLARIFY"
      ? "clarify"
      : ["HANDOFF", "WORKFLOW", "COLLABORATION"].includes(mode)
        ? "coordinate"
        : "ready";
  return {
    ...p,
    schema: 1,
    mode,
    ...(p.privateMethods ? { privateMethods: methods } : {}),
    role: role?.id ?? p.role,
    question:
      !p.role && !role && context.roles.length > 1
        ? `本次以哪个岗位执行？${context.roles.map((r) => r.name).join("、")}`
        : p.question,
    roleName: role?.name ?? null,
    fallback,
    reason: reason ?? p.reason,
    status,
    skills: skills.map(({ id, version }) => ({ id, version })),
    capabilities,
  };
}
