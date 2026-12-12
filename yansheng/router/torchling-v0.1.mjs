// Torchling execution router. The host provides the current Bot's verified context.
export const version = "0.1";
export const instructions = "识别当前请求的目标。普通问答优先 DIRECT。仅从有效任职中选择岗位，兼岗时使用 ROLE_SWITCH。需要其他岗位参与时选 COLLABORATION，超出职责选 HANDOFF，多阶段且需要编排选 WORKFLOW。目标或关键输入不清时选 CLARIFY 并填写要问的问题。只列完成请求所需的岗位技能和工具。标明缺失的工具，不得以其他工具代替。";

export function route(plan) {
  return plan.confidence < 0.55 ? "CLARIFY" : plan.mode;
}

