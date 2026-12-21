import { i18n } from "@lingui/core";
import type { McpServerConnection } from "@rakazo/contracts";
import type { PluginCategory } from "@rakazo/core";
import chineseDescriptions from "./plugin-descriptions.zh-CN.json";
import chineseNames from "./plugin-names.zh-CN.json";

/**
 * Plugin catalog text both apps show, kept here so it can't drift between them. Static
 * descriptors keep it in Lingui extraction.
 */

// Match a published summary when a registry overrides its display name. Several
// summaries can describe the same package. Never translate the installation key.
const names = new Map(Object.entries(chineseNames));
const summaries = new Map(Object.entries(chineseDescriptions));

function isSimplifiedChinese() {
  return /^zh(?:$|-(?:CN|SG|Hans)(?:-|$))/i.test(i18n.locale ?? "");
}

function summary(text: string) {
  return summaries.get(
    text
      .trim()
      .replace(/\bgrok\.com\b/gi, "{site}")
      .replace(/\bGrok(?: Build| Bot)?\b/gi, "{assistant}")
      .replace(/\bxAI\b/gi, "{provider}"),
  );
}

function translatedName(text: string) {
  return names.get(
    text
      .trim()
      .toLowerCase()
      .replace(/[-_\s]+/g, "-"),
  );
}

export function catalogText(text: string) {
  if (isSimplifiedChinese()) {
    const title = translatedName(text);
    if (title) return title;
  }
  return text
    .replace(/\bGrok Voice\b/giu, "炬灵语音")
    .replace(/\bGrok(?: Build| Bot)?\b/giu, "炬灵")
    .replace(/\bCursor(?=\s+(?:Origin|SDK|API)\b)/giu, "开发工具")
    .replace(/\bxAI\b/gu, "服务提供方")
    .replace(/炬灵\.com/gu, "应用中心");
}

export function pluginNameLabel(name: string, description?: string | null) {
  if (!isSimplifiedChinese() || /\p{Script=Han}/u.test(name)) return catalogText(name);
  const key = description && summary(description)?.[0];
  return translatedName(name) ?? (key ? names.get(key) : undefined) ?? "第三方技能包";
}

/** The search callback carries the same title formatter as cards, without a core-to-i18n dependency. */
export const pluginDescriptionLabel = Object.assign(
  (description?: string | null, catalogDescription?: string | null) => {
    const text = description || catalogDescription || "";
    if (!text || !isSimplifiedChinese()) return catalogText(text);
    for (const candidate of [text, catalogDescription]) {
      if (!candidate) continue;
      const translated = summary(candidate)?.[1];
      if (translated) return catalogText(translated);
      if (/\p{Script=Han}/u.test(candidate)) return catalogText(candidate);
    }
    return "暂无中文简介，请查看来源。";
  },
  { nameLabel: pluginNameLabel },
);

export function pluginCategoryLabel(name: string): string {
  switch (name as PluginCategory) {
    case "productivity":
      return i18n._({ id: "Productivity", message: "Productivity" });
    case "communication":
      return i18n._({ id: "Communication", message: "Communication" });
    case "sales":
      return i18n._({ id: "Sales & CRM", message: "Sales & CRM" });
    case "marketing":
      return i18n._({ id: "Marketing", message: "Marketing" });
    case "finance":
      return i18n._({ id: "Finance", message: "Finance" });
    case "people":
      return i18n._({ id: "Recruiting & HR", message: "Recruiting & HR" });
    case "design":
      return i18n._({ id: "Design", message: "Design" });
    case "code":
      return i18n._({ id: "Developer", message: "Developer" });
    case "data":
      return i18n._({ id: "Data", message: "Data" });
    case "ops":
      return i18n._({ id: "Security & Ops", message: "Security & Ops" });
    default:
      return isSimplifiedChinese() ? "其他技能" : "Other skills";
  }
}

/** How a saved MCP server's connection stands. */
export function mcpServerStatusLabel(state: McpServerConnection): string {
  switch (state) {
    case "disabled":
      return i18n._({ id: "Disabled", message: "Disabled" });
    case "needs_client":
      return i18n._({ id: "Needs an OAuth client ID", message: "Needs an OAuth client ID" });
    case "needs_sign_in":
      return i18n._({ id: "Needs sign-in", message: "Needs sign-in" });
    case "not_working":
      return i18n._({ id: "Not working", message: "Not working" });
    case "connected":
      return i18n._({ id: "Connected", message: "Connected" });
    case "not_connected":
      return i18n._({ id: "Not connected", message: "Not connected" });
  }
}
