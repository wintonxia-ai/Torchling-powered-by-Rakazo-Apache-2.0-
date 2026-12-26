import { randomUUID } from "node:crypto";
import type {
  LiveMeetingFrame,
  LiveMeetingSeat,
  LiveMeetingSummary,
  SpeakCommand,
} from "@rakazo/contracts/live-meetings";
import { LIVE_MEETING_API_BASE, LiveMeetingFrameSchema } from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import type { Hono } from "hono";
import type { LiveActor, LiveMeetingDeps, MeetingStore, RuntimeBridge } from "../routes.js";
import { mountLiveMeetingInternal, mountLiveMeetings } from "../routes.js";
import type { LiveKitCredentials } from "./livekit-jwt.js";
import { verifyParticipantToken } from "./livekit-jwt.js";
import type { RoomService } from "./livekit-room-client.js";
import { recipients } from "./livekit-room-client.js";

type Peer = ReturnType<typeof verifyParticipantToken> & {
  muted: Set<string>;
  frames: LiveMeetingFrame[];
};
export class LiveKitEmulator implements RoomService {
  private rooms = new Map<
    string,
    { sid: string; peers: Map<string, Peer>; removed: Set<string> }
  >();
  private ended = new Set<string>();
  constructor(private readonly credentials: LiveKitCredentials) {}
  async createRoom(name: string) {
    if (this.ended.has(name)) throw new Error("Room ended");
    if (!this.rooms.has(name))
      this.rooms.set(name, { sid: `RM_${randomUUID()}`, peers: new Map(), removed: new Set() });
    return this.get(name).sid;
  }
  private get(name: string) {
    const r = this.rooms.get(name);
    if (!r) throw new Error("Room unavailable");
    return r;
  }
  join(name: string, token: string) {
    const p = verifyParticipantToken(this.credentials, token);
    const r = this.get(name);
    if (p.roomName !== name || r.removed.has(p.identity) || r.peers.has(p.identity))
      throw new Error("Join denied");
    r.peers.set(p.identity, { ...p, muted: new Set(), frames: [] });
  }
  subscribe(name: string, token: string) {
    const p = verifyParticipantToken(this.credentials, token);
    const peer = this.get(name).peers.get(p.identity);
    if (!p.canSubscribe || p.roomName !== name || !peer || peer.jti !== p.jti)
      throw new Error("Subscription denied");
    return peer.frames.slice();
  }
  async deleteRoom(room: string) {
    this.rooms.delete(room);
    this.ended.add(room);
  }
  async removeParticipant(room: string, identity: string) {
    const r = this.get(room);
    r.peers.delete(identity);
    r.removed.add(identity);
  }
  async mutePublishedTrack(room: string, identity: string, trackSid: string, muted: boolean) {
    const peer = this.get(room).peers.get(identity);
    if (!peer) throw new Error("Unknown participant");
    if (muted) peer.muted.add(trackSid);
    else peer.muted.delete(trackSid);
  }
  async sendData(room: string, frame: LiveMeetingFrame, destinations: string[]) {
    const r = this.get(room);
    for (const target of recipients(frame, destinations)) {
      const peer = r.peers.get(target);
      if (peer && peer.meetingId !== frame.meetingId) throw new Error("Wrong meeting");
      peer?.frames.push(LiveMeetingFrameSchema.parse(frame));
    }
  }
}

// L0 browser harness. The database is a port here so tests can exercise the
// real HTTP, JWT and delivery path without DB credentials or network access.
export function emulatedRoom(app: Hono) {
  const origin = "https://meeting.example.test";
  const credentials = { apiKey: "example-key", apiSecret: randomUUID() };
  const sfu = new LiveKitEmulator(credentials);

  const participants = new Map<string, LiveActor>();
  const keys = new Set<string>();
  const log: string[] = [];
  const meeting: LiveMeetingSummary = {
    meetingId: "m",
    meetingNumber: "123456789",
    title: "Review",
    hostUserId: "host",
    spaceId: "s",
    state: "active",
    startedAt: new Date().toISOString(),
    scheduledAt: null,
    endedAt: null,
    minutesFileId: null,
    calendarEventId: null,
    groupId: null,
    humanCount: 0,
    botCount: 0,
  };
  const seats: LiveMeetingSeat[] = [];
  let sid = "";
  const roomName = "lm-m";
  let epoch = 0;
  let lock: Omit<SpeakCommand, "spoken_summary"> | undefined;
  let preview: Awaited<ReturnType<RuntimeBridge["infer"]>> | undefined;
  const access = (ok: unknown) => {
    if (!ok) throw new ClientError("FORBIDDEN", "权限已撤销");
  };
  const actor = (userId: string) => ({
    userId,
    sessionId: `session-${userId}`,
    orgId: "o",
    spaceId: "s",
  });
  const room = async (a: LiveActor, id: string) => {
    access(a.orgId === "o" && a.spaceId === "s" && id === "m");
    return { meeting, roomSid: sid, roomName, seats, seatId: a.userId };
  };
  const store: MeetingStore = {
    room,
    create: async () => meeting,
    resolveNumber: async () => meeting,
    eligibility: async () => [],
    join: async (a, id, mode, botId, open) => {
      await room(a, id);
      access(meeting.state === "active" && (mode === "join" || participants.has(a.userId)));
      if (botId) await store.recheck(a, id, botId);
      if (!sid) sid = await open(roomName);
      if (!participants.has(a.userId)) {
        participants.set(a.userId, a);
        seats.push({
          kind: "human",
          seatId: a.userId,
          userId: a.userId,
          name: a.userId,
          state: "listening",
        });
        meeting.humanCount++;
      }
      if (botId && !seats.some((s) => s.kind === "bot" && s.botId === botId)) {
        seats.push({
          kind: "bot",
          seatId: botId,
          botId,
          name: botId,
          broughtByUserId: a.userId,
          state: "listening",
        });
        meeting.botCount++;
      }
      return room(a, id);
    },
    recheck: async (a, _id, botId) => access(botId === `b-${a.userId}`),
    begin: async (a, id, input) => {
      const botId = `b-${a.userId}`;
      const key = `${id}:${botId}:${input.idempotencyKey}`;
      if (keys.has(key) || (lock && input.deliveryMode === "voice_and_card"))
        throw new ClientError("CONFLICT", "已处理");
      keys.add(key);
      const turnId = "turnId" in input ? input.turnId : randomUUID();
      const t = {
        meetingId: id,
        roomSid: sid,
        seatId: botId,
        botId,
        turnId,
        speakingFencingEpoch: ++epoch,
      };
      if (input.deliveryMode === "voice_and_card") lock = t;
      return { ...t, roomName, preview };
    },
    ready: async (a, id, _turn, result) => {
      preview = result;
      return room(a, id);
    },
    finish: async (_a, _id, _turn, n) => {
      if (lock?.speakingFencingEpoch === n) lock = undefined;
    },
    control: async (a, _id, cmd) => {
      const interrupt = lock ? { ...lock, reason: cmd.reason } : undefined;
      lock = undefined;
      const bot = seats.find(
        (x) =>
          x.kind === "bot" && (cmd.botId ? x.botId === cmd.botId : x.broughtByUserId === a.userId),
      );
      const evicted =
        bot?.kind === "bot" && cmd.reason !== "stop" && cmd.reason !== "owner_offline"
          ? { seatId: bot.seatId, botId: bot.botId }
          : undefined;
      if (evicted)
        seats.splice(
          seats.findIndex((x) => x.seatId === evicted.seatId),
          1,
        );
      return { roomSid: sid, roomName, humanSeatId: a.userId, interrupt, evicted };
    },
    end: async (a, id) => {
      access(a.userId === "host");
      meeting.state = "ended";
      meeting.endedAt = new Date().toISOString();
      return room(a, id);
    },
    transcripts: async (a, id) => {
      await room(a, id);
      access(participants.has(a.userId));
      return { transcripts: [], hasMore: false };
    },
    history: async () => ({ meetings: [], nextCursor: null }),
    decisions: async () => ({ decisions: [] }),
    media: async (a) => a.userId,
    track: async (a) => ({ speakerUserId: a.userId, speakerName: a.userId }),
    speech: async () => null,
    append: async () => null,
  };
  const runtimeBridge: RuntimeBridge = {
    async infer() {
      log.push("infer");
      return {
        spoken_summary: "语".repeat(90),
        visual_card: { title: "Review", body: "Public", references: [] },
      };
    },
    async archive() {
      log.push("archive");
    },
  };
  const deps: LiveMeetingDeps = {
    origin,
    credentials,
    store,
    sfu,
    serverUrl: "wss://rtc.example.test",
    bridgeSecret: randomUUID(),
    session: async (req) => actor(req.headers.get("cookie") ?? ""),
    bridge: async (key) => {
      log.push(key);
      return { ok: true };
    },
    voice: {
      ttsAvailable: async () => true,
      transcribe: async () => "",
      synthesize: async () => null,
    },
    runtimeBridge,
  };
  const control = mountLiveMeetings(app, deps);
  mountLiveMeetingInternal(app, deps);
  const post = (
    user: string,
    path: string,
    body: object = {},
    headers: Record<string, string> = {},
  ) =>
    app.request(`${LIVE_MEETING_API_BASE}/${path}`, {
      method: "POST",
      headers: {
        origin,
        cookie: user,
        "x-rakazo-space-id": "s",
        "content-type": "application/json",
        "Idempotency-Key": "idempotencyKey" in body ? String(body.idempotencyKey) : randomUUID(),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  return {
    app,
    control,
    deps,
    store,
    sfu,
    post,
    actor,
    log,
    runtimeBridge,
    meeting,
    locked: () => !!lock,
  };
}
