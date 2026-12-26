import { z } from "zod";
import { CountSchema, DescriptionSchema, IdSchema, UtcSchema } from "../stage-a/common.js";
import {
  LiveMeetingEligibilityReasonCodeSchema,
  LiveMeetingSeatStateSchema,
} from "./state-machine.js";

const displayText = DescriptionSchema.trim().min(1);
const sequence = CountSchema.positive();

export const LiveMeetingBotSeatSchema = z
  .object({
    kind: z.literal("bot"),
    seatId: IdSchema,
    botId: IdSchema,
    name: displayText,
    broughtByUserId: IdSchema,
    state: LiveMeetingSeatStateSchema,
  })
  .strict();
export const LiveMeetingSeatSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("human"),
      seatId: IdSchema,
      userId: IdSchema,
      name: displayText,
      state: LiveMeetingSeatStateSchema.extract([
        "joining",
        "admitted",
        "listening",
        "evicted",
        "left",
      ]),
    })
    .strict(),
  LiveMeetingBotSeatSchema,
]);
export type LiveMeetingSeat = z.infer<typeof LiveMeetingSeatSchema>;

// The bridge and browser share time and ordering semantics. The API resolves the
// human speaker from the authenticated track before projecting a public final.
export const TranscriptSegmentSchema = z
  .object({
    meetingId: IdSchema,
    seq: sequence,
    trackSid: IdSchema,
    startedAtMs: CountSchema,
    endedAtMs: CountSchema,
  })
  .strict()
  .refine(({ startedAtMs, endedAtMs }) => endedAtMs > startedAtMs, "Invalid transcript interval");

export const LiveMeetingTranscriptSchema = TranscriptSegmentSchema.safeExtend({
  speakerUserId: IdSchema,
  speakerName: displayText,
  text: displayText,
});
export type LiveMeetingTranscript = z.infer<typeof LiveMeetingTranscriptSchema>;

export const LiveMeetingVisualCardSchema = z
  .object({
    title: displayText,
    body: displayText,
    references: z.array(z.object({ fileId: IdSchema, label: displayText }).strict()),
  })
  .strict();
export type LiveMeetingVisualCard = z.infer<typeof LiveMeetingVisualCardSchema>;

const event = { meetingId: IdSchema, seq: sequence };
const turn = { ...event, botId: IdSchema, turnId: IdSchema };
const card = { ...turn, visual_card: LiveMeetingVisualCardSchema };

// Only accept server-originated packets. Private previews require a unicast
// destination resolved from the frozen owner, including any tool progress.
export const LiveMeetingFrameSchema = z.discriminatedUnion("type", [
  LiveMeetingTranscriptSchema.safeExtend({ type: z.literal("transcript.final") }),
  z.object({ ...event, type: z.literal("seat.state"), seat: LiveMeetingSeatSchema }).strict(),
  z.object({ ...card, type: z.literal("bot.card") }).strict(),
  z
    .object({
      ...card,
      type: z.literal("bot.private_preview"),
      recipientUserId: IdSchema,
    })
    .strict(),
  z
    .object({
      ...turn,
      type: z.literal("bot.tool_progress"),
      recipientUserId: IdSchema.nullable(),
      tool: z.enum(["space_list", "space_read"]),
      status: z.enum(["started", "completed", "failed"]),
    })
    .strict(),
  z
    .object({
      ...event,
      type: z.literal("meeting.revoked"),
      seatId: IdSchema,
      reasonCode: z.union([
        LiveMeetingEligibilityReasonCodeSchema,
        z.enum(["EVICTED", "OWNER_LEFT", "OWNER_OFFLINE"]),
      ]),
    })
    .strict(),
  z.object({ ...event, type: z.literal("meeting.ended"), endedAt: UtcSchema }).strict(),
]);
export type LiveMeetingFrame = z.infer<typeof LiveMeetingFrameSchema>;

// Only transcript.final consumes the durable meeting transcript sequence. Other
// events carry a separate, per-recipient event sequence and never move lastSeq.
// Merge pending + REST + DataChannel finals. Keep a gap for the next fetch
// instead of acknowledging out-of-order rows and losing the missing text.
export function reconcileLiveMeetingTranscripts(
  meetingId: string,
  lastSeq: number,
  chunks: readonly LiveMeetingTranscript[],
) {
  let cursor = CountSchema.parse(lastSeq);
  const outstanding = new Map<number, LiveMeetingTranscript>();
  for (const chunk of chunks) {
    if (chunk.meetingId !== meetingId) throw new Error("Transcript belongs to another meeting");
    if (chunk.seq > cursor && !outstanding.has(chunk.seq)) outstanding.set(chunk.seq, chunk);
  }
  const ready: LiveMeetingTranscript[] = [];
  const pending: LiveMeetingTranscript[] = [];
  for (const row of [...outstanding.values()].sort((a, b) => a.seq - b.seq)) {
    if (row.seq === cursor + 1) {
      ready.push(row);
      cursor = row.seq;
    } else {
      pending.push(row);
    }
  }
  return { ready, pending, lastSeq: cursor };
}
