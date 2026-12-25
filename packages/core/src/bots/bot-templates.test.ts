import { readFileSync } from "node:fs";
import { BotTemplateOriginSchema, BotTemplateSchema } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { looksLikeCredential } from "../agent-import/index.js";
import {
  BOT_TEMPLATES,
  botTemplateOrigin,
  findBotTemplate,
  lookupPreset,
  presetRoleName,
  projectPresetCatalog,
} from "./bot-templates.js";

const json = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../../yansheng/${file}`, import.meta.url), "utf8"));
const roles = json("governance/role-templates.v1.json") as {
  version: string;
  roles: { id: string; name: string }[];
};
const skills = json("skills/catalog.v1.json") as {
  packages: { id: string; version: string; name: string }[];
};

describe("Torchling platform Bot templates", () => {
  it("publishes the V2.3 appendix 14 templates in order with resolvable versioned references", () => {
    const ids = Array.from({ length: 8 }, (_, i) => `BOT-${String(i + 1).padStart(3, "0")}`);
    expect(BOT_TEMPLATES.map((t) => t.id)).toEqual([
      ...ids,
      "BOT-E01",
      "BOT-E02",
      "BOT-E03",
      "BOT-E04",
      "BOT-C01",
    ]);
    for (const t of BOT_TEMPLATES) {
      expect(BotTemplateSchema.parse(t)).toEqual(t);
      const origin = botTemplateOrigin(t)!;
      const roleId =
        (
          {
            "BOT-E01": "ROLE-011",
            "BOT-E02": "ROLE-012",
            "BOT-E03": "ROLE-013",
            "BOT-E04": "ROLE-014",
            "BOT-C01": "ROLE-015",
          } as Record<string, string>
        )[t.id] ?? t.id.replace("BOT-", "ROLE-");
      expect(origin).toMatchObject({
        templateId: t.id,
        release: "V0.1",
        source: "platform",
        revision: 1,
        role: { id: roleId, version: roles.version },
      });
      expect(roles.roles.find((r) => r.id === roleId)?.name.replaceAll(" ", "")).toEqual(
        origin.role.name.replaceAll(" ", ""),
      );
      expect(origin.defaults).toEqual({
        version: 1,
        workflow: t.profile!.workflow,
        requestedApps: t.apps,
        memory: "empty",
      });
      expect(BotTemplateOriginSchema.safeParse(origin).success).toBe(true);
      const { defaults, ...legacy } = origin;
      expect(BotTemplateOriginSchema.safeParse(legacy).success).toBe(true);
      expect(
        BotTemplateOriginSchema.safeParse({
          ...origin,
          defaults: { ...defaults, grants: ["write"] },
        }).success,
      ).toBe(false);
      expect(origin.recommendedSkills.length).toBeGreaterThan(0);
      for (const s of [...origin.requiredSkills, ...origin.recommendedSkills]) {
        expect(skills.packages.find((item) => item.id === s.id)).toMatchObject(s);
      }
      expect(t.instructions).toContain(t.profile!.quality);
      for (const boundary of t.profile!.boundaries) expect(t.instructions).toContain(boundary);
      expect(t.sample).toContain(t.profile!.outputs[0]);
      expect(looksLikeCredential(t.instructions)).toBe(false);
      expect([t.skills, t.routines, t.apps]).toEqual([[], [], []]);
    }
  });

  it("keeps recurring work as examples on the relevant Bot", () => {
    const examples = (id: string) => findBotTemplate(id)?.profile?.examples.map((e) => e.name);
    expect(examples("BOT-001")).toEqual(["晨间简报", "收件箱整理"]);
    expect(examples("BOT-002")).toEqual(["项目周报"]);
    expect(examples("BOT-003")).toEqual(["话题追踪"]);
    expect(examples("BOT-007")).toEqual(["PR 审查"]);
    for (const id of [
      "morning-briefing",
      "inbox-triage",
      "pr-reviewer",
      "topic-watch",
      "BOT-009",
      "BOT-010",
    ])
      expect(findBotTemplate(id)).toBeUndefined();
  });
});

it("groups new presets without turning old display aliases into grant keys", () => {
  const general = projectPresetCatalog();
  expect(general.roles.map((x) => x.id)).toEqual([
    "J12",
    "J01",
    "J05",
    "J07",
    "J08",
    "J11",
    "J17",
    "J18",
    "J19",
    "J20",
  ]);
  expect(general.anchor.roleId).toBe("ROLE-001");
  expect(general.styles.map((x) => x.name)).toEqual([
    "务实执行",
    "严谨审校",
    "深度分析",
    "创意沟通",
  ]);
  expect(general.organizations.map((x) => x.id)).toEqual(["O06", "O03", "O05", "O07", "O08"]);
  expect(general.norms).toEqual(["N00", "N01", "N02"]);
  expect(JSON.stringify(general)).not.toMatch(/ROLE-01[0-4]/);
  const admin = projectPresetCatalog(true);
  expect(admin.packs).toHaveLength(3);
  expect(admin.packs[2]?.roles.map((x) => x.name)).toEqual(["AI 组织架构师", "AI 评测与优化官"]);
  const canonical = findBotTemplate("BOT-C01");
  for (const old of ["OpenHands 执行控制员", "private/ROLE-015", "ROLE-015", "BOT-C01"])
    expect(lookupPreset(old)).toBe(canonical);
  expect(findBotTemplate("OpenHands 执行控制员")).toBeUndefined();
  expect(presetRoleName("custom", "OpenHands 执行控制员")).toBe("OpenHands 执行控制员");
  expect(presetRoleName("private/ROLE-015", "旧名称")).toBe("自动化执行工程师");
  expect(canonical).toMatchObject({
    name: "自动化执行工程师",
    version: 1,
    profile: { role: { id: "ROLE-015", version: "V1.0" } },
  });
  const view = readFileSync(
    new URL("../../../../yansheng/governance/workflow-engineering.sql", import.meta.url),
    "utf8",
  );
  for (const key of ["BOT-C01", "private/ROLE-015", "gateway:add-boundary-test"])
    expect(view).toContain(key);
});
