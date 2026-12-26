import { z } from "zod";

export const LiveMeetingSeatStateSchema = z.enum([
  "joining",
  "admitted",
  "listening",
  "queued",
  "inferring",
  "speaking",
  "interrupted",
  "evicted",
  "left",
]);
export type LiveMeetingSeatState = z.infer<typeof LiveMeetingSeatStateSchema>;

export const LiveMeetingRoomStateSchema = z.enum(["scheduled", "active", "ended"]);
export type LiveMeetingRoomState = z.infer<typeof LiveMeetingRoomStateSchema>;

export const LiveMeetingEligibilityReasonCodeSchema = z.enum([
  "NO_EXTERNAL_MAILBOX",
  "MISSING_LIVE_MEETING_SKILL",
  "BOT_ARCHIVED",
  "SPACE_ACCESS_REVOKED",
  "SEAT_LIMIT_REACHED",
]);
export type LiveMeetingEligibilityReasonCode = z.infer<
  typeof LiveMeetingEligibilityReasonCodeSchema
>;

// Interrupt in-flight work before finalizing a departure. A canceled turn can also
// return to listening after the owner reconnects and admission is rechecked.
export const LIVE_MEETING_SEAT_TRANSITIONS: Readonly<
  Record<LiveMeetingSeatState, readonly LiveMeetingSeatState[]>
> = {
  joining: ["admitted", "evicted", "left"],
  admitted: ["listening", "evicted", "left"],
  listening: ["queued", "evicted", "left"],
  // Publishing a prepared preview to voice skips a second inference.
  queued: ["inferring", "speaking", "interrupted"],
  inferring: ["speaking", "listening", "interrupted"],
  speaking: ["listening", "interrupted"],
  interrupted: ["listening", "evicted", "left"],
  evicted: [],
  left: [],
};

export function canTransitionLiveMeetingSeat(
  from: LiveMeetingSeatState,
  to: LiveMeetingSeatState,
): boolean {
  return LIVE_MEETING_SEAT_TRANSITIONS[from].includes(to);
}
