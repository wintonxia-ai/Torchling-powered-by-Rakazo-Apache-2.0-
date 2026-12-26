import { JoinLiveMeetingResponseSchema } from "@rakazo/contracts/live-meetings";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { emulatedRoom } from "./sfu/livekit-emulator.js";

const speak = { deliveryMode: "voice_and_card", idempotencyKey: "trigger-1" };
it("VETO-2 rejects host, non-owner, bot and wrong room before runtime", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("a", "m/join", { botId: "b-a" });
  await h.post("host", "m/join");
  await h.post("b", "m/join");
  for (const who of ["host", "b"]) expect((await h.post(who, "m/speak", speak)).status).toBe(403);
  expect((await h.post("a", "other/speak", speak)).status).toBe(403);
  expect((await h.post("a", "m/speak", { ...speak, seatId: "other" })).status).toBe(400);
  const cases: Record<string, string>[] = [
    { "x-bot-token": "bot" },
    { authorization: "Bearer bot" },
    { "Idempotency-Key": "different" },
    { "x-live-meeting-timestamp": "1" },
    { "x-live-meeting-timestamp": "" },
    { "x-live-meeting-timestamp": String(Math.floor(Date.now() / 1000) + 60) },
    { "x-live-meeting-timestamp": `${Math.floor(Date.now() / 1000)}e0` },
  ];
  for (const headers of cases) {
    expect((await h.post("a", "m/speak", speak, headers)).status).toBe(403);
  }
  expect(h.log).toEqual(["attach"]);
});
it("VETO-2 concurrent tabs share one seat, one STT and one inference per key", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("a", "m/join", { botId: "b-a" });
  const next = JoinLiveMeetingResponseSchema.parse(
    await (await h.post("a", "m/join", { botId: "b-a" })).json(),
  );
  expect(next.meeting.humanCount).toBe(1);
  expect(next.seats).toHaveLength(2);
  const responses = await Promise.all([
    h.post("a", "m/speak", speak),
    h.post("a", "m/speak", speak),
  ]);
  expect(responses.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(h.log).toEqual(["attach", "infer", "speak"]);
  expect(h.locked()).toBe(false);
});
it("one speaking grant survives competing owners and the loser does no work", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("a", "m/join", { botId: "b-a" });
  await h.post("b", "m/join", { botId: "b-b" });
  const first = h.post("a", "m/speak", speak);
  const second = h.post("b", "m/speak", speak);
  expect((await Promise.all([first, second])).map((x) => x.status).sort()).toEqual([200, 409]);
  expect(h.log).toEqual(["attach", "infer", "speak"]);
});
it("private preview is unicast, does not speak, and publishes once without inference", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("a", "m/join", { botId: "b-a" });
  await h.post("host", "m/join");
  const send = vi.spyOn(h.sfu, "sendData");
  const preview = await h.post("a", "m/speak", {
    ...speak,
    deliveryMode: "private_preview",
    privatePrompt: "hidden ask",
  });
  expect(preview.status).toBe(200);
  expect(send.mock.calls[0]?.[2]).toEqual(["human:a"]);
  expect(JSON.stringify(send.mock.calls)).not.toContain("hidden ask");
  const { turnId } = await preview.json();
  expect(
    (
      await h.post("a", "m/publish-preview", {
        turnId,
        deliveryMode: "card_only",
        idempotencyKey: "pub",
      })
    ).status,
  ).toBe(200);
  expect(send.mock.calls.find(([, frame]) => frame.type === "bot.card")?.[2]).toEqual([
    "human:a",
    "human:host",
  ]);
  expect(h.log).toEqual(["attach", "infer"]);
});
it("dictation-only degrades at entry and on the server without calling TTS", async () => {
  const h = emulatedRoom(new Hono());
  h.deps.voice.ttsAvailable = async () => false;
  const response = await h.post("a", "m/join", { botId: "b-a" });
  expect((await response.json()).ttsAvailable).toBe(false);
  const out = await h.post("a", "m/speak", speak);
  expect(await out.json()).toMatchObject({
    deliveryMode: "card_only",
    degradedReason: "TTS_UNAVAILABLE",
  });
  expect(h.log).toEqual(["attach", "infer"]);
});

it("accepts a cookie and Idempotency-Key without a timestamp on both browser turn endpoints", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("a", "m/join", { botId: "b-a" });
  const observed = vi.spyOn(h.store, "begin");
  const start = Date.now();
  const preview = await h.post("a", "m/speak", {
    deliveryMode: "private_preview",
    idempotencyKey: "preview",
  });
  expect(preview.status).toBe(200);
  const { turnId } = await preview.json();
  const publish = { turnId, deliveryMode: "card_only", idempotencyKey: "publish" };
  expect(
    (await h.post("a", "m/publish-preview", publish, { "x-live-meeting-timestamp": "1" })).status,
  ).toBe(403);
  expect((await h.post("a", "m/publish-preview", publish)).status).toBe(200);
  expect(observed).toHaveBeenCalledTimes(2);
  for (const call of observed.mock.calls) {
    expect(call[3]).toBeGreaterThanOrEqual(start);
    expect(call[3]).toBeLessThanOrEqual(Date.now());
  }
  expect((await h.post("a", "m/publish-preview", publish)).status).toBe(409);
});
it.each([false, true])(
  "null speech returns a public card with no TTS error or second inference (preview=%s)",
  async (preview) => {
    const h = emulatedRoom(new Hono());
    await h.post("host", "m/join");
    await h.post("a", "m/join", { botId: "b-a" });
    const infer = vi.spyOn(h.runtimeBridge, "infer").mockResolvedValue({
      spoken_summary: null,
      visual_card: { title: "Review", body: "Card", references: [] },
    });
    const send = vi.spyOn(h.sfu, "sendData");
    let response: Response;
    if (preview) {
      const draft = await h.post("a", "m/speak", {
        deliveryMode: "private_preview",
        idempotencyKey: "draft",
      });
      expect(draft.status).toBe(200);
      const { turnId } = await draft.json();
      expect(send.mock.calls.map(([, f]) => f.type)).toEqual(["bot.private_preview"]);
      response = await h.post("a", "m/publish-preview", { ...speak, turnId });
    } else response = await h.post("a", "m/speak", speak);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      turnId: expect.any(String),
      deliveryMode: "card_only",
      degradedReason: null,
    });
    expect(send.mock.calls.filter(([, f]) => f.type === "bot.card")).toHaveLength(1);
    expect(
      send.mock.calls.some(([, f]) => f.type === "seat.state" && f.seat.state === "speaking"),
    ).toBe(false);
    expect(infer).toHaveBeenCalledOnce();
    expect(h.log).not.toContain("speak");
    expect(h.locked()).toBe(false);
  },
);
