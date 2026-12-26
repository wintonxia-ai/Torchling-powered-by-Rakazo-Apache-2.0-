import {
  LIVE_MEETING_EMPTY_ROOM_TIMEOUT_MS,
  LIVE_MEETING_OWNER_DISCONNECT_GRACE_MS,
} from "@rakazo/contracts/live-meetings";
import { bestEffort } from "@rakazo/logging";

type Hooks = { interrupt: () => Promise<void>; leave: () => Promise<void> };
type Entry = { hooks: Hooks; timer?: NodeJS.Timeout; offline: boolean; participantSid?: string };
type Presence = { owners: Map<string, Entry>; end: () => Promise<void>; timer?: NodeJS.Timeout };

export class OwnerPresence {
  private rooms = new Map<string, Presence>();
  constructor(private readonly heartbeatMs = 30000) {}
  join(
    meetingId: string,
    userId: string,
    hooks: Hooks,
    end: () => Promise<void>,
    participantSid?: string,
  ) {
    const r: Presence = this.rooms.get(meetingId) ?? { owners: new Map(), end };
    this.rooms.set(meetingId, r);
    clearTimeout(r.timer);
    const previous = r.owners.get(userId);
    clearTimeout(previous?.timer);
    r.owners.set(userId, {
      hooks,
      offline: false,
      participantSid: participantSid ?? previous?.participantSid,
    });
    this.heartbeat(meetingId, userId);
  }
  heartbeat(meetingId: string, userId: string) {
    const entry = this.rooms.get(meetingId)?.owners.get(userId);
    if (!entry || entry.offline) return false;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => void bestEffort("meeting heartbeat expired", this.disconnect(meetingId, userId)),
      this.heartbeatMs,
    );
    entry.timer.unref();
    return true;
  }
  online(meetingId: string, userId: string) {
    return this.rooms.get(meetingId)?.owners.get(userId)?.offline === false;
  }
  async disconnect(meetingId: string, userId: string, participantSid?: string) {
    const entry = this.rooms.get(meetingId)?.owners.get(userId);
    if (!entry || entry.offline || (participantSid && participantSid !== entry.participantSid))
      return;
    entry.offline = true;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => void bestEffort("expire offline meeting owner", this.leave(meetingId, userId)),
      LIVE_MEETING_OWNER_DISCONNECT_GRACE_MS,
    );
    entry.timer.unref();
    await entry.hooks.interrupt();
  }
  async leave(meetingId: string, userId: string) {
    const room = this.rooms.get(meetingId);
    const entry = room?.owners.get(userId);
    if (!room || !entry) return;
    clearTimeout(entry.timer);
    room.owners.delete(userId);
    if (!room.owners.size) {
      room.timer = setTimeout(() => {
        if (!room.owners.size && this.rooms.get(meetingId) === room)
          void bestEffort("archive empty meeting", room.end());
      }, LIVE_MEETING_EMPTY_ROOM_TIMEOUT_MS);
      room.timer.unref();
    }
    await entry.hooks.leave();
  }
  close(meetingId: string) {
    const room = this.rooms.get(meetingId);
    if (!room) return;
    clearTimeout(room.timer);
    for (const entry of room.owners.values()) clearTimeout(entry.timer);
    this.rooms.delete(meetingId);
  }
}
