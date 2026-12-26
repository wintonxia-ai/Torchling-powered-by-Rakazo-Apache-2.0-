import { ClientError } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import type { Notification, Pool, PoolClient } from "pg";
import { z } from "zod";

const id = z.string().min(1).max(256);
const event = z
  .object({
    orgId: id,
    spaceId: id.optional(),
    meetingId: id.optional(),
    seatId: id.optional(),
    botId: id.nullish(),
    userId: id.optional(),
    reason: z.enum(["mailbox", "skill", "archive", "membership", "evicted", "revoked"]).optional(),
  })
  .refine((e) => !!(e.botId || e.userId || e.seatId));
export type Revocation = z.infer<typeof event>;
type Target = {
  orgId: string;
  spaceId: string;
  meetingId: string;
  seatId: string;
  botId: string;
  userId: string;
  recheck: () => Promise<void>;
  revoke: (reason: string) => Promise<void>;
};

export async function notifyLiveMeetingRevocation(
  tx: Pick<PoolClient, "query">,
  change: Revocation,
) {
  await tx.query("SELECT pg_notify('a_live_meeting_revoke',$1)", [
    JSON.stringify(event.parse(change)),
  ]);
}

export class RevocationListener {
  private client?: PoolClient;
  private reconnect?: NodeJS.Timeout;
  private stopped = false;
  private readonly inflight = new Map<string, Promise<void>>();
  constructor(
    private readonly pool: Pool,
    private readonly targets: () => Iterable<Target>,
  ) {}
  async apply(change?: Revocation) {
    const work: Promise<void>[] = [];
    for (const target of this.targets()) {
      if (
        change &&
        (change.orgId !== target.orgId ||
          (change.spaceId && change.spaceId !== target.spaceId) ||
          (change.meetingId && change.meetingId !== target.meetingId) ||
          (change.botId && change.botId !== target.botId) ||
          (change.userId && change.userId !== target.userId) ||
          (change.seatId && change.seatId !== target.seatId))
      )
        continue;
      const existing = this.inflight.get(target.seatId);
      if (existing) {
        work.push(existing);
        continue;
      }
      const task = (async () => {
        if (change?.reason === "evicted") return target.revoke("EVICTED");
        try {
          await target.recheck();
        } catch (error) {
          await target.revoke(error instanceof ClientError ? error.code : "SPACE_ACCESS_REVOKED");
          if (!(error instanceof ClientError)) throw error;
        }
      })().finally(() => this.inflight.delete(target.seatId));
      this.inflight.set(target.seatId, task);
      work.push(task);
    }
    await Promise.all(work);
  }
  private onNotification = (n: Notification) => {
    if (n.channel !== "a_live_meeting_revoke" || !n.payload) return;
    let value: unknown;
    try {
      value = JSON.parse(n.payload);
    } catch {
      return;
    }
    const parsed = event.safeParse(value);
    if (parsed.success) void bestEffort("recheck live meeting seats", this.apply(parsed.data));
  };
  private disconnect = () => {
    const client = this.client;
    this.client = undefined;
    if (client) {
      client.off("notification", this.onNotification);
      client.off("error", this.disconnect);
      client.off("end", this.disconnect);
      client.release(true);
    }
    if (!this.stopped && !this.reconnect) {
      this.reconnect = setTimeout(() => {
        this.reconnect = undefined;
        void bestEffort("resume live meeting listener", this.start());
      }, 500);
      this.reconnect.unref();
    }
  };
  async start() {
    if (this.client || this.stopped) return;
    try {
      const client = await this.pool.connect();
      if (this.stopped || this.client) {
        client.release();
        return;
      }
      this.client = client;
      client.on("notification", this.onNotification);
      client.on("error", this.disconnect);
      client.on("end", this.disconnect);
      await client.query("LISTEN a_live_meeting_revoke");
      // Catch changes committed between losing the old connection and LISTEN.
      await this.apply();
    } catch (error) {
      this.disconnect();
      throw error;
    }
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.reconnect);
    this.disconnect();
  }
}
