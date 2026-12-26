# SPDX-License-Identifier: Apache-2.0
import asyncio
import logging
import time
from collections.abc import Callable, Coroutine

from livekit import rtc

from .auth import valid_id
from .config import Config
from .transcriber import Post, SharedTranscriber, Track
from .tts_speaker import Refused, TtsSpeaker
from .vad import RATE, SileroModel, TrackVad

log = logging.getLogger(__name__)
AUDIO = rtc.TrackKind.KIND_AUDIO


class LiveOutput:
    """Per-turn publication on the token-bound bridge, never a room audio mix."""

    def __init__(self, participant, bot_id: str, spawn: Callable):
        self._participant = participant
        self._spawn = spawn
        self._source = rtc.AudioSource(RATE, 1, queue_size_ms=40)
        self._track = rtc.LocalAudioTrack.create_audio_track("bot:" + bot_id, self._source)
        self._publication = None

    async def open(self):
        options = rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        self._publication = asyncio.create_task(
            self._participant.publish_track(self._track, options)
        )
        # A cancellation during publish must still unpublish the eventual SID.
        await asyncio.shield(self._publication)

    async def push(self, pcm: bytes):
        await self._source.capture_frame(rtc.AudioFrame(pcm, RATE, 1, len(pcm) // 2))

    async def drain(self):
        await self._source.wait_for_playout()

    def stop(self):
        try:
            self._source.clear_queue()
            self._track.mute()
        finally:
            self._spawn(self._dispose())

    async def _dispose(self):
        try:
            async with asyncio.timeout(5):
                if self._publication:
                    publication = await self._publication
                    await self._participant.unpublish_track(publication.sid)
        finally:
            await self._source.aclose()


class Room:
    def __init__(self, command, manager):
        self.meeting_id = command["meetingId"]
        self.sid = command["roomSid"]
        self.name = command["roomName"]
        self.manager = manager
        self.rtc = manager.create_room()
        self.transcriber: SharedTranscriber | None = None
        self.readers: dict[Track, asyncio.Task] = {}
        self.background: set[asyncio.Task] = set()
        self.speaker = TtsSpeaker(
            self.meeting_id,
            self.sid,
            manager.post,
            lambda bot_id: LiveOutput(self.rtc.local_participant, bot_id, self._spawn),
        )
        self.closing: asyncio.Task | None = None
        self.connecting: asyncio.Task | None = None
        self.failed = False

    def _spawn(self, coro: Coroutine) -> asyncio.Task:
        task = asyncio.create_task(coro)
        self.background.add(task)

        def done(job):
            self.background.discard(job)
            if not job.cancelled() and job.exception():
                self.failed = True
                log.error("media stream or cleanup failed")

        task.add_done_callback(done)
        return task

    @property
    def ready(self):
        return self.transcriber is not None and self.closing is None

    async def connect(self, token: str):
        self.rtc.on("track_published", self._published)
        self.rtc.on("track_subscribed", self._subscribed)
        self.rtc.on("track_unsubscribed", self._unsubscribed)
        self.rtc.on("participant_disconnected", self._left)
        self.rtc.on("disconnected", lambda *_: self.stop())
        # Never carry audio, queued frames or provenance onto a replacement SID.
        self.rtc.on("reconnecting", lambda *_: self.stop())
        config = self.manager.config
        async with asyncio.timeout(15):
            await self.rtc.connect(config.livekit_url, token, rtc.RoomOptions(auto_subscribe=False))
            if await self.rtc.sid != self.sid or self.rtc.name != self.name or self.closing:
                raise Refused
        self.transcriber = SharedTranscriber(
            self.meeting_id, self.sid, self.manager.post, config.queue_size
        )
        for participant in self.rtc.remote_participants.values():
            for publication in participant.track_publications.values():
                self._published(publication, participant)

    def _human_audio(self, publication, participant):
        return (
            self.ready
            and not participant.identity.startswith("bot:")
            and valid_id(participant.identity)
            and valid_id(publication.sid)
            and publication.kind == AUDIO
            and self.rtc.remote_participants.get(participant.identity) is participant
            and participant.track_publications.get(publication.sid) is publication
        )

    def _published(self, publication, participant):
        if self._human_audio(publication, participant):
            publication.set_subscribed(True)

    def _subscribed(self, track, publication, participant):
        if (
            not self._human_audio(publication, participant)
            or track.kind != AUDIO
            or track.sid != publication.sid
            or publication.track is not track
        ):
            publication.set_subscribed(False)
            return
        key = Track(self.meeting_id, self.sid, participant.identity, publication.sid)
        if key not in self.readers:
            self.readers[key] = self._spawn(self._read(key, track))

    async def _read(self, key, track):
        stream = rtc.AudioStream(
            track, sample_rate=RATE, num_channels=1, capacity=32, frame_size_ms=20
        )
        vad = None
        events = aiter(stream)
        try:
            while True:
                try:
                    async with asyncio.timeout(0.5 if vad else None):
                        event = await anext(events)
                except StopAsyncIteration:
                    break
                except TimeoutError:
                    # A muted publication may stop producing PCM entirely.
                    if vad and self.ready:
                        for segment in vad.finish():
                            self.transcriber.submit(key, segment)
                    vad = None
                    continue
                if not self.ready or self.readers.get(key) is not asyncio.current_task():
                    break
                frame = event.frame
                if frame.sample_rate != RATE or frame.num_channels != 1:
                    raise ValueError("unexpected audio format")
                if not vad:
                    start = time.time_ns() // 1_000_000 - frame.samples_per_channel * 1000 // RATE
                    vad = TrackVad(self.manager.model.detector(), start)
                for segment in await asyncio.to_thread(vad.feed, bytes(frame.data)):
                    if self.ready:
                        self.transcriber.submit(key, segment)
            if self.ready and vad:
                for segment in vad.finish():
                    self.transcriber.submit(key, segment)
        finally:
            if self.readers.get(key) is asyncio.current_task():
                del self.readers[key]
            await stream.aclose()

    def _unsubscribed(self, track, publication, participant):
        key = Track(self.meeting_id, self.sid, participant.identity, publication.sid)
        if job := self.readers.pop(key, None):
            job.cancel()

    def _left(self, participant):
        for key in list(self.readers):
            if key.identity == participant.identity:
                self.readers.pop(key).cancel()
        if not any(
            not p.identity.startswith("bot:") for p in self.rtc.remote_participants.values()
        ):
            self.stop()

    def stop(self):
        if not self.closing:
            self.closing = asyncio.create_task(self._disconnect())
            self.speaker.close()
            for job in self.readers.values():
                job.cancel()
        return self.closing

    async def _disconnect(self):
        try:
            if self.connecting and not self.connecting.done():
                self.connecting.cancel()
                await asyncio.gather(self.connecting, return_exceptions=True)
            if self.transcriber:
                await self.transcriber.close()
            try:
                async with asyncio.timeout(6):
                    await asyncio.gather(*self.background, return_exceptions=True)
            except TimeoutError:
                log.warning("room media cleanup timed out")
            await self.rtc.disconnect()
        finally:
            self.manager.rooms.pop(self.meeting_id, None)


class RoomManager:
    """One process per deployment. Reserve both identifiers before the first await."""

    def __init__(self, config: Config, post: Post, model: SileroModel, create_room=rtc.Room):
        self.config = config
        self.post = post
        self.model = model
        self.create_room = create_room
        self.rooms: dict[str, Room] = {}
        self._ended: dict[str, float] = {}

    def get(self, command):
        room = self.rooms.get(command["meetingId"])
        if not room or room.sid != command["roomSid"] or room.closing:
            raise Refused
        return room

    async def attach(self, command):
        now = time.monotonic()
        self._ended = {sid: until for sid, until in self._ended.items() if until > now}
        if command["roomSid"] in self._ended:
            raise Refused
        if command["meetingId"] in self.rooms:
            room = self.get(command)
            if room.name != command["roomName"] or not room.ready:
                raise Refused
            return
        if len(self.rooms) >= self.config.max_rooms or any(
            r.sid == command["roomSid"] or r.name == command["roomName"]
            for r in self.rooms.values()
        ):
            raise Refused
        room = Room(command, self)
        self.rooms[room.meeting_id] = room
        room.connecting = asyncio.create_task(room.connect(command["token"]))
        try:
            await room.connecting
        except asyncio.CancelledError:
            room.stop()
            if asyncio.current_task().cancelling():
                raise
            raise Refused from None
        except Exception:
            await room.stop()
            raise

    async def command(self, path, data):
        if path == "/rooms/attach":
            await self.attach(data)
        else:
            room = self.get(data)
            if path == "/rooms/close":
                # Reject a delayed attach throughout the maximum JWT lifetime.
                self._ended[room.sid] = time.monotonic() + 900
                await asyncio.shield(room.stop())
            elif not room.ready:
                raise Refused
            elif path == "/rooms/speak":
                return await room.speaker.speak(data)
            elif path == "/rooms/interrupt":
                room.speaker.interrupt(data)
            elif path == "/rooms/evict":
                room.speaker.evict(data)
            else:
                raise Refused
        return {"ok": True}

    def metrics(self):
        return {
            "rooms": [
                {
                    "meetingId": room.meeting_id,
                    "roomSid": room.sid,
                    "stt_worker_count": room.transcriber.stt_worker_count,
                    "active_speaking_bots": room.speaker.active_speaking_bots,
                }
                for room in self.rooms.values()
                if room.ready
            ]
        }

    def health(self):
        rooms = [room for room in self.rooms.values() if room.ready]
        degraded = any(
            r.failed
            or r.transcriber.stt_worker_count != 1
            or r.transcriber.errors
            or r.transcriber.dropped
            for r in rooms
        )
        return {"status": "degraded" if degraded else "ok", "activeRooms": len(rooms)}

    async def close(self):
        await asyncio.gather(*(room.stop() for room in list(self.rooms.values())))
