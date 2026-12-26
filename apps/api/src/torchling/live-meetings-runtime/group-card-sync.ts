import { createHash } from "node:crypto";
import type { LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { LiveMeetingSummarySchema } from "@rakazo/contracts/live-meetings";
import { CountSchema, IdSchema } from "@rakazo/contracts/stage-a";

type Binding = {
  orgId: string;
  spaceId: string;
  meetingId: string;
  groupId: string;
  kind: "group" | "direct";
};
export type GroupCard = {
  key: string;
  href: string;
  label: string;
} & (
  | { type: "live"; humanCount: number; botCount: number }
  | { type: "summary"; actionCount: number }
);
export type CardTransport = {
  // Derive the original conversation and verify access at delivery, also for DMs.
  resolve: (meetingId: string) => Promise<Binding | null>;
  upsert: (target: Binding, card: GroupCard) => Promise<void>;
};

const liveCardKey = (meetingId: string) => "live_meeting:" + meetingId;

export async function syncGroupCard(
  transport: CardTransport,
  orgId: string,
  room: LiveMeetingSummary,
  actionCount?: number,
) {
  const meeting = LiveMeetingSummarySchema.parse(room);
  const { meetingId, spaceId, groupId, state, humanCount, botCount } = meeting;
  if (!groupId) return;
  const target = await transport.resolve(meetingId);
  if (
    !target ||
    target.orgId !== IdSchema.parse(orgId) ||
    target.meetingId !== meetingId ||
    target.spaceId !== spaceId ||
    target.groupId !== groupId
  )
    throw Error("会议会话绑定已失效");
  const href = "/w/live-meetings/" + encodeURIComponent(meetingId);
  const key = liveCardKey(meetingId);
  // Links always go through room ACL. Never include the file URL, the meeting
  // title, a transcript or any turn content in a conversation card.
  const binding = { orgId, spaceId, meetingId, groupId, kind: target.kind };
  if (state === "ended") {
    if (!meeting.minutesFileId) throw Error("纪要尚未归档");
    const count = CountSchema.parse(actionCount);
    await transport.upsert(binding, {
      type: "summary",
      key: key + ":summary",
      href,
      label: "会议已结束 · 查看纪要与 " + count + " 项待办",
      actionCount: count,
    });
  } else {
    await transport.upsert(binding, {
      type: "live",
      key,
      href,
      label: "在线会议 · 加入会议",
      humanCount,
      botCount,
    });
  }
}

// Keep message tables immutable. Only the server mints the reserved UUIDv8
// namespace. The same card key always yields the same id on archive replay.
function messageRequestId(key: string) {
  const hex = createHash("sha256").update(key).digest("hex");
  return [
    "1080" + hex.slice(0, 4),
    hex.slice(4, 8),
    "8" + hex.slice(8, 11),
    "a" + hex.slice(11, 14),
    hex.slice(14, 26),
  ].join("-");
}

export function liveGroupMessageId(meetingId: string) {
  return "tlm_" + messageRequestId(liveCardKey(meetingId));
}

export function meetingMessage(room: LiveMeetingSummary, card: GroupCard) {
  const requestId = messageRequestId(card.key);
  const body =
    "LIVE_MEETING_CARD " +
    JSON.stringify({
      meetingId: room.meetingId,
      meetingNumber: room.meetingNumber,
      title: "在线会议",
      humanCount: room.humanCount,
      botCount: room.botCount,
      state: room.state,
      todoCount: card.type === "summary" ? card.actionCount : 0,
    });
  return { requestId, body, mentions: [] };
}
