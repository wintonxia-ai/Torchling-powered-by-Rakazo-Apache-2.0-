import { createHash, createHmac, randomUUID } from "node:crypto";
import type { LiveMeetingSeat, LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { LIVE_MEETING_API_BASE } from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { archiveMinutes } from "../live-meetings-runtime/minutes-archiver.js";
import { createMediaBridge } from "./bridge-auth.js";
import type { LiveActor, LiveMeetingDeps, MeetingStore, RuntimeBridge } from "./routes.js";
import { mountLiveMeetings } from "./routes.js";
import { LiveKitEmulator } from "./sfu/livekit-emulator.js";

const origin = "https://meeting.example.test";

function actor(userId: string): LiveActor {
  return { userId, sessionId: `session-${userId}`, orgId: "o", spaceId: "s" };
}

function harness(kind: "project" | "private" = "project") {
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
  const disk = randomUUID();
  const file = randomUUID();
  const query = vi.fn(async (sql: string, values: unknown[]) => {
    if (sql.includes("catalog_existing")) {
      expect(values).toEqual(["o", "session-host", "s", "host"]);
      expect(sql).toContain("entry->>'native'=$3");
      expect(sql).toContain("entry->>'permission'='manage'");
      expect(sql).toContain("current_setting('app.rls_bypass',true)='off'");
      const kinds = sql.match(/entry->>'kind' IN \(([^)]+)\)/)?.[1];
      return { rows: kinds?.split(",").includes(`'${kind}'`) ? [{ id: disk }] : [] };
    }
    if (sql.includes("'upload'")) {
      expect(values.slice(0, 2)).toEqual(["o", "session-host"]);
      const upload = JSON.parse(String(values[2]));
      expect(upload.space).toBe(disk);
      expect(Buffer.from(upload.content, "base64").toString("utf8")).toContain(
        kind === "project" ? "会议通过" : "暂无",
      );
      return { rows: [{ id: file }] };
    }
    throw Error("unexpected query");
  });
  const runtimeBridge: RuntimeBridge = {
    infer: unused,
    async archive(input) {
      const meeting = meetings.get(input.meetingId);
      if (!meeting?.startedAt || !attended.has(`${input.meetingId}:${input.hostUserId}`)) {
        throw new ClientError("FORBIDDEN", "仅本场参会人可以查看");
      }
      archives.push(input.meetingId);
      const { hostUserId: userId, ...scope } = input;
      await archiveMinutes(
        {
          source: async () => ({
            orgId: "o",
            room: meeting,
            transcripts:
              kind === "private"
                ? []
                : [
                    {
                      meetingId: input.meetingId,
                      seq: 1,
                      trackSid: "track",
                      speakerUserId: "host",
                      speakerName: "主持人",
                      text: "会议通过",
                      startedAtMs: 0,
                      endedAtMs: 1,
                    },
                  ],
          }),
          summarize: async ({ transcripts }) => ({
            conclusions: transcripts.length ? ["会议通过"] : [],
            actionItems: [],
            openIssues: [],
            decisions: [],
          }),
          transaction: async (_, work) => work({ query }),
          lockEnded: async () => ({ receipt: null, workItemId: null }),
          attach: async (_, _scope, receipt) => {
            meeting.minutesFileId = receipt.minutesFileId;
          },
          cards: { resolve: async () => null, upsert: unused },
        },
        { ...scope, userId },
      );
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
  const post = (path: string, body: object = {}, cookie = "host") =>
    app.request(`${LIVE_MEETING_API_BASE}${path}`, {
      method: "POST",
      headers: {
        origin,
        cookie,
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
  return { post, get, archives, deps, sfu, meetings, file, query, runtimeBridge };
}

it("archives empty minutes once in the host's private disk on repeated end", async () => {
  const h = harness("private");
  const bridge = vi.spyOn(h.deps, "bridge");
  const created = await h.post("", { title: "已开场会议", spaceId: "s" });
  expect(created.status).toBe(200);
  const { meetingId } = (await created.json()) as { meetingId: string };
  expect((await h.get(`/${meetingId}/pre-join`)).status).toBe(200);
  expect((await h.post(`/${meetingId}/join`)).status).toBe(200);
  expect((await h.post(`/${meetingId}/end`)).status).toBe(200);
  expect(h.meetings.get(meetingId)?.minutesFileId).toBe(h.file);
  expect((await h.post(`/${meetingId}/end`)).status).toBe(200);
  expect(h.archives).toEqual([meetingId]);
  expect(h.query).toHaveBeenCalledTimes(2);
  expect((await h.post(`/${meetingId}/end`, {}, "guest")).status).toBe(403);
  expect(bridge.mock.calls.map(([key]) => key)).toEqual(["attach", "close"]);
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

async function started(kind: "project" | "private" = "project") {
  const h = harness(kind);
  const created = await h.post("", { title: "项目会议", spaceId: "s" });
  expect(created.status).toBe(200);
  const { meetingId: id } = (await created.json()) as { meetingId: string };
  expect((await h.post(`/${id}/join`)).status).toBe(200);
  const end = () => h.post(`/${id}/end`);
  return { ...h, id, end };
}

it("confirms a disconnected project room on the deployed bridge's empty 409 before deleting SFU", async () => {
  const h = await started();
  const events: string[] = [];
  const remove = vi.spyOn(h.sfu, "deleteRoom").mockImplementation(async () => {
    events.push("delete");
  });
  h.deps.bridge = createMediaBridge(
    "https://bridge.example.test",
    h.deps.bridgeSecret,
    async (url, init) => {
      const path = new URL(String(url)).pathname;
      events.push(`${init?.method} ${path}`);
      if (path === "/rooms/close") return new Response(null, { status: 409 });
      const headers = new Headers(init?.headers);
      const signed = [
        "GET",
        "/metrics",
        headers.get("x-live-meeting-timestamp"),
        headers.get("x-live-meeting-nonce"),
        createHash("sha256").digest("hex"),
      ].join("\n");
      expect(headers.get("x-live-meeting-signature")).toBe(
        createHmac("sha256", h.deps.bridgeSecret).update(signed).digest("hex"),
      );
      return Response.json({ rooms: [] });
    },
  );
  expect((await h.end()).status).toBe(200);
  expect(h.meetings.get(h.id)?.minutesFileId).toBe(h.file);
  expect((await h.end()).status).toBe(200);
  expect(events).toEqual(["POST /rooms/close", "GET /metrics", "delete"]);
  expect(remove).toHaveBeenCalledWith(`lm-${h.id}`);
  expect(h.archives).toEqual([h.id]);
});

it("coalesces two authenticated ends until bridge close finishes", async () => {
  const h = await started();
  const gate = deferred();
  const both = deferred();
  const end = h.deps.store.end;
  let checks = 0;
  h.deps.store.end = async (actor, id) => {
    const room = await end(actor, id);
    if (++checks === 2) both.resolve();
    return room;
  };
  const remove = vi.spyOn(h.sfu, "deleteRoom");
  const close = vi.spyOn(h.deps, "bridge").mockImplementation(async () => {
    await gate.promise;
    return { ok: true };
  });
  const results = Promise.all([h.end(), h.end()]);
  await both.promise;
  expect(remove).not.toHaveBeenCalled();
  gate.resolve();
  expect((await results).map((r) => r.status)).toEqual([200, 200]);
  expect(close).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledOnce();
  expect(h.archives).toEqual([h.id]);
});

it.each(["different SID", "different meeting", "still active"])(
  "rejects an empty 409 when metrics show %s",
  async (state) => {
    const h = await started();
    const { roomSid } = await h.deps.store.room(actor("host"), h.id);
    const remove = vi.spyOn(h.sfu, "deleteRoom");
    h.deps.bridge = createMediaBridge(
      "https://bridge.example.test",
      h.deps.bridgeSecret,
      async (_url, init) =>
        init?.method === "GET"
          ? Response.json({
              rooms: [
                {
                  meetingId: state === "different meeting" ? "other" : h.id,
                  roomSid: state === "different SID" ? "RM_wrong" : roomSid,
                  stt_worker_count: 1,
                  active_speaking_bots: 0,
                },
              ],
            })
          : new Response(null, { status: 409 }),
    );
    const res = await h.end();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: state === "still active" ? "MEETING_BRIDGE_CONFLICT" : "ROOM_SID_MISMATCH",
    });
    expect(remove).not.toHaveBeenCalled();
  },
);

it.each(["ROOM_SID_MISMATCH", "ROOM_BUSY"])(
  "never treats a coded 409 %s as an absent bridge",
  async (code) => {
    const h = await started();
    const request = vi.fn(async () => Response.json({ code }, { status: 409 }));
    h.deps.bridge = createMediaBridge("https://bridge.example.test", h.deps.bridgeSecret, request);
    expect((await h.end()).status).toBe(409);
    expect(request).toHaveBeenCalledOnce();
  },
);

it("retries a failed archive without leaking the error or failing on a closed room", async () => {
  const h = await started();
  vi.spyOn(h.runtimeBridge, "archive").mockRejectedValueOnce(Error("sensitive data"));
  const res = await h.end();
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({
    code: "MEETING_ARCHIVE_RETRY",
    humanReasonZh: expect.stringContaining("重试"),
  });
  h.deps.bridge = createMediaBridge(
    "https://bridge.example.test",
    h.deps.bridgeSecret,
    async (_url, init) =>
      Response.json(
        { ...JSON.parse(String(init?.body)), code: "ROOM_ALREADY_CLOSED" },
        { status: 409 },
      ),
  );
  expect((await h.end()).status).toBe(200);
  expect(h.archives).toEqual([h.id]);
});

it("fails closed if bridge state cannot be confirmed, then permits retry", async () => {
  const h = await started();
  const bridge = h.deps.bridge;
  h.deps.bridge = createMediaBridge(
    "https://bridge.example.test",
    h.deps.bridgeSecret,
    async (_url, init) =>
      init?.method === "GET"
        ? Response.json({ error: "internal detail" })
        : new Response(null, { status: 409 }),
  );
  const failed = await h.end();
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({
    code: "MEETING_CLEANUP_RETRY",
    humanReasonZh: expect.stringContaining("重试"),
  });
  h.deps.bridge = bridge;
  const close = vi.spyOn(h.deps, "bridge");
  expect((await h.end()).status).toBe(200);
  expect(close).toHaveBeenCalledOnce();
  expect(h.archives).toEqual([h.id]);
});

it("rejects a closed-room response for a different SID", async () => {
  const h = await started();
  h.deps.bridge = createMediaBridge("https://bridge.example.test", h.deps.bridgeSecret, async () =>
    Response.json({ code: "ROOM_CLOSED", meetingId: h.id, roomSid: "RM_other" }, { status: 409 }),
  );
  const response = await h.end();
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "ROOM_SID_MISMATCH" });
  expect(h.archives).toEqual([]);
});

it("keeps a failed SFU deletion retryable before recording the archive receipt", async () => {
  const h = await started();
  const remove = vi.spyOn(h.sfu, "deleteRoom").mockRejectedValueOnce(Error("internal detail"));
  const failure = await h.end();
  expect(failure.status).toBe(503);
  expect(await failure.json()).toMatchObject({ code: "MEETING_CLEANUP_RETRY" });
  expect(h.archives).toEqual([]);
  expect((await h.end()).status).toBe(200);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(h.archives).toEqual([h.id]);
});

it("refuses ambiguous private disk matches without uploading", async () => {
  const h = await started("private");
  h.query.mockResolvedValueOnce({ rows: [{ id: randomUUID() }, { id: randomUUID() }] });
  expect((await h.end()).status).toBe(403);
  expect(h.query).toHaveBeenCalledOnce();
});

it("checks the stored SID against the attached room before any remote cleanup", async () => {
  const h = await started();
  const end = h.deps.store.end;
  h.deps.store.end = async (a, id) => ({ ...(await end(a, id)), roomSid: "RM_wrong" });
  const bridge = vi.spyOn(h.deps, "bridge");
  const remove = vi.spyOn(h.sfu, "deleteRoom");
  expect((await h.end()).status).toBe(409);
  expect(bridge).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it("does not claim the meeting ended if its store failed", async () => {
  const h = await started();
  vi.spyOn(h.deps.store, "end").mockRejectedValueOnce(Error("internal detail"));
  const failure = await h.end();
  expect(failure.status).toBe(503);
  expect(await failure.json()).toEqual({
    code: "MEETING_END_RETRY",
    humanReasonZh: expect.stringContaining("重试"),
  });
  expect(h.archives).toEqual([]);
  expect((await h.end()).status).toBe(200);
});
