export const DEFAULT_NORM_SCOPE = "全企业私人和公共 Bot";
export const DEFAULT_NORM_TITLE = "企业通用安全与协作底线规范";
export const NORM_AI_PROMPT =
  "请调用企业规范设计技能，根据我的意见调整企业规范。先给出修改前后对比，等我确认后再建议生效。我的意见是：";

export function cleanNormTitle(title: string) {
  const cleaned = title
    .replace(/[（(]\s*默认\s*v?\d+(?:\.\d+)?\s*[）)]/giu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return cleaned || title.trim();
}

type ParsedVersion = { prefix: string; major: number; minor: number | null };

function parseVersion(value: string): ParsedVersion | null {
  const match = value.trim().match(/^([vV]?)(\d+)(?:\.(\d+))?$/u);
  if (!match) return null;
  return {
    prefix: match[1] || "v",
    major: Number(match[2]),
    minor: match[3] === undefined ? null : Number(match[3]),
  };
}

function bumpVersion(parsed: ParsedVersion) {
  if (parsed.minor !== null) return `${parsed.prefix}${parsed.major}.${parsed.minor + 1}`;
  return `${parsed.prefix}${parsed.major + 1}`;
}

export function usedNormVersions(current?: string | null, history: { version: string }[] = []) {
  return [current, ...history.map((item) => item.version)].filter(
    (value): value is string => !!value,
  );
}

export function nextNormVersion(current?: string | null, used: string[] = []) {
  const taken = new Set(used.map((value) => value.trim().toLowerCase()).filter(Boolean));
  const parsed = current ? parseVersion(current) : null;
  let candidate = parsed ? bumpVersion(parsed) : current?.trim() ? `${current.trim()}.1` : "v1.0";
  while (taken.has(candidate.toLowerCase())) {
    const next = parseVersion(candidate);
    candidate = next ? bumpVersion(next) : `${candidate}.1`;
  }
  return candidate;
}
