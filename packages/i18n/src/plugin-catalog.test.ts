import { i18n } from "@lingui/core";
import type { PluginMarketplaceEntry } from "@rakazo/contracts";
import { matchesPluginQuery, PLUGIN_CATEGORIES } from "@rakazo/core";
import { expect, it } from "vitest";
import {
  catalogText,
  mcpServerStatusLabel,
  pluginCategoryLabel,
  pluginDescriptionLabel,
  pluginNameLabel,
} from "./plugin-catalog";
import descriptions from "./plugin-descriptions.zh-CN.json";
import titles from "./plugin-names.zh-CN.json";

it("names every plugin category and groups unknown categories", () => {
  i18n.activate("en");
  expect(pluginCategoryLabel("sales")).toBe("Sales & CRM");
  expect(pluginCategoryLabel("code")).toBe("Developer");
  expect(pluginCategoryLabel("other")).toBe("Other skills");
  for (const name of PLUGIN_CATEGORIES) expect(pluginCategoryLabel(name)).not.toBe(name);
});

it("uses the Chinese catalog copy only for Simplified Chinese locales", () => {
  const original = "Search, read, draft, and manage email.";
  const chinese = "搜索、阅读、起草和管理邮件。";
  for (const locale of ["zh-CN", "zh-Hans", "zh"]) {
    i18n.activate(locale);
    expect(pluginDescriptionLabel(original)).toBe(chinese);
    expect(pluginDescriptionLabel("已由作者汉化", original)).toBe("已由作者汉化");
    expect(pluginDescriptionLabel("Different text in the preview", original)).toBe(chinese);
    expect(pluginDescriptionLabel("Custom plugin text")).toBe("暂无中文简介，请查看来源。");
    expect(pluginDescriptionLabel("constructor")).toBe("暂无中文简介，请查看来源。");
    expect(pluginDescriptionLabel("")).toBe("");
    expect(pluginDescriptionLabel(null, original)).toBe(chinese);
  }
  i18n.activate("en");
  expect(pluginDescriptionLabel(original)).toBe(original);
  expect(pluginDescriptionLabel("Full preview text", original)).toBe("Full preview text");
});

it("says how a saved server's connection stands", () => {
  i18n.activate("en");
  expect(mcpServerStatusLabel("needs_client")).toBe("Needs an OAuth client ID");
  expect(mcpServerStatusLabel("not_connected")).toBe("Not connected");
});

it("应用介绍去除旧平台品牌，同时保留真实连接器名称", () => {
  expect(catalogText("面向 Grok Build，在 Grok 中使用 Datadog、Linear 与 Grok Voice")).toEqual(
    "面向 炬灵，在 炬灵 中使用 Datadog、Linear 与 炬灵语音",
  );
});

it("覆盖全部中文名称、上游简介及未知分类，保留旧摘要查找", () => {
  i18n.activate("zh-CN");
  expect(Object.keys(titles)).toHaveLength(307);
  for (const [slug, name] of Object.entries(titles)) {
    expect(name).toMatch(/\p{Script=Han}/u);
    expect(pluginNameLabel(slug)).toBe(name);
  }
  expect(Object.keys(descriptions)).toHaveLength(305);
  expect(JSON.stringify(descriptions)).not.toMatch(/Grok|xAI|grok\.com/i);
  for (const [key, [slug, zh]] of Object.entries(descriptions)) {
    const raw = key
      .replaceAll("{assistant}", "Grok")
      .replaceAll("{site}", "grok.com")
      .replaceAll("{provider}", "xAI");
    expect(pluginNameLabel("unlisted", raw)).toBe(titles[slug as keyof typeof titles]);
    expect(pluginDescriptionLabel(raw)).toBe(catalogText(zh!));
    expect(zh).toMatch(/\p{Script=Han}/u);
  }
  expect(pluginCategoryLabel("not-in-registry")).toBe("其他技能");
  expect(pluginNameLabel("unlisted")).toBe("第三方技能包");
  expect(pluginNameLabel("作者中文名称")).toBe("作者中文名称");
  i18n.activate("en");
  expect(pluginNameLabel("Superpowers")).toBe("Superpowers");
});

it("技能发现卡片支持中文、原文、英文显示名和仓库名搜索", () => {
  i18n.activate("zh-CN");
  for (const [name, displayName, zh, term] of [
    ["pdf", "Pdf", "PDF 文档处理", "文档处理"],
    ["docx", "Docx", "Word 文档处理", "Word"],
    ["xlsx", "Xlsx", "Excel 表格处理", "表格"],
    ["pptx", "Pptx", "PPT 演示文稿制作", "演示文稿"],
    ["superpowers", "Superpowers", "软件工程核心技能包", "工程核心"],
    ["exa-search", "Exa Search", "Exa 深度网页检索", "深度网页"],
    ["frontend-design", "Frontend Design", "前端界面设计", "界面设计"],
    ["systematic-debugging", "Systematic Debugging", "系统化调试", "系统化调试"],
  ] as const) {
    const entry: PluginMarketplaceEntry = {
      id: name,
      name,
      displayName,
      description: "English summary",
      keywords: [],
      domains: [],
      category: null,
      logo: null,
      homepage: null,
      registry: "test",
      source: "https://github.com/example/plugin",
      installedSource: "https://github.com/example/plugin",
      hasConnector: false,
      skillCount: 1,
    };
    expect(pluginNameLabel(displayName)).toBe(zh);
    for (const query of [name, displayName, zh, term, "English"])
      expect(matchesPluginQuery(entry, query, "", pluginDescriptionLabel)).toBe(true);
    expect(matchesPluginQuery(entry, "不存在", "", pluginDescriptionLabel)).toBe(false);
  }
  i18n.activate("en");
});
