import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { parseSkillReference, selectedSkill, skillReference } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import {
  directComposerSkill,
  invalidReference,
  selectComposerSkill,
  withDirectBindings,
} from "./composer-skill.js";
import type { Proposal, RouterContext } from "./plan.js";

const botId = "bot|甲";
const first = { name: "计划", id: "one", version: "1", role: "personal-main", readName: "Plan1" };
const second = { ...first, id: "two", version: "2|a", readName: "Plan2" };
const message = skillReference(botId, second) + "拆解步骤";
const live = {
  tools: ["skill_read"],
  roles: [{ id: "ROLE-001" }],
  skills: [first, second],
} as unknown as RouterContext;
describe("pinned plan and slash selection", () => {
  it("preserves bot, id and exact version across duplicate labels", () => {
    expect(parseSkillReference(message)).toEqual({ botId, id: second.id, version: second.version });
    expect(selectedSkill(message, botId, [second, first])).toEqual(second);
    expect(
      selectComposerSkill({ role: "ROLE-001" } as Proposal, live, message, botId),
    ).toMatchObject({
      role: "ROLE-001",
      skills: [{ id: second.id, version: second.version }],
      capabilities: ["skill_read"],
    });
  });
  it("fails closed when a bot, role, version or capability is absent", () => {
    expect(invalidReference(message, "other", live)).toBe(true);
    expect(invalidReference(message, botId, { ...live, tools: [] })).toBe(true);
    expect(
      invalidReference(message, botId, {
        ...live,
        skills: live.skills.map((s) => ({ ...s, version: "3" })),
      }),
    ).toBe(true);
    expect(invalidReference("使用技能「计划」", botId, live)).toBe(true);
    expect(parseSkillReference("使用技能「计划」〔%FF|a|b〕。")).toBeUndefined();
    expect(() =>
      selectComposerSkill({} as Proposal, { ...live, roles: [] }, message, botId),
    ).toThrow();
  });
  it("expands only direct bindings that belong to the current bot", () => {
    const amended = withDirectBindings(
      {
        ...live,
        skills: live.skills.map((s, i) => ({ ...s, role: "direct/" + (i ? botId : "other") })),
      },
      botId,
    );
    expect(amended.skills.map((s) => s.role)).toEqual(["direct/other", "personal-main"]);
  });
  it("reads the selected version and verifies the returned identity", async () => {
    const executeTool = vi
      .fn()
      .mockResolvedValueOnce({ name: "Plan2", content: "步骤" })
      .mockResolvedValueOnce({ name: "Plan1", content: "其他计划" });
    const req = {
      botId,
      runId: "r",
      tools: [{ name: "skill_read" }],
      executeTool,
    } as unknown as AgentRunRequest;
    expect(await directComposerSkill(req, live, message, "ROLE-001")).toEqual(["步骤"]);
    expect(executeTool).toHaveBeenCalledWith(
      "skill_read",
      { skillId: "torchrole-two-2|a" },
      "r/composer/two",
    );
    await expect(directComposerSkill(req, live, message, "ROLE-001")).rejects.toThrow();
    await expect(directComposerSkill(req, live, message, "position/other")).rejects.toThrow();
    expect(executeTool).toHaveBeenCalledTimes(2);
  });
});
