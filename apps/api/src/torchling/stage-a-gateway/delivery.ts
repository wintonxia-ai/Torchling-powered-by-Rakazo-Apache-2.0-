import type { LocalRuntimeProtocol, ReadonlyRegistration, Scope } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { matchesDispatch, readOperation } from "@rakazo/db/stage-a/runtime";
import { transact } from "../stage-a-composition/status.js";
import type { Peer } from "./authority.js";
import type { Gateway } from "./gateway.js";

export type Lookup = (device: string) => { peer: Peer; gateway: Gateway } | undefined;
type Dispatch = ReadonlyRegistration["dispatch"];
export function renewal(
  f: Dispatch,
  now: number,
): Extract<LocalRuntimeProtocol, { kind: "renew" }> {
  const { deviceId, connectionId, runId, lease, grant } = f;
  const permitUntil = new Date(Math.min(now + 4000, Date.parse(lease.expiresAt))).toISOString();
  if (!(Date.parse(permitUntil) > now)) throw Error("lease expired");
  return {
    v: 1,
    deviceId,
    connectionId,
    runId,
    lease,
    kind: "renew",
    permitUntil,
    ...(grant && "isolation" in grant ? { policy: { ...grant.policy, permitUntil } } : {}),
  };
}
export class Delivery {
  onRevoke?: (runId: string, scope: Scope) => void;
  onFinish?: (runId: string) => void;
  private active = new Map<
    string,
    {
      frame: Dispatch;
      scope: Scope;
      timer: NodeJS.Timeout;
      watchdog: NodeJS.Timeout;
      until: number;
    }
  >();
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
    const active = () => this.active.get(f.runId)?.frame === f && this.isActive(f.runId);
    const expire = () => {
      if (this.active.get(f.runId)?.frame === f) this.revoke(f.runId);
    };
    const pulse = async () => {
      if (!active()) return;
      const { runId } = f;
      try {
        const permit = renewal(f, Date.now());
        await this.route(f).deliver(permit, active);
        const current = this.active.get(runId);
        if (current?.frame === f) {
          const remaining = Date.parse(permit.permitUntil!) - Date.now();
          if (!(remaining > 0)) throw Error("expired renewal");
          current.until = Date.parse(permit.permitUntil!);
          clearTimeout(current.watchdog);
          current.watchdog = setTimeout(expire, Math.min(remaining, 4000));
          current.timer = setTimeout(pulse, 800);
        }
      } catch {
        expire();
      }
    };
    this.active.set(f.runId, {
      frame: f,
      scope,
      until: Math.min(Date.now() + 4000, Date.parse(f.lease.expiresAt)),
      timer: setTimeout(pulse, 0),
      watchdog: setTimeout(
        expire,
        Math.max(0, Math.min(4000, Date.parse(f.lease.expiresAt) - Date.now())),
      ),
    });
    return true;
  }
  isActive(run: string) {
    const state = this.active.get(run);
    return !!state && !this.signal.aborted && Date.now() < state.until;
  }
  finish(run: string) {
    clearTimeout(this.active.get(run)?.timer);
    clearTimeout(this.active.get(run)?.watchdog);
    this.active.delete(run);
    this.onFinish?.(run);
  }
  revoke(run: string) {
    const current = this.active.get(run);
    if (!current) return;
    this.finish(run);
    this.onRevoke?.(run, current.scope);
    const { deviceId, connectionId, lease } = current.frame;
    const slot = this.find(deviceId);
    if (slot?.peer.connectionId === connectionId) slot.gateway.revoke(run, lease.fence);
  }
  disable(device: string) {
    for (const [id, { frame }] of this.active) if (frame.deviceId === device) this.revoke(id);
  }
}
