import type {
  LiveMeetingTranscript,
  TranscriptChunkPayload,
} from "@rakazo/contracts/live-meetings";
import {
  LiveMeetingTranscriptSchema,
  TranscriptChunkPayloadSchema,
} from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import type { MeetingActor, Query } from "./external-identity.js";

const seats = "torchling_governance.a_live_meeting_seats";
const rooms = "torchling_governance.a_live_meetings";
const finals = "torchling_governance.a_live_meeting_transcripts";

export async function requireAttendance(tx: Query, meetingId: string) {
  const { rowCount } = await tx.query(
    `SELECT FROM ${rooms} m WHERE m.meeting_id=$1 AND
    torchling_governance.live_attended(m.meeting_id) AND
    (m.state='ended' OR EXISTS(SELECT FROM ${seats} s WHERE s.meeting_id=m.meeting_id
     AND s.user_id=current_setting('app.user_id') AND s.state='listening' AND s.disconnected_at IS NULL))`,
    [meetingId],
  );
  if (!rowCount) throw new ClientError("FORBIDDEN", "仅本场参会人可以查看");
}

export async function readTranscripts(tx: Query, meetingId: string, lastSeq: number) {
  await requireAttendance(tx, meetingId);
  const { rows } = await tx.query<LiveMeetingTranscript>(
    `SELECT meeting_id AS "meetingId",seq::float8 AS seq,
    track_sid AS "trackSid",started_at_ms::float8 AS "startedAtMs",ended_at_ms::float8 AS "endedAtMs",
    speaker_user_id AS "speakerUserId",speaker_name AS "speakerName",text
    FROM ${finals} WHERE meeting_id=$1 AND seq>$2 ORDER BY seq LIMIT 101`,
    [meetingId, lastSeq],
  );
  return {
    transcripts: rows.slice(0, 100).map((x) => LiveMeetingTranscriptSchema.parse(x)),
    hasMore: rows.length > 100,
  };
}

type Track = Pick<
  TranscriptChunkPayload,
  "meetingId" | "roomSid" | "participantIdentity" | "trackSid"
>;
export async function resolveTrack(tx: Query, input: Track) {
  const {
    rows: [speaker],
  } = await tx.query<{ speakerUserId: string; speakerName: string }>(
    `
    SELECT s.user_id AS "speakerUserId",s.display_name AS "speakerName" FROM ${rooms} m
    JOIN ${seats} s USING(meeting_id) JOIN public.space_members sm
      ON sm."organizationId"=s.org_id AND sm."spaceId"=s.space_id AND sm."userId"=s.user_id
    JOIN public."user" u ON u.id=s.user_id AND u."deactivatedAt" IS NULL
    WHERE m.meeting_id=$1 AND m.room_sid=$2 AND m.state='active'
      AND 'human:'||s.seat_id::text=$3 AND s.seat_kind='human' AND s.disconnected_at IS NULL
      AND s.state='listening' AND $4=ANY(s.track_sids) FOR SHARE OF m,s`,
    [input.meetingId, input.roomSid, input.participantIdentity, input.trackSid],
  );
  if (!speaker) throw new ClientError("FORBIDDEN", "音轨与当前会议不匹配");
  return speaker;
}

export async function appendTranscript(tx: Query, a: MeetingActor, input: TranscriptChunkPayload) {
  const chunk = TranscriptChunkPayloadSchema.parse(input);
  const { meetingId, trackSid, startedAtMs, endedAtMs, text, roomSid } = chunk;
  // A replacement bridge starts its local counter at one. Serialize writers before
  // reading the high-water mark and deduplicate retries by the original audio slice.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1081))", [meetingId]);
  const speaker = await resolveTrack(tx, chunk);
  const {
    rows: [position],
  } = await tx.query<{ seq: number; duplicate: boolean }>(
    `SELECT (COALESCE(MAX(seq),0)+1)::float8 AS seq,
      EXISTS (SELECT FROM ${finals} WHERE meeting_id=$1 AND room_sid=$2
        AND track_sid=$3 AND started_at_ms=$4 AND ended_at_ms=$5) AS duplicate
      FROM ${finals} WHERE meeting_id=$1`,
    [meetingId, roomSid, trackSid, startedAtMs, endedAtMs],
  );
  if (!position) throw Error("无法分配转写序号");
  if (position.duplicate) return null;
  const { seq } = position;
  const value = LiveMeetingTranscriptSchema.parse({
    meetingId,
    seq,
    trackSid,
    startedAtMs,
    endedAtMs,
    text,
    ...speaker,
  });
  const { rowCount } = await tx.query(
    `INSERT INTO ${finals}
    (org_id,space_id,meeting_id,seq,room_sid,speaker_user_id,speaker_name,track_sid,started_at_ms,ended_at_ms,text)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (meeting_id,seq) DO NOTHING`,
    [
      a.orgId,
      a.spaceId,
      meetingId,
      seq,
      roomSid,
      speaker.speakerUserId,
      speaker.speakerName,
      trackSid,
      startedAtMs,
      endedAtMs,
      text,
    ],
  );
  return rowCount ? value : null;
}
