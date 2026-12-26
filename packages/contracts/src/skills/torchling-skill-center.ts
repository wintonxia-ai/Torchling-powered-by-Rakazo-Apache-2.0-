import type { SkillMountPolicy } from "./skill-mount-policy.js";

export type TorchSkillCase = {
  id: string;
  type: string;
  title: string;
  input: string;
  expected: string[];
};
export type TorchSkillFinding = { level: "review" | "block"; code: string; text: string };
export type TorchSkillPackage = {
  id: string;
  name: string;
  slug: string;
  version: string;
  description: string;
  category: string;
  sourcePath: string;
  digest: string;
  cases: TorchSkillCase[];
  findings: TorchSkillFinding[];
  files: Record<string, string>;
  manifest: {
    metadata: { source: string; maintainer: string; status: string; tags: string[] };
    applicability: { organizations: string[]; roles: string[]; task_types: string[] };
    activation: { mode: string; triggers: string[]; priority: string };
    execution: { inputs: { required: string[]; optional: string[] }; outputs: string[] };
    dependencies: { skills: string[]; policies: string[]; references: string[] };
    tool_requirements: { suggested: string[]; required: string[] };
    quality: { completion_conditions: string[] };
  };
};
export type TorchSkillSummary = Pick<
  TorchSkillPackage,
  "id" | "version" | "name" | "description" | "category" | "digest" | "slug"
> & {
  mountPolicy?: SkillMountPolicy;
  consumesSlot?: boolean;
  mode: string;
  state: "draft" | "submitted" | "approved" | "rejected";
  active: boolean;
  installed: boolean;
  blocked: boolean;
};
export type TorchSkillEvent = {
  seq: number;
  actor: string;
  action: string;
  caseId: string | null;
  runId?: string | null;
  outputHash?: string | null;
  verifiedOutput?: boolean;
  result: "pass" | "fail" | null;
  note: string;
  createdAt: string;
};
export type TorchSkillLoad = { bot: string; run: string; outcome: string; createdAt: string };
export type TorchSkillDetail = {
  item: TorchSkillPackage;
  readOnly?: boolean;
  history: TorchSkillEvent[];
  loads: TorchSkillLoad[];
  trials?: {
    id: string;
    caseId: string;
    state: string;
    model: string | null;
    output: string | null;
    sha256: string | null;
  }[];
  revision: number;
  canReview: boolean;
  privateSpace: boolean;
  activeVersion: string | null;
  installed: boolean;
};
export type TorchSkillCatalog = { items: TorchSkillSummary[]; canReview: boolean };
