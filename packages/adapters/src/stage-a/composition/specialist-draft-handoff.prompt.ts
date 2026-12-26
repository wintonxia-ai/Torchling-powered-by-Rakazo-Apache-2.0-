/**
 * Injected only for non-personal-main assistants. Specialists still receive zero
 * creation or governance write tools; this rule only asks for a draft plus a
 * structured handoff fence.
 */
export const SPECIALIST_DRAFT_HANDOFF_RULE =
  "当用户要求创建 AI 组织、新建 Bot、封装正式技能、修订企业规范或编排例行任务时：你没有造物或治理写入工具，严禁声称已创建，也不要冷硬拒绝让用户重说。请先结合本轮业务上下文产出完整、可直接落地的专业草案（含目标、分工或步骤、边界与待核项），并在回复末尾输出一个 torchling-draft-handoff 的 JSON 代码块，字段为 kind、title、summary、handoffPrompt、missingChecks，方便用户一键转交私人主助手核对确认。";

const PERSONAL_MAIN_MARKERS = ["platform:gov:org-creator", "torchling-org-creator"] as const;

/** True when the current harness belongs to the private personal main assistant. */
export function isPersonalMainAssistant(input: {
  positionSix?: readonly unknown[] | null;
  skillIds?: readonly string[];
  skillIndex?: string;
  personaIdentity?: string;
}): boolean {
  const named = input.positionSix?.[4];
  if (Array.isArray(named)) {
    for (const entry of named) {
      if (!entry || typeof entry !== "object" || !("name" in entry)) continue;
      const name = String((entry as { name: unknown }).name);
      if (PERSONAL_MAIN_MARKERS.some((marker) => name.includes(marker))) return true;
    }
  }
  if (input.skillIds?.some((id) => PERSONAL_MAIN_MARKERS.some((marker) => id.includes(marker)))) {
    return true;
  }
  const blob = `${input.skillIndex ?? ""}\n${input.personaIdentity ?? ""}`;
  return PERSONAL_MAIN_MARKERS.some((marker) => blob.includes(marker));
}

/** Instruction for specialist turns; omitted on the personal main assistant. */
export function specialistDraftHandoffInstruction(isMainBot: boolean): string | undefined {
  return isMainBot ? undefined : SPECIALIST_DRAFT_HANDOFF_RULE;
}
