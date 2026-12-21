import { z } from "zod";
import { hasNoNulByte } from "../ids.js";

export const governanceStatusTier = z.enum([
  "digest_intact",
  "evidence_satisfied",
  "independent_eval_passed",
  "owner_approved",
]);
export type GovernanceStatusTier = z.infer<typeof governanceStatusTier>;
export const governanceStatusLabels = {
  digest_intact: "摘要完整",
  evidence_satisfied: "证据要求满足",
  independent_eval_passed: "独立评测通过",
  owner_approved: "负责人已批准",
} as const satisfies Record<GovernanceStatusTier, string>;

export const editableEvolutionComponent = z.enum(
  [
    "system_prompt",
    "role_guide",
    "memory_policy",
    "tool_guidance",
    "skill_pack",
    "helper_script",
    "workflow_template",
  ],
  { error: "FORBIDDEN_GOVERNANCE_COMPONENT" },
);

const key = z.string().trim().min(1).max(160).refine(hasNoNulByte);
const description = z
  .string()
  .min(1)
  .max(4000)
  .refine((value) => hasNoNulByte(value) && !!value.trim());
const digest = z
  .string()
  .regex(/^[a-fA-F0-9]{64}$/)
  .toLowerCase();
const unique = (items: string[]) => new Set(items).size === items.length;

export const evidenceTarget = z.strictObject({ targetKind: key, targetId: key });
export const evidenceCitation = evidenceTarget.extend({
  sourceSha256: digest,
  sourceVersion: key,
  // Pages and lines start at one. Byte offsets start at zero.
  locationRef: z.string().regex(/^(?:(?:page|line):[1-9]\d{0,11}|byte:(?:0|[1-9]\d{0,11}))$/),
  quotedExcerpt: description,
});

export const evaluationReceipt = z
  .strictObject({
    runId: key,
    subjectKind: z.enum(["skill_admission", "evolution_eval"]),
    subjectId: key,
    artifactSha256: digest,
    fixtureSha256: digest,
    outputSha256: digest,
    statusTier: governanceStatusTier,
    supersedesReceiptId: z.uuid().optional(),
  })
  .refine((r) => r.statusTier !== "owner_approved" || !!r.supersedesReceiptId);

export const receiptFreshness = z.strictObject({
  receiptId: z.uuid(),
  currentArtifactSha256: digest,
});

export const evolutionComponentList = z.strictObject({
  components: z
    .array(editableEvolutionComponent)
    .min(1)
    .max(editableEvolutionComponent.options.length)
    .refine(unique),
});
export const editAttribution = z.strictObject({
  receiptId: z.uuid(),
  componentId: editableEvolutionComponent,
  change: description,
  observation: description,
  verdict: z.enum(["helped", "hurt", "no_effect", "confounded"]),
});

export const experienceQuery = z.strictObject({ domain: key });
export const evolutionExperience = experienceQuery.extend({
  componentId: editableEvolutionComponent,
  cue: description,
  lesson: description,
  evidenceAttributionIds: z.array(z.uuid().toLowerCase()).min(1).max(64).refine(unique),
  confidence: z.number().min(0).max(1),
  referenceOnly: z.literal(true).default(true),
});

export type EvidenceCitation = z.infer<typeof evidenceCitation>;
export type EvaluationReceipt = z.infer<typeof evaluationReceipt>;
export type EditAttribution = z.infer<typeof editAttribution>;
export type EvolutionExperience = z.infer<typeof evolutionExperience>;
