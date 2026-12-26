import { z } from "zod";
import {
  CountSchema,
  DecimalSchema,
  DescriptionSchema,
  IdSchema,
  UtcSchema,
  unique,
} from "../stage-a/common.js";
import {
  LIVE_MEETING_MAX_BOTS_PER_ROOM,
  LIVE_MEETING_MAX_PEOPLE_PER_ROOM,
  LIVE_MEETING_TOKEN_MAX_TTL_SECONDS,
  LIVE_MEETING_TOKEN_MIN_TTL_SECONDS,
} from "./constants.js";
import {
  LiveMeetingBotSeatSchema,
  LiveMeetingSeatSchema,
  LiveMeetingTranscriptSchema,
} from "./realtime.js";
import {
  LiveMeetingEligibilityReasonCodeSchema,
  LiveMeetingRoomStateSchema,
} from "./state-machine.js";

export const LIVE_MEETING_API_BASE = "/api/v1/torchling/live-meetings";
const room = `${LIVE_MEETING_API_BASE}/:meetingId`;
export const LIVE_MEETING_ENDPOINTS = {
  create: LIVE_MEETING_API_BASE,
  resolveNumber: `${LIVE_MEETING_API_BASE}/resolve-number`,
  preJoin: `${room}/pre-join`,
  join: `${room}/join`,
  bringBot: `${room}/bots`,
  renewToken: `${room}/token/renew`,
  speak: `${room}/speak`,
  publishPreview: `${room}/publish-preview`,
  stop: `${room}/stop`,
  evictBot: `${room}/evict-bot`,
  leave: `${room}/leave`,
  end: `${room}/end`,
  transcripts: `${room}/transcripts`,
  history: `${LIVE_MEETING_API_BASE}/history`,
  decisions: `${room}/decisions`,
} as const;

export const LiveMeetingParamsSchema = z.object({ meetingId: IdSchema }).strict();
export const LiveMeetingNumberSchema = z.string().regex(/^[0-9]{9}$/);
export const LiveMeetingTokenTtlSchema = CountSchema.min(LIVE_MEETING_TOKEN_MIN_TTL_SECONDS).max(
  LIVE_MEETING_TOKEN_MAX_TTL_SECONDS,
);
export const LiveMeetingDeliveryModeSchema = z.enum([
  "private_preview",
  "card_only",
  "voice_and_card",
]);
export type LiveMeetingDeliveryMode = z.infer<typeof LiveMeetingDeliveryModeSchema>;
const publicMode = LiveMeetingDeliveryModeSchema.exclude(["private_preview"]);
const label = DescriptionSchema.trim().min(1).max(256);
const empty = z.object({}).strict();
const ok = z.object({ ok: z.literal(true) }).strict();

export const CreateLiveMeetingRequestSchema = z
  .object({
    title: label,
    spaceId: IdSchema,
    groupId: IdSchema.optional(),
    calendarEventId: IdSchema.optional(),
    scheduledAt: UtcSchema.optional(),
  })
  .strict();
export const LiveMeetingSummarySchema = z
  .object({
    meetingId: IdSchema,
    meetingNumber: LiveMeetingNumberSchema,
    title: label,
    spaceId: IdSchema,
    hostUserId: IdSchema,
    groupId: IdSchema.nullable(),
    calendarEventId: IdSchema.nullable(),
    state: LiveMeetingRoomStateSchema,
    scheduledAt: UtcSchema.nullable(),
    startedAt: UtcSchema.nullable(),
    endedAt: UtcSchema.nullable(),
    humanCount: CountSchema.max(LIVE_MEETING_MAX_PEOPLE_PER_ROOM),
    botCount: CountSchema.max(LIVE_MEETING_MAX_BOTS_PER_ROOM),
    minutesFileId: IdSchema.nullable(),
  })
  .strict();
export type LiveMeetingSummary = z.infer<typeof LiveMeetingSummarySchema>;

// Resolve before pre-join. The meeting number is a locator, never a credential.
export const ResolveLiveMeetingNumberRequestSchema = z
  .object({ meetingNumber: LiveMeetingNumberSchema })
  .strict();
const bot = { botId: IdSchema, name: label };
export const LiveMeetingBotEligibilitySchema = z.discriminatedUnion("eligible", [
  z
    .object({ ...bot, eligible: z.literal(true), reasonCode: z.null(), humanReasonZh: z.null() })
    .strict(),
  z
    .object({
      ...bot,
      eligible: z.literal(false),
      reasonCode: LiveMeetingEligibilityReasonCodeSchema,
      humanReasonZh: label,
    })
    .strict(),
]);
export type LiveMeetingBotEligibility = z.infer<typeof LiveMeetingBotEligibilitySchema>;
export const LiveMeetingPreJoinResponseSchema = z
  .object({
    meeting: LiveMeetingSummarySchema,
    bots: z.array(LiveMeetingBotEligibilitySchema),
    ttsAvailable: z.boolean(),
  })
  .strict();

// At most one selection. The authenticated session supplies user, seat and owner;
// the server rechecks both grants even after a successful pre-join.
export const JoinLiveMeetingRequestSchema = z.object({ botId: IdSchema.optional() }).strict();
export const BringBotRequestSchema = z.object({ botId: IdSchema }).strict();
export const LiveMeetingTokenResponseSchema = z
  .object({
    token: z.string().min(1).regex(/^\S+$/),
    serverUrl: z.url({ protocol: /^wss?$/ }),
    participantIdentity: IdSchema,
    expiresAt: UtcSchema,
    ttlSeconds: LiveMeetingTokenTtlSchema,
  })
  .strict();
export const JoinLiveMeetingResponseSchema = z
  .object({
    meeting: LiveMeetingSummarySchema,
    connection: LiveMeetingTokenResponseSchema,
    seats: z
      .array(LiveMeetingSeatSchema)
      .max(LIVE_MEETING_MAX_PEOPLE_PER_ROOM + LIVE_MEETING_MAX_BOTS_PER_ROOM),
    ttsAvailable: z.boolean(),
  })
  .strict()
  .refine(({ seats }) => {
    const bots = seats.filter((seat) => seat.kind === "bot");
    const humans = seats.filter((seat) => seat.kind === "human");
    return (
      bots.length <= LIVE_MEETING_MAX_BOTS_PER_ROOM &&
      humans.length <= LIVE_MEETING_MAX_PEOPLE_PER_ROOM &&
      unique(seats.map((seat) => seat.seatId)) &&
      unique(humans.map((seat) => seat.userId)) &&
      unique(bots.map((seat) => seat.botId)) &&
      unique(bots.map((seat) => seat.broughtByUserId))
    );
  }, "Duplicate or over-capacity roster");

// Match the Idempotency-Key header. Bind consumption to the active session and
// current seat on the server. A private prompt is never a public turn input.
const idempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{1,256}$/);
export const SpeakRequestSchema = z.discriminatedUnion("deliveryMode", [
  z
    .object({
      idempotencyKey,
      deliveryMode: z.literal("private_preview"),
      privatePrompt: DescriptionSchema.trim().min(1).optional(),
    })
    .strict(),
  z.object({ idempotencyKey, deliveryMode: publicMode }).strict(),
]);
export type SpeakRequest = z.infer<typeof SpeakRequestSchema>;
export const PublishPreviewRequestSchema = z
  .object({
    turnId: IdSchema,
    deliveryMode: publicMode,
    idempotencyKey,
  })
  .strict();
export type PublishPreviewRequest = z.infer<typeof PublishPreviewRequestSchema>;
export const LiveMeetingTurnResponseSchema = z
  .object({
    turnId: IdSchema,
    deliveryMode: LiveMeetingDeliveryModeSchema,
    degradedReason: z.literal("TTS_UNAVAILABLE").nullable(),
  })
  .strict()
  .refine(
    ({ deliveryMode, degradedReason }) => degradedReason === null || deliveryMode === "card_only",
    "TTS fallback requires a card-only turn",
  );
export const PublishPreviewResponseSchema = LiveMeetingTurnResponseSchema.safeExtend({
  deliveryMode: publicMode,
});

// Hosts may target a bot for moderation. A speak request cannot target a bot.
export const StopLiveMeetingBotRequestSchema = z
  .object({ botId: IdSchema, turnId: IdSchema })
  .strict();
export const EvictLiveMeetingBotRequestSchema = z.object({ botId: IdSchema }).strict();

// Accept canonical decimal query parameters without coercing blanks, booleans or arrays.
export const LiveMeetingTranscriptsQuerySchema = z
  .object({
    lastSeq: z.union([CountSchema, DecimalSchema.transform(Number).pipe(CountSchema)]),
  })
  .strict();
export const LiveMeetingTranscriptsResponseSchema = z
  .object({
    transcripts: z.array(LiveMeetingTranscriptSchema),
    hasMore: z.boolean(),
  })
  .strict();
export const LiveMeetingHistoryQuerySchema = z.object({ cursor: IdSchema.optional() }).strict();
export const LiveMeetingHistoryResponseSchema = z
  .object({
    meetings: z.array(LiveMeetingSummarySchema),
    nextCursor: IdSchema.nullable(),
  })
  .strict();
export const LiveMeetingDecisionsResponseSchema = z
  .object({
    decisions: z.array(
      z
        .object({
          decisionId: IdSchema,
          workDecisionId: IdSchema,
          title: label,
          summary: DescriptionSchema,
        })
        .strict(),
    ),
  })
  .strict();

// For GET, request means query. For POST, it means the JSON body. Room paths
// use LiveMeetingParamsSchema independently of either input.
export const LIVE_MEETING_OPERATIONS = {
  create: {
    method: "POST",
    request: CreateLiveMeetingRequestSchema,
    response: LiveMeetingSummarySchema,
  },
  resolveNumber: {
    method: "POST",
    request: ResolveLiveMeetingNumberRequestSchema,
    response: LiveMeetingSummarySchema,
  },
  preJoin: { method: "GET", request: empty, response: LiveMeetingPreJoinResponseSchema },
  join: {
    method: "POST",
    request: JoinLiveMeetingRequestSchema,
    response: JoinLiveMeetingResponseSchema,
  },
  bringBot: { method: "POST", request: BringBotRequestSchema, response: LiveMeetingBotSeatSchema },
  renewToken: { method: "POST", request: empty, response: LiveMeetingTokenResponseSchema },
  speak: { method: "POST", request: SpeakRequestSchema, response: LiveMeetingTurnResponseSchema },
  publishPreview: {
    method: "POST",
    request: PublishPreviewRequestSchema,
    response: PublishPreviewResponseSchema,
  },
  stop: { method: "POST", request: StopLiveMeetingBotRequestSchema, response: ok },
  evictBot: { method: "POST", request: EvictLiveMeetingBotRequestSchema, response: ok },
  leave: { method: "POST", request: empty, response: ok },
  end: { method: "POST", request: empty, response: ok },
  transcripts: {
    method: "GET",
    request: LiveMeetingTranscriptsQuerySchema,
    response: LiveMeetingTranscriptsResponseSchema,
  },
  history: {
    method: "GET",
    request: LiveMeetingHistoryQuerySchema,
    response: LiveMeetingHistoryResponseSchema,
  },
  decisions: { method: "GET", request: empty, response: LiveMeetingDecisionsResponseSchema },
} as const satisfies Record<
  keyof typeof LIVE_MEETING_ENDPOINTS,
  { method: "POST" | "GET"; request: z.ZodType; response: z.ZodType }
>;

export type LiveMeetingOperation = keyof typeof LIVE_MEETING_OPERATIONS;
export type LiveMeetingRequest<K extends LiveMeetingOperation> = z.infer<
  (typeof LIVE_MEETING_OPERATIONS)[K]["request"]
>;
export type LiveMeetingResponse<K extends LiveMeetingOperation> = z.infer<
  (typeof LIVE_MEETING_OPERATIONS)[K]["response"]
>;
