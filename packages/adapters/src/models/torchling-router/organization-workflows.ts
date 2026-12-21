import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Deps, Scope } from "./turn-routing.js";

// Compatibility inventory for callers of the retired router. Not installed by executeTurn.
// Every retired action is inert, even if a caller invokes it directly.
export function workflowTools(deps: Deps, org: string, scope: Scope) {
  return async (request: AgentRunRequest): Promise<AgentRunRequest> => {
    const lease = deps.runLease;
    if (
      !scope.allowHandoff ||
      scope.publicConversation ||
      scope.peerMessage ||
      scope.trigger !== "user" ||
      !lease ||
      lease.runId !== request.runId ||
      request.botId !== scope.botId ||
      deps.runtime.describe().id !== "pi"
    )
      return request;
    const inspect = async () => {
      const [row] = await deps.prisma.$queryRaw<
        { result: { status: number; aiLeaderBotId?: string } }[]
      >`SELECT jsonb_build_object('status',200,'aiLeaderBotId',leader) AS result FROM torchling_governance.ai_organizations WHERE org=${org} AND space_id=${scope.spaceId} AND owner_id=${scope.userId}`;
      return { status: row?.result.status ?? 403, aiLeaderBotId: row?.result.aiLeaderBotId };
    };
    const snapshot = await inspect();
    if (snapshot.status !== 200) return request;
    const names = ["ai_org_workflow_inspect", "ai_org_workflow_advance_task"];
    if (snapshot.aiLeaderBotId === scope.botId) names.push("ai_org_workflow_manage");
    return {
      ...request,
      tools: names.map((name) => ({
        name,
        description: "已停用",
        readOnly: true,
        inputSchema: { type: "object", additionalProperties: false },
      })),
      async executeTool(name, args) {
        if (name === names[0]) return inspect();
        if (name === names[1] && args && typeof args === "object" && "botId" in args)
          return { status: 400 };
        return { status: 403 };
      },
    };
  };
}
