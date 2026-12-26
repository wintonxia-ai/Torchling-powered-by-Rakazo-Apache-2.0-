# SPDX-License-Identifier: Apache-2.0
import asyncio
import base64
import io
import wave
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

from .transcriber import SYNTHESIZE, Post
from .vad import RATE

FRAME_BYTES = RATE * 2 // 50  # 20 ms
TURN_FIELDS = ("meetingId", "roomSid", "seatId", "botId", "turnId", "speakingFencingEpoch")


class Refused(Exception):
    """Busy, late or revoked request. The API retains control of the public turn."""


class TtsUnavailable(Exception):
    """The enterprise voice proxy has no synthesizer."""


class Output(Protocol):
    async def open(self) -> None: ...
    async def push(self, pcm: bytes) -> None: ...
    async def drain(self) -> None: ...
    def stop(self) -> None: ...


def _pcm(data: bytes | dict) -> bytes:
    if isinstance(data, dict):
        if (
            not isinstance(data.get("audioBase64"), str)
            or data.get("sampleRateHz", RATE) != RATE
            or data.get("channels", 1) != 1
            or data.get("encoding", "pcm_s16le") != "pcm_s16le"
        ):
            raise ValueError("unsupported audio format")
        data = base64.b64decode(data["audioBase64"], validate=True)
    if data.startswith(b"RIFF"):
        with wave.open(io.BytesIO(data)) as source:
            if (source.getnchannels(), source.getframerate(), source.getsampwidth()) != (
                1,
                RATE,
                2,
            ):
                raise ValueError("unsupported wave format")
            data = source.readframes(source.getnframes())
    if not data or len(data) % 2 or len(data) > RATE * 2 * 30:
        raise ValueError("invalid synthesized audio")
    return data


@dataclass(slots=True)
class Playback:
    key: tuple
    task: asyncio.Task | None = None
    output: Output | None = None


class TtsSpeaker:
    """Only a signed speak may enter this single room's playback path."""

    def __init__(self, meeting_id: str, room_sid: str, post: Post, output: Callable[[str], Output]):
        self._room = (meeting_id, room_sid)
        self._post = post
        self._output = output
        self._epoch = -1
        self._cancelled_through = -1
        self._evicted: set[tuple[str, str]] = set()
        self._active: Playback | None = None
        self.speaking_lock = asyncio.Lock()
        self._closed = False

    @property
    def active_speaking_bots(self) -> int:
        return int(self.speaking_lock.locked())

    def _target(self, command: dict) -> tuple[str, str]:
        if self._closed or self._room != (command["meetingId"], command["roomSid"]):
            raise Refused
        return command["seatId"], command["botId"]

    async def speak(self, command: dict) -> dict:
        target = self._target(command)
        epoch = command["speakingFencingEpoch"]
        if (
            target in self._evicted
            or epoch <= max(self._epoch, self._cancelled_through)
            or self.speaking_lock.locked()
        ):
            raise Refused
        # acquire on an unlocked, waiter-free asyncio.Lock never suspends.
        await self.speaking_lock.acquire()
        self._epoch = epoch
        turn = Playback(tuple(command[k] for k in TURN_FIELDS))
        self._active = turn
        turn.task = asyncio.create_task(self._play(turn, command.copy()))
        try:
            await turn.task
        except asyncio.CancelledError:
            if asyncio.current_task().cancelling():
                raise
        except TtsUnavailable:
            return {"ok": False, "code": "TTS_UNAVAILABLE"}
        finally:
            self._retire(turn)
        return {"ok": True}

    def _check(self, turn: Playback) -> None:
        if self._active is not turn or turn.key[-1] != self._epoch:
            raise asyncio.CancelledError

    async def _play(self, turn: Playback, command: dict) -> None:
        async with asyncio.timeout(50):
            audio = _pcm(await self._post(SYNTHESIZE, command))
            self._check(turn)
            turn.output = self._output(command["botId"])
            await turn.output.open()
            for offset in range(0, len(audio), FRAME_BYTES):
                self._check(turn)
                await turn.output.push(audio[offset : offset + FRAME_BYTES])
                # A fast or buffered source must never monopolize the event loop.
                await asyncio.sleep(0)
            await turn.output.drain()

    def _retire(self, turn: Playback) -> None:
        if self._active is not turn:
            return
        self._active = None
        if turn.task and not turn.task.done():
            turn.task.cancel()
        try:
            if turn.output:
                turn.output.stop()  # clear native buffers before handing off
        finally:
            self.speaking_lock.release()

    def interrupt(self, command: dict) -> None:
        self._target(command)
        key = tuple(command[k] for k in TURN_FIELDS)
        # Stop can overtake speak, including while another turn is draining.
        self._cancelled_through = max(self._cancelled_through, key[-1])
        if self._active and self._active.key == key:
            self._retire(self._active)

    def evict(self, command: dict) -> None:
        target = self._target(command)
        self._evicted.add(target)
        if self._active and self._active.key[2:4] == target:
            self._retire(self._active)

    def close(self) -> None:
        self._closed = True
        if self._active:
            self._retire(self._active)
