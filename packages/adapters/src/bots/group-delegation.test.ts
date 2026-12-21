import { describe, expect, it, vi } from "vitest";
import { ModelTeamChatEngagementJudge } from "../messaging/team-chat/team-chat-judge.js";
import { evaluateStagnationGuard, hasDelegationCycle } from "./group-delegation.js";

describe("group routing", () => {
  it("never resolves credentials or calls a model for visible notices and settled results", async () => {
    const lookup = vi.fn();
    const run = vi.fn();
    const judge = new ModelTeamChatEngagementJudge({
      prisma: { deploymentSettings: { findUnique: lookup } },
      runtime: { run },
    } as never);
    const message = { senderId: "A", senderName: "A", content: "@Coder @Reviewer", eventId: "one" };
    const input = {
      bot: {
        id: "B",
        spaceId: "space",
        userId: "owner",
        name: "Coder",
        modelProvider: null,
        modelId: null,
      },
      channelId: "g",
      rules: "",
    };
    await expect(
      judge.decide({
        ...input,
        messages: [
          { ...message, routeKind: "visible" },
          { ...message, eventId: "two", routeKind: "result", settled: true },
        ],
      }),
    ).resolves.toEqual({ act: false });
    expect(lookup).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
  it("rejects the entire fanout when only one branch closes the cycle", () => {
    const edges = [
      { caller: "A", callee: "B" },
      { caller: "B", callee: "C" },
    ];
    expect(hasDelegationCycle(edges, "C", ["D", "A"])).toBe(true);
    expect(hasDelegationCycle(edges, "A", ["A"])).toBe(true);
    expect(hasDelegationCycle(edges, "A", ["C"])).toBe(false);
  });
  it("resets the streak for a workspace change or a new output", () => {
    const item = { callee_bot_id: "B", output_hash: "one", workspace_digest: null, status: "done" };
    const first = evaluateStagnationGuard({ last_progress_hash: null, stagnation_count: 0 }, [
      item,
    ]);
    expect(first.count).toBe(1);
    const state = { last_progress_hash: first.progressHash, stagnation_count: 2 };
    expect(evaluateStagnationGuard(state, [item]).paused).toBe(true);
    expect(evaluateStagnationGuard(state, [{ ...item, workspace_digest: "file" }]).count).toBe(0);
    expect(evaluateStagnationGuard(state, [{ ...item, output_hash: "new" }]).count).toBe(1);
  });
});
