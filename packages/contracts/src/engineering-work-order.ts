import { z } from "zod";

export const EngineeringKind = z.enum(["fix-readme-bom", "add-boundary-test"]);
export type EngineeringKind = z.infer<typeof EngineeringKind>;
const field = z.string().trim().min(1).max(2000).regex(/^[^\u0000]*$/);
export const EngineeringWorkOrder = z.strictObject({
  objective: field,
  deliverable: field,
  acceptance: field,
});
export type EngineeringWorkOrder = z.infer<typeof EngineeringWorkOrder>;

// Operations and repository paths come from the agreed Gateway profile.
// Free text describes the requested work and cannot add an operation.
export function engineeringTask(order?: EngineeringWorkOrder) {
  const operations = ["read", "modify", "test", "commit"];
  if (!order) return { kind: "fix-readme-bom" as const, operations };
  return {
    kind: "add-boundary-test" as const,
    operations,
    target_file: "test_readme_title.py",
    case: { function: "readme_title", input: "", expected: "" },
    work_order: EngineeringWorkOrder.parse(order),
  };
}

export function chatBoundaryOrder(text: string) {
  const match = /^空输入边界测试[：:]\s*([\s\S]+?)\n交付(?:物|成果)[：:]\s*([\s\S]+?)\n(?:验收|完成)标准[：:]\s*([\s\S]+)$/u.exec(text.trim());
  if (!match) return null;
  const result = EngineeringWorkOrder.safeParse({objective:match[1], deliverable:match[2], acceptance:match[3]});
  return result.success ? result.data : null;
}
