import { z } from "zod";

export const roleTemplateFields = [
  { key: "category", label: "岗位分类", group: "岗位定义" },
  { key: "description", label: "服务对象与岗位定位", group: "岗位定义" },
  { key: "objective", label: "工作目标", group: "岗位定义" },
  { key: "boundaries", label: "决策边界（自主决定、需确认和禁止事项）", group: "职责与边界" },
  { key: "deliverables", label: "标准交付成果", group: "成果与验收" },
  { key: "quality", label: "成果质量和完成标准", group: "成果与验收" },
  { key: "competencies", label: "任职能力要求", group: "适用与协作" },
  { key: "handoff", label: "输入、协作岗位与交接方式", group: "适用与协作" },
  { key: "scope", label: "适用范围与任职模式", group: "适用与协作" },
  { key: "policyRefs", label: "专项规范引用", group: "按需引用" },
  { key: "workflowRefs", label: "工作流或协作接口引用", group: "按需引用" },
  { key: "compatibility", label: "补充版本兼容要求", group: "按需引用" },
] as const;

type TextKey = (typeof roleTemplateFields)[number]["key"];
const text = z.string().trim().max(1500).refine(value => !value.includes("\0"));
const textFields = Object.fromEntries(roleTemplateFields.map(field => [
  field.key, field.group === "按需引用" ? text : text.min(1),
])) as Record<TextKey, typeof text>;
const skillRef = z.strictObject({ id: text.min(1).max(160), version: text.min(1).max(100) });
export const RoleTemplateDefinitionSchema = z.strictObject({
  ...textFields,
  version: z.literal("V1.0"),
  requiredSkills: z.array(skillRef).max(50),
  recommendedSkills: z.array(skillRef).max(50),
});
export type RoleTemplateDefinition = z.infer<typeof RoleTemplateDefinitionSchema>;
