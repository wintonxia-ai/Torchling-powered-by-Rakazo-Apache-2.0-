export const organizationCreator = Object.freeze({
  id: "platform:gov:org-creator",
  name: "torchling-org-creator",
  index: "建 AI 组织先用 skill_read 读取 torchling-org-creator，治理变更须本人确认。",
  runtime_capability: "prompt-only",
  description: "在私人主 Bot 起草 AI 组织、成员和流程方案，须本人确认。",
  body: "从本人主助手核对目标、交付边界、异常即停条件和本人具名复核。仅限本轮已提供的工具，缺少工具时只交草稿并说明限制。用 propose_ai_org 拟建含负责人在内一至五岗的组织，建组只扣组织额度。请在组织主助手用 propose_org_member_assign 追加或编入成员，优先复用。用 propose_org_workflow 提交流程，交付前须由本人复核。仅生成提案，待本人在独立确认卡核准后依据回执报告。",
});
