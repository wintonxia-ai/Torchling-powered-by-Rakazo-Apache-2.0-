import type {
  Lease,
  LocalRuntimeProtocol,
  ReadonlyRegistration,
  Ref,
  RuntimeFacts,
  Scope,
  StageAPorts,
  StageATx,
} from "@rakazo/contracts/stage-a";
import {
  currentLeaseFor,
  IdSchema,
  incompatibleRuntime,
  RuntimeAdmissionSchema,
  RuntimeClientVersionSchema,
} from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import {
  advanceOperation,
  matchesDispatch,
  readOperation,
  registerOperation,
  releaseAfterReceipt,
  requireBindingRole,
  runtimeDigest,
} from "@rakazo/db/stage-a/runtime";
import { z } from "zod";
import { transact } from "../stage-a-composition/status.js";
import type { Operations, Peer, RunFrame } from "./authority.js";
import type { Delivery, Lookup } from "./delivery.js";
import { RuntimeReplies } from "./replies.js";

const pin = RuntimeAdmissionSchema.extend({
  deviceId: IdSchema,
  version: RuntimeClientVersionSchema,
  chat: z.strictObject({ botId: IdSchema, workId: z.uuid() }).optional(),
});
export type Admission = z.infer<typeof pin>;
export function executionConfig(source: NodeJS.ProcessEnv) {
  if (source.STAGE_A_READONLY_DISPATCH !== "1") return;
  const hosts = z
    .array(pin)
    .min(1)
    .parse(JSON.parse(source.STAGE_A_READONLY_HOSTS ?? "[]"));
  return { enabled: true as const, hosts };
}
type Attempt = {
  scope: Scope;
  dispatch: Pick<ReadonlyRegistration["dispatch"], "runId" | "commandId" | "deviceId" | "grant">;
  db: PoolClient;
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
  ) {
    this.replies = new RuntimeReplies(find);
    delivery.onRevoke = (id) => this.replies.finish(id, false);
  }
  install(ports: StageAPorts, signal: AbortSignal) {
    if (this.ports) throw Error("duplicate install");
    signal.throwIfAborted();
    this.ports = ports;
    this.signal = signal;
  }
  admitted(id: string, facts?: RuntimeFacts, root?: string) {
    const slot = this.find(id);
    if (
      !slot?.gateway.online() ||
      !slot.peer.policy ||
      incompatibleRuntime(1, slot.peer.clientVersion, slot.peer.policy) ||
      this.signal?.aborted
    )
      return false;
    const f = facts ?? slot.gateway.facts();
    const agent = f?.agents.find((a) => a.agentId === "codex");
    const p = agent?.admission;
    return (
      !!p &&
      !!f?.isolationVerified &&
      f.os.arch === "x64" &&
      f.os.platform === "win32" &&
      agent?.status === "available" &&
      agent.supportedPermissionModes.length === 1 &&
      agent.supportedPermissionModes[0] === "read_only" &&
      f.runtimeVersion === slot.peer.clientVersion &&
      (!root || p.rootRef === root) &&
      this.hosts.some(
        (h) =>
          h.deviceId === id &&
          h.version === f.runtimeVersion &&
          h.rootRef === p.rootRef &&
          h.binaryDigest === p.binaryDigest &&
          h.hostDigest === p.hostDigest,
      )
    );
  }
  chatRoute(deviceId: string, botId: string) {
    const slot = this.find(deviceId);
    const facts = slot?.gateway.facts();
    const agent = facts?.agents.find((a) => a.admission && a.status === "available");
    if (
      !slot ||
      !facts ||
      !agent?.admission ||
      !this.admitted(deviceId, facts, agent.admission.rootRef)
    )
      return;
    const pins = agent.admission;
    const chat = this.hosts.find(
      (h) =>
        h.deviceId === deviceId &&
        h.version === facts.runtimeVersion &&
        h.rootRef === pins.rootRef &&
        h.hostDigest === pins.hostDigest &&
        h.binaryDigest === pins.binaryDigest &&
        h.chat?.botId === botId,
    )?.chat;
    return {
      peer: slot.peer,
      agent,
      rootRef: pins.rootRef,
      version: facts.runtimeVersion,
      workId: chat?.workId,
    };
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
    if (!ports || !signal || !this.admitted(f.deviceId, undefined, f.grant?.rootRef))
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
      this.admitted(peer.deviceId, undefined, f.grant?.rootRef)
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
      frame.kind === "approval"
    )
      throw Error("invalid peer");
    const start =
      frame.kind === "dispatch" || frame.kind === "renew" || frame.kind === "cancel_subagent";
    if (start && !(await this.replies.active(frame.runId))) throw Error("thread no longer active");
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
    }
    if (
      start &&
      (!this.admitted(peer.deviceId, undefined, q.rootRef) ||
        q.runtimeVersion !== peer.clientVersion ||
        Date.parse(q.expiresAt) <= Date.now())
    )
      throw Error("host denied");
    if (
      frame.kind === "dispatch" &&
      (!matchesDispatch(frame, m.digest) || ![null, "reserved"].includes(m.phase))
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
        Date.parse(frame.permitUntil) > Date.now() + 4000)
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
    return {
      ...m,
      lateReceipt: frame.kind === "event",
      directory: {
        workId: m.workId,
        workspaceRef: q.rootRef,
        scopeDigest: lease.scopeDigest,
        fence: lease.fence,
        expiresAt: q.expiresAt,
        writable: false,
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
    if (frame.kind !== "accepted" || !("scope" in client)) throw Error("unexpected response");
    const peer = client as Peer;
    await transact(this.db, peer.scope, async (db) => {
      await requireBindingRole(db);
      const m = await this.verify(db, peer, frame);
      const tx = Object.freeze({}) as StageATx;
      const { ports, signal } = this;
      if (!ports || !signal) throw Error("missing ports");
      this.transactions.set(tx, { db, scope: peer.scope, dispatch: { ...frame, grant: m.grant } });
      try {
        const result = await ports.receiveFrame(frame, tx, signal);
        if (!("digest" in result) || result.digest !== m.digest)
          throw Error("receipt not authorized");
      } finally {
        this.transactions.delete(tx);
      }
    });
  }
  async receive(f: LocalRuntimeProtocol, tx: StageATx, signal: AbortSignal): Promise<Ref> {
    signal.throwIfAborted();
    const c = this.context(tx),
      peer = this.find(f.deviceId)?.peer;
    if (!peer || f.kind !== "accepted" || !(await this.allowed(tx, peer, f, signal)))
      throw Error("unexpected input");
    const m = await this.verify(c.db, { ...peer, scope: c.scope }, f);
    if (m.phase !== "accepted")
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
        "SELECT kind,payload_digest FROM torchling_governance.a_local_event WHERE run_id=$1 AND seq=2 AND operation_id=$2",
        [frame.runId, m.operationId],
      );
      if (!r || !["completed", "stopped", "failed"].includes(r.kind))
        throw Error("no terminal proof");
      return { digest: m.digest, status: r.kind, proof: r.payload_digest };
    });
    this.delivery.finish(frame.runId);
    const released = await transact(this.db, s, (db) =>
      releaseAfterReceipt(db, frame.runId, result.digest, result.status, result.proof),
    );
    if (released) this.replies.finish(frame.runId, result.status === "completed");
  }
}
