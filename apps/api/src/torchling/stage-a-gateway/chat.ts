import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { HarnessTarget, ReadonlyRegistration, Scope } from "@rakazo/contracts/stage-a";
import {
  HarnessTargetSchema,
  LocalRuntimeProtocolSchema,
  StepRequestSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient, ThreadEvents } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { liveSession, runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { workLinks } from "../../routes/torchling-workbench/work-links.js";
import type { UserSendInput } from "../../threads/thread-send.js";
import { transact } from "../stage-a-composition/status.js";
import { readBots } from "./catalog.js";
import type { ReadonlyOperations } from "./operations.js";

type Runtime = { orgId: string; nativeDb: Pool; operations?: ReadonlyOperations };
const services = new WeakMap<PrismaClient, Runtime>();
export function installChat(prisma: PrismaClient, service: Runtime, signal: AbortSignal) {
  services.set(prisma, service);
  signal.addEventListener(
    "abort",
    () => {
      if (services.get(prisma) === service) services.delete(prisma);
    },
    { once: true },
  );
}
type Target = { botId: string; threadId: string };
type Route = {
  scope: Scope;
  profile: HarnessTarget;
  workId: string;
  rootRef: string;
  bindingId: string;
  bindingRevision: string;
  connectionId: string;
  version: string;
};
export function registration(
  route: Route,
  runId: string,
  text: string,
  expiresAt: string,
): ReadonlyRegistration {
  const { scope, profile, workId, rootRef, bindingId, bindingRevision, connectionId, version } =
    route;
  const { orgId, userId, spaceId, botId } = scope;
  const { deviceId, agentId: engine } = profile;
  const grant = {
    orgId,
    userId,
    spaceId,
    botId,
    rootRef,
    runtimeVersion: version,
    expiresAt,
    mode: "read_only" as const,
  };
  const authority = {
    deviceId,
    installationId: deviceId,
    accountRef: userId,
    bindingId,
    bindingRevision,
  };
  const lease = {
    ...authority,
    expiresAt,
    fence: String(Date.now()),
    scopeDigest: runtimeDigest({
      ...authority,
      orgId,
      userId,
      spaceId,
      botId,
      engine,
      workspace: rootRef,
      version,
    }),
  };
  if (profile.permissionMode !== grant.mode) throw Error("permission mismatch");
  const step = StepRequestSchema.parse({
    layers: [
      "local-runtime",
      botId,
      null,
      { goal: workId, constraints: [], procedure: "read_only", evidence: [] },
      [],
      [],
      [],
      [{ source: "conversation", trust: "untrusted", body: text }],
    ],
    tools: [],
  });
  const body = {
    v: 1 as const,
    kind: "dispatch" as const,
    deviceId,
    workId,
    runId,
    commandId: randomUUID(),
    operationId: randomUUID(),
    requestId: randomUUID(),
    dispatchId: randomUUID(),
    step,
    profile,
    lease,
    grant,
    spec: { id: scope.threadId, rev: "1", digest: runtimeDigest({ workId, step }) },
  };
  const dispatch = LocalRuntimeProtocolSchema.parse({
    ...body,
    connectionId,
    digest: runtimeDigest(body),
  });
  if (dispatch.kind !== "dispatch") throw Error("invalid dispatch");
  return { scope, dispatch };
}

function unavailable(message = "本机执行不可用，请检查电脑连接和授权") {
  return new ClientError("CONFLICT", message);
}

async function linkedWork(prisma: PrismaClient, scope: Scope) {
  const { orgId: org, userId, botId, spaceId, threadId } = scope;
  const links = (await workLinks(prisma, { org, userId, spaceId, botId })).filter(
    (x) => x.executor === botId && ["open", "returned"].includes(x.state),
  );
  const runs = await prisma.run.findMany({
    where: { id: { in: links.map((l) => l.run) }, threadId, spaceId, botId, userId },
    select: { id: true },
  });
  const ids = new Set(links.filter((l) => runs.some((r) => r.id === l.run)).map((l) => l.id));
  return ids.size === 1 ? [...ids][0] : undefined;
}

export async function localChat(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  actor: Actor,
  target: Target,
  input: UserSendInput,
  sessionId?: string,
) {
  const { prisma, events } = deps;
  const service = services.get(prisma);
  if (!service) return;
  const { orgId, nativeDb, operations } = service;
  const { spaceId, userId } = actor,
    { botId, threadId } = target;
  const scope: Scope = { orgId, userId, spaceId, botId, threadId, channel: "native" };
  const binding = await transact(nativeDb, scope, async (db) => {
    const [bot] = await readBots(db, scope, "", false, [], botId);
    if (!bot?.binding) return null;
    if (!sessionId || !(await liveSession(db, userId, sessionId))) throw unavailable();
    return bot.binding;
  }).catch(() => {
    throw unavailable("无法核实本机绑定，消息未发送");
  });
  if (!binding) return;
  const { text, clientNonce } = input;
  if (
    !text?.trim() ||
    text.length > 65536 ||
    !clientNonce ||
    input.artifactIds?.length ||
    input.mentions?.length ||
    input.replyQuotes?.length ||
    input.replyQuote ||
    input.replyToMessageId ||
    input.fromPage ||
    input.nativeCalendarDeviceKey
  )
    throw unavailable("本机执行只接受单条纯文字消息");
  const profile = HarnessTargetSchema.safeParse({
    deviceId: binding.deviceId,
    agentId: binding.agentId,
    modelId: binding.modelId,
    permissionMode: binding.permissionMode,
    reasoningEffort: binding.reasoningEffort,
  });
  if (!profile.success || !operations) throw unavailable();
  const route = operations.chatRoute(binding.deviceId, botId, profile.data.agentId);
  if (
    !route ||
    route.peer.userId !== userId ||
    route.peer.scope.orgId !== orgId ||
    route.agent.agentId !== profile.data.agentId ||
    !route.agent.supportedPermissionModes.includes(profile.data.permissionMode) ||
    !route.agent.models.some(
      (m) =>
        m.modelId === profile.data.modelId &&
        m.supportedReasoningEfforts.includes(profile.data.reasoningEffort),
    )
  )
    throw unavailable();
  if (profile.data.permissionMode !== "read_only") throw unavailable("此设备尚未完成写入审批核验");
  const workId = route.workId ?? (await linkedWork(prisma, scope));
  if (!workId) throw unavailable("请先为本会话关联唯一有效的工作单，再发起本机执行");
  const leaseOwner = `runtime:${randomUUID()}`,
    leaseFence = 1;
  const expiresAt = new Date(Date.now() + 120000).toISOString();
  const plan = {
    scope,
    profile: profile.data,
    workId,
    rootRef: route.rootRef,
    bindingId: String(binding.bindingId),
    bindingRevision: String(binding.revision),
    connectionId: route.peer.connectionId,
    version: route.version,
  };
  const address = { spaceId, botId, threadId };
  const attemptId = randomUUID();
  const sent = await events.sendUserMessage({
    ...address,
    userId,
    authorUserId: userId,
    blocks: [{ kind: "text", text }],
    prompt: text,
    trigger: "user",
    clientNonce,
    linkMessageToRun: true,
    modelPin: {
      modelProvider: "local-runtime",
      modelId: profile.data.modelId,
      thinkingLevel: profile.data.reasoningEffort,
    },
    async claim(tx, { messageId, runId }) {
      if (!runId) throw unavailable();
      const run = await tx.run.findFirst({
        where: { ...address, userId, id: runId, status: "queued", sourceMessageId: messageId },
        select: { taskId: true },
      });
      if (!run) throw unavailable("当前会话仍在执行，请结束后重试");
      const claim = await tx.run.updateMany({
        where: { id: runId, status: "queued", leaseFence: 0 },
        data: {
          leaseOwner,
          leaseFence,
          leaseExpiresAt: new Date(Date.parse(expiresAt) + 30000),
          startedAt: new Date(),
          status: "running",
        },
      });
      if (claim.count !== 1) return false;
      await tx.attempt.create({
        data: { runId, id: attemptId, status: "running", fence: leaseFence },
      });
      await tx.task.update({ where: { id: run.taskId }, data: { status: "running" } });
      return true;
    },
  });
  const { runId, taskId, seq } = sent;
  if (!runId || !taskId) throw unavailable("此消息已处理");
  const running = { ...address, runId };
  const finish = { ...running, taskId, attemptId, leaseOwner, leaseFence };
  const active = () =>
    runAsTenant(
      { spaceId, userId },
      async () =>
        !!(await prisma.run.findFirst({
          where: { ...address, id: runId, userId, status: "running", leaseOwner, leaseFence },
          select: { id: true },
        })),
    );
  // A replay has a different owner and never dispatches twice.
  if (await active()) {
    const execute = async () => {
      try {
        const request = registration(plan, runId, text, expiresAt);
        const lease = { owner: leaseOwner, fence: leaseFence };
        await events.append({ ...running, lease, type: "run.started", payload: { taskId } });
        const blocks = await operations.replies.listen(
          request,
          () => operations.execute(request),
          (change) =>
            runAsTenant({ spaceId, userId }, () => events.append({ ...running, lease, ...change })),
          active,
        );
        await events.finalizeRun({ ...finish, outcome: "completed", blocks });
      } catch {
        operations.delivery.revoke(runId);
        await events.finalizeRun({
          ...finish,
          outcome: "failed",
          retryable: false,
          error: "本机执行中断，请检查工作单、绑定和设备状态",
        });
      }
    };
    void execute().catch(() => operations.delivery.revoke(runId));
  }
  return { seq, taskId, runId, runIds: [runId] };
}
