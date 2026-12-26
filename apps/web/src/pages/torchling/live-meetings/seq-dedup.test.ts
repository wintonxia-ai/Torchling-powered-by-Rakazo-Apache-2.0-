import type { LiveMeetingTranscript } from "@rakazo/contracts/live-meetings";
import { describe, expect, it } from "vitest";
import { mergeTranscriptChunks } from "./use-livekit-room";

const meetingId = "meeting";

function chunk(seq: number, startedAtMs: number, text = `t${seq}`): LiveMeetingTranscript {
  return {
    meetingId,
    seq,
    trackSid: `track-${seq}`,
    startedAtMs,
    endedAtMs: startedAtMs + 10,
    speakerUserId: "u1",
    speakerName: "夏总",
    text,
  };
}

describe("live meeting transcript seq dedup", () => {
  it("drops duplicate seq on weak reconnect and keeps lastSeq", () => {
    const first = mergeTranscriptChunks(meetingId, 0, [], [chunk(1, 100), chunk(2, 200)]);
    expect(first.lastSeq).toBe(2);
    const replay = mergeTranscriptChunks(meetingId, first.lastSeq, first.transcripts, [
      chunk(1, 100),
      chunk(2, 200),
      chunk(2, 200, "dup"),
    ]);
    expect(replay.transcripts.map((row) => row.seq)).toEqual([1, 2]);
    expect(replay.lastSeq).toBe(2);
  });

  it("holds a gap instead of skipping missing seq", () => {
    const merged = mergeTranscriptChunks(meetingId, 0, [], [chunk(1, 100), chunk(3, 300)]);
    expect(merged.lastSeq).toBe(1);
    expect(merged.pending.map((row) => row.seq)).toEqual([3]);
    const filled = mergeTranscriptChunks(meetingId, merged.lastSeq, merged.transcripts, [
      chunk(2, 200),
      chunk(3, 300),
    ]);
    expect(filled.lastSeq).toBe(3);
    expect(filled.transcripts.map((row) => row.seq)).toEqual([1, 2, 3]);
  });

  it("reorders display by startedAtMs after seq catch-up", () => {
    const merged = mergeTranscriptChunks(meetingId, 0, [], [chunk(1, 300), chunk(2, 100)]);
    expect(merged.display.map((row) => row.seq)).toEqual([2, 1]);
  });

  it("rejects a chunk from another meeting", () => {
    expect(() =>
      mergeTranscriptChunks(meetingId, 0, [], [{ ...chunk(1, 100), meetingId: "other" }]),
    ).toThrow(/another meeting/);
  });

  it("keeps pending rows for the next merge until the gap is filled", () => {
    const first = mergeTranscriptChunks(meetingId, 0, [], [chunk(1, 100), chunk(3, 300)]);
    expect(first.pending.map((row) => row.seq)).toEqual([3]);
    const filled = mergeTranscriptChunks(
      meetingId,
      first.lastSeq,
      first.transcripts,
      [chunk(2, 200)],
      first.pending,
    );
    expect(filled.lastSeq).toBe(3);
    expect(filled.pending).toEqual([]);
    expect(filled.transcripts.map((row) => row.seq)).toEqual([1, 2, 3]);
  });
});
