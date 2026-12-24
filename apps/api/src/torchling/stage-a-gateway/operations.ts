import type {
  AgentProbe,
  FullAccessHost,
  HarnessTarget,
  Lease,
  LocalRuntimeProtocol,
  ReadonlyRegistration,
  Ref,
  RuntimeFacts,
  Scope,
  StageAPorts,
  StageATx,
  WriteApproval,
} from "@rakazo/contracts/stage-a";
import {
  currentLeaseFor,
  DigestSchema,
  IdSchema,
  incompatibleRuntime,
  isWriteMode,
  parseFullAccessHosts,
  protectedChannel,
  RuntimeAdmissionSchema,
  RuntimeClientVersionSchema,
  RuntimeEngineSchema,
  RuntimeProtocolSchema,
  supportsHarnessEnvelope,
  supportsProtocol,
  UtcSchema,
  WorktreeReceiptSchema,
  WriteBudgetSchema,
  WriteModeSchema,
} from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import {
  advanceOperation,
  assertPolicyHead,
  lockWriteGrant,
  matchesDispatch,
  readOperation,
  readPolicyEpoch,
  registerOperation,
  releaseAfterReceipt,
  requireBindingRole,
  revokeWriteGrant,
  runtimeDigest,
  savePending,
  saveWorktreeReceipt,
  supportsTarget,
} from "@rakazo/db/stage-a/runtime";
import { z } from "zod";
import { transact } from "../stage-a-composition/status.js";
import type { ApprovalBridge, ApprovalFrame } from "./approval-bridge.js";
import { readRuntimePolicy } from "./approval-bridge.js";
import type { Operations, Peer, RunFrame } from "./authority.js";
import type { Delivery, Lookup } from "./delivery.js";
import { RuntimeReplies } from "./replies.js";

const pin = RuntimeAdmissionSchema.extend({
  agentId: RuntimeEngineSchema.optional(),
  protocolVersion: RuntimeProtocolSchema.optional(),
  deviceId: IdSchema,
  version: RuntimeClientVersionSchema,
  write: z
    .strictObject({
      mode: WriteModeSchema,
      orgId: IdSchema,
      spaceId: IdSchema,
      userId: IdSchema,
      botId: IdSchema,
      workId: z.uuid(),
      evidenceDigest: DigestSchema,
      binaryVersion: IdSchema,
      budget: WriteBudgetSchema,
      expiresAt: UtcSchema,
    })
    .optional(),
  chat: z.strictObject({ botId: IdSchema, workId: z.uuid() }).optional(),
}).refine((h) => supportsProtocol(h.agentId ?? "codex", h.protocolVersion ?? "app-server/stdio"));
export type Admission = z.infer<typeof pin>;
export function executionConfig(source: NodeJS.ProcessEnv) {
  const hosts =
    source.STAGE_A_READONLY_DISPATCH === "1"
      ? z
          .array(pin)
          .min(1)
          .parse(JSON.parse(source.STAGE_A_READONLY_HOSTS ?? "[]"))
      : [];
  if (hosts.some((h) => h.write)) throw Error("wrong admission channel");
  if (source.STAGE_A_RUNTIME_WRITE_DISPATCH === "1") {
    const writers = z
      .array(pin)
      .min(1)
      .parse(JSON.parse(source.STAGE_A_RUNTIME_WRITE_HOSTS ?? "[]"));
    if (
      writers.some(
        (h) =>
          !h.write ||
          h.chat ||
          h.version !== "3.0.9" ||
          h.agentId !== "codex" ||
          h.protocolVersion !== "app-server/stdio",
      )
    )
      throw Error("invalid writer");
    hosts.push(...writers);
  }
  const fullAccessHosts =
    source.STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH === "1"
      ? parseFullAccessHosts(source.STAGE_A_RUNTIME_FULL_ACCESS_HOSTS)
      : [];
  if (!hosts.length && !fullAccessHosts.length) return;
  return { enabled: true as const, hosts, ...(fullAccessHosts.length ? { fullAccessHosts } : {}) };
}
type Attempt = {
  scope: Scope;
  dispatch: Pick<
    ReadonlyRegistration["dispatch"],
    "runId" | "commandId" | "deviceId" | "grant" | "profile"
  >;
  db: PoolClient;
  card?: WriteApproval;
};
export class ReadonlyOperations implements Operations {
  private readonly transactions = new WeakMap<StageATx, Attempt>();
  readonly replies: RuntimeReplies;
  readonly update: NonNullable<Operations["update"]> = (frame) => this.replies.update(frame);
  private ports?: StageAPorts;
  private signal?: AbortSignal;
  constructor(
    private db: Pool,
    private app: Pool,
    private hosts: Admission[],
    private find: Lookup,
    readonly delivery: Delivery,
    private fullAccessHosts: FullAccessHost[] = [],
    private legacyReadOnly = false,
    readonly approvals?: ApprovalBridge,
  ) {
    this.replies = new RuntimeReplies(find, (f) => this.canRun(f));
    delivery.onFinish = (id) => this.approvals?.clear(id);
    delivery.onRevoke = (id, scope) => {
      this.replies.finish(id, false);
      if (scope)
        void transact(this.db, scope, async (db) => {
          await requireBindingRole(db);
          const m = await readOperation(db, scope, id);
          if ("isolation" in m.grant) await revokeWriteGrant(db, scope, id);
          if (m.state === "running" || m.state === "queued")
            await advanceOperation(db, id, m.phase, "cancelled", "stopping");
        }).catch(() => {
          /* Local permission already stopped. The original lease expires independently. */
        });
    };
  }
  install(ports: StageAPorts, signal: AbortSignal) {
    if (this.ports) throw Error("duplicate install");
    signal.throwIfAborted();
    this.ports = ports;
    this.signal = signal;
  }
  policy(s: Scope, write: boolean, frame?: ApprovalFrame) {
    return transact(this.app, s, (db) => readRuntimePolicy(db, s, write, frame));
  }
  writeRoute(s: Pick<Scope, "orgId" | "spaceId" | "botId" | "userId">, profile: HarnessTarget) {
    const id = profile.deviceId,
      slot = this.find(id),
      facts = slot?.gateway.facts();
    const agent = facts?.agents.find((a) => a.agentId === profile.agentId);
    if (
      !this.approvals ||
      !isWriteMode(profile.permissionMode) ||
      !slot?.peer.wss ||
      slot.peer.userId !== s.userId ||
      slot.peer.scope.orgId !== s.orgId ||
      slot.peer.deviceId !== id ||
      slot.peer.installationId !== id ||
      !facts ||
      !agent?.admission ||
      !agent.isolation ||
      !supportsTarget(facts, profile) ||
      !this.admitted(id, facts, agent.admission.rootRef, profile.agentId)
    )
      return;
    const pins = this.hosts.filter(
      (h) =>
        this.matches(h, id, facts, agent) &&
        h.write?.botId === s.botId &&
        h.write.orgId === s.orgId &&
        h.write.spaceId === s.spaceId &&
        h.write.userId === s.userId,
    );
    const pin = pins[0];
    if (pins.length !== 1 || !pin?.write) return;
    const { workId, budget, expiresAt } = pin.write;
    const admissionDigest = runtimeDigest(agent.admission);
    const bindingProof = runtimeDigest({ pin, profile, admissionDigest });
    return {
      peer: slot.peer,
      agent,
      version: facts.runtimeVersion,
      rootRef: pin.rootRef,
      workId,
      expiresAt: new Date(
        Math.min(Date.parse(expiresAt), Date.parse(agent.isolation.expiresAt)),
      ).toISOString(),
      factsDigest: runtimeDigest(facts),
      write: {
        mode: profile.permissionMode,
        budget,
        admissionDigest,
        bindingProof,
        isolation: agent.isolation,
      },
    };
  }
  private canRun(f: Attempt["dispatch"]) {
    if (!f.profile || !f.grant || f.profile.deviceId !== f.deviceId) return false;
    const facts = this.find(f.deviceId)?.gateway.facts();
    const q = f.grant;
    if (q.mode !== f.profile.permissionMode) return false;
    if ("isolation" in q) {
      const live = this.writeRoute(q, f.profile);
      return (
        !!live &&
        live.write.bindingProof === q.bindingProof &&
        live.workId === q.workId &&
        live.rootRef === q.rootRef &&
        runtimeDigest(live.write.isolation) === runtimeDigest(q.isolation) &&
        live.write.admissionDigest === q.admissionDigest &&
        runtimeDigest(live.write.budget) === runtimeDigest(q.budget) &&
        Date.parse(q.expiresAt) > Date.now() &&
        Date.parse(q.expiresAt) <= Date.parse(live.expiresAt)
      );
    }
    if (q.mode === "full_access") {
      const pin = this.fullAccess(f.profile.deviceId, f.profile.agentId, q);
      return (
        !!pin &&
        !!facts &&
        supportsTarget(facts, f.profile) &&
        pin.rootRef === q.rootRef &&
        pin.version === q.runtimeVersion &&
        pin.admissionDigest === q.admissionDigest &&
        pin.fullAccessRef === q.fullAccessRef &&
        (!pin.workId || pin.workId === q.workId) &&
        Date.parse(q.expiresAt) > Date.now() &&
        Date.parse(q.expiresAt) <= Date.parse(pin.expiresAt)
      );
    }
    return (
      !!facts &&
      facts.runtimeVersion === f.grant.runtimeVersion &&
      supportsTarget(facts, f.profile) &&
      this.admitted(f.deviceId, facts, f.grant.rootRef, f.profile.agentId)
    );
  }
  fullAccess(
    id: string,
    agentId: AgentProbe["agentId"],
    actor?: Pick<Scope, "orgId" | "userId" | "spaceId" | "botId">,
  ) {
    const slot = this.find(id);
    const peer = slot?.peer,
      facts = slot?.gateway.facts();
    const agent = facts?.agents.find((a) => a.agentId === agentId);
    const p = agent?.fullAccessAdmission;
    if (
      !peer?.wss ||
      !peer.policy ||
      this.signal?.aborted ||
      !slot?.gateway.online() ||
      !facts ||
      facts.isolationVerified ||
      !agent ||
      !p ||
      agent.status !== "available" ||
      !agent.models[0] ||
      peer.deviceId !== id ||
      peer.installationId !== id ||
      peer.clientVersion !== facts.runtimeVersion ||
      incompatibleRuntime(1, peer.clientVersion, peer.policy) ||
      !supportsTarget(facts, {
        deviceId: id,
        agentId,
        modelId: agent.models[0].modelId,
        reasoningEffort: agent.models[0].defaultReasoningEffort,
        permissionMode: "full_access",
      })
    )
      return;
    const h = this.fullAccessHosts.find(
      (h) =>
        h.orgId === peer.scope.orgId &&
        h.homeSpaceId === peer.scope.spaceId &&
        h.userId === peer.userId &&
        h.deviceId === id &&
        h.agentId === agentId &&
        h.protocolVersion === agent.protocolVersion &&
        h.version === facts.runtimeVersion &&
        (!h.binaryVersion || h.binaryVersion === agent.binaryVersion) &&
        h.installationKind === p.installationKind &&
        h.rootRef === p.rootRef &&
        h.binaryDigest === p.binaryDigest &&
        h.hostDigest === p.hostDigest &&
        h.bundleDigest === p.bundleDigest &&
        h.companionDigest === p.companionDigest &&
        Date.parse(h.expiresAt) > Date.now() &&
        (!actor ||
          (actor.orgId === h.orgId &&
            actor.userId === h.userId &&
            (!h.botId || actor.botId === h.botId) &&
            (!h.spaceId || actor.spaceId === h.spaceId))),
    );
    if (!h) return;
    const admissionDigest = runtimeDigest(p);
    return {
      peer,
      agent,
      rootRef: h.rootRef,
      version: h.version,
      workId: h.workId,
      expiresAt: h.expiresAt,
      admissionDigest,
      factsDigest: runtimeDigest(facts),
      fullAccessRef: runtimeDigest({
        domain: "torchling/binding/v1",
        rule: h,
        botId: actor?.botId,
        spaceId: actor?.spaceId,
        admissionDigest,
        binaryVersion: agent.binaryVersion,
      }),
    };
  }
  private matches(h: Admission, id: string, f: RuntimeFacts, agent: AgentProbe) {
    const p = agent.admission;
    return (
      !!p &&
      (h.write
        ? !!this.approvals &&
          !!agent.isolation &&
          h.write.mode === agent.isolation.mode &&
          h.write.binaryVersion === agent.binaryVersion &&
          Date.parse(h.write.expiresAt) > Date.now() &&
          h.write.evidenceDigest === runtimeDigest(agent.isolation) &&
          agent.isolation.deviceId === id &&
          agent.isolation.runtimeVersion === f.runtimeVersion &&
          Date.parse(agent.isolation.expiresAt) > Date.now()
        : !agent.isolation && agent.supportedPermissionModes[0] === "read_only") &&
      supportsProtocol(agent.agentId, agent.protocolVersion) &&
      (h.agentId ?? "codex") === agent.agentId &&
      (h.protocolVersion ?? "app-server/stdio") === agent.protocolVersion &&
      h.deviceId === id &&
      h.version === f.runtimeVersion &&
      h.rootRef === p.rootRef &&
      h.bundleDigest === p.bundleDigest &&
      h.binaryDigest === p.binaryDigest &&
      h.hostDigest === p.hostDigest
    );
  }
  admitted(id: string, facts?: RuntimeFacts, root?: string, agentId?: HarnessTarget["agentId"]) {
    const slot = this.find(id);
    if (
      !slot?.gateway.online() ||
      !slot.peer.policy ||
      incompatibleRuntime(1, slot.peer.clientVersion, slot.peer.policy) ||
      this.signal?.aborted
    )
      return false;
    const f = facts ?? slot.gateway.facts();
    if (f && !f.isolationVerified && !root)
      return f.agents.some(
        (a) => (!agentId || agentId === a.agentId) && !!this.fullAccess(id, a.agentId),
      );
    return (
      !!f?.isolationVerified &&
      f.os.arch === "x64" &&
      f.os.platform === "win32" &&
      f.runtimeVersion === slot.peer.clientVersion &&
      f.agents.some(
        (a) =>
          (!agentId || a.agentId === agentId) &&
          a.status === "available" &&
          a.models.length > 0 &&
          a.supportedPermissionModes.length === 1 &&
          (a.supportedPermissionModes[0] === "read_only" ||
            (isWriteMode(a.supportedPermissionModes[0]) && !!slot.peer.wss)) &&
          (!root || a.admission?.rootRef === root) &&
          this.hosts.some((h) => this.matches(h, id, f, a)),
      )
    );
  }
  chatRoute(deviceId: string, botId: string, agentId: HarnessTarget["agentId"]) {
    const slot = this.find(deviceId);
    const facts = slot?.gateway.facts();
    const agent = facts?.agents.find(
      (a) => a.agentId === agentId && a.admission && a.status === "available",
    );
    if (
      !slot ||
      !facts ||
      !agent?.admission ||
      !this.admitted(deviceId, facts, agent.admission.rootRef, agentId)
    )
      return;
    const pins = agent.admission;
    const chat = this.hosts.find(
      (h) => this.matches(h, deviceId, facts, agent) && h.chat?.botId === botId,
    )?.chat;
    return {
      peer: slot.peer,
      agent,
      rootRef: pins.rootRef,
      version: facts.runtimeVersion,
      workId: chat?.workId,
    };
  }
  private dispatchable(frame: ReadonlyRegistration["dispatch"]) {
    const { profile, grant, harnessEnvelopeV1: signed } = frame;
    if (!profile || !grant || grant.mode === "full_access") return false;
    if (!supportsHarnessEnvelope(grant.runtimeVersion))
      return grant.runtimeVersion === "3.0.7" && !signed && this.legacyReadOnly;
    const slot = this.find(frame.deviceId);
    const agent = slot?.gateway.facts()?.agents.find((a) => a.agentId === profile.agentId);
    return (
      !!slot?.peer.wss &&
      !!signed &&
      !!agent?.admission &&
      frame.connectionId === slot.peer.connectionId &&
      signed.connectionId === frame.connectionId &&
      agent.protocolVersion === signed.protocolVersion &&
      protectedChannel(agent.agentId, agent.protocolVersion, grant.mode) &&
      runtimeDigest(agent.admission) === signed.admissionDigest
    );
  }
  private context(tx: StageATx) {
    const owner = this.transactions.get(tx);
    if (!owner || !this.signal || this.signal.aborted) throw Error("foreign transaction");
    return owner;
  }
  owner(tx: StageATx) {
    return this.context(tx).db;
  }
  async register(input: ReadonlyRegistration, beforeCommit?: (db: PoolClient) => Promise<void>) {
    const { scope, dispatch: f } = input,
      signal = this.signal,
      ports = this.ports;
    if (
      !ports ||
      !signal ||
      !this.canRun(f) ||
      !this.dispatchable(f) ||
      scope.threadId !== f.spec.id
    )
      throw Error("execution unavailable");
    await transact(this.db, scope, async (db) => {
      const tx = Object.freeze({}) as StageATx;
      this.transactions.set(tx, { ...input, db });
      try {
        await registerOperation(db, input);
        if ((await ports.checkLease(scope, f.lease, tx, signal)) !== true)
          throw Error("lease denied");
        const reserved = await ports.dispatch(f, tx, signal);
        if (!("digest" in reserved) || reserved.digest !== f.digest) throw Error("not reserved");
        await beforeCommit?.(db);
        signal.throwIfAborted();
      } finally {
        this.transactions.delete(tx);
      }
    });
  }
  async execute(input: ReadonlyRegistration) {
    await this.register(input);
    return this.delivery.committed(input);
  }
  async revoke(scope: Scope, run: string) {
    await transact(this.db, scope, async (db) => {
      const m = await readOperation(db, scope, run);
      await advanceOperation(db, run, m.phase, "cancelled", "stopping");
    });
    const committed = performance.now();
    this.approvals?.clear(run);
    this.delivery.revoke(run);
    return committed;
  }
  async actor(tx: StageATx, scope: Scope, lease: Lease, signal: AbortSignal) {
    signal.throwIfAborted();
    const c = this.context(tx);
    if (runtimeDigest(scope) !== runtimeDigest(c.scope)) throw Error("foreign actor");
    const m = await readOperation(c.db, c.scope, c.dispatch.runId);
    return currentLeaseFor(m.lease, new Date().toISOString()).parse(lease);
  }
  async allowed(tx: StageATx, peer: Peer, frame: RunFrame, signal: AbortSignal) {
    signal.throwIfAborted();
    const { scope, dispatch: f } = this.context(tx);
    return (
      this.find(peer.deviceId)?.peer === peer &&
      peer.deviceId === f.deviceId &&
      frame.deviceId === peer.deviceId &&
      frame.connectionId === peer.connectionId &&
      frame.runId === f.runId &&
      scope.userId === peer.userId &&
      scope.orgId === peer.scope.orgId &&
      ("commandId" in frame ? frame.commandId === f.commandId : true) &&
      this.canRun(f)
    );
  }
  async verify(db: PoolClient, peer: Peer, frame: RunFrame) {
    const m = await readOperation(db, peer.scope, frame.runId);
    const { grant: q, lease } = m;
    if (
      this.find(peer.deviceId)?.peer.connectionId !== peer.connectionId ||
      frame.connectionId !== peer.connectionId ||
      lease.accountRef !== peer.userId ||
      lease.deviceId !== peer.deviceId ||
      frame.deviceId !== peer.deviceId ||
      (frame.kind === "approval" &&
        (!("isolation" in q) ||
          frame.commandId !== m.commandId ||
          !frame.write ||
          m.state !== "running" ||
          m.phase !== "accepted"))
    )
      throw Error("invalid peer");
    const start =
      frame.kind === "dispatch" ||
      frame.kind === "renew" ||
      frame.kind === "cancel_subagent" ||
      frame.kind === "approval" ||
      (frame.kind === "accepted" && q.mode !== "read_only");
    if (
      start &&
      !(await this.replies.active(
        frame.runId,
        q.mode !== "read_only",
        q.mode !== "read_only" ? m.digest : undefined,
      ))
    )
      throw Error("thread no longer active");
    if (start) {
      // Membership is visible to the application role. This independent read
      // cannot commit or roll back the binding transaction.
      const member = await transact(this.app, peer.scope, (db) =>
        db.query(
          `SELECT 1 FROM public.member m JOIN public.spaces s ON s."organizationId"=m."organizationId"
          JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=m."organizationId" AND sm."userId"=m."userId"
          JOIN public."user" u ON u.id=m."userId"
          WHERE m."organizationId"=$1 AND s.id=$2 AND u.id=$3 AND u."deactivatedAt" IS NULL
          AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND m.role IN ('owner','admin','member')`,
          [peer.scope.orgId, peer.scope.spaceId, peer.userId],
        ),
      );
      if (!member.rowCount) throw Error("inactive member");
      const live = await this.policy(
        peer.scope,
        q.mode !== "read_only",
        frame.kind === "approval" ? frame : undefined,
      );
      assertPolicyHead(m.policy, live);
      if (live.policyEpoch !== (await readPolicyEpoch(db, peer.scope))) throw Error("stale policy");
      if ("isolation" in q) {
        await lockWriteGrant(db, peer.scope, frame.runId, m.commandId, lease.fence, q);
        if (frame.kind === "renew") {
          assertPolicyHead(frame.policy, live);
          if (frame.policy?.permitUntil !== frame.permitUntil) throw Error("permit mismatch");
        }
        if (frame.kind === "approval") {
          currentLeaseFor(lease, new Date().toISOString()).parse(frame.lease);
          if (!this.approvals || frame.effect.approvalId !== frame.approvalId)
            throw Error("missing approval");
          if (frame.decision !== "pending") this.approvals.signer.verify(frame);
        }
      }
    }
    if (
      (start || frame.kind === "accepted") &&
      (!this.canRun({
        deviceId: peer.deviceId,
        runId: frame.runId,
        commandId: m.commandId,
        grant: q,
        profile: m.profile,
      }) ||
        q.runtimeVersion !== peer.clientVersion ||
        Date.parse(q.expiresAt) <= Date.now())
    )
      throw Error("host denied");
    if (
      frame.kind === "dispatch" &&
      (!this.dispatchable(frame) ||
        !matchesDispatch(frame, m.digest) ||
        ![null, "reserved"].includes(m.phase))
    )
      throw Error("wrong dispatch");
    if (
      frame.kind === "accepted" &&
      (frame.digest !== m.digest || !["sent", "accepted"].includes(m.phase ?? ""))
    )
      throw Error("receipt mismatch");
    if (
      frame.kind === "renew" &&
      (m.state !== "running" ||
        !["sent", "accepted"].includes(m.phase ?? "") ||
        !frame.permitUntil ||
        Date.parse(frame.permitUntil) <= Date.now() ||
        Date.parse(frame.permitUntil) > Date.now() + 4000 ||
        Date.parse(frame.permitUntil) > Date.parse(lease.expiresAt))
    )
      throw Error("permit unavailable");
    if (
      frame.kind === "event" &&
      (!["sent", "accepted", "cancelled"].includes(m.phase ?? "") ||
        frame.payload.id !== "job" ||
        frame.payload.rev !== "1" ||
        !(
          (frame.seq === "1" && frame.code === "started") ||
          (frame.seq === "2" && ["completed", "stopped", "failed"].includes(frame.code))
        ))
    )
      throw Error("unexpected receipt");
    if (frame.kind === "event") {
      const receipt = frame.receipt;
      if (receipt && (!("isolation" in q) || frame.code !== "completed"))
        throw Error("unexpected worktree");
      if ("isolation" in q && frame.code === "completed") {
        if (
          !receipt ||
          receipt.baseCommit !== q.isolation.baseCommit ||
          receipt.worktreeRef !== q.isolation.worktreeRef ||
          receipt.verification !== "passed" ||
          receipt.changedFiles.length > q.budget.maxCount ||
          frame.payload.digest !==
            runtimeDigest({
              runId: frame.runId,
              digest: m.digest,
              status: frame.code,
              active: 0,
              workspaceReleased: true,
              receiptDigest: runtimeDigest(receipt),
            })
        )
          throw Error("unverified worktree");
      }
    }
    const full =
      start && q.mode === "full_access"
        ? this.fullAccess(peer.deviceId, m.profile.agentId, q)
        : undefined;
    if (start && q.mode === "full_access" && (!full || full.fullAccessRef !== q.fullAccessRef))
      throw Error("full access denied");
    return {
      ...m,
      fullAccessRef: full?.fullAccessRef,
      factsDigest:
        full?.factsDigest ??
        ("isolation" in q ? this.writeRoute(q, m.profile)?.factsDigest : undefined),
      lateReceipt: frame.kind === "event",
      directory: {
        workId: m.workId,
        workspaceRef: q.rootRef,
        scopeDigest: lease.scopeDigest,
        fence: lease.fence,
        expiresAt: q.expiresAt,
        writable: !!full || (start && "isolation" in q),
        revoked: false,
        canonical: true,
      },
    };
  }
  async reserve(
    tx: StageATx,
    frame: Extract<LocalRuntimeProtocol, { kind: "dispatch" | "cancel" }>,
    signal: AbortSignal,
    db?: PoolClient,
  ) {
    signal.throwIfAborted();
    const c = this.context(tx);
    if (db !== c.db || frame.runId !== c.dispatch.runId) throw Error("unowned reservation");
    const m = await readOperation(db, c.scope, frame.runId);
    if (frame.kind === "cancel")
      await advanceOperation(db, frame.runId, m.phase, "cancelled", "stopping");
    else if (m.phase !== "reserved")
      await advanceOperation(db, frame.runId, null, "reserved", "queued");
    return { id: m.operationId, rev: "1", digest: m.digest };
  }
  async receipt(
    client: Parameters<Operations["receipt"]>[0],
    frame: Parameters<Operations["receipt"]>[1],
  ) {
    try {
      await this.handleReceipt(client, frame);
    } catch (error) {
      if (frame.kind === "approval") this.delivery.revoke(frame.runId);
      throw error;
    }
  }
  private async handleReceipt(
    client: Parameters<Operations["receipt"]>[0],
    frame: Parameters<Operations["receipt"]>[1],
  ) {
    if (!("scope" in client) || (frame.kind === "approval" && frame.decision !== "pending"))
      throw Error("unexpected response");
    const peer = client as Peer;
    let card: WriteApproval | undefined;
    if (frame.kind === "approval") {
      const grant = await transact(
        this.db,
        peer.scope,
        async (db) => (await readOperation(db, peer.scope, frame.runId)).grant,
      );
      if (!("isolation" in grant) || !this.approvals || !this.signal)
        throw Error("unexpected approval");
      card = await this.approvals.review(frame, grant, this.signal);
    }
    await transact(this.db, peer.scope, async (db) => {
      await requireBindingRole(db);
      const m = await this.verify(db, peer, frame);
      const tx = Object.freeze({}) as StageATx;
      const { ports, signal } = this;
      if (!ports || !signal) throw Error("missing ports");
      this.transactions.set(tx, {
        db,
        scope: peer.scope,
        card,
        dispatch: { ...frame, grant: m.grant, profile: m.profile },
      });
      try {
        const result = await ports.receiveFrame(frame, tx, signal);
        if (!("digest" in result) || result.digest !== m.digest)
          throw Error("receipt not authorized");
      } finally {
        this.transactions.delete(tx);
      }
    });
    if (
      card &&
      frame.kind === "approval" &&
      this.delivery.isActive(frame.runId) &&
      this.find(frame.deviceId)?.peer.connectionId === frame.connectionId
    )
      this.approvals?.add({ scope: peer.scope, card, frame });
  }
  async decide(scope: Scope, id: string, digest: string, answer: "allow" | "deny") {
    if (!this.approvals) throw Error("no reviewer");
    await this.approvals.decide(
      scope,
      id,
      digest,
      answer,
      async (db, p, f) => {
        await requireBindingRole(db);
        const peer = this.find(f.deviceId)?.peer;
        if (
          !peer ||
          !this.delivery.isActive(f.runId) ||
          peer.userId !== scope.userId ||
          peer.scope.orgId !== scope.orgId
        )
          throw Error("unavailable");
        await this.verify(db, { ...peer, scope: p.scope }, f);
      },
      async (f) => {
        const slot = this.find(f.deviceId);
        if (!slot || slot.peer.connectionId !== f.connectionId) throw Error("stale connection");
        await slot.gateway.deliver(f, () => this.delivery.isActive(f.runId));
      },
      (run) => this.delivery.revoke(run),
    );
  }
  async receive(f: LocalRuntimeProtocol, tx: StageATx, signal: AbortSignal): Promise<Ref> {
    signal.throwIfAborted();
    const c = this.context(tx),
      peer = this.find(f.deviceId)?.peer;
    if (
      !peer ||
      (f.kind !== "accepted" && f.kind !== "approval") ||
      !(await this.allowed(tx, peer, f, signal))
    )
      throw Error("unexpected input");
    const m = await this.verify(c.db, { ...peer, scope: c.scope }, f);
    if (f.kind === "approval") {
      if (!c.card || f.decision !== "pending" || !("isolation" in m.grant))
        throw Error("missing review");
      await savePending(c.db, c.scope, f, c.card, m.grant);
    } else if (m.phase !== "accepted")
      await advanceOperation(c.db, f.runId, "sent", "accepted", "running");
    return { id: m.operationId, rev: "1", digest: m.digest };
  }
  async released(peer: Peer, frame: { runId: string }, cursor: string) {
    if (cursor !== "2") return;
    const s = peer.scope;
    const result = await transact(this.app, s, async (db) => {
      const m = await readOperation(db, s, frame.runId);
      const {
        rows: [r],
      } = await db.query(
        "SELECT kind,payload_digest,evidence_ref FROM torchling_governance.a_local_event WHERE run_id=$1 AND seq=2 AND operation_id=$2",
        [frame.runId, m.operationId],
      );
      if (!r || !["completed", "stopped", "failed"].includes(r.kind))
        throw Error("no terminal proof");
      const receipt =
        "isolation" in m.grant && r.kind === "completed"
          ? WorktreeReceiptSchema.parse(JSON.parse(r.evidence_ref)[2])
          : undefined;
      return {
        digest: m.digest,
        status: r.kind,
        proof: r.payload_digest,
        receipt,
        command: m.commandId,
        fence: m.lease.fence,
      };
    });
    this.delivery.finish(frame.runId);
    const released = await transact(this.db, s, async (db) => {
      if (result.receipt)
        await saveWorktreeReceipt(db, s, frame.runId, result.command, result.fence, result.receipt);
      return releaseAfterReceipt(
        db,
        frame.runId,
        result.digest,
        result.status,
        result.proof,
        result.receipt ? runtimeDigest(result.receipt) : undefined,
      );
    });
    if (released) this.replies.finish(frame.runId, result.status === "completed");
  }
}
