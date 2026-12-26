import { z } from "zod";
import { CountSchema, DescriptionSchema, IdSchema } from "../stage-a/common.js";
import {
  LIVE_MEETING_MAX_SPEAKING_BOTS,
  LIVE_MEETING_SPOKEN_MAX_HAN,
  LIVE_MEETING_SPOKEN_MIN_HAN,
  LIVE_MEETING_STT_SAMPLE_RATE_HZ,
  LIVE_MEETING_STT_WORKERS_PER_ROOM,
} from "./constants.js";
import { TranscriptSegmentSchema } from "./realtime.js";

export const LIVE_MEETING_BRIDGE_API_BASE = "/api/v1/live-meetings/bridge";
export const LIVE_MEETING_BRIDGE_ENDPOINTS = {
  transcribe: `${LIVE_MEETING_BRIDGE_API_BASE}/transcribe`,
  transcript: `${LIVE_MEETING_BRIDGE_API_BASE}/transcript`,
  synthesize: `${LIVE_MEETING_BRIDGE_API_BASE}/synthesize`,
  attach: "/rooms/attach",
  speak: "/rooms/speak",
  interrupt: "/rooms/interrupt",
  evict: "/rooms/evict",
  close: "/rooms/close",
  health: "/healthz",
  metrics: "/metrics",
} as const;

export const LIVE_MEETING_BRIDGE_SIGNATURE_ALGORITHM = "HMAC-SHA256";
export const LIVE_MEETING_BRIDGE_HEADERS = {
  timestamp: "x-live-meeting-timestamp",
  nonce: "x-live-meeting-nonce",
  signature: "x-live-meeting-signature",
} as const;

// Sign the UTF-8 LF-joined method (uppercase), path, Unix seconds, nonce and
// lowercase SHA-256 hex of the raw body. Verify freshness, MAC and single-use
// nonce before parsing. Only these three extracted headers belong here.
export const BridgeSignatureHeadersSchema = z
  .object({
    [LIVE_MEETING_BRIDGE_HEADERS.timestamp]: z.string().regex(/^[1-9][0-9]{0,10}$/),
    [LIVE_MEETING_BRIDGE_HEADERS.nonce]: IdSchema,
    [LIVE_MEETING_BRIDGE_HEADERS.signature]: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

const room = { meetingId: IdSchema, roomSid: IdSchema };
const humanIdentity = IdSchema.refine(
  (value) => !value.startsWith("bot:"),
  "Bot tracks cannot be transcribed",
);

// The API must also verify the signed room/track binding against its live roster.
// Name and user ID are resolved there and are not bridge-supplied assertions.
export const TranscriptTrackSchema = TranscriptSegmentSchema.safeExtend({
  roomSid: IdSchema,
  participantIdentity: humanIdentity,
});
export const TranscriptChunkPayloadSchema = TranscriptTrackSchema.safeExtend({
  text: DescriptionSchema.trim().min(1),
});
export type TranscriptChunkPayload = z.infer<typeof TranscriptChunkPayloadSchema>;
export const TranscribeRequestSchema = TranscriptTrackSchema.safeExtend({
  encoding: z.literal("pcm_s16le"),
  sampleRateHz: z.literal(LIVE_MEETING_STT_SAMPLE_RATE_HZ),
  channels: z.literal(1),
  audioBase64: z.base64().min(1),
});

export const SpokenSummarySchema = DescriptionSchema.max(240)
  .regex(
    /^[\p{Script=Han}0-9，。？！、；：\u201c\u201d\u2018\u2019（）…—\x20]+$/u,
    "Plain spoken Chinese only",
  )
  .refine((text) => {
    const count = text.match(/\p{Script=Han}/gu)?.length ?? 0;
    return count >= LIVE_MEETING_SPOKEN_MIN_HAN && count <= LIVE_MEETING_SPOKEN_MAX_HAN;
  }, "Spoken summary must contain 80 to 120 Han characters");

const target = { ...room, seatId: IdSchema, botId: IdSchema };
const turn = { ...target, turnId: IdSchema, speakingFencingEpoch: CountSchema };
export const SpeakCommandSchema = z
  .object({
    ...turn,
    spoken_summary: SpokenSummarySchema,
  })
  .strict();
export type SpeakCommand = z.infer<typeof SpeakCommandSchema>;

// Bind cancellation to the specific lock holder so a delayed interrupt cannot
// stop a subsequent turn by the same bot.
export const InterruptCommandSchema = z
  .object({
    ...turn,
    reason: z.enum(["stop", "owner_offline", "owner_left", "revoked", "evicted", "ended"]),
  })
  .strict();
export type InterruptCommand = z.infer<typeof InterruptCommandSchema>;

export const AttachRoomCommandSchema = z
  .object({
    ...room,
    roomName: IdSchema,
    token: z.string().regex(/^\S+$/),
  })
  .strict();
export const EvictBotCommandSchema = z.object(target).strict();
export const CloseRoomCommandSchema = z.object(room).strict();
export const BridgeCommandResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }).strict(),
  z.object({ ok: z.literal(false), code: z.literal("TTS_UNAVAILABLE") }).strict(),
]);

export const BridgeHealthSchema = z
  .object({
    status: z.enum(["ok", "degraded"]),
    activeRooms: CountSchema,
  })
  .strict();
export const BridgeRoomMetricsSchema = z
  .object({
    ...room,
    stt_worker_count: CountSchema,
    active_speaking_bots: CountSchema,
  })
  .strict();
export const BridgeMetricsSchema = z.object({ rooms: z.array(BridgeRoomMetricsSchema) }).strict();

// Telemetry must still parse violations so the monitor can report the room.
export function isLiveMeetingRoomHealthy(metrics: z.infer<typeof BridgeRoomMetricsSchema>) {
  return (
    metrics.stt_worker_count === LIVE_MEETING_STT_WORKERS_PER_ROOM &&
    metrics.active_speaking_bots <= LIVE_MEETING_MAX_SPEAKING_BOTS
  );
}
