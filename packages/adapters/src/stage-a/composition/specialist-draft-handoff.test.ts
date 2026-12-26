import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { userTurnInstructions } from "../../runs/assembly/run-instructions.prompt.js";
import { platformFloor } from "../access/position.prompt.js";
import {
  isPersonalMainAssistant,
  SPECIALIST_DRAFT_HANDOFF_RULE,
  specialistDraftHandoffInstruction,
} from "./specialist-draft-handoff.prompt.js";

const here = dirname(fileURLToPath(import.meta.url));

function hanCount(text: string) {
  return Array.from(text).filter((ch) => /\p{Script=Han}/u.test(ch)).length;
}

it("keeps the specialist draft rule compact and free of creation write tools", () => {
  expect(hanCount(SPECIALIST_DRAFT_HANDOFF_RULE)).toBeLessThanOrEqual(260);
  expect(SPECIALIST_DRAFT_HANDOFF_RULE).toContain("torchling-draft-handoff");
  expect(SPECIALIST_DRAFT_HANDOFF_RULE).toContain("严禁声称已创建");
  expect(SPECIALIST_DRAFT_HANDOFF_RULE).toContain("不要冷硬拒绝");
  expect(SPECIALIST_DRAFT_HANDOFF_RULE).not.toMatch(
    /propose_ai_org|propose_enterprise_standard_update|skill_create|propose_org_workflow/,
  );
  expect(specialistDraftHandoffInstruction(true)).toBeUndefined();
  expect(specialistDraftHandoffInstruction(false)).toBe(SPECIALIST_DRAFT_HANDOFF_RULE);
});

it("treats org-creator markers as the personal main assistant", () => {
  expect(isPersonalMainAssistant({ skillIndex: "torchling-org-creator" })).toBe(true);
  expect(
    isPersonalMainAssistant({
      skillIds: ["platform:gov:org-creator"],
    }),
  ).toBe(true);
  expect(
    isPersonalMainAssistant({
      positionSix: ["岗", ["职"], ["禁"], ["验"], [{ name: "platform:gov:org-creator" }], ""],
    }),
  ).toBe(true);
  expect(isPersonalMainAssistant({ personaIdentity: `${platformFloor}\n通用协助` })).toBe(false);
});

it("injects the specialist rule on generic non-main turns and skips the personal main assistant", () => {
  const specialist = userTurnInstructions({
    personaIdentity: `${platformFloor}\n通用协助`,
    botInstructions: "Bot instructions",
    groupContext: undefined,
    messagingContext: undefined,
    redactedMemoryContext: undefined,
    redactedScratchpadContext: undefined,
    hasHistoricalContext: false,
    computerInstruction: "You have a persistent computer.",
    pageBrowserAllowed: false,
    workspaceInstruction: "This entire computer workspace is your private home.",
    agentEnvironmentInstruction: undefined,
    botDirectory: undefined,
    pluginLine: undefined,
    agentSkillsLine: undefined,
    taughtSkillsLine: undefined,
    replyGuidance: "Reply.",
  })
    .filter(Boolean)
    .join("\n");
  expect(specialist).toContain(SPECIALIST_DRAFT_HANDOFF_RULE);

  const main = userTurnInstructions({
    personaIdentity: `${platformFloor}\ntorchling-org-creator`,
    botInstructions: "Bot instructions",
    groupContext: undefined,
    messagingContext: undefined,
    redactedMemoryContext: undefined,
    redactedScratchpadContext: undefined,
    hasHistoricalContext: false,
    computerInstruction: "You have a persistent computer.",
    pageBrowserAllowed: false,
    workspaceInstruction: "This entire computer workspace is your private home.",
    agentEnvironmentInstruction: undefined,
    botDirectory: undefined,
    pluginLine: undefined,
    agentSkillsLine: undefined,
    taughtSkillsLine: undefined,
    replyGuidance: "Reply.",
  })
    .filter(Boolean)
    .join("\n");
  expect(main).not.toContain(SPECIALIST_DRAFT_HANDOFF_RULE);
});

it("does not relax evolution or meta-creation tainted hard walls", () => {
  const evolution = readFileSync(join(here, "../evolution/evolution-tools.ts"), "utf8");
  const guard = readFileSync(join(here, "../../tools/meta-creation-guard.ts"), "utf8");
  const runtime = readFileSync(join(here, "runtime.ts"), "utf8");
  expect(evolution).toContain("hasUntrustedMailRef");
  expect(evolution).toContain("tainted");
  expect(guard).toContain("f.tainted !== false");
  expect(runtime).toContain("specialistDraftHandoffInstruction");
  expect(runtime).not.toMatch(/tools\.set\(\s*["']propose_ai_org/);
  const schema = readFileSync(
    join(here, "../../../../contracts/src/skills/specialist-draft-handoff.ts"),
    "utf8",
  );
  expect(schema).toContain("SpecialistDraftHandoffSchema");
  expect(schema).toContain("create_ai_org");
  expect(schema).toContain("suggestCleanTopic");
});
