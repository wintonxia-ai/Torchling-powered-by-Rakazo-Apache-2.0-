import { WorkApiError } from "../api";
import type { DecisionAnswer, ExternalWriteback, WorkDecisionRecord } from "./types";

const messages: Record<string, string> = {
  MICROGRID_GATE_INCOMPLETE: "两关凭证缺失或已过期，请重新验证并发起新决策。",
  DISCLAIMER_ACK_REQUIRED: "请先阅读并勾选权责说明。",
  INVALID_DECISION_SCHEMA: "请选择批准或驳回。",
  INVALID_IDEMPOTENCY_KEY: "答复标识无效，请重新打开决策。",
  INVALID_SPACE_HEADER: "请重新选择工作空间。",
  INVALID_INPUT: "请核对决策内容。",
  INVALID_CALLBACK: "回调配置无效，请联系管理员。",
  UNAUTHENTICATED: "登录已过期，请重新登录。",
  ACL_EPOCH_STALE: "权限已变化，请重新进入空间。",
  IDENTITY_CONFIRMATION_REQUIRED: "尚未确认身份，未提交决策。",
  FORBIDDEN: "当前同事无权处理此决策。",
  INVALID_ORIGIN: "请从企业工作台重新进入。",
  RESOURCE_OUT_OF_SCOPE: "目标资源超出授权范围。",
  VERSION_CONFLICT: "决策版本已变化，请刷新后重新核对。",
  IDEMPOTENCY_KEY_REUSED: "答复标识已使用，请刷新后核对结果。",
  DECISION_NOT_OPEN: "决策已关闭，请查看最新状态。",
  BODY_TOO_LARGE: "答复过长，请精简后重试。",
  JSON_REQUIRED: "答复格式有误，请重新打开决策。",
  TOOL_FAILED: "验证工具暂不可用，请稍后重试。",
  SERVICE_OFFLINE: "服务已下线，暂时无法处理。",
};

export function decisionFailure(status: number, code?: string) {
  return new WorkApiError(
    (code && Object.hasOwn(messages, code) && messages[code]) || "决策请求未完成，请重试。",
    status,
    code,
  );
}

export function gatePassed(writeback: ExternalWriteback, now: number) {
  if (writeback.decisionKind !== "microgrid_control") return true;
  const gate = writeback.gate;
  return (
    writeback.requiresConfirmIdentity &&
    !!gate &&
    gate.staticCheck.pass &&
    gate.simulation.pass &&
    gate.staticCheck.checkId === gate.simulation.checkId &&
    gate.staticCheck.scriptSha256 === gate.scriptSha256 &&
    gate.simulation.scriptSha256 === gate.scriptSha256 &&
    Date.parse(gate.expiresAt) > now
  );
}

// Whitelist the wire fields, including on the retry after an identity challenge.
export function answerBody(decision: WorkDecisionRecord, answer: DecisionAnswer) {
  const { expectedVersion, selectedOptionIndex, customReply } = answer;
  const external = decision.externalWriteback;
  if (!external) return { expectedVersion, selectedOptionIndex, customReply };
  if (external.writebackStatus !== "pending_decision")
    throw decisionFailure(409, "DECISION_NOT_OPEN");
  if (expectedVersion !== decision.version) throw decisionFailure(409, "VERSION_CONFLICT");
  if ((selectedOptionIndex !== 0 && selectedOptionIndex !== 1) || customReply != null)
    throw decisionFailure(400, "INVALID_DECISION_SCHEMA");
  if (selectedOptionIndex === 0) {
    if (!gatePassed(external, Date.now())) throw decisionFailure(400, "MICROGRID_GATE_INCOMPLETE");
    if (external.requiresDisclaimerAck) {
      if (answer.disclaimerAcknowledged !== true)
        throw decisionFailure(400, "DISCLAIMER_ACK_REQUIRED");
      return { expectedVersion, selectedOptionIndex, disclaimerAcknowledged: true };
    }
  }
  return { expectedVersion, selectedOptionIndex };
}
