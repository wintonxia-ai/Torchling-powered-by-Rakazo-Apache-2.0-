export const organizationCreator = Object.freeze({
  name: "torchling-org-creator",
  runtime_capability: "prompt-only",
  description: "本人希望建立私人协作组织、分配成员或设计流程",
  body: "从本人主助手核对目标、交付边界、异常即停条件和本人具名复核。用 propose_ai_org 拟建含负责人在内一至五岗的组织，建组只扣组织额度。请在组织主助手用 propose_org_member_assign 追加或编入成员，优先复用。用 propose_org_workflow 提交流程，交付前须由本人复核。仅生成提案，待本人在独立确认卡核准后依据回执报告。",
});
export const metaCreationSkills = Object.freeze({
  "torchling-bot-creator": {
    runtime_capability: "prompt-only",
    description: "用户明确要求创建长期私人助手或调整岗位",
    body: "先用 list_fleet 查重，能复用就说明差异。预览姓名、人设、岗位六栏、技能、权限子集与例行安排。默认私人，公共或项目岗转管理员审批。禁止子助手继续创建。只有本人在独立确认卡逐项核准且服务端校验通过才能执行，无回执只交草稿。",
  },
  "torchling-skill-creator": {
    runtime_capability: "prompt-only",
    description: "用户希望把反复出错的工作教成可复用技能",
    body: "先按名称用 skill_read 查重，收集一至两个真实 RED 失败样本。原流程已正确就停止。简介只写触发症状，正文写可执行的正向步骤，全文不超过 120 行和 8 KiB。用同一 practiceInput 分别做 A/B 练习，列出原失败和 expectedOutput，未实测不得报通过。展示差异，等待本人独立确认。",
  },
  "torchling-routine-orchestrator": {
    runtime_capability: "prompt-only",
    description: "用户要为指定助手编排定期交付或提醒",
    body: "先查已有例行及投递对象。预览触发时间、时区、到期日、幂等键、去重条件和预算。连续失败至多三次或预算用完即停并通知本人。仅在投递权限、熔断与幂等均已核实且本人独立确认后执行。",
  },
} as const);
export type MetaIntent = keyof typeof metaCreationSkills;
