# SPDX-License-Identifier: Apache-2.0
import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bridge.auth import NONCE, SIGNATURE, TIMESTAMP, Signer
from bridge.config import Config
from bridge.room_manager import AUDIO, RoomManager
from bridge.server import Proxy, application
from bridge.transcriber import TRANSCRIBE, TRANSCRIPT, SharedTranscriber, Track
from bridge.tts_speaker import Refused
from bridge.vad import Segment, TrackVad
from tornado.httpserver import HTTPServer
from tornado.netutil import bind_sockets
from tornado.simple_httpclient import SimpleAsyncHTTPClient
from tornado.web import Application, RequestHandler

ROOM = {"meetingId": "m1", "roomSid": "RM_1"}
ATTACH = {**ROOM, "roomName": "room1", "token": secrets.token_urlsafe()}


class FakeRoom:
    def __init__(self):
        self.events = {}
        self.remote_participants = {}
        self.connected = False

    def on(self, event, handler):
        self.events[event] = handler

    async def connect(self, url, token, options):
        assert not options.auto_subscribe
        self.connected = True

    @property
    async def sid(self):
        return self.room_sid

    async def disconnect(self):
        self.connected = False

    def publish(self, identity, sid):
        track = SimpleNamespace(sid=sid, kind=AUDIO)
        pub = SimpleNamespace(sid=sid, kind=AUDIO, track=track, set_subscribed=Mock())
        participant = SimpleNamespace(identity=identity, track_publications={sid: pub})
        self.remote_participants[identity] = participant
        self.events["track_published"](pub, participant)
        return track, pub, participant


class RoomIsolation(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls = []
        self.created = []

        def create():
            room = FakeRoom()
            self.created.append(room)
            room.name = f"room{len(self.created)}"
            room.room_sid = f"RM_{len(self.created)}"
            return room

        async def post(path, body):
            self.calls.append((path, body))
            return {"text": " 会议内容 ", "speakerName": "untrusted"}

        detector = Mock()
        detector.detector.side_effect = lambda: lambda b: bool(b[0])
        self.manager = RoomManager(
            Config("ws://localhost", "http://localhost", secrets.token_bytes(32)),
            post,
            detector,
            create,
        )
        self.addAsyncCleanup(self.manager.close)
        await self.manager.attach(ATTACH)
        self.first = self.manager.get(ROOM)

    async def test_one_worker_and_zero_bot_streams_even_on_spurious_subscribe(self):
        await self.manager.attach(ATTACH)
        self.assertEqual(len(self.created), 1)
        room = self.first.rtc
        with patch("bridge.room_manager.rtc.AudioStream") as stream:
            for n in range(5):
                track, pub, participant = room.publish(f"bot:{n}", f"TR_{n}")
                pub.set_subscribed.assert_not_called()
                room.events["track_subscribed"](track, pub, participant)
                pub.set_subscribed.assert_called_once_with(False)
                self.assertEqual(self.manager.metrics()["rooms"][0]["stt_worker_count"], 1)
            stream.assert_not_called()
        self.assertFalse(
            self.first.transcriber.submit(
                Track("m1", "RM_1", "bot:spoof", "TR_0"), Segment(1, 33, bytes(1024))
            )
        )
        self.assertEqual(self.calls, [])

    async def test_overlapping_tracks_keep_provenance_across_rooms(self):
        other = {"meetingId": "m2", "roomSid": "RM_2", "roomName": "room2"}
        await self.manager.attach({**ATTACH, **other})
        second = self.manager.get(other)
        self.assertFalse(
            second.transcriber.submit(
                Track("m1", "RM_1", "user:a", "TR_a"), Segment(0, 32, bytes(1024))
            )
        )

        class Stream:
            def __init__(self, track, **options):
                assert options["sample_rate"] == 16000 and options["num_channels"] == 1
                self.track = track

            async def __aiter__(self):
                for _ in range(5):
                    # Each track speaks at the same time and pauses after 3.68s.
                    data = self.track.marker * (115 * 1024) + bytes(10 * 1024)
                    yield SimpleNamespace(
                        frame=SimpleNamespace(
                            sample_rate=16000, num_channels=1, samples_per_channel=64000, data=data
                        )
                    )

            async def aclose(self):
                pass

        expected = {}
        with patch("bridge.room_manager.rtc.AudioStream", Stream):
            for room in (self.first, second):
                for who in ("a", "b"):
                    track, pub, participant = room.rtc.publish("user:" + who, "TR_" + who)
                    pub.set_subscribed.assert_called_once_with(True)
                    track.marker = bytes([len(expected) + 1])
                    expected[track.marker] = (
                        room.meeting_id,
                        room.sid,
                        participant.identity,
                        track.sid,
                    )
                    room.rtc.events["track_subscribed"](track, pub, participant)
            await asyncio.gather(*self.first.readers.values(), *second.readers.values())
            await asyncio.gather(self.first.transcriber.drain(), second.transcriber.drain())
        audios = [body for path, body in self.calls if path == TRANSCRIBE]
        finals = [body for path, body in self.calls if path == TRANSCRIPT]
        self.assertEqual((len(audios), len(finals)), (20, 20))
        self.assertEqual(self.manager.model.detector.call_count, 4)
        for audio, final in zip(audios, finals):
            pcm = base64.b64decode(audio.pop("audioBase64"), validate=True)
            self.assertEqual(set(pcm), {0, pcm[0]})
            self.assertEqual(
                expected[pcm[:1]],
                tuple(
                    audio[k] for k in ("meetingId", "roomSid", "participantIdentity", "trackSid")
                ),
            )
            self.assertEqual(audio["endedAtMs"] - audio["startedAtMs"], 4000)
            self.assertEqual(
                (audio.pop("channels"), audio.pop("sampleRateHz"), audio.pop("encoding")),
                (1, 16000, "pcm_s16le"),
            )
            self.assertEqual(
                set(audio),
                {
                    "meetingId",
                    "roomSid",
                    "participantIdentity",
                    "trackSid",
                    "seq",
                    "startedAtMs",
                    "endedAtMs",
                },
            )
            self.assertEqual(final, {**audio, "text": "会议内容"})
        for meeting in ("m1", "m2"):
            self.assertEqual(
                [f["seq"] for f in finals if f["meetingId"] == meeting], list(range(1, 11))
            )

    async def test_duplicate_sid_capacity_and_close(self):
        with self.assertRaises(Refused):
            await self.manager.attach({**ATTACH, "meetingId": "m2"})
        with self.assertRaises(Refused):
            self.manager.get({**ROOM, "roomSid": "another"})
        other = {**ATTACH, "meetingId": "m2", "roomName": "room2", "roomSid": "RM_2"}
        await self.manager.attach(other)
        with self.assertRaises(Refused):
            await self.manager.attach(
                {**other, "meetingId": "m3", "roomName": "room3", "roomSid": "RM_3"}
            )
        await self.manager.command("/rooms/close", ROOM)
        with self.assertRaises(Refused):
            await self.manager.attach(ATTACH)
        self.assertEqual(self.first.transcriber.stt_worker_count, 0)
        self.assertFalse(self.first.rtc.connected)
        last = self.manager.get(other)
        last.rtc.events["participant_disconnected"](SimpleNamespace(identity="user:last"))
        await last.closing
        self.assertEqual(self.manager.metrics(), {"rooms": []})

    async def test_wrong_actual_sfu_sid_fails_before_subscription(self):
        with self.assertRaises(Refused):
            await self.manager.attach(
                {**ATTACH, "meetingId": "m2", "roomName": "room2", "roomSid": "RM_wrong"}
            )
        self.assertFalse(self.created[-1].connected)
        self.assertEqual(len(self.manager.rooms), 1)

    async def test_bounded_queue_rejects_without_allocating_new_consumer(self):
        worker = SharedTranscriber("m", "r", self.manager.post, 1)
        self.addAsyncCleanup(worker.close)
        args = Track("m", "r", "user:a", "a"), Segment(1, 33, bytes(1024))
        self.assertTrue(worker.submit(*args))
        self.assertFalse(worker.submit(*args))
        self.assertEqual(worker.stt_worker_count, 1)
        await worker.drain()
        self.assertEqual(worker.dropped, 1)

    async def test_signed_control_verifies_raw_body_before_parsing(self):
        key = secrets.token_bytes(32)
        server = HTTPServer(application(self.manager, Signer(key)))
        sockets = bind_sockets(0, "127.0.0.1")
        server.add_sockets(sockets)
        self.addCleanup(server.stop)
        base = "http://127.0.0.1:" + str(sockets[0].getsockname()[1])
        client = SimpleAsyncHTTPClient(force_instance=True)
        self.addCleanup(client.close)
        url = "/rooms/attach"
        body = json.dumps(ATTACH).encode()
        signer = Signer(key)

        async def send(headers, raw=body):
            response = await client.fetch(
                base + url, method="POST", headers=headers, body=raw, raise_error=False
            )
            return response.code

        headers = signer.sign("POST", url, body)
        canonical = "\n".join(
            ("POST", url, headers[TIMESTAMP], headers[NONCE], hashlib.sha256(body).hexdigest())
        ).encode()
        self.assertEqual(headers[SIGNATURE], hmac.new(key, canonical, hashlib.sha256).hexdigest())
        self.assertEqual(await send(headers, b"{"), 403)
        self.assertEqual(await send(signer.sign("POST", "/rooms/close", body)), 403)
        self.assertEqual(await send(Signer(secrets.token_bytes(32)).sign("POST", url, body)), 403)
        with patch("bridge.auth.time.time", return_value=time.time() - 120):
            expired = signer.sign("POST", url, body)
        self.assertEqual(await send(expired), 403)
        self.assertEqual(await send(headers), 200)
        self.assertEqual(await send(headers), 403)
        self.assertEqual(await send(signer.sign("POST", url, b"{"), b"{"), 400)
        bad = json.dumps({**ATTACH, "speakerUserId": "forged"}).encode()
        self.assertEqual(await send(signer.sign("POST", url, bad), bad), 400)
        metrics = await client.fetch(base + "/metrics", headers=signer.sign("GET", "/metrics", b""))
        self.assertEqual(json.loads(metrics.body), self.manager.metrics())

    async def test_signed_stt_retry_keeps_body_but_rotates_nonce(self):
        key = secrets.token_bytes(32)
        verifier = Signer(key)
        requests = []

        class Api(RequestHandler):
            def post(handler):
                req = handler.request
                if not verifier.verify("POST", req.path, req.body, req.headers):
                    handler.send_error(403)
                    return
                requests.append((req.path, req.body, req.headers[NONCE]))
                if req.path == TRANSCRIBE:
                    handler.finish({"text": "转写结果", "seatId": "forged"})
                elif len(requests) == 2:
                    handler.send_error(503)
                else:
                    handler.finish({"ok": True})

        server = HTTPServer(
            Application([(TRANSCRIBE, Api), (TRANSCRIPT, Api)], log_function=lambda _: None)
        )
        sockets = bind_sockets(0, "127.0.0.1")
        server.add_sockets(sockets)
        self.addCleanup(server.stop)
        proxy = Proxy("http://127.0.0.1:" + str(sockets[0].getsockname()[1]), Signer(key))
        self.addCleanup(proxy.client.close)
        worker = SharedTranscriber("m1", "RM_1", proxy.post, 1)
        self.addAsyncCleanup(worker.close)
        worker.submit(Track("m1", "RM_1", "user:a", "TR_a"), Segment(1, 33, bytes(1024)))
        await asyncio.wait_for(worker.drain(), 3)
        self.assertEqual([r[0] for r in requests], [TRANSCRIBE, TRANSCRIPT, TRANSCRIPT])
        self.assertEqual(len({r[2] for r in requests}), 3)
        self.assertEqual(requests[1][1], requests[2][1])
        self.assertEqual(
            json.loads(requests[1][1]),
            {
                **ROOM,
                "participantIdentity": "user:a",
                "trackSid": "TR_a",
                "startedAtMs": 1,
                "endedAtMs": 33,
                "seq": 1,
                "text": "转写结果",
            },
        )


class AudioAndConfig(unittest.TestCase):
    def test_silence_and_hard_limit(self):
        vad = TrackVad(lambda b: bool(b[0]), 10)
        self.assertEqual(vad.feed(bytes(1024 * 200)), [])
        segments = vad.feed(b"\x01" * (1024 * 200))
        self.assertEqual(len(segments), 1)
        self.assertEqual(segments[0].started_at_ms, 6410)
        self.assertLessEqual(segments[0].ended_at_ms - 6410, 6000)
        self.assertEqual(len(vad.finish()), 1)
        self.assertEqual(vad.finish(), [])

    def test_db_credentials_are_refused_even_when_empty(self):
        env = {
            "LIVEKIT_URL": "ws://localhost",
            "TORCHLING_API_BASE_URL": "http://localhost",
            "LIVE_MEETING_BRIDGE_SECRET": secrets.token_hex(32),
        }
        self.assertEqual(Config.load(env).max_rooms, 2)
        for name in (
            "DATABASE" + "_URL",
            "PGPASSWORD",
            "PGUSER",
            "PGHOST",
            "PGSERVICEFILE",
            "POSTGRES_USER",
            "DB_PASSWORD",
            "TENANT_PG_SSL",
        ):
            with self.assertRaises(ValueError):
                Config.load({**env, name: ""})
