export const settingsRegistry = [
  ["general", "通用"],
  ["account", "账户"],
  ["models", "模型"],
  ["vault", "保管库"],
  ["memory", "记忆"],
  ["voice", "语音"],
  ["computer", "电脑"],
] as const;
export type SettingsPage = (typeof settingsRegistry)[number][0];
export function settingsPage(name: string | null) {
  return settingsRegistry.find(([id]) => id === name)?.[0] ?? null;
}
