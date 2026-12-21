import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

// Web and the standalone acceptance checks still consume the source assets.
// Keep both public entry points compatible until those consumers migrate.
const original = (name: string) =>
  readFileSync(new URL(`../../../../yansheng/${name}`, import.meta.url), "utf8");
const fromDb = createRequire(import.meta.url);
it.each([
  ["governance/role-templates.v1.json", "@rakazo/contracts/role-templates.v1.json"],
  ["help/bot-profile.zh-CN.json", "@rakazo/contracts/bot-profile.zh-CN.json"],
])("exposes the complete %s document", (file, entry) => {
  expect(fromDb(entry)).toEqual(JSON.parse(original(file)));
});

it.each(["project-grant.mjs", "project-grant.d.mts"])(
  "keeps the packaged %s in sync with governance",
  (file) => {
    const canonical = (text: string) => text.replace(/\s+/g, "").replace(/,(?=[\]})])/g, "");
    expect(canonical(readFileSync(new URL(file, import.meta.url), "utf8"))).toBe(
      canonical(original(`governance/${file}`)),
    );
  },
);
