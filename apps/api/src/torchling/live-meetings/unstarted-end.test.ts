import { randomUUID } from "node:crypto";
import type { LiveMeetingSeat, LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { LIVE_MEETING_API_BASE } from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import { Hono } from "hono";
import { expect, it } from "vitest";
import type { LiveActor, LiveMeetingDeps, MeetingStore, RuntimeBridge } from "./routes.js";
import { mountLiveMeetings } from "./routes.js";
import { LiveKitEmulator } from "./sfu/livekit-emulator.js";

const origin = "https://meeting.example.test";

function actor(userId: string): LiveActor {
  return { userId, sessionId: `session-${userId}`, orgId: "o", spaceId: "s" };
}

function harness() {
  const credentials = { apiKey: "example-key", apiSecret: randomUUID() };
  const sfu = new LiveKitEmulator(credentials);
  const meetings = new Map<string, LiveMeetingSummary>();
  const seats = new Map<string, LiveMeetingSeat[]>();
  const sids = new Map<string, string>();
  const attended = new Set<string>();
  const archives: string[] = [];
  let created = 0;
  const deny = (ok: unknown, message = "无权操作本场会议") => {
    if (!ok) throw new ClientError("FORBIDDEN", message);
  };
  const roomOf = (id: string) => {
    const meeting = meetings.get(id);
    deny(meeting, "会议不存在");
    return {
      meeting: meeting!,
      roomName: `lm-${id}`,
      roomSid: sids.get(id) ?? null,
      seats: seats.get(id) ?? [],
      seatId: "host",
    };
  };
  const unused = async () => {
    throw new ClientError("FORBIDDEN", "unused");
  };
  const store = {
    create: async (a: LiveActor, input: { title: string; spaceId: string }) => {
      deny(input.spaceId === a.spaceId);
      created += 1;
      const meetingId = `meet-${created}`;
      const meeting: LiveMeetingSummary = {
        meetingId,
        meetingNumber: String(100000000 + created),
        title: input.title,
        spaceId: a.spaceId,
        hostUserId: a.userId,
        groupId: null,
        calendarEventId: null,
        state: "scheduled",
        scheduledAt: null,
        startedAt: null,
        endedAt: null,
        humanCount: 0,
        botCount: 0,
        minutesFileId: null,
      };
      meetings.set(meetingId, meeting);
      seats.set(meetingId, []);
      return meeting;
    },
    resolveNumber: unused,
    room: async (a: LiveActor, id: string) => {
      deny(a.spaceId === "s");
      return roomOf(id);
    },
    eligibility: async () => [],
    join: async (
      a: LiveActor,
      id: string,
      _mode: "join" | "bringBot" | "renewToken",
      _botId: string | undefined,
      open: (name: string) => Promise<string>,
    ) => {
      const room = roomOf(id);
      deny(room.meeting.state !== "ended");
      if (room.meeting.state === "scheduled") {
        room.meeting.state = "active";
        room.meeting.startedAt = new Date().toISOString();
      }
      if (!sids.has(id)) sids.set(id, await open(room.roomName));
      const roster = seats.get(id) ?? [];
      if (!roster.some((seat) => seat.kind === "human" && seat.userId === a.userId)) {
        roster.push({
          kind: "human",
          seatId: a.userId,
          userId: a.userId,
          name: a.userId,
          state: "listening",
        });
        room.meeting.humanCount = roster.filter((seat) => seat.kind === "human").length;
        attended.add(`${id}:${a.userId}`);
      }
      seats.set(id, roster);
      return { ...roomOf(id), seatId: a.userId };
    },
    recheck: unused,
    begin: unused,
    ready: unused,
    finish: unused,
    speech: unused,
    control: unused,
    end: async (a: LiveActor, id: string) => {
      const room = roomOf(id);
      deny(a.userId === room.meeting.hostUserId);
      if (room.meeting.state !== "ended") {
        room.meeting.state = "ended";
        room.meeting.endedAt = new Date().toISOString();
      }
      return roomOf(id);
    },
    media: unused,
    track: unused,
    append: unused,
    transcripts: unused,
    decisions: unused,
    history: unused,
  } as MeetingStore;
  const runtimeBridge: RuntimeBridge = {
    infer: unused,
    async archive(input) {
      const meeting = meetings.get(input.meetingId);
      if (!meeting?.startedAt || !attended.has(`${input.meetingId}:${input.hostUserId}`)) {
        throw new ClientError("FORBIDDEN", "仅本场参会人可以查看");
      }
      archives.push(input.meetingId);
    },
  };
  const deps: LiveMeetingDeps = {
    origin,
    credentials,
    store,
    sfu,
    serverUrl: "wss://rtc.example.test",
    bridgeSecret: randomUUID(),
    session: async (req) => actor(req.headers.get("cookie") ?? ""),
    bridge: async () => ({ ok: true }),
    voice: {
      ttsAvailable: async () => true,
      transcribe: async () => "",
      synthesize: async () => null,
    },
    runtimeBridge,
  };
  const app = new Hono();
  mountLiveMeetings(app, deps);
  const post = (path: string, body: object = {}) =>
    app.request(`${LIVE_MEETING_API_BASE}${path}`, {
      method: "POST",
      headers: {
        origin,
        cookie: "host",
        "x-rakazo-space-id": "s",
        "content-type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(body),
    });
  const get = (path: string) =>
    app.request(`${LIVE_MEETING_API_BASE}${path}`, {
      headers: { cookie: "host", "x-rakazo-space-id": "s" },
    });
  return { post, get, archives };
}

it("archives a started meeting after create, pre-join, join and end", async () => {
  const h = harness();
  const created = await h.post("", { title: "已开场会议", spaceId: "s" });
  expect(created.status).toBe(200);
  const { meetingId } = (await created.json()) as { meetingId: string };
  expect((await h.get(`/${meetingId}/pre-join`)).status).toBe(200);
  expect((await h.post(`/${meetingId}/join`)).status).toBe(200);
  expect((await h.post(`/${meetingId}/end`)).status).toBe(200);
  expect(h.archives).toEqual([meetingId]);
});

it("ends an unstarted empty meeting without archive or 403 and keeps join closed", async () => {
  const h = harness();
  const created = await h.post("", { title: "未开场空会议", spaceId: "s" });
  expect(created.status).toBe(200);
  const { meetingId } = (await created.json()) as { meetingId: string };
  const ended = await h.post(`/${meetingId}/end`);
  expect(ended.status).toBe(200);
  expect(h.archives).toEqual([]);
  expect((await h.post(`/${meetingId}/end`)).status).toBe(200);
  expect(h.archives).toEqual([]);
  expect((await h.get(`/${meetingId}/pre-join`)).status).toBe(403);
  expect((await h.post(`/${meetingId}/join`)).status).toBe(403);
});
