export type ComposerSkillRef = { id: string; version: string; name: string };
export function skillReference(botId: string, skill: ComposerSkillRef) {
  const key = [botId, skill.id, skill.version].map(encodeURIComponent).join("|");
  return "使用技能「" + skill.name.replaceAll("」", "』") + "」〔" + key + "〕。 ";
}
export function parseSkillReference(message: string) {
  const match = /^使用技能「([^」]+)」〔([^|〕]+)\|([^|〕]+)\|([^|〕]+)〕。/u.exec(message.trim());
  if (!match) return;
  try {
    return {
      botId: decodeURIComponent(match[2] ?? ""),
      id: decodeURIComponent(match[3] ?? ""),
      version: decodeURIComponent(match[4] ?? ""),
    };
  } catch {
    return;
  }
}
export function selectedSkill<T extends ComposerSkillRef>(
  message: string,
  botId: string,
  rows: T[],
) {
  const ref = parseSkillReference(message);
  return ref?.botId === botId
    ? rows.find((s) => s.id === ref.id && s.version === ref.version)
    : undefined;
}
