# SPDX-License-Identifier: Apache-2.0
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

# Reject even empty variables, libpq service files and prefixed pooler settings.
_DB_ENV = re.compile(
    r"(?:^|_)(?:DATABASE(?:_|$)|POSTGRES(?:QL)?(?:_|$)|DB(?:_|$)|"
    r"PG[A-Z0-9_]*)"
)


def _origin(value: str, protocols: tuple[str, ...]) -> str:
    url = urlsplit(value)
    if (
        url.scheme not in protocols
        or not url.hostname
        or url.username is not None
        or url.path not in ("", "/")
        or url.query
        or url.fragment
        or url.port == 0
        or "\\" in value
        or any(ord(c) <= 32 for c in value)
    ):
        raise ValueError("expected a service origin without credentials or path")
    return value.rstrip("/")


@dataclass(frozen=True, slots=True)
class Config:
    livekit_url: str
    api_url: str
    secret: bytes = field(repr=False)
    max_rooms: int = 2
    queue_size: int = 16
    model_path: str = "/opt/bridge/silero_vad.onnx"
    listen_host: str = "127.0.0.1"

    @classmethod
    def load(cls, env: Mapping[str, str] = os.environ) -> "Config":
        if any(_DB_ENV.search(key.upper()) for key in env):
            raise ValueError("database settings are forbidden in the media bridge")
        path = env.get("LIVE_MEETING_BRIDGE_SECRET_FILE")
        if path and "LIVE_MEETING_BRIDGE_SECRET" in env:
            raise ValueError("ambiguous signing key")
        secret = (
            Path(path).read_bytes().rstrip(b"\r\n")
            if path
            else env.get("LIVE_MEETING_BRIDGE_SECRET", "").encode()
        )
        if len(secret) < 32:
            raise ValueError("a dedicated signing key of at least 32 bytes is required")
        # Only the API signs LiveKit grants. Never use an SFU master key here.
        if env.get("LIVEKIT_API_KEY") or env.get("LIVEKIT_API_SECRET"):
            raise ValueError("supply the room-scoped attach token instead of SFU admin keys")
        rooms = int(env.get("MAX_ACTIVE_ROOMS", 2))
        size = int(env.get("STT_QUEUE_MAXSIZE", 16))
        if not 1 <= rooms <= 32 or not 1 <= size <= 128:
            raise ValueError("invalid room or queue capacity")
        return cls(
            _origin(env["LIVEKIT_URL"], ("ws", "wss")),
            _origin(env["TORCHLING_API_BASE_URL"], ("http", "https")),
            secret,
            rooms,
            size,
            env.get("SILERO_MODEL_PATH", "/opt/bridge/silero_vad.onnx"),
            env.get("BRIDGE_LISTEN_HOST", "127.0.0.1"),
        )
