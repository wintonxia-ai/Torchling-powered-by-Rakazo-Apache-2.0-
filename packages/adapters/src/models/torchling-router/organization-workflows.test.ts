import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { runAsTenant } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { workflowTools } from "./organization-workflows.js";
import type { Deps } from "./turn-routing.js";

const scope = {
  userId: "user",
  spaceId: "space",
  botId: "bot",
  taskId: "task",
  messageRef: "input",
  trigger: "user",
  allowHandoff: true,
};
const request = {
  runId: "run",
  botId: "bot",
  threadId: "thread",
  tools: [],
} as unknown as AgentRunRequest;
function fixture(leader: string) {
  const query = vi.fn(async () => [{ result: { status: 200, aiLeaderBotId: leader } }]);
  const deps = {
    runtime: { describe: () => ({ id: "pi" }) },
    prisma: { $queryRaw: query },
    runLease: { runId: "run", owner: "worker", fence: 1 },
  } as unknown as Deps;
  return { deps, query };
}
it("never offers mutation tools to a group chat or a stale attempt", async () => {
  const { deps, query } = fixture("bot");
  expect(await workflowTools(deps, "enterprise", { ...scope, allowHandoff: false })(request)).toBe(
    request,
  );
  expect(await workflowTools({ ...deps, runLease: undefined }, "enterprise", scope)(request)).toBe(
    request,
  );
  expect(query).not.toHaveBeenCalled();
});
it("blocks member orchestration and model-supplied authority before SQL", async () => {
  const { deps, query } = fixture("leader");
  await runAsTenant(scope, async () => {
    const tools = await workflowTools(deps, "enterprise", scope)(request);
    expect(tools.tools.map((t) => t.name)).toEqual([
      "ai_org_workflow_inspect",
      "ai_org_workflow_advance_task",
    ]);
    expect(await tools.executeTool?.("ai_org_workflow_manage", {}, "id")).toMatchObject({
      status: 403,
    });
    expect(
      await tools.executeTool?.("ai_org_workflow_advance_task", { botId: "leader" }, "id"),
    ).toMatchObject({ status: 400 });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
it("binds the leader tool to a fresh database decision on every call", async () => {
  const { deps, query } = fixture("bot");
  await runAsTenant(scope, async () => {
    const tools = await workflowTools(deps, "enterprise", scope)(request);
    expect(tools.tools.map((t) => t.name)).toContain("ai_org_workflow_manage");
    query.mockResolvedValueOnce([{ result: { status: 403, aiLeaderBotId: "other" } }]);
    expect(await tools.executeTool?.("ai_org_workflow_inspect", {}, "id")).toMatchObject({
      status: 403,
    });
    expect(query).toHaveBeenCalledTimes(2);
  });
});
