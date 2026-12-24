import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type {
  HarnessTarget,
  PolicyHead,
  ReadonlyRegistration,
  Scope,
  WriteGrant,
} from "@rakazo/contracts/stage-a";
import {
  HarnessTargetSchema,
  isWriteMode,
  LocalRuntimeProtocolSchema,
  runtimeScopeDigest,
  StepRequestSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient, ThreadEvents } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { liveSession, requireBindingRole, runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { getLogger } from "@rakazo/logging";
import { workLinks } from "../../routes/torchling-workbench/work-links.js";
import type { UserSendInput } from "../../threads/thread-send.js";
import { transact } from "../stage-a-composition/status.js";
import { readBots } from "./catalog.js";
import { chatWork } from "./chat-work.js";
import type { HarnessService, SigningContext } from "./harness-envelope.js";
import { prepareSigning } from "./harness-envelope.js";
import type { ReadonlyOperations } from "./operations.js";

type Runtime =
  | {
      orgId: string;
      nativeDb: Pool;
      directory: Pool;
      operations?: ReadonlyOperations;
      harness?: HarnessService;
    }
  | { orgId: string; profileDb: Pool };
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
  signing?: SigningContext;
  policy?: PolicyHead;
  write?: Pick<WriteGrant, "mode" | "isolation" | "budget" | "admissionDigest" | "bindingProof">;
  full?: { admissionDigest: string; fullAccessRef: string; expiresAt: string };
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
  const { deviceId } = profile;
  if (
    isWriteMode(profile.permissionMode) &&
    (!route.write || !route.policy || !route.signing || route.full)
  )
    throw Error("unverified writer");
  const grant = {
    orgId,
    userId,
    spaceId,
    botId,
    rootRef,
    runtimeVersion: version,
    expiresAt,
    ...(route.write && route.policy
      ? {
          ...route.write,
          workId,
          policy: route.policy,
          policyDigest: route.policy.policyDigest,
          baseCommit: route.write.isolation.baseCommit,
          writeVersion: 1 as const,
        }
      : route.full
        ? {
            mode: "full_access" as const,
            workId,
            fullAccessRef: route.full.fullAccessRef,
            admissionDigest: route.full.admissionDigest,
          }
        : { mode: "read_only" as const }),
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
    scopeDigest: runtimeScopeDigest(grant, profile, authority, runId, runtimeDigest),
  };
  if (route.full && Date.parse(expiresAt) > Date.parse(route.full.expiresAt))
    throw Error("grant exceeds policy");
  const step = StepRequestSchema.parse({
    layers: [
      "local-runtime",
      botId,
      null,
      { goal: workId, constraints: [], procedure: grant.mode, evidence: [] },
      [],
      [],
      route.signing?.history ?? [],
      [{ source: "conversation", trust: "untrusted", body: text }],
    ],
    tools: [],
  });
  const unsigned = {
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
  const body = route.signing
    ? { ...unsigned, harnessEnvelopeV1: route.signing.sign(unsigned, connectionId, route.signing) }
    : unsigned;
  const dispatch = LocalRuntimeProtocolSchema.parse({
    ...body,
    connectionId,
    digest: runtimeDigest(body),
  });
  if (dispatch.kind !== "dispatch") throw Error("invalid dispatch");
  return { scope, dispatch, ...(route.policy ? { policy: route.policy } : {}) };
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
  try {
    return await routeChat(deps, actor, target, input, sessionId);
  } catch (error) {
    // A rejection may precede a run ID. Never write the input, policy, paths or error text.
    getLogger().warn("runtime.chat", {
      stage: "route",
      result: "denied",
      reason: error instanceof ClientError ? "route_unavailable" : "validation_failed",
      scopeRef: runtimeDigest({
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId: target.botId,
        threadId: target.threadId,
      }),
    });
    throw error;
  }
}
async function routeChat(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  actor: Actor,
  target: Target,
  input: UserSendInput,
  sessionId?: string,
) {
  const { prisma, events } = deps;
  const service = services.get(prisma);
  if (!service) return;
  const { orgId } = service;
  const { spaceId, userId } = actor,
    { botId, threadId } = target;
  const scope: Scope = { orgId, userId, spaceId, botId, threadId, channel: "native" };
  // A failed gateway or a missing signing key cannot affect a cloud-only thread.
  // If the ledger pool is down, only an explicit unbound entry in the authenticated
  // application projection is equivalent. An invisible bot is never proof.
  async function confirmedCloud(pool: Pool) {
    if (!sessionId) return false;
    return transact(pool, scope, async (db) => {
      const { rows } = await db.query(
        `SELECT item->'binding'='null'::jsonb AND NOT EXISTS (
           SELECT 1 FROM torchling_governance.a_bot_harness_profiles p
           WHERE p.org=$1 AND p.space_id=$2 AND p.user_id=$5 AND p.bot_id=$4
           AND p.binding_version >= (item->>'version')::bigint
         ) AS unbound FROM jsonb_array_elements(
          torchling_governance.device_list($1,$2,$3)->'bots') item
          WHERE item->>'botId'=$4 AND item ? 'version'`,
        [orgId, spaceId, sessionId, botId, userId],
      );
      return rows.length === 1 && rows[0]?.unbound === true;
    }).catch(() => false);
  }
  if ("profileDb" in service) {
    if (!(await confirmedCloud(service.profileDb)))
      throw unavailable("无法核实本机绑定，消息未发送");
    return;
  }
  const { nativeDb, directory, operations } = service;
  let bindingRef: string | undefined;
  let checked = false;
  const binding = await transact(nativeDb, scope, async (db) => {
    await requireBindingRole(db);
    const active = await db.query<{ id: string }>(
      "SELECT id FROM torchling_governance.bot_device_binding WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4 AND ends_at IS NULL",
      [orgId, spaceId, userId, botId],
    );
    checked = true;
    if (active.rowCount === 0) return null;
    if (active.rowCount !== 1 || !sessionId || !(await liveSession(db, userId, sessionId)))
      throw unavailable();
    const [bot] = await readBots(db, directory, scope, "", false, [], botId, undefined, (value) => {
      bindingRef = value;
    });
    if (!bot?.binding || bot.binding.bindingId !== active.rows[0]?.id) throw unavailable();
    return bot.binding;
  }).catch(async () => {
    if (!checked && (await confirmedCloud(directory))) return null;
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
  const native = profile.data.permissionMode === "full_access";
  const restricted = isWriteMode(profile.data.permissionMode);
  const writer = restricted ? operations.writeRoute(scope, profile.data) : undefined;
  if (restricted && !writer) throw unavailable("此设备尚未完成写入审批核验");
  const full = native
    ? operations.fullAccess(binding.deviceId, profile.data.agentId, scope)
    : undefined;
  if (native && (!full || full.fullAccessRef !== bindingRef))
    throw unavailable("本机完全访问授权已失效，请重新确认绑定");
  const route = native
    ? full
    : (writer ?? operations.chatRoute(binding.deviceId, botId, profile.data.agentId));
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
  const policy = await operations.policy(scope, native || restricted);
  const signing = await prepareSigning(service.harness, prisma, scope, profile.data, route, text);
  const linked = full ? undefined : (route.workId ?? (await linkedWork(prisma, scope)));
  if (!full && !linked) throw unavailable("请先为本会话关联唯一有效的工作单，再发起本机执行");
  const leaseOwner = `runtime:${randomUUID()}`,
    leaseFence = 1;
  const expiresAt = new Date(
    Math.min(
      Date.now() + 120000,
      full ? Date.parse(full.expiresAt) : writer ? Date.parse(writer.expiresAt) : Infinity,
    ),
  ).toISOString();
  const plan = {
    scope,
    profile: profile.data,
    full,
    policy,
    write: writer?.write,
    workId: linked ?? "",
    rootRef: route.rootRef,
    bindingId: String(binding.bindingId),
    bindingRevision: String(binding.revision),
    connectionId: route.peer.connectionId,
    version: route.version,
    signing,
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
      if (full) {
        plan.workId = await chatWork(tx, prisma, scope, messageId, full.workId);
        const live = operations.fullAccess(binding.deviceId, profile.data.agentId, scope);
        if (!live || live.peer !== full.peer || live.fullAccessRef !== bindingRef)
          throw unavailable();
      }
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
  const active = async () => {
    return runAsTenant({ spaceId, userId }, async () => {
      if (
        (full || writer) &&
        (!sessionId ||
          !(await prisma.session.findFirst({
            where: { id: sessionId, userId, expiresAt: { gt: new Date() } },
            select: { id: true },
          })))
      )
        return false;
      return !!(await prisma.run.findFirst({
        where: {
          ...address,
          id: runId,
          userId,
          status: "running",
          leaseOwner,
          leaseFence,
          ...(full || writer
            ? {
                attempts: { some: { id: attemptId, status: "running", fence: leaseFence } },
                leaseExpiresAt: { gt: new Date() },
              }
            : {}),
        },
        select: { id: true },
      }));
    });
  };
  // A replay has a different owner and never dispatches twice.
  if (await active()) {
    const execute = async () => {
      try {
        const request = registration(plan, runId, text, expiresAt);
        if (full)
          getLogger().info("runtime.chat", {
            stage: "dispatch",
            result: "requested",
            runId,
            attemptId,
            requestId: request.dispatch.requestId,
            scopeRef: request.dispatch.lease.scopeDigest,
          });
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
        if (full)
          getLogger().info("runtime.chat", {
            stage: "execution",
            result: "completed",
            runId,
            attemptId,
          });
      } catch {
        if (full)
          getLogger().warn("runtime.chat", {
            stage: "execution",
            result: "failed",
            reason: "execution_interrupted",
            runId,
            attemptId,
          });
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
