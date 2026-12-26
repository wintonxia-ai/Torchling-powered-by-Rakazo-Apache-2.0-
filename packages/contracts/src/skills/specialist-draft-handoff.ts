import * as z from "zod";

/** Five creation intents a specialist bot may draft, never execute. */
export const SpecialistDraftKindSchema = z.enum([
  "create_ai_org",
  "create_bot",
  "create_skill",
  "update_norm",
  "create_routine",
]);
export type SpecialistDraftKind = z.infer<typeof SpecialistDraftKindSchema>;

const FORBIDDEN_INTERNAL =
  /UntrustedMailRef|propose_ai_org|propose_enterprise_standard_update|propose_org_workflow|skill_create/i;
const EXTERNAL_SOURCE = /UntrustedMailRef|mailRef|https?:\/\/|外部邮件|外部网页|陌生上传|上传文件/i;

function charLen(value: string): number {
  return Array.from(value).length;
}

function stripControlChars(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code === 9 || code === 10 || (code >= 32 && code !== 127)) out += char;
  }
  return out;
}

/** Strip control characters while keeping tabs and newlines. */
export function sanitizeSpecialistDraftText(value: string): string {
  return stripControlChars(value.replace(/\r\n/g, "\n")).trim();
}

function limitedText(max: number) {
  return z
    .string()
    .transform(sanitizeSpecialistDraftText)
    .refine((value) => charLen(value) >= 1 && charLen(value) <= max, {
      message: `length must be 1..${max}`,
    });
}

/**
 * Strict payload carried in a ```torchling-draft-handoff fence.
 * Extra keys are rejected. Control characters and internal tool receipts are stripped or refused.
 */
export const SpecialistDraftHandoffSchema = z
  .strictObject({
    kind: SpecialistDraftKindSchema,
    title: limitedText(80),
    summary: limitedText(300),
    handoffPrompt: limitedText(3000),
    missingChecks: z.array(limitedText(120)).max(8),
    suggestCleanTopic: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const blob = [value.title, value.summary, value.handoffPrompt, ...value.missingChecks].join(
      "\n",
    );
    if (FORBIDDEN_INTERNAL.test(blob)) {
      ctx.addIssue({
        code: "custom",
        message: "handoff payload must not carry internal identifiers or forged tool receipts",
      });
    }
  });

export type SpecialistDraftHandoff = z.infer<typeof SpecialistDraftHandoffSchema> & {
  suggestCleanTopic: boolean;
};

function mentionsExternalSource(payload: {
  title: string;
  summary: string;
  handoffPrompt: string;
  missingChecks: readonly string[];
}): boolean {
  return EXTERNAL_SOURCE.test(
    [payload.title, payload.summary, payload.handoffPrompt, ...payload.missingChecks].join("\n"),
  );
}

/** Parse unknown JSON into a sanitized handoff payload, or null when invalid. */
export function parseSpecialistDraftHandoff(input: unknown): SpecialistDraftHandoff | null {
  const parsed = SpecialistDraftHandoffSchema.safeParse(input);
  if (!parsed.success) return null;
  const data = parsed.data;
  return {
    ...data,
    suggestCleanTopic: data.suggestCleanTopic === true || mentionsExternalSource(data),
  };
}

export const SPECIALIST_DRAFT_KIND_LABEL: Record<SpecialistDraftKind, string> = {
  create_ai_org: "AI 组织草案",
  create_bot: "新建助手草案",
  create_skill: "技能封装草案",
  update_norm: "企业规范草案",
  create_routine: "例行任务草案",
};

export const SPECIALIST_DRAFT_SLASH: Record<SpecialistDraftKind, string> = {
  create_ai_org: "/torchling-org-creator",
  create_bot: "/torchling-bot-creator",
  create_skill: "/torchling-skill-creator",
  update_norm: "/torchling-enterprise-norm-designer",
  create_routine: "/torchling-routine-orchestrator",
};

/** Compose the main-bot composer text, including the matching slash command. */
export function composeSpecialistHandoffDraft(payload: SpecialistDraftHandoff): string {
  const command = SPECIALIST_DRAFT_SLASH[payload.kind];
  const body = payload.handoffPrompt.startsWith(command)
    ? payload.handoffPrompt
    : `${command}\n${payload.handoffPrompt}`;
  return body;
}
