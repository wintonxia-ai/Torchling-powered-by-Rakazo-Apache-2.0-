# SPDX-License-Identifier: Apache-2.0
import asyncio
import json
import logging
import signal
import sys
import wave

import unicodedataplus
from tornado.httpclient import HTTPClientError
from tornado.httpserver import HTTPServer
from tornado.simple_httpclient import SimpleAsyncHTTPClient
from tornado.web import Application, RequestHandler

from .auth import HEADERS, Signer, valid_id
from .config import Config
from .room_manager import RoomManager
from .transcriber import SYNTHESIZE, TRANSCRIBE, TRANSCRIPT
from .tts_speaker import TURN_FIELDS, Refused, TtsUnavailable
from .vad import SileroModel

ROOM = {"meetingId", "roomSid"}
TARGET = ROOM | {"seatId", "botId"}
COMMANDS = {
    "/rooms/attach": ROOM | {"roomName", "token"},
    "/rooms/speak": set(TURN_FIELDS) | {"spoken_summary"},
    "/rooms/interrupt": set(TURN_FIELDS) | {"reason"},
    "/rooms/evict": TARGET,
    "/rooms/close": ROOM,
}
REASONS = ("stop", "owner_offline", "owner_left", "revoked", "evicted", "ended")


def _object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate JSON key")
    return result


def parse(path: str, body: bytes) -> dict:
    data = json.loads(body.decode("utf-8"), object_pairs_hook=_object)
    if not isinstance(data, dict) or data.keys() != COMMANDS[path]:
        raise ValueError("invalid command")
    for key, value in data.items():
        if key == "speakingFencingEpoch":
            if type(value) is not int or not 0 <= value <= 2**53 - 1:
                raise ValueError("invalid epoch")
        elif key == "spoken_summary":
            if not isinstance(value, str) or len(value.encode("utf-16-le")) > 480:
                raise ValueError("invalid summary")
            count = 0
            for ch in value:
                if unicodedataplus.script(ch) == "Han":
                    count += 1
                elif ch not in "0123456789，。？！、；：\u201c\u201d\u2018\u2019（）…— ":
                    raise ValueError("invalid summary")
            if not 80 <= count <= 120:
                raise ValueError("invalid summary")
        elif key == "token":
            if (
                not isinstance(value, str)
                or not value
                or any(c.isspace() or c == "\ufeff" for c in value)
            ):
                raise ValueError("invalid token")
        elif key == "reason":
            if value not in REASONS:
                raise ValueError("invalid reason")
        elif not valid_id(value):
            raise ValueError("invalid identifier")
    return data


class Proxy:
    """No cookies, environment proxies, redirects or caller-selected destinations."""

    def __init__(self, origin: str, signer: Signer):
        self.origin = origin
        self.signer = signer
        self.client = SimpleAsyncHTTPClient(
            force_instance=True, max_body_size=2_000_000, max_buffer_size=2_000_000
        )

    async def post(self, path: str, payload: dict):
        if path not in (TRANSCRIBE, TRANSCRIPT, SYNTHESIZE):
            raise ValueError("unknown endpoint")
        body = json.dumps(
            payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode()
        headers = self.signer.sign("POST", path, body)
        headers["Content-Type"] = "application/json"
        try:
            response = await self.client.fetch(
                self.origin + path,
                method="POST",
                headers=headers,
                body=body,
                follow_redirects=False,
                raise_error=False,
                connect_timeout=3,
                request_timeout=18,
            )
        except (OSError, HTTPClientError) as exc:
            raise RuntimeError("voice proxy unreachable") from exc
        if path == SYNTHESIZE and response.code == 503:
            error = json.loads(response.body)
            if isinstance(error, dict) and error.get("code") == "TTS_UNAVAILABLE":
                raise TtsUnavailable
        if response.code in (400, 403, 404, 410, 422):
            # A departed track can fail roster validation. Do not keep the
            # entire room waiting on a permanently inadmissible segment.
            raise ValueError("rejected media binding")
        if not 200 <= response.code < 300:
            raise RuntimeError("voice proxy refused request")
        if path == TRANSCRIPT:
            return {}  # API owns persistence, roster lookup and DataChannel delivery.
        mime = response.headers.get("Content-Type", "").split(";")[0].strip().lower()
        if path == SYNTHESIZE and mime in (
            "audio/pcm",
            "audio/wav",
            "audio/x-wav",
            "application/octet-stream",
        ):
            return response.body
        return json.loads(response.body)


class Control(RequestHandler):
    def initialize(self, manager, signer):
        self.manager = manager
        self.signer = signer

    def _authenticated(self) -> bool:
        req = self.request
        return (
            req.uri == req.path
            and not req.headers.get("Content-Encoding")
            and all(len(req.headers.get_list(key)) == 1 for key in HEADERS)
            and self.signer.verify(req.method, req.path, req.body, req.headers)
        )

    def get(self):
        if self.request.path == "/healthz":
            self.finish(self.manager.health())
        elif self.request.path == "/metrics" and self._authenticated():
            self.finish(self.manager.metrics())
        else:
            self.send_error(403)

    async def post(self):
        path = self.request.path
        if path not in COMMANDS or not self._authenticated():
            self.send_error(403)
            return
        try:
            data = parse(path, self.request.body)
        except (ValueError, RecursionError):
            self.send_error(400)
            return
        try:
            result = await self.manager.command(path, data)
        except Refused:
            self.send_error(409)
        except (ValueError, OSError, RuntimeError, wave.Error, EOFError):
            self.send_error(502)
        else:
            self.finish(result)

    def write_error(self, status_code, **kwargs):
        self.finish()

    def log_exception(self, typ, value, tb):
        logging.getLogger(__name__).error("media command failed (%s)", typ.__name__)


def application(manager, signer):
    return Application(
        [
            (route, Control, {"manager": manager, "signer": signer})
            for route in (*COMMANDS, "/healthz", "/metrics")
        ],
        log_function=lambda _: None,
    )


async def run():
    config = Config.load()
    signer = Signer(config.secret)
    proxy = Proxy(config.api_url, signer)
    manager = RoomManager(config, proxy.post, SileroModel(config.model_path))
    server = HTTPServer(application(manager, signer), max_body_size=65536, body_timeout=5)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    if sys.platform != "win32":
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, stop.set)
    server.listen(7890, address=config.listen_host)
    try:
        await stop.wait()
    finally:
        server.stop()
        await manager.close()
        proxy.client.close()


if __name__ == "__main__":
    asyncio.run(run())
