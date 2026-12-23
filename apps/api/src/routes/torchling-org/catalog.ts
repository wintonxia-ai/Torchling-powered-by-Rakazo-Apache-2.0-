import roles from "@rakazo/contracts/role-templates.v1.json" with { type: "json" };
import { BOT_TEMPLATES, projectPresetCatalog } from "@rakazo/core";
import { z } from "zod";

const field = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\0"));
export const family = z.enum(["norms", "bot-templates", "role-templates", "ai-org-templates"]);
export const botSeed = field(20).refine(
  (id) => id !== "BOT-001" && BOT_TEMPLATES.some((t) => t.id === id && t.profile),
);
const seat = z.strictObject({ name: field(80), template: botSeed });
export const design = z.strictObject({
  name: field(80),
  body: field(32000),
  notes: field(4000),
  base: field(80),
  members: z.array(seat).max(16),
});
export type Design = z.infer<typeof design>;
export type Family = z.infer<typeof family>;
type Item = { id: string; family: Family; revision: number; design: Design };
function standard(id: string, name: string, notes: string, body: string): Item {
  return { id, family: "norms", revision: 1, design: { base: id, name, body, notes, members: [] } };
}
function blueprint(
  id: string,
  name: string,
  body: string,
  notes: string,
  seats: [string, string][],
): Item {
  return {
    id,
    family: "ai-org-templates",
    revision: 1,
    design: {
      name,
      body,
      notes,
      base: id,
      members: seats.map(([template, label]) => ({ template, name: label })),
    },
  };
}
// Version-one keys remain immutable for old imports, system setup and historical copies.
export const presetCatalog = projectPresetCatalog;
/** @deprecated For exact legacy reference resolution only. */
export const platformCatalog: Item[] = [
  standard(
    "handover",
    "研发交付与变更管理",
    "研发、产品及参与交付的 Bot",
    `一、立项时记录需求来源、负责人、预期产出与验收条件。变更范围需由需求方确认。
二、每份交付附可复现的测试步骤、适用环境、失败记录和回退方案。开发与验收分工独立。
三、发布前核验依赖、数据迁移及回退窗口，负责人确认后执行。发生异常先暂停后续发布，保存现场并通知受影响团队。
四、交付后一周内复盘遗漏项，形成责任清单和跟踪日期。`,
  ),
  standard(
    "privacy",
    "客户资料与隐私处理",
    "全体同事和处理客户资料的 Bot",
    `一、收集前明确用途、最小字段和使用期限，按项目隔离原始资料。缺少授权时暂停处理并向资料负责人核实。
二、共享报表仅包含业务必需信息，样例和截图使用脱敏数据。导出前核对接收人、渠道和有效期。
三、外发和扩大访问范围须经资料负责人批准并留存记录。发现误发立即报告，撤销共享并记录影响范围。
四、项目结束后按留存约定复核权限，归档或移除到期副本。`,
  ),
  standard(
    "coordination",
    "跨部门协作与会议纪要",
    "所有业务部门与协作 Bot",
    `一、发起协作时列明待决问题、背景、时限和唯一跟进人。资料链接须对参会者可见。
二、会议结论逐条区分已决定、待验证与存在分歧的事项。记录依据、责任人和完成日期，标明未到场的确认人。
三、纪要当日发回参会者核对，涉及预算、采购、人事的结论仍按相应审批流程办理。
四、到期前核对结果，延期需说明原因、影响与新计划。结项后合并重复记录并保留原始决议。`,
  ),
  standard(
    "quality",
    "分析报告与证据复核",
    "研究、经营分析、质量管理及支持 Bot",
    `一、分析前注明数据时间范围、统计口径、样本选择和缺失值处理方法。重要数字须能追溯到原始记录。
二、交付中分开列示事实、假设和建议，披露样本局限、冲突证据和不确定性。
三、关键结论由另一名复核者独立重算，记录差异及原因。数据过期或口径变化时停止引用旧结论。
四、报告修订应保留版本、修改人及变更摘要，向已收到旧版的负责人同步更正。`,
  ),
  ...BOT_TEMPLATES.filter((t) => botSeed.safeParse(t.id).success).map((t) => ({
    id: t.id,
    family: "bot-templates" as const,
    revision: t.version,
    design: {
      name: t.name,
      body: t.instructions,
      base: t.id,
      members: [],
      notes: t.profile?.recommendedSkills.map((s) => s.name).join("、") || t.description,
    },
  })),
  ...roles.roles.map((r) => ({
    id: r.id,
    family: "role-templates" as const,
    revision: 1,
    design: {
      name: r.name,
      body: [r.objective, ...r.responsibilities, r.deliverables].join("\n"),
      base: r.id,
      members: [],
      notes: [r.boundaries].flat().join("\n"),
    },
  })),
  blueprint(
    "product",
    "产品交付小组",
    "从需求访谈到验收。协调官维护范围与里程碑，产品岗整理用户故事，研发岗提交变更和回退说明，验证岗独立复核每条验收条件。存在阻断项时暂停发布并向负责人报告。",
    "每次迭代交付需求清单、变更记录与验收报告。",
    [
      ["BOT-002", "交付协调官"],
      ["BOT-004", "产品规划 Bot"],
      ["BOT-005", "核心研发 Bot"],
      ["BOT-007", "测试验证 Bot"],
    ],
  ),
  blueprint(
    "research",
    "市场研究小组",
    "先界定研究问题与时间范围，再交叉核验独立来源。分析岗整理样本和反例，内容岗撰写简报，协调官检查可追溯性后提交。无法核实的判断标为假设。",
    "每周提交证据表、竞品简报和待验证问题。",
    [
      ["BOT-002", "研究协调官"],
      ["BOT-003", "市场分析 Bot"],
      ["BOT-008", "简报编辑 Bot"],
    ],
  ),
  blueprint(
    "improve",
    "持续改进小组",
    "依据已授权的任务反馈定位反复出现的问题。研究岗提出改进假设，工程岗在独立副本中验证，评测岗按相同指标比较结果。协调官汇总收益与风险，交由同事决定是否采纳。",
    "未经确认保留原流程。每次试验保留证据、影响范围与回退步骤。",
    [
      ["BOT-E01", "进化协调官"],
      ["BOT-E04", "进化研究 Bot"],
      ["BOT-E03", "进化工程 Bot"],
      ["BOT-E02", "独立评测 Bot"],
    ],
  ),
];
export function validDesign(kind: Family, item: Design) {
  if (kind === "norms") return item.notes.length <= 500;
  if (kind === "ai-org-templates")
    return item.members.length >= 2 && item.body.length <= 4000 && item.name.length <= 60;
  if (kind === "role-templates")
    return roles.roles.some((r) => r.id === item.base) && item.body.length <= 1500;
  return botSeed.safeParse(item.base).success && item.body.length <= 16000;
}
