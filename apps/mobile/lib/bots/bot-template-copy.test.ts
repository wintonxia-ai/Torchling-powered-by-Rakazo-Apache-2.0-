import { BOT_TEMPLATES } from "@rakazo/core";
import { afterEach, describe, expect, it } from "vitest";
import { resetI18nForTests } from "../i18n/i18n";
import { botTemplateCopy } from "./bot-template-copy";

afterEach(() => resetI18nForTests());

describe("botTemplateCopy", () => {
  it("shows the approved platform copy for every template", () => {
    resetI18nForTests("en");
    for (const template of BOT_TEMPLATES) {
      expect(botTemplateCopy(template)).toEqual({
        name: template.name,
        summary: template.summary,
        sample: template.sample,
      });
    }
  });

  it("preserves company-authored content and can still translate a legacy server", () => {
    resetI18nForTests("de");
    for (const t of BOT_TEMPLATES) expect(botTemplateCopy(t).summary).toBe(t.summary);
    const older = { ...BOT_TEMPLATES[0]!, id: "morning-briefing", name: "Morning briefing" };
    expect(botTemplateCopy(older).name).not.toBe(older.name);
  });

  it("shows the server's English for a template it does not know", () => {
    resetI18nForTests("de");
    const template = { ...BOT_TEMPLATES[0]!, id: "new-template", name: "New", summary: "S" };
    expect(botTemplateCopy(template)).toMatchObject({ name: "New", summary: "S" });
  });
});
