import type {
  HarnessAdapter,
  InventoryRejection,
  Lease,
  LocalRuntimeProtocol,
  Ref,
  RuntimeFacts,
  RuntimePolicy,
  StageATx,
} from "@rakazo/contracts/stage-a";
import {
  currentLeaseFor,
  DeviceFrameSchema,
  inventoryLifetimeMs,
  LocalRuntimeProtocolSchema,
  protectedChannel,
  supportsHarnessEnvelope,
} from "@rakazo/contracts/stage-a";
import { inventoryFacts, RuntimeFailure } from "@rakazo/db/stage-a/runtime";

import type { Snapshot, Trace } from "./inventory.js";
import { InventoryWindow } from "./inventory.js";
import type { Update } from "./replies.js";

type Frame<K extends LocalRuntimeProtocol["kind"]> = Extract<LocalRuntimeProtocol, { kind: K }>;
type Client = {
  userId: string;
  installationId: string;
  deviceId: string;
  connectionId: string;
  v: 1;
  clientVersion?: string;
  policy?: RuntimePolicy;
  capabilities: readonly string[];
};
type Cursor = Readonly<{ runId: string; ack: string }>;
const maxSequence = 9223372036854775807n;
type Result = { conflict: true } | { conflict: false; throughSeq: string; gap: boolean };
export interface Authority {
  update?(frame: Update): void;
  transmit?(frame: Frame<"dispatch" | "renew" | "approval">, send: () => void): Promise<void>;
  observe?(frame: Frame<"inventory" | "inventory_ack" | "heartbeat">): Promise<boolean>;
  authenticate(client: Client): Promise<boolean>;
  // Return the authorized, committed contiguous cursors, one for each advertised run.
  // Legacy true requests replay only. It can never generate a new ACK.
  reconcile(client: Client, cursors: readonly Cursor[]): Promise<boolean | readonly Cursor[]>;
  current(client: Client, frame: LocalRuntimeProtocol): Promise<Lease>;
  // Resolve evidence and revalidate authority inside the persistence transaction.
  commit(client: Client, event: Frame<"event">): Promise<Result>;
  receipt(client: Client, frame: Frame<"accepted" | "approval">): Promise<void>;
  reserve(tx: StageATx, frame: Frame<"dispatch" | "cancel">, signal: AbortSignal): Promise<Ref>;
}
export const connectPath = "/v1/runtime/connect";
export class Gateway {
  private window: InventoryWindow;
  private trace: Trace;
  private persisting = false;
  private reported?: string;
  private inventory?: RuntimeFacts;
  facts() {
    return this.inventory;
  }
  revoke(runId: string, fence: string) {
    if (!this.online()) return;
    const { deviceId, connectionId } = this.client;
    try {
      this.send({ v: 1, deviceId, connectionId, kind: "revoked", runId, fence });
    } catch {
      this.disconnect();
    }
  }
  private pending = new Map<
    string,
    { resolve: (same: boolean) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private last = -Infinity;
  private opened = false;
  private closed = false;
  private opening = false;
  private client: Client;
  private authority: Authority;
  private send: (f: LocalRuntimeProtocol) => void;
  private clock: () => number;
  private admit?: () => boolean;
  constructor(
    client: Client,
    authority: Authority,
    send: (f: LocalRuntimeProtocol) => void,
    clock = Date.now,
    admit?: () => boolean,
    trace: Trace = () => {},
  ) {
    this.window = new InventoryWindow(client, clock);
    this.trace = trace;
    this.client = client;
    this.authority = authority;
    this.send = send;
    this.clock = clock;
    this.admit = admit;
  }
  expired() {
    return this.opened && this.clock() - this.last >= 45000;
  }
  connected() {
    return this.opened && !this.expired();
  }
  online() {
    return this.connected() && (!this.client.policy || !!this.reported);
  }
  // Protocol v1 also uses this check for discovery-only reconciliation.
  readyForDispatch(execution = false) {
    return this.online() && !!this.reported && (!execution || this.admit?.() === true);
  }
  private acknowledgeInventory() {
    const { deviceId, connectionId, policy } = this.client;
    if (!policy || !this.reported || !this.online() || this.window.waiting) return;
    this.send({
      kind: "ready",
      v: 1,
      deviceId,
      connectionId,
      policy,
      capabilitiesDigest: this.reported,
    });
    this.trace({ event: "ready" });
  }
  requestProbe(probeRequestId: string) {
    if (
      !this.online() ||
      this.window.waiting ||
      this.persisting ||
      this.pending.has(probeRequestId)
    )
      throw new RuntimeFailure("NODE_OFFLINE");
    const { connectionId, deviceId } = this.client;
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(probeRequestId);
          reject(new RuntimeFailure("PROBE_TIMEOUT"));
        },
        this.window.modern ? inventoryLifetimeMs : 15000,
      );
      this.pending.set(probeRequestId, { resolve, reject, timer });
      try {
        this.send(
          LocalRuntimeProtocolSchema.parse(
            this.window.modern
              ? this.window.issue(probeRequestId)
              : {
                  v: 1,
                  kind: "probe_request",
                  connectionId,
                  deviceId,
                  probeRequestId,
                },
          ),
        );
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(probeRequestId);
        reject(e);
      }
    });
  }
  disconnect() {
    for (const task of this.pending.values()) {
      clearTimeout(task.timer);
      task.reject(new RuntimeFailure("NODE_OFFLINE"));
    }
    this.pending.clear();
    this.opened = false;
    this.reported = undefined;
    this.inventory = undefined;
    this.closed = true;
  }
  private check(f: LocalRuntimeProtocol) {
    if (
      f.connectionId !== this.client.connectionId ||
      f.deviceId !== this.client.deviceId ||
      this.client.v !== 1
    )
      throw Error("wrong connection");
  }
  private logObservation(rows: 0 | 1, f?: Snapshot, reason?: InventoryRejection) {
    this.trace({
      event: "inventory",
      rows,
      reason,
      probeMs: f?.probeMs,
      clockSkewMs: this.window.modern
        ? f?.clockSkewMs
        : f
          ? Date.parse(f.probedAt) - this.clock()
          : undefined,
    });
  }
  rejectInventory(reason: InventoryRejection, f?: Snapshot, rows: 0 | 1 = 0): never {
    const { deviceId, connectionId } = this.client;
    this.logObservation(rows, f, reason);
    this.disconnect();
    this.send({ v: 1, kind: "inventory_rejected", deviceId, connectionId, reason });
    throw Error(reason);
  }
  private async persist(f: Snapshot) {
    const c = this.client;
    if (!this.connected() || f.connectionId !== c.connectionId || f.deviceId !== c.deviceId)
      return this.rejectInventory("inventory_challenge_invalid", f);
    if (f.kind === "inventory" && c.clientVersion && f.runtimeVersion !== c.clientVersion)
      return this.rejectInventory("inventory_version_mismatch", f);
    const reason = this.window.consume(f);
    if (reason) return this.rejectInventory(reason, f);
    let facts: RuntimeFacts | undefined;
    if (f.kind === "inventory") {
      try {
        facts = inventoryFacts(f);
      } catch {
        return this.rejectInventory("inventory_digest_invalid", f);
      }
    } else if (!this.reported || f.capabilitiesDigest !== this.reported)
      return this.rejectInventory("inventory_digest_invalid", f);
    let saved: boolean | undefined;
    try {
      saved = await this.authority.observe?.(f);
    } catch {
      return this.rejectInventory("inventory_unavailable", f);
    }
    if (!saved) return this.rejectInventory("inventory_unavailable", f);
    if (!this.connected()) return this.rejectInventory("inventory_unavailable", f, 1);
    this.logObservation(1, f);
    if (facts) this.inventory = facts;
    this.reported = f.capabilitiesDigest;
    this.acknowledgeInventory();
    const task = f.probeRequestId && this.pending.get(f.probeRequestId);
    if (task && f.probeRequestId) {
      clearTimeout(task.timer);
      this.pending.delete(f.probeRequestId);
      task.resolve(f.kind === "inventory_ack");
    }
  }
  async receive(raw: unknown) {
    const parsed = DeviceFrameSchema.safeParse(raw);
    if (!parsed.success) {
      if (
        raw &&
        typeof raw === "object" &&
        "kind" in raw &&
        (raw.kind === "inventory" || raw.kind === "inventory_ack")
      )
        return this.rejectInventory("inventory_invalid");
      throw Error("invalid frame");
    }
    const f = parsed.data;
    if (f.kind === "inventory" || f.kind === "inventory_ack") {
      if (this.persisting) return this.rejectInventory("inventory_out_of_order", f);
      this.persisting = true;
      try {
        await this.persist(f);
      } finally {
        this.persisting = false;
      }
      return;
    }
    this.check(f);
    const c = this.client;
    if (f.kind === "hello" || f.kind === "resume") {
      if (
        this.closed ||
        this.opening ||
        this.opened ||
        !c.userId ||
        !c.capabilities.includes("runtime.v1") ||
        c.installationId !== f.installationId
      )
        throw Error("handshake refused");
      this.opening = true;
      try {
        if (!(await this.authority.authenticate(c)) || this.closed)
          throw Error("handshake refused");
        const settled = await this.authority.reconcile(c, f.cursors);
        if (!settled || this.closed) throw Error("reconciliation refused");
        const response = LocalRuntimeProtocolSchema.parse({
          ...f,
          cursors: settled === true ? f.cursors : settled,
        });
        if (
          (response.kind !== "resume" && response.kind !== "hello") ||
          response.cursors.length !== f.cursors.length
        )
          throw Error("missing cursors");
        const cursors = new Map(response.cursors.map(({ runId, ack }) => [runId, ack]));
        // Validate the entire reconciliation before emitting anything. A cursor
        // alone cannot tell whether the last event never reached the server.
        const frames: LocalRuntimeProtocol[] = [];
        for (const { runId, ack } of f.cursors) {
          const throughSeq = cursors.get(runId);
          if (
            throughSeq === undefined ||
            BigInt(throughSeq) > maxSequence ||
            BigInt(ack) > maxSequence
          )
            throw Error("invalid cursor");
          const header = {
            v: 1 as const,
            deviceId: c.deviceId,
            connectionId: c.connectionId,
            runId,
          };
          if (settled !== true && BigInt(throughSeq) > BigInt(ack))
            frames.push({ ...header, kind: "ack", throughSeq });
          if (BigInt(throughSeq) < maxSequence)
            frames.push({ ...header, kind: "gap", fromSeq: String(BigInt(throughSeq) + 1n) });
        }
        this.last = this.clock();
        this.opened = true;
        for (const frame of frames) {
          if (!this.connected()) throw Error("offline");
          this.send(LocalRuntimeProtocolSchema.parse(frame));
        }
        if (this.window.modern) this.send(this.window.issue());
      } catch (error) {
        this.opened = false;
        throw error;
      } finally {
        this.opening = false;
      }
      return;
    }
    if (!this.connected()) throw Error("offline");
    if (f.kind === "heartbeat") {
      if (this.window.expired()) return this.rejectInventory("inventory_stale");
      if ((await this.authority.observe?.(f)) === false || this.closed)
        throw Error("heartbeat refused");
      this.last = this.clock();
      if (this.reported && this.window.due()) this.send(this.window.issue());
      else this.acknowledgeInventory();
      return;
    }
    if (
      f.kind === "reply_delta" ||
      f.kind === "subagent_spawn" ||
      f.kind === "subagent_step" ||
      f.kind === "subagent_state"
    ) {
      if (!this.readyForDispatch(true) || !this.authority.update)
        throw Error("no active execution");
      this.authority.update(f);
      return;
    }
    if (f.kind === "event") {
      const lease = await this.authority.current(c, f);
      if (
        f.seq === "0" ||
        lease.fence !== f.fence ||
        lease.deviceId !== c.deviceId ||
        lease.installationId !== c.installationId
      )
        throw Error("stale event");
      const result = await this.authority.commit(c, f);
      if (result.conflict) throw Error("receipt frozen");
      const header = {
        v: 1 as const,
        connectionId: c.connectionId,
        deviceId: c.deviceId,
        runId: f.runId,
      };
      this.send(
        LocalRuntimeProtocolSchema.parse({ ...header, kind: "ack", throughSeq: result.throughSeq }),
      );
      if (result.gap)
        this.send(
          LocalRuntimeProtocolSchema.parse({
            ...header,
            kind: "gap",
            fromSeq: String(BigInt(result.throughSeq) + 1n),
          }),
        );
      return;
    }
    if (f.kind === "accepted" || f.kind === "approval") {
      await this.authority.receipt(c, f);
      return;
    }
    throw Error("wrong direction");
  }
  // Renewals for an existing lease keep their normal checks during refresh.
  // No new command may use the previous snapshot while a scan is in flight.
  private blockDispatch(f: LocalRuntimeProtocol) {
    if (f.kind !== "dispatch") return false;
    const signed = f.harnessEnvelopeV1;
    const client = this.client.clientVersion;
    return (
      this.window.waiting ||
      this.persisting ||
      f.grant?.mode === "full_access" ||
      (!!client && f.grant?.runtimeVersion !== client) ||
      supportsHarnessEnvelope(client) !== !!signed ||
      (!!signed &&
        (!f.profile ||
          !protectedChannel(f.profile.agentId, signed.protocolVersion, f.profile.permissionMode) ||
          Date.parse(signed.expiresAt) <= this.clock()))
    );
  }
  async deliver(raw: unknown, active: () => boolean = () => true) {
    const f = LocalRuntimeProtocolSchema.parse(raw);
    this.check(f);
    if (
      !this.online() ||
      this.blockDispatch(f) ||
      !(
        f.kind === "dispatch" ||
        f.kind === "renew" ||
        f.kind === "cancel_subagent" ||
        f.kind === "cancel" ||
        f.kind === "gap" ||
        (f.kind === "approval" && f.decision !== "pending")
      )
    )
      throw Error("not dispatchable");
    if (f.kind === "approval" && (!this.authority.transmit || !f.authorization || !f.write))
      throw Error("unsigned approval");
    if (
      (f.kind === "dispatch" || f.kind === "renew" || f.kind === "approval") &&
      this.authority.transmit
    ) {
      return this.authority.transmit(f, () => {
        if (!active() || !this.readyForDispatch(true) || this.blockDispatch(f))
          throw Error("offline");
        if (
          f.kind === "approval" &&
          (!f.authorization || Date.parse(f.authorization.permitUntil) <= this.clock())
        )
          throw Error("expired approval");
        this.send(f);
      });
    }
    const lease = await this.authority.current(this.client, f);
    if (
      lease.installationId !== this.client.installationId ||
      lease.deviceId !== this.client.deviceId
    )
      throw Error("wrong device");
    if (f.kind === "gap") {
      if (f.fromSeq === "0" || BigInt(f.fromSeq) > maxSequence) throw Error("invalid gap");
    } else if (f.kind === "cancel") {
      if (lease.fence !== f.fence) throw Error("stale stop");
    } else currentLeaseFor(lease, new Date(this.clock()).toISOString()).parse(f.lease);
    if (!active() || !this.online() || this.blockDispatch(f)) throw Error("offline");
    this.send(f);
  }
  ports(): HarnessAdapter {
    // Reserve only. A committed outbox consumer calls deliver with live authority.
    return {
      dispatch: async (f, tx, signal) => {
        this.check(f);
        if (!this.readyForDispatch(true) || this.blockDispatch(f)) throw Error("not reconciled");
        return this.authority.reserve(tx, f, signal);
      },
      cancel: (f, tx, signal) => this.authority.reserve(tx, f, signal),
    };
  }
}
