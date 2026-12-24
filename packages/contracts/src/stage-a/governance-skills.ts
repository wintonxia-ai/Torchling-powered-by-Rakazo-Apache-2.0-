export { enterpriseNormDesigner } from "./enterprise-norm-designer.prompt.js";
export * from "./industry-profile.js";
export { organizationCreator } from "./org-creator.prompt.js";
export * from "./published-policy.js";

// Shared public catalog. Publishing, eligibility and read receipts stay on the server.
function definition(
  skill: string,
  name: string,
  shortPurpose: string,
  description: string,
  guide: string,
  explanation = "",
) {
  // Display notes do not change the mounted version or invalidate existing receipts.
  return Object.freeze({
    skill,
    name,
    shortPurpose,
    description,
    guide: guide + explanation,
    canonicalGuide: guide,
  });
}

export const governanceSkillCatalog = Object.freeze([
  definition(
    "platform:gov:create-ai-org",
    "【平台内置】建立 AI 组织",
    "澄清定位纲领成员并起草建组织确认卡",
    "明确组织目标、初始纲领和成员分工。",
    "先问清业务目标、组织定位、初始纲领与首任主 Bot 的职责。请从私人主 Bot 核对本人剩余空间及可用模板，选一名主 Bot 和至多 4 名初始成员，明确具名的人类复核人、止损和交付边界，逐一确认名称与分工。列清参考工作流的节点、交接与责任人。建组织只初始化默认内部流，定制流程须另行审查确认。起草建组织确认卡，待本人确认后再报告建成。",
  ),
  definition(
    "platform:gov:recruit-org-bot",
    "【平台内置】建立与编入 Bot",
    "核模板权限费用并起草成员编入确认卡",
    "建立 Bot 或编入已有 Bot，核对权限和费用。",
    "确认组织人数不足 16，再核对模板和已有候选。禁止 BOT-001、ROLE-009 和 ROLE-010。区分新建与编入已有 Bot，如实列出已有工具、应用与云盘授权，切勿承诺未核实的最小权限。说明统一费用池和成员职责，交由负责人核对成员编入确认卡。",
  ),
  definition(
    "platform:gov:design-position-six",
    "【平台内置】设计岗位六栏",
    "按六栏与8192上限起草岗位优化确认卡",
    "明确岗位职责、边界、验收标准和技能要求。",
    "依次核对岗位定位、核心职责、边界与禁区、交付与验收标准、必备技能索引和负责人补充口径。第五栏联动生成，禁止手写。含标题与索引总计不得超过 8192 字，超限请协商精简并完整保留边界与验收标准。外链岗位不得改动私人本体。以岗位优化确认卡展示差异。",
  ),
  definition(
    "platform:gov:charter-and-standards",
    "【平台内置】起草与调整企业规范与组织纲领",
    "分清规范与纲领原则导向版本化起草",
    "按权限调整组织纲领或调整企业规范。",
    "企业统一规范规定全企业原则性底线，仅企业管理员可在本人私人主 Bot 中起草新版本或启停，普通同事只读已启用版本。AI 组织纲领由有权负责人在组织主 Bot 或私人主 Bot 提出修订。仅按需读取目标全文，按原则、适用范围与修订理由起草，核实基准版本后提交确认卡。日常对话不常驻制度全文。",
  ),
  definition(
    "platform:gov:internal-workflow",
    "【平台内置】内部工作流规划与优化",
    "规划节点路由锁版审查并起草流程确认卡",
    "优化内部工作流，明确节点负责人和交接条件。",
    "拆分 1 至 16 个节点，逐一列出在任责任人、职责、准入和交接条件。新建禁用 default 路由，cross 只承接外部转入，不授予跨组织启动权。在途任务锁定原物理版本。核对流程变更及 05、08 意图审查要求，再提交内部工作流确认卡。",
    "参数说明：default 为默认路由，cross 为跨组织转入路由。",
  ),
  definition(
    "platform:gov:skill-authoring",
    "【平台内置】技能编写与换版迭代",
    "规范正文摘要扩权核准并起草技能确认卡",
    "编写或更新技能，核对适用范围和授权。",
    "编写有明确用途、步骤和验收条件的 SKILL.md，正文至多 90000 字。升级前核对原 64 位 SHA-256。逐项说明私人、组织及跨空间的适用范围，扩权须独立核准且默认不勾选。remount=false 会使旧挂载失效。提交技能确认卡，生效后下一轮须重新调用 skill_read 真读。",
    "参数说明：SKILL.md 为技能文档，SHA-256 为内容摘要，remount=false 表示不重新挂载，skill_read 用于读取技能正文。",
  ),
  definition(
    "platform:gov:structured-decision",
    "【平台内置】结构化决策呈报",
    "遇分歧风险或人工拍板必调决策工具给2至4方案与1推荐",
    "遇关键分歧、风险取舍或人工拍板节点时，提交结构化决策供负责人一键拍板。",
    "凡属建立组织或 Bot、编入 Bot、调整岗位六栏、调整工作流、编写技能、修订规范与纲领等平台治理变更，仍须严格使用前 6 项治理技能与对应确认卡。work_request_decision 仅用于业务执行分歧、风险取舍与人工拍板节点，二者不可混用。已绑定工作单的业务任务或工作流遇到路径分歧、成本与风险取舍、需求范围不明或人工拍板节点时，严禁只在对话里抛开放问答题，必须调用 work_request_decision：用 140 字以内点明核心问题，用大白话交代背景，给 2 至 4 个互斥对比方案（含标题与一句话利弊后果）与 1 个明确推荐项，挂入任务中心「需要我」收件箱。日常闲聊、信息查询、无分歧常规任务或未绑定有效工作单时禁止调用该工具。提交后简短告知并等待决策回执再按选定方案续推。",
  ),
]);
