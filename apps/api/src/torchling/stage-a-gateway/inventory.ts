import { createHash, randomUUID } from "node:crypto";
import type { InventoryRejection, LocalRuntimeProtocol } from "@rakazo/contracts/stage-a";
import { inventoryLifetimeMs, requiresInventoryChallenge } from "@rakazo/contracts/stage-a";

export type Snapshot = Extract<LocalRuntimeProtocol, { kind: "inventory" | "inventory_ack" }>;
type Peer = { deviceId: string; connectionId: string; clientVersion?: string };
type Entry =
  | {
      event: "inventory";
      probeMs?: number;
      clockSkewMs?: number;
      reason?: InventoryRejection;
      rows: 0 | 1;
    }
  | { event: "ready" }
  | { event: "close"; direction: "server" | "peer" | "transport"; code: number; peerCode?: number };
export type Trace = (entry: Entry) => void;
let serial = 0;
export function inventoryLog(deviceId: string): Trace {
  const deviceHash = createHash("sha256").update(deviceId).digest("hex").slice(0, 12);
  const connection = ++serial;
  return (entry) =>
    process.stdout.write(`${JSON.stringify({ deviceHash, connection, ...entry })}\n`);
}

export class InventoryWindow {
  readonly modern: boolean;
  private sequence = 0;
  private last = -Infinity;
  private issued?: { challenge: string; start: number; tick: number; probeRequestId?: string };
  constructor(
    private peer: Peer,
    private now: () => number,
  ) {
    this.modern = !!peer.clientVersion && requiresInventoryChallenge(peer.clientVersion);
  }
  get waiting() {
    return !!this.issued;
  }
  expired() {
    return (
      !!this.issued &&
      (this.now() - this.issued.start > inventoryLifetimeMs ||
        performance.now() - this.issued.tick > inventoryLifetimeMs)
    );
  }
  due() {
    return this.modern && !this.waiting && this.now() - this.last >= 300000;
  }
  issue(probeRequestId?: string): LocalRuntimeProtocol {
    const { connectionId, deviceId } = this.peer;
    const challenge = randomUUID();
    const start = this.now();
    this.issued = { challenge, start, tick: performance.now(), probeRequestId };
    return {
      kind: "inventory_challenge",
      v: 1,
      deviceId,
      connectionId,
      challenge,
      sequence: ++this.sequence,
      serverNow: new Date(start).toISOString(),
      probeRequestId,
    };
  }
  // Consume before asynchronous persistence. Neither the client's duration nor
  // its diagnostic wall-clock offset can extend the server's deadline.
  consume(f: Snapshot): InventoryRejection | undefined {
    const now = this.now();
    const at = Date.parse(f.probedAt);
    if (!Number.isFinite(at)) return "inventory_invalid";
    if (this.modern) {
      const issued = this.issued;
      this.issued = undefined;
      if (!issued || f.challenge !== issued.challenge || f.probeRequestId !== issued.probeRequestId)
        return "inventory_challenge_invalid";
      if (f.sequence !== this.sequence) return "inventory_out_of_order";
      if (
        now - issued.start > inventoryLifetimeMs ||
        performance.now() - issued.tick > inventoryLifetimeMs ||
        now - at > inventoryLifetimeMs ||
        at < issued.start
      )
        return "inventory_stale";
      if (
        f.probeMs === undefined ||
        f.probeMs > inventoryLifetimeMs ||
        at !== issued.start + f.probeMs ||
        f.probeMs > Math.ceil(performance.now() - issued.tick)
      )
        return "inventory_clock_skew";
      this.last = now;
    } else {
      if (
        f.challenge !== undefined ||
        f.sequence !== undefined ||
        f.probeMs !== undefined ||
        f.clockSkewMs !== undefined
      )
        return "inventory_challenge_invalid";
      if (Math.abs(at - now) > inventoryLifetimeMs) return "inventory_clock_skew";
      if (at <= this.last) return "inventory_out_of_order";
      this.last = at;
    }
    return;
  }
}
