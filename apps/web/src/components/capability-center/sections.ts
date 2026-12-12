export const capabilityCenterName = "Torchling能力中心";
export const capabilitySections = [
  { key: "templates", label: "Bot模板" },
  { key: "role-workbench", label: "岗位工作台" },
  { key: "enterprise-rules", label: "企业规范" },
  { key: "role-library", label: "岗位模板库" },
  { key: "skills", label: "技能中心" },
  { key: "integrations", label: "应用中心" },
  { key: "workflows", label: "工作流管理" },
  { key: "ai-organizations", label: "AI 组织管理" },
] as const;
export type CapabilitySection = (typeof capabilitySections)[number]["key"];
export function isCapabilitySection(kind: string): kind is CapabilitySection {
  return capabilitySections.some((section) => section.key === kind);
}
