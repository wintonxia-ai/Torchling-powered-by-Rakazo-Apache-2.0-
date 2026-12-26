import { describe, expect, it } from "vitest";
import { ScopeSchema } from "../stage-a/common.js";
import type { LiveMeetingOperation, LiveMeetingSeatState } from "./index.js";
import * as lm from "./index.js";

const meetingId = "meeting";
const botId = "bot";
const seatId = "seat";
const turnId = "turn";
const idempotencyKey = "once";
const room = { meetingId, roomSid: "RM_room" };
const turn = { ...room, seatId, botId, turnId, speakingFencingEpoch: 1 };
const bot = {
  kind: "bot",
  botId,
  seatId,
  name: "Bot",
  broughtByUserId: "owner",
  state: "listening",
};
const preview = { deliveryMode: "private_preview", privatePrompt: "先给我看", idempotencyKey };
const publish = { turnId, deliveryMode: "card_only", idempotencyKey };
const meeting = {
  meetingId,
  meetingNumber: "012345678",
  title: "Review",
  spaceId: "space",
  hostUserId: "owner",
  groupId: null,
  calendarEventId: null,
  state: "active",
  scheduledAt: null,
  startedAt: "2026-01-01T00:00:00Z",
  endedAt: null,
  humanCount: 1,
  botCount: 1,
  minutesFileId: null,
};
const connection = {
  token: "token",
  serverUrl: "wss://rtc.example.org",
  participantIdentity: "user:owner",
  expiresAt: "2026-01-01T00:10:00Z",
  ttlSeconds: 600,
};

describe("live meeting seat state machine", () => {
  const allowed: Record<LiveMeetingSeatState, LiveMeetingSeatState[]> = {
    joining: ["admitted", "evicted", "left"],
    admitted: ["listening", "evicted", "left"],
    listening: ["queued", "evicted", "left"],
    queued: ["inferring", "speaking", "interrupted"],
    inferring: ["listening", "speaking", "interrupted"],
    speaking: ["interrupted", "listening"],
    interrupted: ["listening", "evicted", "left"],
    evicted: [],
    left: [],
  };
  const states = lm.LiveMeetingSeatStateSchema.options;
  it("keeps the exact seat, room and denial vocabularies", () => {
    expect(states).toEqual(Object.keys(allowed));
    expect(lm.LiveMeetingRoomStateSchema.options).toEqual(["scheduled", "active", "ended"]);
    expect(lm.LiveMeetingEligibilityReasonCodeSchema.options).toEqual([
      "NO_EXTERNAL_MAILBOX",
      "MISSING_LIVE_MEETING_SKILL",
      "BOT_ARCHIVED",
      "SPACE_ACCESS_REVOKED",
      "SEAT_LIMIT_REACHED",
    ]);
  });
  for (const from of states) {
    it.each(states)(`${from} -> %s`, (to) => {
      expect(lm.canTransitionLiveMeetingSeat(from, to)).toBe(allowed[from].includes(to));
    });
  }
  it("preserves old scope channels and accepts live_meeting only by its exact name", () => {
    const scope = { orgId: "org", spaceId: "space", userId: "owner", botId, threadId: "thread" };
    for (const channel of [
      "native",
      "service",
      "group",
      "supervision",
      "consult",
      "workflow",
      "local",
      "live_meeting",
    ]) {
      expect(ScopeSchema.parse({ ...scope, channel }).channel).toBe(channel);
    }
    expect(ScopeSchema.safeParse({ ...scope, channel: "live-meeting" }).success).toBe(false);
  });
  it("pins the skill, capacity, timing and speech limits", () => {
    expect(lm.LIVE_MEETING_SKILL_ID).toBe("builtin:office:live-meeting");
    expect([
      lm.LIVE_MEETING_MAX_BOTS_PER_USER,
      lm.LIVE_MEETING_MAX_BOTS_PER_ROOM,
      lm.LIVE_MEETING_MAX_PEOPLE_PER_ROOM,
    ]).toEqual([1, 5, 12]);
    expect([
      lm.LIVE_MEETING_OWNER_DISCONNECT_GRACE_MS,
      lm.LIVE_MEETING_STOP_AND_UNLOCK_SLA_MS,
      lm.LIVE_MEETING_EMPTY_ROOM_TIMEOUT_MS,
    ]).toEqual([15000, 2000, 300000]);
  });
});

describe("independent external identity and eligibility", () => {
  const bound = {
    eligible: true,
    source: "torchlink",
    mailboxAddress: "bot@example.org",
    fencingEpoch: 0,
    reasonCode: null,
    humanReasonZh: null,
  };
  const denied = {
    eligible: false,
    source: "bot_email",
    mailboxAddress: null,
    fencingEpoch: null,
    reasonCode: "NO_EXTERNAL_MAILBOX",
    humanReasonZh: "未开通对外邮箱身份",
  };
  it("supports the initial TorchLink epoch and a legacy address without an epoch", () => {
    for (const identity of [bound, { ...bound, source: "bot_email", fencingEpoch: null }, denied]) {
      expect(lm.BotExternalIdentitySchema.parse(identity)).toEqual(identity);
    }
  });
  it("rejects inconsistent grants, leaked mailbox data and fake eligibility overrides", () => {
    for (const candidate of [
      { ...bound, source: "other" },
      { ...bound, fencingEpoch: null },
      { ...bound, fencingEpoch: -1 },
      { ...bound, source: "bot_email" },
      { ...bound, mailboxAddress: "invalid" },
      { ...bound, reasonCode: "BOT_ARCHIVED" },
      { ...denied, mailboxAddress: bound.mailboxAddress },
      { ...denied, humanReasonZh: "  " },
      { ...denied, enabled: true },
    ])
      expect(lm.BotExternalIdentitySchema.safeParse(candidate).success).toBe(false);
    expect(
      lm.LiveMeetingBotEligibilitySchema.safeParse({
        botId,
        name: "Bot",
        eligible: false,
        reasonCode: "MISSING_LIVE_MEETING_SKILL",
        humanReasonZh: "未装配在线会议技能",
      }).success,
    ).toBe(true);
  });
});

describe("browser control plane", () => {
  const requests = {
    create: { title: "Review", spaceId: "space" },
    resolveNumber: { meetingNumber: "012345678" },
    preJoin: {},
    join: { botId },
    bringBot: { botId },
    renewToken: {},
    speak: preview,
    publishPreview: publish,
    stop: { botId, turnId },
    evictBot: { botId },
    leave: {},
    end: {},
    transcripts: { lastSeq: 0 },
    history: {},
    decisions: {},
  } satisfies Record<LiveMeetingOperation, object>;
  const ok = { ok: true };
  const responses = {
    create: meeting,
    resolveNumber: meeting,
    preJoin: { meeting, bots: [], ttsAvailable: true },
    join: { meeting, connection, seats: [bot], ttsAvailable: true },
    bringBot: bot,
    renewToken: connection,
    speak: { turnId, deliveryMode: "private_preview", degradedReason: null },
    publishPreview: { turnId, deliveryMode: "card_only", degradedReason: "TTS_UNAVAILABLE" },
    stop: ok,
    evictBot: ok,
    leave: ok,
    end: ok,
    transcripts: { transcripts: [], hasMore: false },
    history: { meetings: [meeting], nextCursor: null },
    decisions: { decisions: [] },
  } satisfies Record<LiveMeetingOperation, object>;
  for (const op of Object.keys(requests) as LiveMeetingOperation[]) {
    it(`${op} validates requests and responses and rejects client authority`, () => {
      const { request, response } = lm.LIVE_MEETING_OPERATIONS[op];
      expect(lm.LIVE_MEETING_ENDPOINTS[op]).toMatch(/^\/api\/v1\/torchling\/live-meetings(?:\/|$)/);
      expect(request.parse(requests[op])).toEqual(requests[op]);
      for (const field of ["broughtByUserId", "seatId", "sessionId", "extra"]) {
        expect(request.safeParse({ ...requests[op], [field]: "forged" }).success).toBe(false);
      }
      expect(response.parse(responses[op])).toEqual(responses[op]);
      expect(response.safeParse({ ...responses[op], extra: true }).success).toBe(false);
    });
  }
  it("keeps a leading zero and rejects malformed numbers and token durations", () => {
    for (const n of ["12345678", "1234567890", " 123456789", "１２３４５６７８９", 123456789]) {
      expect(lm.LiveMeetingNumberSchema.safeParse(n).success).toBe(false);
    }
    for (const ttl of [299, 300, 900, 901, 300.5]) {
      expect(lm.LiveMeetingTokenTtlSchema.safeParse(ttl).success).toBe(ttl === 300 || ttl === 900);
    }
  });
  it("disallows duplicate owners, human seats for a bot, and multiple bots per join", () => {
    const duplicate = { ...bot, seatId: "another", botId: "another" };
    expect(
      lm.JoinLiveMeetingResponseSchema.safeParse({ ...responses.join, seats: [bot, duplicate] })
        .success,
    ).toBe(false);
    expect(
      lm.LIVE_MEETING_OPERATIONS.bringBot.response.safeParse({
        kind: "human",
        seatId,
        userId: "owner",
        name: "Owner",
        state: "admitted",
      }).success,
    ).toBe(false);
    expect(lm.JoinLiveMeetingRequestSchema.safeParse({ botIds: [botId, "another"] }).success).toBe(
      false,
    );
    expect(lm.JoinLiveMeetingRequestSchema.parse({})).toEqual({});
  });
  it("requires intent and keeps private prompts out of public work", () => {
    expect(lm.LiveMeetingDeliveryModeSchema.options).toEqual([
      "private_preview",
      "card_only",
      "voice_and_card",
    ]);
    for (const deliveryMode of lm.LiveMeetingDeliveryModeSchema.options) {
      expect(lm.SpeakRequestSchema.safeParse({ deliveryMode, idempotencyKey }).success).toBe(true);
      expect(lm.SpeakRequestSchema.safeParse({ ...preview, deliveryMode }).success).toBe(
        deliveryMode === "private_preview",
      );
      expect(lm.PublishPreviewRequestSchema.safeParse({ ...publish, deliveryMode }).success).toBe(
        deliveryMode !== "private_preview",
      );
    }
    for (const request of [
      { deliveryMode: "card_only" },
      { ...preview, idempotencyKey: "" },
      { ...preview, botId },
      { ...preview, deliveryMode: "auto" },
    ]) {
      expect(lm.SpeakRequestSchema.safeParse(request).success).toBe(false);
    }
    expect(
      lm.PublishPreviewRequestSchema.safeParse({ ...publish, privatePrompt: "prompt" }).success,
    ).toBe(false);
    expect(
      lm.PublishPreviewRequestSchema.safeParse({ ...publish, turnId: undefined }).success,
    ).toBe(false);
    expect(
      lm.PublishPreviewResponseSchema.safeParse({
        ...responses.publishPreview,
        deliveryMode: "voice_and_card",
      }).success,
    ).toBe(false);
  });
  it("accepts only nonnegative, lossless cursors", () => {
    expect(lm.LiveMeetingTranscriptsQuerySchema.parse({ lastSeq: "12" })).toEqual({ lastSeq: 12 });
    for (const lastSeq of ["", true, null, [], "01", "1e2", -1, "9007199254740992"]) {
      expect(lm.LiveMeetingTranscriptsQuerySchema.safeParse({ lastSeq }).success).toBe(false);
    }
  });
});

const segment = {
  meetingId,
  trackSid: "TR_voice",
  startedAtMs: 0,
  endedAtMs: 5000,
  seq: 1,
  text: "会议发言",
};
const chunk = { ...room, ...segment, participantIdentity: "user:owner" };
describe("signed bridge payloads", () => {
  it("requires a complete signature envelope and strict room controls", () => {
    const { timestamp, signature, nonce } = lm.LIVE_MEETING_BRIDGE_HEADERS;
    const headers = { [timestamp]: "1800000000", [signature]: "a".repeat(64), [nonce]: "unique" };
    expect(lm.BridgeSignatureHeadersSchema.parse(headers)).toEqual(headers);
    for (const key of [timestamp, signature, nonce]) {
      expect(lm.BridgeSignatureHeadersSchema.safeParse({ ...headers, [key]: "" }).success).toBe(
        false,
      );
    }
    expect(
      lm.AttachRoomCommandSchema.safeParse({ ...room, roomName: "room", token: "jwt" }).success,
    ).toBe(true);
    expect(lm.EvictBotCommandSchema.safeParse({ ...room, botId, seatId }).success).toBe(true);
    expect(lm.CloseRoomCommandSchema.safeParse({ ...room, databaseUrl: "forbidden" }).success).toBe(
      false,
    );
  });
  it("requires all track provenance fields and rejects upstream assertions of speaker identity", () => {
    expect(lm.TranscriptChunkPayloadSchema.parse(chunk)).toEqual(chunk);
    for (const key of [
      "meetingId",
      "roomSid",
      "participantIdentity",
      "trackSid",
      "startedAtMs",
      "endedAtMs",
      "seq",
      "text",
    ]) {
      expect(
        lm.TranscriptChunkPayloadSchema.safeParse({ ...chunk, [key]: undefined }).success,
      ).toBe(false);
    }
    for (const change of [
      { participantIdentity: "bot:assistant" },
      { roomSid: "" },
      { trackSid: " " },
      { speakerUserId: "fake" },
      { speakerName: "other" },
      { seatId },
      { startedAtMs: -1 },
      { startedAtMs: 5000 },
      { endedAtMs: 0 },
      { seq: 0 },
      { seq: 1.5 },
    ])
      expect(lm.TranscriptChunkPayloadSchema.safeParse({ ...chunk, ...change }).success).toBe(
        false,
      );
  });
  it("permits only fenced speech with 80 to 120 Han characters, with no URL or markup", () => {
    for (const size of [79, 80, 120, 121]) {
      const spoken_summary = `${"好".repeat(size)}。`;
      expect(lm.SpeakCommandSchema.safeParse({ ...turn, spoken_summary }).success).toBe(
        size === 80 || size === 120,
      );
    }
    for (const prefix of ["https://example.org/", "**", "|", "## ", "[链接]"]) {
      expect(lm.SpokenSummarySchema.safeParse(prefix + "会".repeat(80)).success).toBe(false);
    }
    const interrupt = { ...turn, reason: "owner_offline" };
    expect(lm.InterruptCommandSchema.parse(interrupt)).toEqual(interrupt);
    expect(
      lm.InterruptCommandSchema.safeParse({ ...interrupt, speakingFencingEpoch: undefined })
        .success,
    ).toBe(false);
  });
  it("reports unhealthy rooms without dropping out-of-range metrics", () => {
    const healthy = { ...room, stt_worker_count: 1, active_speaking_bots: 1 };
    expect(lm.isLiveMeetingRoomHealthy(healthy)).toBe(true);
    for (const change of [
      { stt_worker_count: 0 },
      { stt_worker_count: 2 },
      { active_speaking_bots: 2 },
    ]) {
      const metrics = lm.BridgeMetricsSchema.parse({ rooms: [{ ...healthy, ...change }] });
      expect(metrics.rooms.every(lm.isLiveMeetingRoomHealthy)).toBe(false);
    }
  });
});

describe("data channel and replay", () => {
  const final = { ...segment, speakerUserId: "owner", speakerName: "Owner" };
  const event = { meetingId, seq: 1 };
  const card = {
    ...event,
    botId,
    turnId,
    visual_card: { title: "Review", body: "Conclusion", references: [] },
  };
  const progress = {
    ...event,
    botId,
    turnId,
    type: "bot.tool_progress",
    tool: "space_read",
    status: "started",
    recipientUserId: "owner",
  };
  it("parses all seven strict frame kinds without accepting raw prompts or tool arguments", () => {
    for (const frame of [
      { ...final, type: "transcript.final" },
      { ...event, type: "seat.state", seat: bot },
      { ...card, type: "bot.card" },
      { ...card, type: "bot.private_preview", recipientUserId: "owner" },
      progress,
      { ...event, type: "meeting.revoked", seatId, reasonCode: "BOT_ARCHIVED" },
      { ...event, type: "meeting.ended", endedAt: "2026-01-01T01:00:00Z" },
    ]) {
      expect(lm.LiveMeetingFrameSchema.parse(frame)).toEqual(frame);
      expect(
        lm.LiveMeetingFrameSchema.safeParse({ ...frame, privatePrompt: "private" }).success,
      ).toBe(false);
    }
    for (const frame of [
      { ...card, type: "bot.private_preview" },
      { ...card, type: "bot.card", visual_card: { ...card.visual_card, privatePrompt: "private" } },
      { ...progress, tool: "space_write" },
      { ...progress, args: "private" },
      { ...final, type: "transcript.final", endedAtMs: 0 },
      { ...event, type: "bot.wake" },
    ])
      expect(lm.LiveMeetingFrameSchema.safeParse(frame).success).toBe(false);
  });
  it("reorders and deduplicates finals without advancing a cursor over a gap or mixing rooms", () => {
    const two = { ...final, seq: 2 };
    const three = { ...final, seq: 3 };
    const four = { ...final, seq: 4 };
    const first = lm.reconcileLiveMeetingTranscripts(meetingId, 0, [four, final, final, three]);
    expect(first).toEqual({ ready: [final], pending: [three, four], lastSeq: 1 });
    const next = lm.reconcileLiveMeetingTranscripts(meetingId, first.lastSeq, [
      ...first.pending,
      final,
      two,
      three,
    ]);
    expect(next).toEqual({ ready: [two, three, four], pending: [], lastSeq: 4 });
    expect(() =>
      lm.reconcileLiveMeetingTranscripts(meetingId, 0, [{ ...final, meetingId: "other" }]),
    ).toThrow();
  });
});
