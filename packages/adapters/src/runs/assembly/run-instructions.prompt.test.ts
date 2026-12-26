import { describe, expect, it, vi } from "vitest";
import { TASK_CATALOG_GUIDANCE } from "../../tasks/task-catalog.prompt.js";
import {
  connectedPluginsInstruction,
  currentTurnDataPrompt,
  taughtSkillsInstruction,
  userTurnInstructions,
} from "./run-instructions.prompt.js";

it("switches both the task catalog and current-turn instructions, including reminder linkage", () => {
  const prompt = (followUpsOffered: boolean) =>
    userTurnInstructions({
      taskCatalogInstruction: TASK_CATALOG_GUIDANCE,
      currentTurnDataInPrompt: true,
      followUpsOffered,
    } as never).join("\n");
  expect(currentTurnDataPrompt("memory", "legacy")).toContain('"openScratchpad":"legacy"');
  expect(prompt(true)).toContain("scratchpad_add");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  expect(currentTurnDataPrompt("memory", "tasks")).toContain('"openTasks":"tasks"');
  const text = prompt(true);
  expect(text).not.toMatch(/scratchpad|open work|活事本/i);
  for (const step of [
    "torchling_task_create",
    "torchling_task_update",
    "torchling_task_complete",
    "schedule_create",
    "schedule_cancel",
    "followupRoutineId",
    "runAt",
    "statusNote",
  ])
    expect(text).toContain(step);
  expect(prompt(false)).not.toContain("followupRoutineId");
});

describe("connectedPluginsInstruction", () => {
  it("names each connected plugin and points at its own tools", () => {
    expect(
      connectedPluginsInstruction([
        { displayName: "Mail", connectorId: "apps", provider: "mail" },
        { displayName: "Code", connectorId: "apps", provider: "code" },
      ]),
    ).toBe(
      "Connected plugins: Mail (apps:mail), Code (apps:code). Find and run their actions with each plugin's own tools; a connector search only covers the sources it lists. Prefer those plugin tools over the computer browser or web search when reading app data (repos, releases, mail, calendar, and similar).",
    );
  });

  it("says so when nothing is connected", () => {
    expect(connectedPluginsInstruction([])).toBe("No plugins are connected yet.");
  });
});

describe("taughtSkillsInstruction", () => {
  it("lists each taught skill with when to use it", () => {
    expect(
      taughtSkillsInstruction([
        { name: "File expenses", whenToUse: "When a receipt arrives" },
        { name: "Book travel", whenToUse: "Book a trip" },
      ]),
    ).toBe(
      "Saved taught skills:\n- File expenses: When a receipt arrives\n- Book travel: Book a trip\nWhen the user asks to run a taught skill by name, follow that skill's playbook exactly. The full playbook is included in the user task when they invoke it.",
    );
  });

  it("adds nothing when no skill was taught", () => {
    expect(taughtSkillsInstruction([])).toBeUndefined();
  });
});
