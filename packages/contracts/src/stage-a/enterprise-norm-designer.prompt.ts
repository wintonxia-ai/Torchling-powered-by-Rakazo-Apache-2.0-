export const enterpriseNormDesigner = Object.freeze({
  id: "builtin:enterprise-norm-designer",
  name: "企业规范设计技能",
  slug: "torchling-enterprise-norm-designer",
  index:
    "调整企业规范先用 skill_read 读取 torchling-enterprise-norm-designer，提交企业规范确认卡。",
  runtime_capability: "prompt-only",
  description: "管理员在私人主 Bot 设计企业规范并提交确认卡。",
  body: [
    "仅管理员在私人主 Bot 按 4 步调整规范：",
    "1. 查现行：调 inspect_personal_governance_state（按需 policy_read），结合对话明确增删意见。",
    "2. 精简：守 D1 红线（硬规≤5条、摘要≤300字），留底线去套话合冲突，标题禁带（默认 v1.0），禁取消审批或允许越权泄密。",
    "3. 提提案：必调 propose_enterprise_standard_update（publish），自动 HCL 预检并递增版本号，免手写。",
    "4. 报对比：简明列改前 vs 改后要点，提示点确认卡「确认生效」热生效，随时可回滚或恢复默认。",
  ].join("\n"),
});
