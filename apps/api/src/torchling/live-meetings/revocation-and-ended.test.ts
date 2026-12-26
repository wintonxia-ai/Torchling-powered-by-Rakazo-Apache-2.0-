import {
  JoinLiveMeetingResponseSchema,
  LIVE_MEETING_API_BASE,
} from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { OwnerPresence } from "./owner-presence.js";
import { emulatedRoom } from "./sfu/livekit-emulator.js";

afterEach(() => {
  vi.useRealTimers();
});
it.each(["mailbox", "skill", "archive", "membership"])(
  "VETO-3 revokes %s while speaking and fences subsequent attempts",
  async (reason) => {
    const h = emulatedRoom(new Hono());
    const remove = vi.spyOn(h.sfu, "removeParticipant");
    await h.post("a", "m/join", { botId: "b-a" });
    const [target] = h.control.revocationTargets();
    if (!target) throw new Error("missing seat");
    const events: string[] = [];
    h.deps.bridge = async (key) => {
      events.push(key);
      if (key === "speak") {
        expect(h.locked()).toBe(true);
        h.store.recheck = async () => {
          throw new ClientError("FORBIDDEN", reason);
        };
        await expect(target.recheck()).rejects.toThrow(reason);
        await target.revoke();
        expect(h.locked()).toBe(false);
      }
      return { ok: true };
    };
    await h.post("a", "m/speak", { deliveryMode: "voice_and_card", idempotencyKey: "voice" });
    expect(events).toEqual(["speak", "interrupt", "evict"]);
    expect(remove).toHaveBeenCalledWith("lm-m", "bot:b-a");
    expect([...h.control.revocationTargets()]).toHaveLength(0);
    expect(
      (await h.post("a", "m/speak", { deliveryMode: "card_only", idempotencyKey: "again" })).status,
    ).toBe(403);
    expect(h.log.filter((x) => x === "infer")).toHaveLength(1);
  },
);
it("VETO-4 closes RTC, denies stale upgrades and renewal and limits history to attendees", async () => {
  const h = emulatedRoom(new Hono());
  const join = JoinLiveMeetingResponseSchema.parse(await (await h.post("host", "m/join")).json());
  const { token } = join.connection;
  h.sfu.join("lm-m", token);
  expect(await h.control.authorizeRtc(token)).toBe(true);
  expect((await h.post("host", "m/end")).status).toBe(200);
  expect(() => h.sfu.join("lm-m", token)).toThrow();
  expect(() => h.sfu.subscribe("lm-m", token)).toThrow();
  await expect(h.control.authorizeRtc(token)).rejects.toThrow();
  expect((await h.post("host", "m/token/renew")).status).toBe(403);
  const transcripts = (user: string, space = "s") =>
    h.app.request(`${LIVE_MEETING_API_BASE}/m/transcripts?lastSeq=0`, {
      headers: { cookie: user, "x-rakazo-space-id": space },
    });
  expect((await transcripts("other")).status).toBe(403);
  expect((await transcripts("host", "foreign")).status).toBe(403);
  expect((await transcripts("host")).status).toBe(200);
  expect(h.log).toEqual(["attach", "close", "archive"]);
});
it("interrupts immediately, ignores stale disconnects, evicts at 15s and ends 5 minutes after empty", async () => {
  vi.useFakeTimers();
  const presence = new OwnerPresence();
  const interrupt = vi.fn(async () => {}),
    leave = vi.fn(async () => {}),
    end = vi.fn(async () => {});
  presence.join("m", "a", { interrupt, leave }, end, "p1");
  await presence.disconnect("m", "a", "stale");
  expect(interrupt).not.toHaveBeenCalled();
  await presence.disconnect("m", "a", "p1");
  expect(presence.online("m", "a")).toBe(false);
  expect(interrupt).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(14999);
  expect(leave).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(leave).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(299999);
  expect(end).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(end).toHaveBeenCalledOnce();
});
it("explicit leave evicts the bot immediately and prevents automatic rejoin", async () => {
  const h = emulatedRoom(new Hono());
  const { connection } = JoinLiveMeetingResponseSchema.parse(
    await (await h.post("a", "m/join", { botId: "b-a" })).json(),
  );
  expect((await h.post("a", "m/leave")).status).toBe(200);
  expect(h.log).toEqual(["attach", "evict"]);
  await expect(h.control.authorizeRtc(connection.token)).rejects.toThrow();
});
it("still stops local media when another worker has already evicted the seat", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("a", "m/join", { botId: "b-a" });
  const [target] = h.control.revocationTargets();
  if (!target) throw new Error("missing seat");
  const remove = vi.spyOn(h.sfu, "removeParticipant");
  h.store.control = async () => {
    throw new ClientError("FORBIDDEN", "已踢出");
  };
  await target.revoke();
  expect(remove).toHaveBeenCalledWith("lm-m", "bot:b-a");
  expect(h.log).toEqual(["attach", "evict"]);
  expect([...h.control.revocationTargets()]).toHaveLength(0);
});

it.each(["stop", "evict-bot"])(
  "the host can %s another owner's live turn without obtaining the private preview",
  async (action) => {
    const h = emulatedRoom(new Hono());
    const owner = JoinLiveMeetingResponseSchema.parse(
      await (await h.post("a", "m/join", { botId: "b-a" })).json(),
    );
    const host = JoinLiveMeetingResponseSchema.parse(await (await h.post("host", "m/join")).json());
    h.sfu.join("lm-m", owner.connection.token);
    h.sfu.join("lm-m", host.connection.token);
    const preview = await h.post("a", "m/speak", {
      deliveryMode: "private_preview",
      idempotencyKey: "draft",
    });
    expect(preview.status).toBe(200);
    expect(h.sfu.subscribe("lm-m", host.connection.token)).toEqual([]);
    const calls = vi.spyOn(h.store, "control");
    const events: string[] = [];
    h.deps.bridge = async (key, payload) => {
      events.push(key);
      if (key === "speak" && "turnId" in payload) {
        const target =
          action === "stop" ? { botId: "b-a", turnId: payload.turnId } : { botId: "b-a" };
        expect((await h.post("host", `m/${action}`, target)).status).toBe(200);
        expect(h.locked()).toBe(false);
      }
      return { ok: true };
    };
    const res = await h.post("a", "m/speak", {
      deliveryMode: "voice_and_card",
      idempotencyKey: "public",
    });
    expect(res.status).toBe(403);
    expect(calls).toHaveBeenCalledOnce();
    expect(calls.mock.calls[0]?.[0].userId).toBe("host");
    expect(events).toContain("interrupt");
    const hostFrames = h.sfu.subscribe("lm-m", host.connection.token);
    const ownerFrames = h.sfu.subscribe("lm-m", owner.connection.token);
    expect(
      hostFrames.some((f) => f.type === "meeting.revoked" || f.type === "bot.private_preview"),
    ).toBe(false);
    const states = hostFrames.flatMap((f) => (f.type === "seat.state" ? [f.seat.state] : []));
    expect(states).toEqual(
      action === "stop"
        ? ["inferring", "speaking", "interrupted", "listening"]
        : ["inferring", "speaking", "evicted"],
    );
    expect(ownerFrames.filter((f) => f.type === "meeting.revoked")).toHaveLength(
      action === "stop" ? 0 : 1,
    );
  },
);
it("pushes join and bringBot state, then sends revocation only to the affected human", async () => {
  const h = emulatedRoom(new Hono());
  const send = vi.spyOn(h.sfu, "sendData");
  await h.post("host", "m/join");
  await h.post("a", "m/join");
  const added = await h.post("a", "m/bots", { botId: "b-a" });
  expect(added.status).toBe(200);
  expect(
    send.mock.calls.flatMap(([, f]) => (f.type === "seat.state" ? [f.seat.seatId] : [])),
  ).toEqual(["host", "a", "b-a"]);
  const [target] = h.control.revocationTargets();
  if (!target) throw new Error("missing seat");
  await target.revoke("MISSING_LIVE_MEETING_SKILL");
  const revoke = send.mock.calls.filter(([, f]) => f.type === "meeting.revoked");
  expect(revoke).toEqual([
    [
      "lm-m",
      expect.objectContaining({
        seatId: "b-a",
        meetingId: "m",
        reasonCode: "MISSING_LIVE_MEETING_SKILL",
      }),
      ["human:a"],
    ],
  ]);
  expect(send.mock.calls.at(-2)?.[1]).toMatchObject({
    type: "seat.state",
    seat: { state: "evicted" },
  });
  expect(send.mock.calls.at(-2)?.[2]).toEqual(["human:host", "human:a"]);
});
it("broadcasts meeting.ended to all remaining humans before deleting the room", async () => {
  const h = emulatedRoom(new Hono());
  await h.post("host", "m/join");
  await h.post("a", "m/join", { botId: "b-a" });
  const send = vi.spyOn(h.sfu, "sendData");
  const close = vi.spyOn(h.sfu, "deleteRoom");
  expect((await h.post("host", "m/end")).status).toBe(200);
  expect(send).toHaveBeenCalledWith(
    "lm-m",
    expect.objectContaining({ type: "meeting.ended", meetingId: "m", endedAt: h.meeting.endedAt }),
    ["human:host", "human:a"],
  );
  expect(send).toHaveBeenCalledBefore(close);
});
