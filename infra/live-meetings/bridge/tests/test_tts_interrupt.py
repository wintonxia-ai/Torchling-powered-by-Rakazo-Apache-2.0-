# SPDX-License-Identifier: Apache-2.0
import asyncio
import json
import secrets
import time
import unittest
from types import SimpleNamespace

from bridge.auth import Signer
from bridge.config import Config
from bridge.room_manager import LiveOutput, RoomManager
from bridge.server import Proxy, application, parse
from bridge.transcriber import SYNTHESIZE
from bridge.tts_speaker import Refused, TtsSpeaker
from tornado.httpserver import HTTPServer
from tornado.netutil import bind_sockets
from tornado.simple_httpclient import SimpleAsyncHTTPClient
from tornado.web import Application, RequestHandler

ROOM = {"meetingId": "m", "roomSid": "rm"}
TARGET = {**ROOM, "seatId": "s", "botId": "b"}
TURN = {**TARGET, "turnId": "t", "speakingFencingEpoch": 1}
SPEAK = {**TURN, "spoken_summary": "这是一段口播摘要" * 11 + "。"}
STOP = {**TURN, "reason": "owner_offline"}


class BlockingOutput:
    def __init__(self, bot):
        self.bot = bot
        self.stopped = False
        self.frames = []
        self.started = asyncio.Event()
        self.resume = asyncio.Event()

    async def open(self):
        pass

    async def push(self, pcm):
        self.frames.append(pcm)
        self.started.set()
        try:
            await self.resume.wait()
        except asyncio.CancelledError:
            # A native operation can resolve late even after cancellation.
            self.resume.set()

    async def drain(self):
        pass

    def stop(self):
        self.stopped = True


class PlaybackTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.output = BlockingOutput("b")
        self.calls = []

        async def proxy(path, body):
            self.calls.append((path, body))
            return bytes(640 * 20)

        self.speaker = TtsSpeaker("m", "rm", proxy, lambda bot: self.output)
        self.addCleanup(self.speaker.close)

    async def start(self):
        task = asyncio.create_task(self.speaker.speak(SPEAK))
        await asyncio.wait_for(self.output.started.wait(), 1)
        self.assertEqual(self.speaker.active_speaking_bots, 1)
        return task

    async def test_mutual_exclusion_and_late_interrupt(self):
        task = await self.start()
        with self.assertRaises(Refused):
            await self.speaker.speak({**SPEAK, "botId": "other", "speakingFencingEpoch": 2})
        for change in ({"turnId": "old"}, {"speakingFencingEpoch": 0}, {"seatId": "wrong"}):
            self.speaker.interrupt({**STOP, **change})
        self.assertFalse(self.output.stopped)
        self.assertEqual(self.calls, [(SYNTHESIZE, SPEAK)])
        self.speaker.interrupt(STOP)
        self.assertFalse(self.speaker.speaking_lock.locked())
        await task
        self.assertEqual(len(self.output.frames), 1)
        with self.assertRaises(Refused):
            await self.speaker.speak(SPEAK)
        self.output = BlockingOutput("b")
        new = asyncio.create_task(
            self.speaker.speak({**SPEAK, "turnId": "new", "speakingFencingEpoch": 2})
        )
        await asyncio.wait_for(self.output.started.wait(), 1)
        self.speaker.interrupt(STOP)
        self.assertTrue(self.speaker.speaking_lock.locked())
        self.output.resume.set()
        self.assertEqual(await new, {"ok": True})
        self.assertEqual(len(self.output.frames), 20)

    async def test_interrupt_before_speak_fences_delayed_request(self):
        self.speaker.interrupt(STOP)
        with self.assertRaises(Refused):
            await self.speaker.speak(SPEAK)
        self.assertFalse(self.calls)

    async def test_future_cancel_does_not_preempt_current_turn(self):
        current = await self.start()
        future = {"turnId": "future", "speakingFencingEpoch": 2}
        self.speaker.interrupt({**STOP, **future})
        self.output.resume.set()
        await current
        self.assertEqual(len(self.output.frames), 20)
        with self.assertRaises(Refused):
            await self.speaker.speak({**SPEAK, **future})

    async def test_cancel_during_proxy_prevents_late_audio(self):
        called = asyncio.Event()

        async def slow(path, body):
            called.set()
            try:
                await asyncio.Future()
            except asyncio.CancelledError:
                return bytes(640)

        speaker = TtsSpeaker("m", "rm", slow, lambda bot: self.output)
        task = asyncio.create_task(speaker.speak(SPEAK))
        await asyncio.wait_for(called.wait(), 1)
        speaker.interrupt(STOP)
        await asyncio.wait_for(task, 0.2)
        self.assertEqual(speaker.active_speaking_bots, 0)
        self.assertFalse(self.output.frames)

    def test_strict_turn_and_spoken_text_validation(self):
        def check(value):
            return parse("/rooms/speak", json.dumps(value).encode())

        self.assertEqual(check(SPEAK), SPEAK)
        for change in (
            {"spoken_summary": "好" * 79},
            {"spoken_summary": "好" * 121},
            {"spoken_summary": "好" * 100 + "https://example.org"},
            {"speakingFencingEpoch": True},
            {"speakingFencingEpoch": -1},
            {"speakerName": "other"},
        ):
            with self.assertRaises(ValueError):
                check({**SPEAK, **change})

    async def test_real_livekit_audio_source_clears_native_buffer(self):
        closed = asyncio.Event()
        jobs = []

        class Participant:
            async def publish_track(self, track, options):
                self.track = track
                return track

            async def unpublish_track(self, sid):
                self.unpublished = sid
                closed.set()

        def spawn(coro):
            jobs.append(asyncio.create_task(coro))

        participant = Participant()
        output = LiveOutput(participant, "test", spawn)
        await output.open()
        await output.push(bytes(640))
        output.stop()
        self.assertEqual(output._source.queued_duration, 0)
        await asyncio.gather(*jobs)
        self.assertTrue(closed.is_set())


class SignedHttpTests(unittest.IsolatedAsyncioTestCase):
    def listen(self, app):
        server = HTTPServer(app)
        sockets = bind_sockets(0, "127.0.0.1")
        server.add_sockets(sockets)
        self.addCleanup(server.stop)
        return "http://127.0.0.1:" + str(sockets[0].getsockname()[1])

    async def asyncSetUp(self):
        key = secrets.token_bytes(32)
        self.signer = Signer(key)
        self.client = SimpleAsyncHTTPClient(force_instance=True)
        self.addCleanup(self.client.close)
        self.manager = RoomManager(
            Config("ws://localhost", "http://localhost", key), None, None, lambda: None
        )
        self.base = self.listen(application(self.manager, Signer(key)))

    async def send(self, path, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        return await self.client.fetch(
            self.base + path,
            method="POST",
            body=body,
            raise_error=False,
            headers=self.signer.sign("POST", path, body),
        )

    def install(self, proxy, output):
        speaker = TtsSpeaker("m", "rm", proxy, lambda bot: output)
        self.addCleanup(speaker.close)
        self.manager.rooms["m"] = SimpleNamespace(
            sid="rm", closing=None, ready=True, speaker=speaker
        )
        return speaker

    async def measure(self, path, command):
        loop = asyncio.get_running_loop()
        self.addCleanup(loop.set_debug, loop.get_debug())
        loop.set_debug(False)  # measure with the server's normal event loop settings

        async def proxy(endpoint, data):
            return bytes(640 * 100)

        output = BlockingOutput("b")
        speaker = self.install(proxy, output)
        task = asyncio.create_task(self.send("/rooms/speak", SPEAK))
        await asyncio.wait_for(output.started.wait(), 2)
        before = time.perf_counter()
        response = await self.send(path, command)
        self.assertEqual(response.code, 200)
        self.assertTrue(output.stopped)
        self.assertEqual(speaker.active_speaking_bots, 0)
        elapsed_ms = (time.perf_counter() - before) * 1000
        print(f"{path} stop + unlock + HTTP round trip: {elapsed_ms:.2f} ms")
        self.assertLessEqual(elapsed_ms, 200)
        self.assertEqual((await task).code, 200)
        self.assertEqual(len(output.frames), 1)
        return speaker

    async def test_interrupt_sla(self):
        await self.measure("/rooms/interrupt", STOP)

    async def test_evict_sla_and_revocation(self):
        speaker = await self.measure("/rooms/evict", TARGET)
        with self.assertRaises(Refused):
            await speaker.speak({**SPEAK, "speakingFencingEpoch": 2})

    async def test_signed_proxy_unavailable_degrades_without_publishing(self):
        seen = []

        class Unavailable(RequestHandler):
            def post(handler):
                req = handler.request
                if not self.signer.verify("POST", req.path, req.body, req.headers):
                    handler.send_error(403)
                    return
                seen.append(json.loads(req.body))
                handler.set_status(503)
                handler.finish({"code": "TTS_UNAVAILABLE"})

        origin = self.listen(Application([(SYNTHESIZE, Unavailable)], log_function=lambda _: None))
        proxy = Proxy(origin, self.signer)
        self.addCleanup(proxy.client.close)
        output = BlockingOutput("b")
        speaker = self.install(proxy.post, output)
        response = await self.send("/rooms/speak", SPEAK)
        self.assertEqual(response.code, 200)
        self.assertEqual(json.loads(response.body), {"ok": False, "code": "TTS_UNAVAILABLE"})
        self.assertEqual(seen, [SPEAK])
        self.assertEqual(speaker.active_speaking_bots, 0)
        self.assertFalse(output.frames)
