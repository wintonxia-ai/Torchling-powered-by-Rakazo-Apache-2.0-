import { z } from "zod";
export const industryId = z.enum(["office", "technology", "project"]);
export type IndustryId = z.infer<typeof industryId>;
export const industryChoices = {
  office: { title: "通用办公", recommendation: "办公助理、资料整理与标准协作交付流" },
  technology: { title: "科技研发", recommendation: "研发、测试与工程复核。工程技能依现有授权启用" },
  project: { title: "工程项目交付", recommendation: "项目负责人、里程碑与验收交付模板" },
} as const;
