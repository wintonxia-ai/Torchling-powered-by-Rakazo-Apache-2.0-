/** Client-side parser for the specialist draft handoff fence. Invalid JSON falls back silently. */

export const SPECIALIST_DRAFT_KINDS = [
  "create_ai_org",
  "create_bot",
  "create_skill",
  "update_norm",
  "create_routine",
] as const;

export type SpecialistDraftKind = (typeof SPECIALIST_DRAFT_KINDS)[number];

export type SpecialistDraftHandoff = {
  kind: SpecialistDraftKind;
  title: string;
  summary: string;
  handoffPrompt: string;
  missingChecks: string[];
  suggestCleanTopic: boolean;
};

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

const FENCE_OPEN = "```torchling-draft-handoff";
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

function sanitize(value: string): string {
  return stripControlChars(value.replace(/\r\n/g, "\n")).trim();
}

function isKind(value: unknown): value is SpecialistDraftKind {
  return typeof value === "string" && (SPECIALIST_DRAFT_KINDS as readonly string[]).includes(value);
}

function limited(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = sanitize(value);
  const length = charLen(text);
  return length >= 1 && length <= max ? text : null;
}

/** Zero-backtracking scan: last opening fence, then the next closing fence. */
export function findLastSpecialistDraftFence(
  text: string,
): { start: number; end: number; body: string } | null {
  let last = -1;
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(FENCE_OPEN, from);
    if (at < 0) break;
    last = at;
    from = at + FENCE_OPEN.length;
  }
  if (last < 0) return null;
  let bodyStart = last + FENCE_OPEN.length;
  if (text[bodyStart] === "\r") bodyStart += 1;
  if (text[bodyStart] === "\n") bodyStart += 1;
  const close = text.indexOf("```", bodyStart);
  if (close < 0) return null;
  return { start: last, end: close + 3, body: text.slice(bodyStart, close).trim() };
}

export function parseSpecialistDraftPayload(raw: unknown): SpecialistDraftHandoff | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);
  const allowed = new Set([
    "kind",
    "title",
    "summary",
    "handoffPrompt",
    "missingChecks",
    "suggestCleanTopic",
  ]);
  if (keys.some((key) => !allowed.has(key))) return null;
  if (!isKind(record.kind)) return null;
  const title = limited(record.title, 80);
  const summary = limited(record.summary, 300);
  const handoffPrompt = limited(record.handoffPrompt, 3000);
  if (!title || !summary || !handoffPrompt) return null;
  if (!Array.isArray(record.missingChecks) || record.missingChecks.length > 8) return null;
  const missingChecks: string[] = [];
  for (const item of record.missingChecks) {
    const line = limited(item, 120);
    if (!line) return null;
    missingChecks.push(line);
  }
  if (record.suggestCleanTopic !== undefined && typeof record.suggestCleanTopic !== "boolean") {
    return null;
  }
  const blob = [title, summary, handoffPrompt, ...missingChecks].join("\n");
  if (FORBIDDEN_INTERNAL.test(blob)) return null;
  return {
    kind: record.kind,
    title,
    summary,
    handoffPrompt,
    missingChecks,
    suggestCleanTopic: record.suggestCleanTopic === true || EXTERNAL_SOURCE.test(blob),
  };
}

export type SpecialistDraftDetection = {
  payload: SpecialistDraftHandoff;
  visibleText: string;
};

/** Extract the last valid handoff fence; leftover prose stays as normal markdown. */
export function detectSpecialistDraft(text: string): SpecialistDraftDetection | null {
  const fence = findLastSpecialistDraftFence(text);
  if (!fence) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fence.body);
  } catch {
    return null;
  }
  const payload = parseSpecialistDraftPayload(parsed);
  if (!payload) return null;
  const visibleText = `${text.slice(0, fence.start)}${text.slice(fence.end)}`.trim();
  return { payload, visibleText };
}

export function composeSpecialistHandoffDraft(payload: SpecialistDraftHandoff): string {
  const command = SPECIALIST_DRAFT_SLASH[payload.kind];
  return payload.handoffPrompt.startsWith(command)
    ? payload.handoffPrompt
    : `${command}\n${payload.handoffPrompt}`;
}

/** Append onto an existing unsent draft without dropping the user's words. */
export function appendHandoffDraft(existing: string, incoming: string): string {
  const current = existing.trimEnd();
  return current ? `${current}\n\n---\n${incoming}` : incoming;
}
