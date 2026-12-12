import { i18n } from "@lingui/core";
import { PLUGIN_CATEGORIES } from "@rakazo/core";
import { expect, it } from "vitest";
import {
  mcpServerStatusLabel,
  pluginCategoryLabel,
  pluginDescriptionLabel,
} from "./plugin-catalog";

it("names every plugin category and passes other names through", () => {
  i18n.activate("en");
  expect(pluginCategoryLabel("sales")).toBe("Sales & CRM");
  expect(pluginCategoryLabel("code")).toBe("Developer");
  expect(pluginCategoryLabel("other")).toBe("other");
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
    expect(pluginDescriptionLabel("Custom plugin text")).toBe("Custom plugin text");
    expect(pluginDescriptionLabel("constructor")).toBe("constructor");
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
