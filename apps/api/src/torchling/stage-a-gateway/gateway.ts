import { randomUUID } from "node:crypto";
import type {
  HarnessAdapter,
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
  LocalRuntimeProtocolSchema,
} from "@rakazo/contracts/stage-a";
import { RuntimeFailure } from "@rakazo/db/stage-a/runtime";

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
  transmit?(frame: Frame<"dispatch" | "renew">, send: () => void): Promise<void>;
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
  private lastProbedAt = -Infinity;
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
  ) {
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
    if (!policy || !this.reported || !this.online()) return;
    this.send({
      kind: "ready",
      v: 1,
      deviceId,
      connectionId,
      policy,
      capabilitiesDigest: this.reported,
    });
  }
  requestProbe(probeRequestId: string) {
    if (!this.online() || this.pending.has(probeRequestId))
      throw new RuntimeFailure("NODE_OFFLINE");
    const { connectionId, deviceId } = this.client;
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(probeRequestId);
        reject(new RuntimeFailure("PROBE_TIMEOUT"));
      }, 15000);
      this.pending.set(probeRequestId, { resolve, reject, timer });
      try {
        this.send(
          LocalRuntimeProtocolSchema.parse({
            v: 1,
            kind: "probe_request",
            connectionId,
            deviceId,
            probeRequestId,
          }),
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
  async receive(raw: unknown) {
    const f = DeviceFrameSchema.parse(raw);
    if (
      (f.kind === "inventory" || f.kind === "inventory_ack") &&
      (this.closed ||
        f.connectionId !== this.client.connectionId ||
        f.deviceId !== this.client.deviceId)
    )
      return;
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
      } catch (error) {
        this.opened = false;
        throw error;
      } finally {
        this.opening = false;
      }
      return;
    }
    if (!this.connected()) throw Error("offline");
    if (f.kind === "inventory" || f.kind === "inventory_ack") {
      if (f.kind === "inventory" && c.clientVersion && f.runtimeVersion !== c.clientVersion)
        throw Error("client version mismatch");
      const at = Date.parse(f.probedAt);
      if (at < this.lastProbedAt || at > this.clock() + 60000) return;
      if (!this.authority.observe) throw Error("observation unavailable");
      if (
        (f.kind === "inventory_ack" && f.capabilitiesDigest !== this.reported) ||
        !(await this.authority.observe(f))
      ) {
        if (f.kind === "inventory_ack" && this.connected()) {
          this.reported = undefined;
          this.send({
            v: 1,
            kind: "probe_request",
            deviceId: c.deviceId,
            connectionId: c.connectionId,
            probeRequestId: f.probeRequestId ?? randomUUID(),
          });
          return;
        }
        throw Error("inventory refused");
      }
      if (!this.connected()) return;
      if (f.kind === "inventory")
        this.inventory = {
          agents: f.agents,
          os: f.os,
          runtimeVersion: f.runtimeVersion,
          isolationVerified: f.isolationVerified,
        };
      this.reported = f.capabilitiesDigest;
      this.lastProbedAt = at;
      this.acknowledgeInventory();
      const task = f.probeRequestId && this.pending.get(f.probeRequestId);
      if (task && f.probeRequestId) {
        clearTimeout(task.timer);
        this.pending.delete(f.probeRequestId);
        task.resolve(f.kind === "inventory_ack");
      }
      return;
    }
    if (f.kind === "heartbeat") {
      if ((await this.authority.observe?.(f)) === false || this.closed)
        throw Error("heartbeat refused");
      this.last = this.clock();
      this.acknowledgeInventory();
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
  async deliver(raw: unknown) {
    const f = LocalRuntimeProtocolSchema.parse(raw);
    this.check(f);
    if (
      !this.online() ||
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
    if ((f.kind === "dispatch" || f.kind === "renew") && this.authority.transmit) {
      return this.authority.transmit(f, () => {
        if (!this.readyForDispatch(true)) throw Error("offline");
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
    if (!this.online()) throw Error("offline");
    this.send(f);
  }
  ports(): HarnessAdapter {
    // Reserve only. A committed outbox consumer calls deliver with live authority.
    return {
      dispatch: async (f, tx, signal) => {
        this.check(f);
        if (!this.readyForDispatch(true)) throw Error("not reconciled");
        return this.authority.reserve(tx, f, signal);
      },
      cancel: (f, tx, signal) => this.authority.reserve(tx, f, signal),
    };
  }
}
