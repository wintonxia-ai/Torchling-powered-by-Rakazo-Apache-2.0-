import { createHash, randomUUID } from "node:crypto";
import type {
  InterruptCommand,
  LiveMeetingFrame,
  LiveMeetingOperation,
  LiveMeetingSeat,
  LiveMeetingSummary,
  LiveMeetingTranscript,
  LiveMeetingVisualCard,
  LiveMeetingRequest as Req,
  LiveMeetingResponse as Res,
  SpeakCommand,
  TranscriptChunkPayload,
} from "@rakazo/contracts/live-meetings";
import {
  LiveMeetingEligibilityReasonCodeSchema,
  LiveMeetingParamsSchema,
  LiveMeetingVisualCardSchema,
  LIVE_MEETING_OPERATIONS as ops,
  LIVE_MEETING_ENDPOINTS as paths,
  SpokenSummarySchema,
} from "@rakazo/contracts/live-meetings";
import { ClientError, deadlineSignal } from "@rakazo/core";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { Hono } from "hono";
import { z } from "zod";
import type { ConsumeNonce, MediaBridge, MeetingVoice } from "./bridge-auth.js";
import { BridgeCommandError, boundedBody, mountBridge, nonceWindow } from "./bridge-auth.js";
import { OwnerPresence } from "./owner-presence.js";
import type { LiveKitCredentials } from "./sfu/livekit-jwt.js";
import { issueParticipantToken, verifyParticipantToken, verifyWebhook } from "./sfu/livekit-jwt.js";
import type { RoomService } from "./sfu/livekit-room-client.js";

export type LiveActor = { orgId: string; spaceId: string; userId: string; sessionId: string };
type Room = {
  meeting: LiveMeetingSummary;
  roomName: string;
  roomSid: string | null;
  seats: LiveMeetingSeat[];
  seatId: string | null;
};
type Result = { visual_card: LiveMeetingVisualCard; spoken_summary: string | null };
type BotSeat = Extract<LiveMeetingSeat, { kind: "bot" }>;
type Reason = Extract<LiveMeetingFrame, { type: "meeting.revoked" }>["reasonCode"];
type Input = Req<"speak"> | Req<"publishPreview">;
type Turn = Omit<SpeakCommand, "spoken_summary"> & { roomName: string; preview?: Result };
type Action = {
  reason: InterruptCommand["reason"];
  botId?: string;
  turnId?: string;
  userId?: string;
  participantSid?: string;
};
type Media = {
  roomSid: string;
  identity: string;
  participantSid: string;
  event: string;
  trackSid?: string;
};
type Track = Pick<
  TranscriptChunkPayload,
  "meetingId" | "roomSid" | "participantIdentity" | "trackSid"
>;

// The composition root injects createMeetingStore(pool). No private db subpath is imported.
export interface MeetingStore {
  create(a: LiveActor, input: Req<"create">, key: string): Promise<LiveMeetingSummary>;
  resolveNumber(a: LiveActor, number: string): Promise<LiveMeetingSummary>;
  room(a: LiveActor, id: string): Promise<Room>;
  eligibility(a: LiveActor): Promise<Res<"preJoin">["bots"]>;
  join(
    a: LiveActor,
    id: string,
    mode: "join" | "bringBot" | "renewToken",
    botId: string | undefined,
    open: (name: string) => Promise<string>,
  ): Promise<Room>;
  begin(a: LiveActor, id: string, input: Input, issuedAt: number): Promise<Turn>;
  ready(a: LiveActor, id: string, turnId: string, result: Result): Promise<Room>;
  finish(a: LiveActor, id: string, turnId: string, epoch: number, ok: boolean): Promise<void>;
  recheck(a: LiveActor, id: string, botId: string): Promise<void>;
  speech(a: LiveActor, input: SpeakCommand): Promise<string | null>;
  control(
    a: LiveActor,
    id: string,
    input: Action,
  ): Promise<{
    roomName: string;
    roomSid: string | null;
    interrupt?: InterruptCommand;
    humanSeatId: string;
    evicted?: { botId: string; seatId: string };
  }>;
  end(a: LiveActor, id: string): Promise<Room>;
  media(a: LiveActor, id: string, event: Media): Promise<string>;
  track(a: LiveActor, input: Track): Promise<{ speakerUserId: string; speakerName: string }>;
  append(a: LiveActor, input: TranscriptChunkPayload): Promise<LiveMeetingTranscript | null>;
  transcripts(a: LiveActor, id: string, lastSeq: number): Promise<Res<"transcripts">>;
  decisions(a: LiveActor, id: string): Promise<Res<"decisions">>;
  history(a: LiveActor, cursor?: string): Promise<Res<"history">>;
}
export interface RuntimeBridge {
  infer(input: {
    sessionId: string;
    nextSeq: () => number;
    progress: (frame: LiveMeetingFrame, privateOnly: boolean) => Promise<void>;
    orgId: string;
    spaceId: string;
    userId: string;
    meetingId: string;
    seatId: string;
    botId: string;
    turnId: string;
    deliveryMode: Input["deliveryMode"];
    privatePrompt?: string;
    signal: AbortSignal;
  }): Promise<Result>;
  archive(input: {
    sessionId: string;
    orgId: string;
    spaceId: string;
    meetingId: string;
    hostUserId: string;
  }): Promise<void>;
}
export interface LiveMeetingDeps {
  origin: string;
  session: (req: Request) => Promise<LiveActor | null>;
  store: MeetingStore;
  sfu: RoomService;
  serverUrl: string;
  credentials: LiveKitCredentials;
  bridge: MediaBridge;
  bridgeSecret: string;
  voice: MeetingVoice;
  runtimeBridge?: RuntimeBridge;
  consumeNonce?: ConsumeNonce;
  presence?: OwnerPresence;
}
type Binding = {
  a: LiveActor;
  seatId: string;
  bot?: BotSeat;
  human?: Extract<LiveMeetingSeat, { kind: "human" }>;
};
type ActiveRoom = {
  host: LiveActor;
  sid: string;
  name: string;
  users: Map<string, Binding>;
  seq: number;
  attached?: Promise<void>;
};
function allow(ok: unknown, message = "无权操作本场会议"): asserts ok {
  if (!ok) throw new ClientError("FORBIDDEN", message);
}
function requireRoom(rooms: Map<string, ActiveRoom>, id: string, sid?: string) {
  const r = rooms.get(id);
  allow(r && (!sid || sid === r.sid), "会议已结束或房间不匹配");
  return r;
}
const human = (seatId: string) => `human:${seatId}`;
const hash = (session: string) => createHash("sha256").update(session).digest("hex");
function audience(r: ActiveRoom, room: Room, presence: OwnerPresence) {
  return room.seats.flatMap((s) =>
    s.kind === "human" &&
    r.users.get(s.userId)?.seatId === s.seatId &&
    presence.online(room.meeting.meetingId, s.userId)
      ? [human(s.seatId)]
      : [],
  );
}
const output = z
  .object({
    visual_card: LiveMeetingVisualCardSchema,
    spoken_summary: SpokenSummarySchema.nullable(),
  })
  .strict();
const webhook = z.object({
  id: z.string().min(1),
  event: z.string(),
  room: z.object({ sid: z.string(), name: z.string() }),
  participant: z.object({ identity: z.string(), sid: z.string() }).optional(),
  track: z
    .object({ sid: z.string(), type: z.union([z.number(), z.string()]).optional() })
    .optional(),
});

const endFailures = {
  MEETING_END_RETRY: "无法确认会议是否已结束，请重试。",
  MEETING_CLEANUP_RETRY: "会议已结束。媒体房间清理未完成，请重试。",
  MEETING_ARCHIVE_RETRY: "会议已结束。纪要归档未完成，请重试。",
};
async function endStep<T>(code: keyof typeof endFailures, run: () => Promise<T>) {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof ClientError) throw cause;
    getLogger().warn("live_meeting.end_failed", {
      code,
      bridgeStatus: cause instanceof BridgeCommandError ? cause.status : undefined,
    });
    throw new ClientError("SERVICE_UNAVAILABLE", endFailures[code], code, { cause });
  }
}

export class MeetingControl {
  private rooms = new Map<string, ActiveRoom>();
  private ending = new Map<string, Promise<void>>();
  private jobs = new Map<string, { id: string; seatId: string; controller: AbortController }>();
  readonly presence: OwnerPresence;
  readonly nonce: ConsumeNonce;
  constructor(readonly deps: LiveMeetingDeps) {
    this.nonce = deps.consumeNonce ?? nonceWindow();
    // Renewal of the five minute browser credential doubles as a heartbeat.
    this.presence = deps.presence ?? new OwnerPresence(310000);
  }
  private online(id: string, r: ActiveRoom) {
    return [...r.users.values()]
      .filter((b) => this.presence.online(id, b.a.userId))
      .map((b) => human(b.seatId));
  }
  private async notify(r: ActiveRoom, frame: LiveMeetingFrame, targets: string[]) {
    if (targets.length)
      await bestEffort(
        "live meeting status delivery",
        this.deps.sfu.sendData(r.name, frame, targets),
      );
  }
  private seatState(id: string, r: ActiveRoom, seat: LiveMeetingSeat) {
    return this.notify(
      r,
      { type: "seat.state", meetingId: id, seq: ++r.seq, seat },
      this.online(id, r),
    );
  }
  private async removed(id: string, r: ActiveRoom, bot: BotSeat, reason: Reason) {
    const owner = r.users.get(bot.broughtByUserId);
    if (owner?.bot?.seatId === bot.seatId) owner.bot = undefined;
    await this.seatState(id, r, { ...bot, state: reason === "OWNER_LEFT" ? "left" : "evicted" });
    if (owner && reason !== "OWNER_LEFT")
      await this.notify(
        r,
        {
          type: "meeting.revoked",
          meetingId: id,
          seq: ++r.seq,
          seatId: bot.seatId,
          reasonCode: reason,
        },
        [human(owner.seatId)],
      );
  }
  private binding(a: LiveActor, id: string) {
    const r = requireRoom(this.rooms, id);
    const b = r.users.get(a.userId);
    allow(b && b.a.orgId === a.orgId && b.a.spaceId === a.spaceId && b.a.sessionId === a.sessionId);
    return b;
  }
  private register(id: string, r: ActiveRoom, b: Binding, participantSid?: string) {
    const { a } = b;
    r.users.set(a.userId, b);
    this.presence.join(
      id,
      a.userId,
      {
        interrupt: () => this.control(a, id, { reason: "owner_offline", participantSid }),
        leave: () => this.control(a, id, { reason: "owner_left" }),
      },
      () => this.end(r.host, id),
      participantSid,
    );
  }
  async join(a: LiveActor, id: string, mode: "join" | "bringBot" | "renewToken", botId?: string) {
    const d = this.deps;
    const room = await d.store.join(a, id, mode, botId, (name) => d.sfu.createRoom(name));
    const { roomSid, seatId, roomName, meeting, seats } = room;
    allow(
      roomSid &&
        seatId &&
        meeting.meetingId === id &&
        meeting.state === "active" &&
        meeting.spaceId === a.spaceId,
    );
    const bot = seats.find(
      (s): s is Extract<LiveMeetingSeat, { kind: "bot" }> =>
        s.kind === "bot" && s.broughtByUserId === a.userId,
    );
    allow(!botId || bot?.botId === botId);
    const r: ActiveRoom = this.rooms.get(id) ?? {
      host: { ...a, userId: meeting.hostUserId, sessionId: "internal" },
      sid: roomSid,
      name: roomName,
      users: new Map(),
      seq: 0,
    };
    allow(r.sid === roomSid && r.name === roomName);
    this.rooms.set(id, r);
    if (a.userId === meeting.hostUserId) r.host = a;
    const joined = seats.find(
      (s): s is Extract<LiveMeetingSeat, { kind: "human" }> =>
        s.seatId === seatId && s.kind === "human" && s.userId === a.userId,
    );
    allow(joined);
    this.register(id, r, { a, seatId, bot, human: joined });
    if (!r.attached) {
      const { token } = issueParticipantToken(d.credentials, {
        meetingId: id,
        roomName,
        identity: `bridge:${id}`,
        sessionId: randomUUID(),
        role: "bridge",
      });
      r.attached = d
        .bridge("attach", { meetingId: id, roomSid, roomName, token })
        .then(() => {})
        .catch((e) => {
          r.attached = undefined;
          throw e;
        });
    }
    await r.attached;
    const ttsAvailable = mode === "join" && (await d.voice.ttsAvailable(a));
    if (bot) await d.store.recheck(a, id, bot.botId);
    allow(this.binding(a, id).seatId === seatId);
    if (mode === "join") {
      await this.seatState(id, r, joined);
    }
    if (bot && mode !== "renewToken") await this.seatState(id, r, bot);
    if (mode === "bringBot") return bot;
    const connection = {
      ...issueParticipantToken(d.credentials, {
        meetingId: id,
        roomName,
        identity: human(seatId),
        role: "human",
        sessionId: a.sessionId,
      }),
      serverUrl: d.serverUrl,
    };
    return mode === "renewToken" ? connection : { meeting, connection, seats, ttsAvailable };
  }

  // The authenticated RTC ingress must call this before every upgrade, including reconnects.
  async authorizeRtc(token: string) {
    const p = verifyParticipantToken(this.deps.credentials, token);
    const r = requireRoom(this.rooms, p.meetingId);
    allow(p.roomName === r.name);
    if (p.role === "bridge") return p.identity === `bridge:${p.meetingId}`;
    const b = [...r.users.values()].find((x) => human(x.seatId) === p.identity);
    allow(p.role === "human" && b && hash(b.a.sessionId) === p.sessionId);
    const room = await this.deps.store.room(b.a, p.meetingId);
    allow(
      room.meeting.state === "active" &&
        room.roomSid === r.sid &&
        room.seats.some(
          (x) => x.seatId === b.seatId && x.kind === "human" && x.userId === b.a.userId,
        ),
    );
    return true;
  }

  async speak(a: LiveActor, id: string, request: Input, issuedAt: number) {
    const d = this.deps,
      r = requireRoom(this.rooms, id);
    const binding = this.binding(a, id);
    const bot = binding.bot;
    allow(
      bot && bot.broughtByUserId === a.userId && this.presence.online(id, a.userId),
      "仅在线的带入主人可以发言",
    );
    allow(
      Number.isSafeInteger(issuedAt) && Math.abs(Date.now() - issuedAt) <= 30000,
      "发言请求已过期",
    );
    if (!d.runtimeBridge) throw new ClientError("SERVICE_UNAVAILABLE", "尚未启用会议发言");
    const degraded = request.deliveryMode === "voice_and_card" && !(await d.voice.ttsAvailable(a));
    const input: Input = degraded ? { ...request, deliveryMode: "card_only" } : request;
    const t = await d.store.begin(a, id, input, issuedAt);
    const controller = new AbortController();
    this.jobs.set(t.turnId, { id, seatId: t.seatId, controller });
    const signal = deadlineSignal(80000, controller.signal);
    let ok = false;
    let fallback = degraded;
    try {
      allow(
        t.meetingId === id &&
          t.roomSid === r.sid &&
          t.seatId === bot.seatId &&
          t.botId === bot.botId,
      );
      const { orgId, spaceId, userId } = a;
      if (input.deliveryMode !== "private_preview") {
        await this.seatState(id, r, { ...bot, state: "turnId" in input ? "queued" : "inferring" });
        signal.throwIfAborted();
      }
      const result = output.parse(
        "turnId" in input
          ? t.preview
          : await d.runtimeBridge.infer({
              sessionId: a.sessionId,
              nextSeq: () => ++r.seq,
              progress: async (frame, privateOnly) => {
                signal.throwIfAborted();
                await this.notify(
                  r,
                  frame,
                  privateOnly ? [human(binding.seatId)] : this.online(id, r),
                );
              },
              orgId,
              spaceId,
              userId,
              meetingId: id,
              seatId: t.seatId,
              botId: t.botId,
              turnId: t.turnId,
              deliveryMode: input.deliveryMode,
              privatePrompt:
                input.deliveryMode === "private_preview" ? input.privatePrompt : undefined,
              signal,
            }),
      );
      signal.throwIfAborted();
      const room = await d.store.ready(a, id, t.turnId, result);
      allow(this.binding(a, id).bot?.seatId === t.seatId && this.presence.online(id, a.userId));
      signal.throwIfAborted();
      const card = {
        meetingId: id,
        botId: t.botId,
        turnId: t.turnId,
        seq: ++r.seq,
        visual_card: result.visual_card,
      };
      if (input.deliveryMode === "private_preview") {
        await d.sfu.sendData(
          r.name,
          { type: "bot.private_preview", recipientUserId: userId, ...card },
          [human(binding.seatId)],
        );
      } else {
        await d.sfu.sendData(
          r.name,
          { type: "bot.card", ...card },
          audience(r, room, this.presence),
        );
        if (input.deliveryMode === "voice_and_card" && result.spoken_summary !== null) {
          signal.throwIfAborted();
          await this.seatState(id, r, { ...bot, state: "speaking" });
          signal.throwIfAborted();
          const { roomName, preview, ...target } = t;
          const response = await d.bridge(
            "speak",
            { ...target, spoken_summary: result.spoken_summary },
            signal,
          );
          fallback = !response.ok;
        }
      }
      allow(!signal.aborted, "发言已停止");
      ok = true;
      return {
        turnId: t.turnId,
        deliveryMode:
          fallback || (input.deliveryMode === "voice_and_card" && result.spoken_summary === null)
            ? "card_only"
            : input.deliveryMode,
        degradedReason: fallback ? "TTS_UNAVAILABLE" : null,
      };
    } catch (error) {
      if (signal.aborted) throw new ClientError("FORBIDDEN", "发言已停止");
      throw error;
    } finally {
      this.jobs.delete(t.turnId);
      if (!ok || input.deliveryMode === "voice_and_card")
        await d.store.finish(a, id, t.turnId, t.speakingFencingEpoch, ok);
      if (
        input.deliveryMode !== "private_preview" &&
        !controller.signal.aborted &&
        binding.bot?.seatId === bot.seatId &&
        this.rooms.get(id) === r
      ) {
        await this.seatState(id, r, { ...bot, state: "listening" });
      }
    }
  }
  async control(
    a: LiveActor,
    id: string,
    action: Action,
    revoked?: { bot: BotSeat; reason: Reason },
  ) {
    const d = this.deps,
      r = requireRoom(this.rooms, id);
    const target =
      revoked?.bot ??
      (action.botId
        ? [...r.users.values()].find((b) => b.bot?.botId === action.botId)?.bot
        : r.users.get(a.userId)?.bot);
    const result = await d.store.control(a, id, action);
    const tasks: Promise<unknown>[] = [];
    if (result.interrupt) {
      this.jobs.get(result.interrupt.turnId)?.controller.abort();
      tasks.push(d.bridge("interrupt", result.interrupt));
    }
    if (result.evicted) {
      const { botId, seatId } = result.evicted;
      if (target?.seatId === seatId)
        tasks.push(
          this.removed(
            id,
            r,
            target,
            revoked?.reason ?? (action.reason === "owner_left" ? "OWNER_LEFT" : "EVICTED"),
          ),
        );
      tasks.push(
        d.bridge("evict", { meetingId: id, roomSid: r.sid, seatId, botId }),
        d.sfu.removeParticipant(r.name, `bot:${seatId}`),
      );
    }
    if (!result.evicted && target && result.interrupt?.seatId === target.seatId) {
      tasks.push(this.seatState(id, r, { ...target, state: "interrupted" }));
    }
    if (action.reason === "owner_left") {
      const leaving = r.users.get(a.userId);
      r.users.delete(a.userId);
      if (leaving?.human) tasks.push(this.seatState(id, r, { ...leaving.human, state: "left" }));
      tasks.push(d.sfu.removeParticipant(r.name, human(result.humanSeatId)));
    }
    await Promise.all(tasks);
    if (
      action.reason === "stop" &&
      target &&
      result.interrupt?.seatId === target.seatId &&
      r.users.get(target.broughtByUserId)?.bot?.seatId === target.seatId
    )
      await this.seatState(id, r, { ...target, state: "listening" });
  }
  async leave(a: LiveActor, id: string) {
    this.binding(a, id);
    await this.presence.leave(id, a.userId);
  }
  async end(a: LiveActor, id: string) {
    // Every caller goes through the store's host and tenant checks, including replays.
    const room = await endStep("MEETING_END_RETRY", () => this.deps.store.end(a, id));
    const { meeting, roomSid, roomName } = room;
    allow(
      meeting.meetingId === id &&
        meeting.spaceId === a.spaceId &&
        meeting.hostUserId === a.userId &&
        meeting.state === "ended",
    );
    const r = this.rooms.get(id);
    if (r && (r.sid !== roomSid || r.name !== roomName))
      throw new ClientError("CONFLICT", "会议房间标识不匹配。", "ROOM_SID_MISMATCH");
    const key = JSON.stringify([
      a.orgId,
      a.spaceId,
      id,
      roomSid,
      roomName,
      a.userId,
      hash(a.sessionId),
    ]);
    const pending = this.ending.get(key);
    if (pending) return pending;
    const work = this.finishEnd(a, id, room, r);
    this.ending.set(key, work);
    try {
      await work;
    } finally {
      this.ending.delete(key);
    }
  }

  private async closeMedia(meetingId: string, roomSid: string, roomName: string) {
    try {
      await this.deps.bridge("close", { meetingId, roomSid });
    } catch (error) {
      if (!(error instanceof BridgeCommandError)) throw error;
      if (error.code === "ROOM_SID_MISMATCH")
        throw new ClientError("CONFLICT", "会议房间标识不匹配。", "ROOM_SID_MISMATCH");
      if (!error.roomGone) {
        if (error.status === 409)
          throw new ClientError(
            "CONFLICT",
            "会议已结束。媒体桥房间状态冲突，请核实后重试。",
            "MEETING_BRIDGE_CONFLICT",
          );
        throw error;
      }
    }
    await this.deps.sfu.deleteRoom(roomName);
  }

  private async finishEnd(a: LiveActor, id: string, room: Room, r?: ActiveRoom) {
    const { runtimeBridge } = this.deps;
    const targets = r ? this.online(id, r) : [];
    this.rooms.delete(id);
    for (const job of this.jobs.values()) if (job.id === id) job.controller.abort();
    this.presence.close(id);
    if (r && room.meeting.endedAt)
      await this.notify(
        r,
        { type: "meeting.ended", meetingId: id, seq: ++r.seq, endedAt: room.meeting.endedAt },
        targets,
      );
    if (room.meeting.minutesFileId) return;
    // The archive receipt is the durable completion marker. A failed cleanup
    // must remain retryable even after this API process has restarted.
    const { roomSid, roomName } = room;
    if (roomSid)
      await endStep("MEETING_CLEANUP_RETRY", () => this.closeMedia(id, roomSid, roomName));
    if (runtimeBridge && room.meeting.startedAt !== null)
      await endStep("MEETING_ARCHIVE_RETRY", () =>
        runtimeBridge.archive({
          sessionId: a.sessionId,
          orgId: a.orgId,
          spaceId: a.spaceId,
          meetingId: id,
          hostUserId: a.userId,
        }),
      );
  }
  *revocationTargets() {
    for (const [meetingId, r] of this.rooms)
      for (const { a, bot } of r.users.values()) {
        if (!bot) continue;
        const { orgId, spaceId, userId } = a;
        yield {
          orgId,
          spaceId,
          userId,
          meetingId,
          botId: bot.botId,
          seatId: bot.seatId,
          recheck: () => this.deps.store.recheck(a, meetingId, bot.botId),
          revoke: async (code = "EVICTED") => {
            const parsed = LiveMeetingEligibilityReasonCodeSchema.safeParse(code);
            const reason: Reason = parsed.success ? parsed.data : "EVICTED";
            const b = r.users.get(a.userId);
            if (!b || b.bot?.seatId !== bot.seatId) return;
            b.bot = undefined;
            for (const job of this.jobs.values())
              if (job.seatId === bot.seatId) job.controller.abort();
            try {
              await this.control(
                r.host,
                meetingId,
                { reason: "revoked", botId: bot.botId },
                { bot, reason },
              );
            } catch (error) {
              // A different API worker may already have committed eviction. Cut
              // local media even if the host also lost membership.
              await Promise.all([
                this.removed(meetingId, r, bot, reason),
                this.deps.bridge("evict", {
                  meetingId,
                  roomSid: r.sid,
                  seatId: bot.seatId,
                  botId: bot.botId,
                }),
                this.deps.sfu.removeParticipant(r.name, `bot:${bot.seatId}`),
              ]);
              if (!(error instanceof ClientError) || error.kind !== "FORBIDDEN") throw error;
            }
          },
        };
      }
  }
  async webhook(raw: Uint8Array, auth: string) {
    verifyWebhook(this.deps.credentials, auth, raw);
    const e = webhook.parse(JSON.parse(Buffer.from(raw).toString("utf8")));
    if (!(await this.nonce(`event:${e.id}`, Date.now() + 900000))) return;
    const id = e.room.name.slice(3);
    const r = this.rooms.get(id);
    if (!r || e.room.sid !== r.sid || e.room.name !== r.name) return;
    if (e.event === "room_finished") return this.end(r.host, id);
    if (
      !e.participant ||
      !["participant_joined", "participant_left", "track_published", "track_unpublished"].includes(
        e.event,
      )
    )
      return;
    const { identity, sid } = e.participant;
    if (identity === `bridge:${id}`) return;
    const b = [...r.users.values()].find((x) => human(x.seatId) === identity);
    if (!b) return this.deps.sfu.removeParticipant(r.name, identity);
    if (e.track && e.track.type !== 0 && e.track.type !== "AUDIO") return;
    const uid = await this.deps.store.media(b.a, id, {
      event: e.event,
      identity,
      roomSid: r.sid,
      participantSid: sid,
      trackSid: e.track?.sid,
    });
    if (e.event === "participant_left") await this.presence.disconnect(id, uid, sid);
    if (e.event === "participant_joined") this.register(id, r, b, sid);
  }
  mountInternal(app: Hono) {
    const d = this.deps;
    mountBridge(
      app,
      d.bridgeSecret,
      {
        transcribe: async (input, signal) => {
          const r = requireRoom(this.rooms, input.meetingId, input.roomSid);
          const speaker = await d.store.track(r.host, input);
          const b = r.users.get(speaker.speakerUserId);
          allow(b && this.presence.online(input.meetingId, b.a.userId));
          return d.voice.transcribe(b.a, input, signal);
        },
        transcript: async (input) => {
          const r = requireRoom(this.rooms, input.meetingId, input.roomSid);
          const final = await d.store.append(r.host, input);
          if (!final) return;
          const room = await d.store.room(r.host, input.meetingId);
          const targets = audience(r, room, this.presence);
          if (targets.length)
            await d.sfu.sendData(r.name, { type: "transcript.final", ...final }, targets);
        },
        synthesize: async (input, signal) => {
          const r = requireRoom(this.rooms, input.meetingId, input.roomSid);
          const b = [...r.users.values()].find((x) => x.bot?.seatId === input.seatId);
          allow(b && this.presence.online(input.meetingId, b.a.userId));
          const voiceId = await d.store.speech(b.a, input);
          const clip = await d.voice.synthesize(b.a, input, voiceId, signal);
          await d.store.speech(b.a, input);
          return clip;
        },
      },
      this.nonce,
    );
    app.post("/api/v1/live-meetings/webhook", async (c) => {
      try {
        await this.webhook(
          await boundedBody(c.req.raw, 256 * 1024),
          c.req.header("authorization") ?? "",
        );
        return c.json({ ok: true });
      } catch (error) {
        if (
          error instanceof ClientError ||
          error instanceof z.ZodError ||
          error instanceof SyntaxError
        )
          return c.json({ ok: false }, 403);
        throw error;
      }
    });
  }
}

const controls = new WeakMap<MeetingStore, MeetingControl>();
function shared(deps: LiveMeetingDeps) {
  let control = controls.get(deps.store);
  if (!control) {
    control = new MeetingControl(deps);
    controls.set(deps.store, control);
  }
  return control;
}
export function mountLiveMeetingInternal(app: Hono, deps: LiveMeetingDeps) {
  const control = shared(deps);
  control.mountInternal(app);
  return control;
}
export function mountLiveMeetings(app: Hono, deps: LiveMeetingDeps) {
  const control = shared(deps);
  const { store } = deps;
  function register<K extends LiveMeetingOperation>(
    key: K,
    handle: (
      a: LiveActor,
      id: string,
      input: Req<K>,
      key: string,
      issuedAt: number,
    ) => Promise<unknown>,
  ) {
    const op = ops[key];
    app.on(op.method, paths[key], async (c) => {
      c.header("Cache-Control", "private, no-store");
      try {
        const req = c.req.raw;
        const h = req.headers;
        allow(
          h.get("cookie") && !["authorization", "x-bot-token", "x-api-key"].some((x) => h.has(x)),
        );
        allow((op.method === "GET" && !h.has("origin")) || h.get("origin") === deps.origin);
        const actor = await deps.session(req);
        allow(
          actor?.sessionId &&
            actor.userId &&
            actor.orgId &&
            actor.spaceId &&
            actor.spaceId === h.get("x-rakazo-space-id"),
        );
        const id = paths[key].includes(":meetingId")
          ? LiveMeetingParamsSchema.parse({ meetingId: c.req.param("meetingId") }).meetingId
          : "";
        let raw: unknown;
        const requestKey = h.get("Idempotency-Key") ?? "";
        if (op.method === "POST") {
          if (
            h.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json" ||
            !/^[a-zA-Z0-9._:-]{1,256}$/.test(requestKey)
          )
            throw new ClientError("BAD_REQUEST", "缺少请求标识或 JSON 内容");
          raw = JSON.parse((await boundedBody(req, 65536)).toString("utf8"));
        } else {
          const params = new URL(req.url).searchParams;
          if (new Set(params.keys()).size !== params.size)
            throw new ClientError("BAD_REQUEST", "重复的查询参数");
          raw = Object.fromEntries(params);
        }
        const input = op.request.parse(raw) as Req<K>;
        if ("idempotencyKey" in input) allow(input.idempotencyKey === requestKey);
        let issuedAt = Date.now();
        if (key === "speak" || key === "publishPreview") {
          const timestamp = h.get("x-live-meeting-timestamp");
          if (timestamp !== null) {
            allow(/^[1-9][0-9]{0,10}$/.test(timestamp), "发言时间戳无效");
            issuedAt = Number(timestamp) * 1000;
          }
        }
        const result = await handle(actor, id, input, requestKey, issuedAt);
        const response = op.response.safeParse(result);
        if (!response.success) throw new Error("Invalid live meeting response");
        return c.json(response.data);
      } catch (error) {
        if (error instanceof z.ZodError || error instanceof SyntaxError)
          return c.json({ code: "INVALID_INPUT" }, 400);
        if (error instanceof ClientError) {
          const status = (
            {
              BAD_REQUEST: 400,
              UNAUTHORIZED: 401,
              FORBIDDEN: 403,
              NOT_FOUND: 404,
              CONFLICT: 409,
              TOO_MANY_REQUESTS: 429,
              SERVICE_UNAVAILABLE: 503,
            } as const
          )[error.kind];
          return c.json({ code: error.code, humanReasonZh: error.message }, status);
        }
        throw error;
      }
    });
  }
  register("create", (a, _id, input, key) => store.create(a, input, key));
  register("resolveNumber", (a, _id, q) => store.resolveNumber(a, q.meetingNumber));
  register("preJoin", async (a, id) => {
    const { meeting } = await store.room(a, id);
    allow(meeting.state !== "ended");
    return {
      meeting,
      bots: await store.eligibility(a),
      ttsAvailable: await deps.voice.ttsAvailable(a),
    };
  });
  register("join", (a, id, q) => control.join(a, id, "join", q.botId));
  register("bringBot", (a, id, q) => control.join(a, id, "bringBot", q.botId));
  register("renewToken", (a, id) => control.join(a, id, "renewToken"));
  register("speak", (a, id, q, _key, ts) => control.speak(a, id, q, ts));
  register("publishPreview", (a, id, q, _key, ts) => control.speak(a, id, q, ts));
  register("stop", async (a, id, q) => {
    await control.control(a, id, { reason: "stop", ...q });
    return { ok: true };
  });
  register("evictBot", async (a, id, q) => {
    await control.control(a, id, { reason: "evicted", ...q });
    return { ok: true };
  });
  register("end", async (a, id) => {
    await control.end(a, id);
    return { ok: true };
  });
  register("leave", async (a, id) => {
    await control.leave(a, id);
    return { ok: true };
  });
  register("transcripts", (a, id, q) => store.transcripts(a, id, q.lastSeq));
  register("history", (a, _id, q) => store.history(a, q.cursor));
  register("decisions", (a, id) => store.decisions(a, id));
  return control;
}
