import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { currentDbContext, runAsSystem } from "@rakazo/db";
import type { ExecutorDeps } from "../../runs/executor/executor-deps.js";
import type { Plan } from "./plan.js";

interface RouteScope {
  userId: string;
  spaceId: string;
  botId: string;
  taskId: string;
  messageRef: string;
  publicConversation?: string;
  dmHolder?: string;
  dmTurnId?: string;
  dmFence?: string;
}

export type RouteLease = ExecutorDeps["runLease"];

// Project only execution identity. Never serialize the request, model, tool closures or prompt.
export function routePlanStore(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: RouteScope,
  request: Pick<AgentRunRequest, "runId" | "threadId" | "botId">,
  lease: RouteLease,
) {
  if (
    request.botId !== scope.botId ||
    scope.publicConversation ||
    !lease ||
    lease.runId !== request.runId ||
    scope.dmTurnId
  ) {
    throw Error("无法核验路由执行身份");
  }
  const context = JSON.stringify({
    org,
    userId: scope.userId,
    spaceId: scope.spaceId,
    botId: scope.botId,
    taskId: scope.taskId,
    messageRef: scope.messageRef,
    publicConversation: scope.publicConversation,
    runId: request.runId,
    threadId: request.threadId,
    leaseRun: lease?.runId,
    leaseOwner: lease?.owner,
    leaseFence: lease?.fence,
  });
  async function call<T>(op: "read" | "save" | "recent" | "remember", data: object = {}) {
    const active = currentDbContext();
    if (
      !active ||
      (active.kind === "tenant" &&
        (!lease || active.spaceId !== scope.spaceId || active.userId !== scope.userId))
    ) {
      throw Error("无法核验路由执行上下文");
    }
    // run.continue enters as the run's tenant. Only the fixed lease-checking
    // function receives system proof, never model code or any other query.
    const query = () => db.$queryRaw<
      { result: T | null }[]
    >`SELECT torchling_governance.pi_route_plan(
      ${context}::jsonb,${op}::text,${JSON.stringify(data)}::jsonb) AS result`;
    const [row] =
      active.kind === "system"
        ? await query()
        : await runAsSystem("verify leased Torchling route plan", query);
    if (!row) throw Error("未收到路由回执");
    return row.result;
  }
  return {
    read: () => call<Plan>("read"),
    async guideRead(digest: string) {
      const active = currentDbContext();
      if (
        !active ||
        !lease ||
        (active.kind === "tenant" &&
          (active.spaceId !== scope.spaceId || active.userId !== scope.userId))
      )
        throw Error("无法核验指南读取身份");
      const query = () =>
        db.$queryRaw<
          { ok: boolean }[]
        >`SELECT torchling_governance.record_skill_guide(${context}::jsonb,${digest}) AS ok`;
      const [receipt] =
        active.kind === "system"
          ? await query()
          : await runAsSystem("record leased skill guide read", query);
      if (!receipt?.ok) throw Error("未收到指南读取回执");
    },
    recent: () => call<{ id: string; name: string }>("recent"),
    async remember(skill: string, action: string) {
      if ((await call<boolean>("remember", { skill, action })) !== true)
        throw Error("无法确认技能归属");
    },
    async save(
      plan: Plan,
      version: string,
      digest: string,
      revision: number,
      classifier: string,
      executor: string,
    ) {
      const saved = await call<Plan>("save", {
        plan,
        version,
        digest,
        revision,
        classifier,
        executor,
      });
      if (!saved) throw Error("无法确认路由记录");
      return saved;
    },
  };
}

export type RoutePlanStore = ReturnType<typeof routePlanStore>;

// The SQL plan store is restricted to historical leased runs.

export type DmProof = {
  org: string;
  spaceId: string;
  userId: string;
  botId: string;
  conversation: string;
  message: string;
  turnId: string;
  runId: string;
  holder: string;
  fence: string;
};
export type DmVerifier = (
  proof: DmProof,
  signal: AbortSignal,
) => Promise<DmProof & { active: boolean }>;
export async function verifyDmTurn(
  org: string,
  scope: RouteScope,
  request: Pick<AgentRunRequest, "runId" | "botId" | "threadId">,
  verify: DmVerifier,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!scope.publicConversation) return;
  if (
    !scope.dmTurnId ||
    !scope.dmHolder ||
    !scope.dmFence ||
    request.threadId !== scope.publicConversation ||
    request.botId !== scope.botId
  )
    throw Error("缺少持久轮次或持有人");
  const proof: DmProof = {
    org,
    spaceId: scope.spaceId,
    userId: scope.userId,
    botId: scope.botId,
    conversation: scope.publicConversation,
    message: scope.messageRef,
    turnId: scope.dmTurnId,
    runId: request.runId,
    holder: scope.dmHolder,
    fence: scope.dmFence,
  };
  const current = await verify({ ...proof }, signal);
  signal.throwIfAborted();
  if (!current.active || Object.entries(proof).some(([k, v]) => current[k as keyof DmProof] !== v))
    throw Error("轮次已停止或持有人已更换");
}
