# SPDX-License-Identifier: Apache-2.0
"""16 kHz mono signed little-endian PCM. Only the immutable model is shared."""

import hashlib
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import onnxruntime as ort

RATE = 16_000
WINDOW = 512  # Silero's 32 ms inference window
MIN_MS = 4_000
MAX_MS = 6_000
PAUSE_MS = 320
MODEL_SHA256 = "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31"


class SileroModel:
    def __init__(self, path: str):
        model = Path(path).read_bytes()
        if hashlib.sha256(model).hexdigest() != MODEL_SHA256:
            raise ValueError("unexpected Silero VAD weights")
        options = ort.SessionOptions()
        options.intra_op_num_threads = options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            model, sess_options=options, providers=["CPUExecutionProvider"]
        )

    def detector(self) -> Callable[[bytes], bool]:
        # These tensors include speech history. Never move them to the session.
        state = np.zeros((2, 1, 128), dtype=np.float32)
        samples = np.zeros((1, 64 + WINDOW), dtype=np.float32)
        rate = np.array(RATE, dtype=np.int64)

        def speech(window: bytes) -> bool:
            nonlocal state
            samples[0, 64:] = np.frombuffer(window, dtype="<i2") / 32768.0
            output, state = self.session.run(None, {"input": samples, "state": state, "sr": rate})
            samples[0, :64] = samples[0, -64:]
            return float(output[0, 0]) >= 0.5

        return speech


@dataclass(frozen=True, slots=True)
class Segment:
    started_at_ms: int
    ended_at_ms: int
    pcm: bytes


class TrackVad:
    def __init__(self, speech: Callable[[bytes], bool], start_ms: int):
        self._speech = speech
        self._start = start_ms
        self._pending = bytearray()
        self._audio = bytearray()
        self._silence = 0

    def feed(self, pcm: bytes) -> list[Segment]:
        if len(pcm) % 2:
            raise ValueError("unaligned PCM")
        self._pending.extend(pcm)
        result = []
        size = WINDOW * 2
        while len(self._pending) >= size:
            block = bytes(self._pending[:size])
            del self._pending[:size]
            voiced = self._speech(block)
            if not voiced and not self._audio:
                self._start += 32
                continue
            self._audio.extend(block)
            self._silence = 0 if voiced else self._silence + 32
            elapsed = len(self._audio) // 32
            if elapsed + 32 > MAX_MS or (elapsed >= MIN_MS and self._silence >= PAUSE_MS):
                result.append(self._emit())
        return result

    def _emit(self) -> Segment:
        end = self._start + len(self._audio) // 32
        segment = Segment(self._start, end, bytes(self._audio))
        self._start = end
        self._audio.clear()
        self._silence = 0
        return segment

    def finish(self) -> list[Segment]:
        # Short utterances must survive a mute, track end or discontinuity.
        if self._pending and self._audio:
            self._audio.extend(self._pending)
        self._pending.clear()
        return [self._emit()] if self._audio else []
