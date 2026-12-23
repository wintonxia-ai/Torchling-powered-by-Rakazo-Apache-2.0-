import type { SkillCatalogEntry, SkillRecord } from "./agent-skill.js";

export function skillCatalogLine(entry: Pick<SkillCatalogEntry, "name" | "description">): string {
  return `- ${entry.name}: ${entry.description}`;
}

export function formatSkillsCatalogInstruction(entries: SkillCatalogEntry[]): string | undefined {
  if (entries.length === 0) return undefined;
  // Without verified role facts, surface only the two blank-assistant defaults.
  // Explicit mounts precede optional selections. Never interpolate raw documents.
  const defaults = new Set(["builtin:office:task-breakdown", "builtin:office:meeting-minutes"]);
  const roleDefaults = entries.filter(
    (x) => x.source === "builtin" && "roleDefault" in x && x.roleDefault === true,
  );
  const ordered = [
    ...(roleDefaults.length
      ? roleDefaults
      : entries.filter((x) => x.source === "builtin" && "id" in x && defaults.has(String(x.id)))),
    ...entries.filter((x) => x.source !== "builtin" || !("id" in x)),
  ];
  const lines = ordered
    .slice(0, 5)
    .map((row) =>
      skillCatalogLine({
        name: row.name.replace(/[\r\n]/g, " ").slice(0, 80),
        description: row.description.replace(/[\r\n]/g, " ").slice(0, 190),
      }),
    )
    .join("\n");
  if (!lines) return undefined;
  return [
    "可用技能（按需读取）",
    lines,
    "仅在任务匹配或用户用 /技能名、@技能名 指定技能时，调用 skill_read 按名称读取一次正文并遵循。无关对话无需读取。",
    entries.some((x) => "id" in x)
      ? "只有获得授权并收到写入回执后，才能报告技能已保存。"
      : "可用 skill_create 保存用户要求或可复用的步骤，创建后告知 /技能名。skill_update 和 skill_delete 仅用于自建技能。",
  ].join("\n");
}

export function skillPromptContent(skill: SkillRecord): string {
  return skill.source === "builtin" && skill.id?.startsWith("builtin:")
    ? "先用 skill_read 按上述技能名读取一次正文，再按要求执行。"
    : skill.content;
}

export function formatForcedSkillPrompt(name: string, content: string, rest?: string): string {
  const parts = [`Use skill: ${name}`, "", content.trim()];
  const trailing = rest?.trim();
  if (trailing) parts.push("", trailing);
  return parts.join("\n");
}
