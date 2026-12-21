import type { LocalRuntimeProtocol, ReadonlyRegistration } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { matchesDispatch, readOperation } from "@rakazo/db/stage-a/runtime";
import { transact } from "../stage-a-composition/status.js";
import type { Peer } from "./authority.js";
import type { Gateway } from "./gateway.js";

export type Lookup = (device: string) => { peer: Peer; gateway: Gateway } | undefined;
type Dispatch = ReadonlyRegistration["dispatch"];
export class Delivery {
  onRevoke?: (runId: string) => void;
  private active = new Map<string, { frame: Dispatch; timer: NodeJS.Timeout }>();
  constructor(
    private pool: Pool,
    private find: Lookup,
    private signal: AbortSignal,
  ) {
    signal.addEventListener(
      "abort",
      () => {
        for (const id of this.active.keys()) this.revoke(id);
      },
      { once: true },
    );
  }
  private route(f: Dispatch) {
    this.signal.throwIfAborted();
    const slot = this.find(f.deviceId);
    if (!slot?.gateway.readyForDispatch(true) || slot.peer.connectionId !== f.connectionId)
      throw Error("stale route");
    return slot.gateway;
  }
  // Only a committed reservation can be read here. The authority locks it again
  // at send time so a crash before delivery leaves a retryable reservation.
  async committed({ scope, dispatch: f }: ReadonlyRegistration) {
    const gateway = this.route(f);
    const reserved = await transact(this.pool, scope, async (db) => {
      const record = await readOperation(db, scope, f.runId);
      if (
        record.phase !== "reserved" ||
        record.state !== "queued" ||
        !matchesDispatch(f, record.digest)
      )
        return false;
      return true;
    });
    if (!reserved) return false;
    if (this.route(f) !== gateway) throw Error("stale route");
    await gateway.deliver(f);
    const pulse = async () => {
      if (!this.active.has(f.runId)) return;
      const { deviceId, connectionId, runId, lease } = f;
      const frame: LocalRuntimeProtocol = {
        v: 1,
        deviceId,
        connectionId,
        runId,
        lease,
        kind: "renew",
        permitUntil: new Date(
          Math.min(Date.now() + 4000, Date.parse(lease.expiresAt)),
        ).toISOString(),
      };
      try {
        await this.route(f).deliver(frame);
        const current = this.active.get(runId);
        if (current) current.timer = setTimeout(pulse, 800);
      } catch {
        this.revoke(runId);
      }
    };
    this.active.set(f.runId, { frame: f, timer: setTimeout(pulse, 0) });
    return true;
  }
  finish(run: string) {
    clearTimeout(this.active.get(run)?.timer);
    this.active.delete(run);
  }
  revoke(run: string) {
    const current = this.active.get(run);
    if (!current) return;
    this.finish(run);
    this.onRevoke?.(run);
    const { deviceId, connectionId, lease } = current.frame;
    const slot = this.find(deviceId);
    if (slot?.peer.connectionId === connectionId) slot.gateway.revoke(run, lease.fence);
  }
  disable(device: string) {
    for (const [id, { frame }] of this.active) if (frame.deviceId === device) this.revoke(id);
  }
}
