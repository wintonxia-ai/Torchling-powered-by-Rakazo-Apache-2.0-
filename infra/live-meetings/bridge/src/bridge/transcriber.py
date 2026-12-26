# SPDX-License-Identifier: Apache-2.0
import asyncio
import base64
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from .auth import valid_id
from .vad import MAX_MS, RATE, Segment

API_BASE = "/api/v1/live-meetings/bridge"
TRANSCRIBE = API_BASE + "/transcribe"
TRANSCRIPT = API_BASE + "/transcript"
SYNTHESIZE = API_BASE + "/synthesize"
Post = Callable[[str, dict], Awaitable[dict | bytes]]
log = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class Track:
    meeting_id: str
    room_sid: str
    identity: str
    sid: str


class SharedTranscriber:
    """One serial consumer per room. The room manager owns its lifetime."""

    def __init__(self, meeting_id: str, room_sid: str, post: Post, capacity: int):
        if not valid_id(meeting_id) or not valid_id(room_sid) or capacity < 1:
            raise ValueError("invalid room binding")
        self._room = (meeting_id, room_sid)
        self._post = post
        self._queue: asyncio.Queue[tuple[Track, Segment]] = asyncio.Queue(capacity)
        self._seq = 0
        self._closed = False
        self.dropped = 0
        self.errors = 0
        self._task = asyncio.create_task(self._consume(), name="shared-stt")

    @property
    def stt_worker_count(self) -> int:
        return int(not self._task.done() and not self._closed)

    def submit(self, track: Track, segment: Segment) -> bool:
        if (
            track.identity.startswith("bot:")
            or not valid_id(track.identity)
            or not valid_id(track.sid)
            or self._room != (track.meeting_id, track.room_sid)
            or not self.stt_worker_count
            or segment.started_at_ms < 0
            or not 0 < segment.ended_at_ms - segment.started_at_ms <= MAX_MS
            or not segment.pcm
            or len(segment.pcm) % 2
            or len(segment.pcm) > RATE * 2 * MAX_MS // 1000
        ):
            return False
        try:
            self._queue.put_nowait((track, segment))
        except asyncio.QueueFull:
            self.dropped += 1
            log.warning("room STT queue full, discarded segment")
            return False
        return True

    async def _consume(self) -> None:
        while True:
            track, segment = await self._queue.get()
            try:
                await self._process(track, segment)
            except (OSError, ValueError, RuntimeError):
                self.errors += 1
                log.warning("STT request failed")
            finally:
                self._queue.task_done()

    async def _process(self, track: Track, segment: Segment) -> None:
        meta = {
            "meetingId": track.meeting_id,
            "roomSid": track.room_sid,
            "participantIdentity": track.identity,
            "trackSid": track.sid,
            "startedAtMs": segment.started_at_ms,
            "endedAtMs": segment.ended_at_ms,
            "seq": self._seq + 1,
        }
        result = await self._post(
            TRANSCRIBE,
            {
                **meta,
                "encoding": "pcm_s16le",
                "sampleRateHz": RATE,
                "channels": 1,
                "audioBase64": base64.b64encode(segment.pcm).decode("ascii"),
            },
        )
        text = result.get("text") if isinstance(result, dict) else None
        if not isinstance(text, str) or "\0" in text or len(text.encode("utf-16-le")) > 131072:
            raise ValueError("invalid recognition response")
        if not text.strip():
            return
        # Never forward provider assertions. API binds the live roster, persists
        # and broadcasts the authoritative transcript.final on its data channel.
        final = {**meta, "text": text.strip()}
        delay = 0.25
        while not self._closed:
            try:
                await self._post(TRANSCRIPT, final)
            except (OSError, RuntimeError):
                # Unknown commit outcome: never reuse this sequence for a
                # different utterance. A retry has a new MAC and the same body.
                self.errors += 1
                log.warning("transcript acknowledgement pending")
                await asyncio.sleep(delay)
                delay = min(5.0, delay * 2)
            else:
                self._seq += 1
                return

    async def drain(self) -> None:
        await self._queue.join()

    async def close(self) -> None:
        self._closed = True
        self._task.cancel()
        await asyncio.gather(self._task, return_exceptions=True)
        while not self._queue.empty():
            self._queue.get_nowait()
            self._queue.task_done()
