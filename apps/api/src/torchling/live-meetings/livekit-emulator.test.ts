import { createHash, createHmac, randomUUID } from "node:crypto";
import { LIVE_MEETING_BRIDGE_ENDPOINTS as paths } from "@rakazo/contracts/live-meetings";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { bridgeHeaders, createMediaBridge, mountBridge } from "./bridge-auth.js";
import { LiveKitEmulator } from "./sfu/livekit-emulator.js";
import { issueParticipantToken, verifyParticipantToken, verifyWebhook } from "./sfu/livekit-jwt.js";
import { createLiveKitRoomClient } from "./sfu/livekit-room-client.js";

const c = { apiKey: "example-key", apiSecret: randomUUID() };
const participant = {
  meetingId: "m",
  roomName: "lm-m",
  identity: "human:h",
  role: "human" as const,
  sessionId: "private-session",
};
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("rejects expired, cross-room, removed and colliding identities", async () => {
  vi.useFakeTimers();
  const sfu = new LiveKitEmulator(c);
  await sfu.createRoom("lm-m");
  await sfu.createRoom("other");
  const { token } = issueParticipantToken(c, participant);
  expect(verifyParticipantToken(c, token).sessionId).not.toBe(participant.sessionId);
  sfu.join("lm-m", token);
  expect(() => sfu.join("lm-m", token)).toThrow();
  expect(() => sfu.subscribe("other", token)).toThrow();
  expect(() => sfu.join("other", token)).toThrow();
  await sfu.removeParticipant("lm-m", participant.identity);
  expect(() => sfu.join("lm-m", token)).toThrow();
  vi.advanceTimersByTime(300000);
  expect(() => verifyParticipantToken(c, token)).toThrow();
});
it("bot credentials never subscribe to meeting transcripts", async () => {
  const sfu = new LiveKitEmulator(c);
  await sfu.createRoom("lm-m");
  const { token } = issueParticipantToken(c, { ...participant, role: "bot", identity: "bot:b" });
  sfu.join("lm-m", token);
  expect(() => sfu.subscribe("lm-m", token)).toThrow();
});
it("checks the signed webhook issuer, signature and raw body digest", () => {
  const raw = Buffer.from('{"event":"participant_left"}');
  const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const jwt = [
    encode({ alg: "HS256" }),
    encode({
      iss: c.apiKey,
      exp: Math.floor(Date.now() / 1000) + 60,
      sha256: createHash("sha256").update(raw).digest("base64"),
    }),
  ].join(".");
  const token = `${jwt}.${createHmac("sha256", c.apiSecret).update(jwt).digest("base64url")}`;
  expect(() => verifyWebhook(c, token, raw)).not.toThrow();
  expect(() => verifyWebhook(c, token, Buffer.from("{}"))).toThrow();
  expect(() => verifyWebhook({ ...c, apiKey: "foreign" }, token, raw)).toThrow();
  expect(() => verifyWebhook(c, `${token}x`, raw)).toThrow();
});
it("rejects unsigned, expired, path-swapped, oversized and replayed requests before JSON parsing", async () => {
  const app = new Hono();
  const secret = randomUUID();
  const callback = vi.fn(async () => {});
  mountBridge(app, secret, {
    transcript: callback,
    transcribe: async () => "",
    synthesize: async () => null,
  });
  const body = JSON.stringify({
    meetingId: "m",
    roomSid: "rm",
    participantIdentity: "human:u",
    trackSid: "t",
    startedAtMs: 1,
    endedAtMs: 2,
    seq: 1,
    text: "ok",
  });
  const valid = bridgeHeaders(secret, paths.transcript, Buffer.from(body));
  const post = (headers: Record<string, string>, raw = body) =>
    app.request(paths.transcript, { method: "POST", headers, body: raw });
  const parse = vi.spyOn(JSON, "parse");
  expect((await post({}, "{")).status).toBe(403);
  expect((await post(bridgeHeaders(secret, paths.transcript, Buffer.from(body), "1"))).status).toBe(
    403,
  );
  expect((await post(bridgeHeaders(secret, paths.synthesize, Buffer.from(body)))).status).toBe(403);
  expect((await post(valid, `${body} `)).status).toBe(403);
  expect((await post(valid, "x".repeat(150000))).status).toBe(400);
  expect(parse.mock.calls.filter(([text]) => text === body || text === "{")).toHaveLength(0);
  expect((await post(valid)).status).toBe(200);
  expect((await post(valid)).status).toBe(403);
  expect(parse.mock.calls.filter(([text]) => text === body)).toHaveLength(1);
  expect(callback).toHaveBeenCalledOnce();
});
it("sends authenticated HTTPS Twirp requests with scoped grants and no redirects", async () => {
  const calls: string[] = [];
  const client = createLiveKitRoomClient("wss://rtc.example.test", c, async (url, init) => {
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer /);
    calls.push(String(url).split("/").at(-1) ?? "");
    return Response.json({ name: "lm-m", sid: "RM" });
  });
  expect(await client.createRoom("lm-m")).toBe("RM");
  await client.mutePublishedTrack("lm-m", "human:h", "t", true);
  await client.sendData(
    "lm-m",
    { type: "meeting.ended", meetingId: "m", endedAt: new Date().toISOString(), seq: 1 },
    ["human:h"],
  );
  await client.removeParticipant("lm-m", "human:h");
  await client.deleteRoom("lm-m");
  expect(calls).toEqual([
    "CreateRoom",
    "MutePublishedTrack",
    "SendData",
    "RemoveParticipant",
    "DeleteRoom",
  ]);
  expect(() => createLiveKitRoomClient("http://rtc.example.test", c)).toThrow();
});
it("signs outgoing bridge commands with different single-use nonces", async () => {
  const nonces = new Set<string>();
  const secret = randomUUID();
  const bridge = createMediaBridge("https://bridge.example.test", secret, async (url, init) => {
    const req = new Request(url, init);
    const timestamp = req.headers.get("x-live-meeting-timestamp") ?? "";
    const nonce = req.headers.get("x-live-meeting-nonce") ?? "";
    nonces.add(nonce);
    const expected = bridgeHeaders(
      secret,
      paths.close,
      Buffer.from(await req.arrayBuffer()),
      timestamp,
      nonce,
    );
    expect(req.headers.get("x-live-meeting-signature")).toBe(expected["x-live-meeting-signature"]);
    return Response.json({ ok: true });
  });
  await bridge("close", { meetingId: "m", roomSid: "RM" });
  await bridge("close", { meetingId: "m", roomSid: "RM" });
  expect(nonces.size).toBe(2);
});
