import type { ConnectorTool } from "@rakazo/adapter-kit";
import type { EvolutionKind } from "@rakazo/db/stage-a";
import { EvolutionError, personalInspectInput, proposalInputs } from "@rakazo/db/stage-a";
import { z } from "zod";
import { orgProposalTools } from "../../tools/builtin-fleet.tool-definition.js";

const examples = {
  create_ai_org: {
    name: "网站设计中心",
    positioning: "承接网站设计",
    charter: "优先验证可用性",
    leader: { templateId: "BOT-004" },
    initialMembers: [{ templateId: "BOT-005" }],
    summary: "建立设计组织",
  },
  org_charter: {
    targetOrgId: "66666666-6666-4666-8666-666666666666",
    charter: "新增交付验收原则",
    rationale: "明确验收范围",
    summary: "更新组织纲领",
  },
  enterprise_standard: {
    mode: "publish",
    title: "企业安全与协作底线规范",
    content:
      "1. 严禁外泄商业秘密、客户资料及密钥凭据。\n2. 对外发送、删除正式数据及资金动作须人工审批。",
    rationale: "按管理员意见更新企业底线条款",
    summary: "发布企业规范",
  },
  workflow: {
    mode: "create",
    name: "交付流",
    purpose: "检查交付",
    routeSource: "order",
    summary: "新增交付核验",
    reviewNodeId: "check",
    nodes: [
      {
        nodeId: "check",
        name: "核验",
        assigneeBotId: "bot-id",
        duty: "核对成果",
        entry: "收齐材料",
        handoff: "提交结论",
      },
      {
        nodeId: "deliver",
        name: "交付",
        assigneeBotId: "leader-id",
        duty: "归档签收",
        entry: "本人已核准",
        handoff: "交付完成",
      },
    ],
  },
  skill: {
    mode: "create",
    name: "核验",
    description: "检查材料",
    body: "逐项核对来源。",
    summary: "起草核验技能",
  },
  member_bot: {
    mode: "add",
    templateId: "BOT-003",
    name: "研究员",
    initialDuties: "整理依据",
    summary: "增加资料研究成员",
  },
  position: {
    targetBotId: "bot-id",
    changes: { positioning: "核验负责人" },
    rationale: "明确交付范围",
  },
};
export const inspectName = "inspect_org_evolution_state";
export const proposalNames = {
  workflow: orgProposalTools.workflow.name,
  skill: "propose_skill_draft",
  member_bot: orgProposalTools.member_bot.name,
  position: "propose_bot_position_update",
};
export const personalInspectName = "inspect_personal_governance_state";
export const allProposalNames = {
  ...proposalNames,
  create_ai_org: orgProposalTools.create_ai_org.name,
  org_charter: "propose_org_charter_update",
  enterprise_standard: "propose_enterprise_standard_update",
};
export const legacyAliases: Record<string, string> = {
  propose_create_ai_org: orgProposalTools.create_ai_org.name,
  propose_org_member_bot: orgProposalTools.member_bot.name,
};
const descriptions = {
  create_ai_org: orgProposalTools.create_ai_org.description,
  org_charter: "调整本人组织纲领。私人空间须提供 targetOrgId。",
  enterprise_standard:
    "仅企业管理员可发布或启停企业规范。发布时可省略 version 与 baseRevision，系统自动递增不冲突版本号并执行内置 HCL 冲突预检；标题勿附带（默认 v1.0）。启停用 toggle 和 enabled。",
  workflow: orgProposalTools.workflow.description,
  skill: "起草或升级技能，升级须给 skillId，可给 baseDigest。targetBotIds 指定挂载。",
  member_bot: orgProposalTools.member_bot.description,
  position: "提出岗位调整，技能索引只读。",
};
export const inspectInput = z.strictObject({});
export const isEvolution = (name: string) =>
  Object.hasOwn(legacyAliases, name) ||
  name === personalInspectName ||
  name === inspectName ||
  Object.values(allProposalNames).includes(name);
export function evolutionDefinition(kind?: EvolutionKind, personal = false): ConnectorTool {
  const schema = kind ? proposalInputs[kind] : personal ? personalInspectInput : inspectInput;
  return {
    name: kind ? allProposalNames[kind] : personal ? personalInspectName : inspectName,
    readOnly: !kind,
    description: kind
      ? descriptions[kind] +
        "仅生成待审草案，须负责人点击确认。示例 " +
        JSON.stringify(examples[kind])
      : personal
        ? "查看本人空间额度、组织摘要和成员模板。传 targetOrgId 仅查看指定组织纲领。示例 {}"
        : "仅查本组织当前成员、工作流、技能摘要与模板。示例 {}",
    inputSchema: { type: "object", ...z.toJSONSchema(schema, { target: "draft-7", io: "input" }) },
  };
}
export function evolutionFailure(error: unknown) {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const field = issue?.path.join(".") || "input";
    return {
      ok: false,
      status: 400,
      code: "INVALID_INPUT",
      field,
      expected:
        issue?.code === "unrecognized_keys"
          ? "仅允许定义中的字段"
          : field === "idempotencyKey"
            ? "可选 1-128 字符的非空标识（不含控制字符），或省略该字段"
            : "符合工具参数定义",
      reason: "参数格式有误。",
      nextAction:
        field === "idempotencyKey"
          ? "请省略 idempotencyKey 或改用 1-128 字符常规标识。"
          : "请按示例校正字段。",
      retryable: true,
    };
  }
  const e =
    error instanceof EvolutionError
      ? error
      : new EvolutionError(409, "UNAVAILABLE", "当前无法核验草案。");
  return {
    ok: false,
    status: e.status,
    code: e.code,
    reason: e.message,
    nextAction: e.nextAction,
    retryable: e.status === 400,
  };
}
