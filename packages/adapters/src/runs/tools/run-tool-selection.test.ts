import { describe, expect, it, vi } from "vitest";
import {
  STRUCTURED_DECISION_DISCIPLINE,
  userTurnInstructions,
} from "../assembly/run-instructions.prompt.js";

vi.mock("../../tools/builtin-skills.prompt.js", async (original) => ({
  ...(await original<typeof import("../../tools/builtin-skills.prompt.js")>()),
  usesTorchlingSkillCatalog: true,
}));

import { agentConnectionTools } from "../../tools/builtin.tool-definition.js";
import {
  BUILTIN_AGENT_TOOL_NAMES,
  followUpsOffered,
  selectBuiltinToolsForRun,
  unavailableBuiltinToolReasons,
} from "./run-tool-selection.js";

const none: { name: string }[] = [];
const knownBuiltins = new Set([
  ...BUILTIN_AGENT_TOOL_NAMES,
  ...agentConnectionTools.map((tool) => tool.name),
]);

describe("unavailableBuiltinToolReasons", () => {
  it("explains a group thread's missing message_bot and points to handoff_to_bot", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: "g", trigger: "user" }, [
      { name: "handoff_to_bot" },
    ]);

    expect(reasons.message_bot).toBe(
      "message_bot is not available in group threads. Use handoff_to_bot with the group_id and the member's bot_id instead.",
    );
  });

  it("does not point to handoff_to_bot when the run was not offered it", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: "g", trigger: "user" }, none);

    expect(reasons.message_bot).toBe("message_bot is not available in group threads.");
  });

  it("explains a creation intro's missing tools and keeps ask_user and update_bot out of it", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: null, trigger: "created" }, none);

    expect(reasons.message_user).toBe(
      "message_user is not available until the user says what this bot is for. Use ask_user.",
    );
    expect(reasons).not.toHaveProperty("ask_user");
    expect(reasons).not.toHaveProperty("update_bot");
  });

  it("explains a background run's dropped messaging and media tools", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: null, trigger: "tickets" }, [
      { name: "ticket_comment" },
    ]);

    expect(reasons.message_bot).toBe(
      "message_bot is not available in a background run. Report through ticket_comment instead.",
    );
    expect(reasons.message_agent).toBe(
      "message_agent is not available in a background run. Report through ticket_comment instead.",
    );
    expect(reasons.generate_image).toBe(
      "generate_image is not available in a background run. Report through ticket_comment instead.",
    );
  });

  it("does not point to ticket_comment when the background run was not offered it", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "tickets", disabledBuiltinTools: ["ticket_comment"] },
      none,
    );

    expect(reasons.message_bot).toBe("message_bot is not available in a background run.");
    expect(reasons.message_agent).toBe("message_agent is not available in a background run.");
    expect(reasons.ticket_comment).toBe("ticket_comment is turned off for this bot.");
  });

  it("explains routine-hidden schedule_update without masking disabled or offered tools", () => {
    const routineReasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "routine" },
      none,
    );

    expect(routineReasons.schedule_update).toBe(
      "schedule_update is not available in routine runs.",
    );
    expect(routineReasons).not.toHaveProperty("schedule_create");
    expect(routineReasons).not.toHaveProperty("schedule_list");
    expect(routineReasons).not.toHaveProperty("schedule_cancel");

    const disabledInRoutine = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "routine", disabledBuiltinTools: ["schedule_update"] },
      none,
    );
    expect(disabledInRoutine.schedule_update).toBe("schedule_update is turned off for this bot.");

    const offeredInRoutine = unavailableBuiltinToolReasons({ groupId: null, trigger: "routine" }, [
      { name: "schedule_update" },
    ]);
    expect(offeredInRoutine).not.toHaveProperty("schedule_update");
  });

  it("explains a tool the bot turned off", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "user", disabledBuiltinTools: ["message_user"] },
      none,
    );

    expect(reasons.message_user).toBe("message_user is turned off for this bot.");
  });

  it("gives a creation intro's disabled tool the creation reason first", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "created", disabledBuiltinTools: ["message_user"] },
      none,
    );

    expect(reasons.message_user).toBe(
      "message_user is not available until the user says what this bot is for. Use ask_user.",
    );
  });

  it("gives no reason to a tool that was offered", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: "g", trigger: "tickets", disabledBuiltinTools: ["message_user"] },
      [{ name: "message_bot" }, { name: "message_user" }],
    );

    expect(reasons).not.toHaveProperty("message_bot");
    expect(reasons).not.toHaveProperty("message_user");
  });

  it("gives no reason to a name that is not a built-in", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: "g", trigger: "tickets", disabledBuiltinTools: ["not_a_tool"] },
      none,
    );

    expect(reasons).not.toHaveProperty("not_a_tool");
    for (const name of Object.keys(reasons)) expect(knownBuiltins.has(name)).toBe(true);
  });
});

describe("selectBuiltinToolsForRun", () => {
  it("stops offering legacy tools in company runs and requires all five follow-up tools", () => {
    const names = (trigger: string) =>
      selectBuiltinToolsForRun({
        groupId: null,
        trigger,
        graphicalToolsAllowed: false,
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      });
    const old = names("user");
    expect(old.filter((t) => t.name.startsWith("scratchpad_"))).toHaveLength(5);
    expect(followUpsOffered(old, true, "user")).toBe(true);
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    for (const trigger of ["user", "routine", "helper", "follow_up", "created"]) {
      expect(names(trigger).filter((t) => t.name.startsWith("scratchpad_"))).toEqual([]);
    }
    expect(followUpsOffered(old, true, "user")).toBe(false);
    const tools = [
      "torchling_task_create",
      "torchling_task_update",
      "torchling_task_complete",
      "schedule_create",
      "schedule_cancel",
    ].map((name) => ({ name }));
    expect(followUpsOffered(tools, true, "user")).toBe(true);
    expect(followUpsOffered(tools, true, "follow_up")).toBe(true);
    expect(followUpsOffered(tools, true, "routine")).toBe(false);
    expect(followUpsOffered(tools, false, "user")).toBe(false);
    for (const tool of tools)
      expect(
        followUpsOffered(
          tools.filter((t) => t !== tool),
          true,
          "user",
        ),
      ).toBe(false);
  });
  it("offers structured decisions only with one active order in an eligible native thread", () => {
    const offered = (workOrderBound?: boolean, groupId: string | null = null) =>
      selectBuiltinToolsForRun({
        workOrderBound,
        groupId,
        graphicalToolsAllowed: false,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }).some((t) => t.name === "work_request_decision");
    expect(offered()).toBe(false);
    expect(offered(false)).toBe(false);
    expect(offered(true)).toBe(true);
    expect(offered(true, "group")).toBe(false);
  });
  it("honors disabled document and decision tools even with a bound order", () => {
    const names = [
      "doc_outline",
      "doc_read_range",
      "doc_propose_patch",
      "doc_apply_patch",
      "doc_diff_revisions",
      "work_request_decision",
    ];
    const offered = (disabledBuiltinTools: string[]) =>
      selectBuiltinToolsForRun({
        disabledBuiltinTools,
        workOrderBound: true,
        groupId: null,
        graphicalToolsAllowed: false,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }).map((tool) => tool.name);
    expect(offered([])).toEqual(expect.arrayContaining(names));
    expect(offered(names).filter((name) => names.includes(name))).toEqual([]);
  });
  it("keeps decision instructions aligned with the offered tool outside governance", () => {
    const discipline = (workOrderBound: boolean) =>
      userTurnInstructions({ workOrderBound } as never).includes(STRUCTURED_DECISION_DISCIPLINE);
    expect(discipline(false)).toBe(false);
    expect(discipline(true)).toBe(true);
  });
  const shellFor = (graphicalToolsAllowed: boolean, pageBrowserAllowed: boolean) =>
    selectBuiltinToolsForRun({
      graphicalToolsAllowed,
      pageBrowserAllowed,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    }).find((tool) => tool.name === "shell")?.description;

  it("points the shell at a screen tool the run was offered", () => {
    expect(shellFor(true, true)).toContain("call computer_observe to open it");
    expect(shellFor(false, true)).toContain("call browser_snapshot,");
    expect(shellFor(false, false)).not.toContain("open a display");
  });

  it("names create_child_routine in schedule_create only for a run with teammates offered it", () => {
    const scheduleFor = (fleetManagement: boolean, hasTeammates = true) =>
      selectBuiltinToolsForRun({
        graphicalToolsAllowed: true,
        groupId: null,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
        fleetManagement,
        hasTeammates,
      }).find((tool) => tool.name === "schedule_create")?.description;

    expect(scheduleFor(true)).toContain("create_child_routine");
    expect(scheduleFor(false)).not.toContain("create_child_routine");
    expect(scheduleFor(true, false)).not.toContain("create_child_routine");
  });
});
