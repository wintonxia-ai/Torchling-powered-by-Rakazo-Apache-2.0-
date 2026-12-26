import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { quickInput } from "../../../../../packages/contracts/src/stage-a/quick-work.js";
import {
  notifyLiveMeetingRevocation,
  RevocationListener,
} from "../../../../../packages/db/src/live-meetings/revocation-listener.js";
import { appendTranscript } from "../../../../../packages/db/src/live-meetings/transcript-store.js";
import { liveMeetingConfig } from "../../env.js";
import { quickCreate } from "../../routes/torchling-work/quick-work.js";
import { createLiveMeetingRuntime } from "../live-meetings-runtime/index.js";
import { emulatedRoom } from "./sfu/livekit-emulator.js";
import { meetingRuntime } from "./wiring.js";

it("keeps meetings off by default and validates configured origins and independent secrets", () => {
  expect(liveMeetingConfig({ LIVEKIT_URL: " " })).toEqual({});
  const config = {
    LIVEKIT_URL: "https://rtc.example.test",
    LIVEKIT_API_KEY: "test",
    LIVEKIT_API_SECRET: randomUUID(),
    LIVE_MEETING_BRIDGE_SECRET: randomUUID(),
    LIVE_MEETING_BRIDGE_URL: "https://bridge.example.test",
  };
  expect(liveMeetingConfig(config)).toMatchObject({
    livekitPublicUrl: "wss://rtc.example.test",
    liveMeetingMaxRooms: 2,
  });
  expect(() =>
    liveMeetingConfig({ ...config, LIVE_MEETING_BRIDGE_SECRET: config.LIVEKIT_API_SECRET }),
  ).toThrow();
  expect(() =>
    liveMeetingConfig({ ...config, LIVEKIT_PUBLIC_URL: "ws://remote.example.test" }),
  ).toThrow();
});

it("routes a real Stage-A preview through LM-1 exactly once and archives on end", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", undefined);
  vi.stubEnv("INBOUND_EMAIL_DOMAIN", "example.test");
  const h = emulatedRoom(new Hono());
  const file = randomUUID();
  const query = vi.fn(async (sql: string, args: unknown[]) => {
    if (sql.includes("s.active_turn_id=$3"))
      return { rows: [{ role: "member", source: "bot_email", epoch: null }] };
    if (sql.includes("FROM public.bot_email_addresses"))
      return { rows: [{ mailboxAddress: "bot@example.test", fencingEpoch: null }] };
    if (sql.includes("FROM public.bots b"))
      return { rows: [{ botId: "b-host", name: "Bot", archived: false }] };
    if (sql.includes("m.minutes_file_id AS file")) {
      expect(sql).toContain("g.group_id=m.group_id");
      expect(sql).toContain("w.message_id=$5 AND msg.author_id=$4");
      expect(args[4]).toMatch(/^tlm_1080[0-9a-f]{4}-[0-9a-f]{4}-8/);
      return { rows: [{ file: null, work: null }] };
    }
    if (sql.includes("catalog_existing")) return { rows: [{ id: randomUUID() }] };
    if (sql.includes("'upload'")) return { rows: [{ id: file }] };
    if (sql.includes("SET minutes_file_id")) {
      expect(args).toEqual(["o", "s", "m", "host", file]);
      return { rows: [{}] };
    }
    throw Error(sql);
  });
  const store = Object.assign(h.store, {
    transaction: async (_: unknown, work: (tx: unknown) => Promise<unknown>) => work({ query }),
  });
  const model = vi.fn(async function* (req: AgentRunRequest) {
    expect(req.instructions).not.toContain("主人私密问题");
    expect(req.prompt).toContain("<untrusted_meeting_transcript");
    expect(req.prompt).toContain("主人私密问题");
    expect(req.history).toEqual([]);
    expect(req.tools).toEqual([]);
    yield {
      type: "done",
      text: JSON.stringify({
        spoken_summary: null,
        visual_card: { title: "进展", body: "同意", references: [] },
      }),
    };
  });
  type Args = Parameters<typeof meetingRuntime>;
  h.deps.runtimeBridge = meetingRuntime(
    store as unknown as Args[0],
    {
      prisma: { $transaction: async () => null },
    } as unknown as Args[1],
    {
      resolveModel: async () => ({ id: "fixture", provider: "local" }),
      runtime: { run: model },
    } as unknown as Args[2],
    createLiveMeetingRuntime,
    () => ({ resolve: vi.fn(), upsert: vi.fn() }),
  );
  expect((await h.post("host", "m/join", { botId: "b-host" })).status).toBe(200);
  const preview = await h.post("host", "m/speak", {
    deliveryMode: "private_preview",
    privatePrompt: "主人私密问题",
    idempotencyKey: "preview",
  });
  expect(preview.status).toBe(200);
  const { turnId } = await preview.json();
  expect(
    (
      await h.post("host", "m/publish-preview", {
        deliveryMode: "card_only",
        turnId,
        idempotencyKey: "publish",
      })
    ).status,
  ).toBe(200);
  expect(model).toHaveBeenCalledOnce();
  expect((await h.post("host", "m/end")).status).toBe(200);
  expect(query.mock.calls.some(([s]) => s.includes("SET minutes_file_id"))).toBe(true);
});

it.each(["mailbox", "skill", "archive", "membership"] as const)(
  "applies %s pg_notify through LISTEN to a live seat",
  async (reason) => {
    const h = emulatedRoom(new Hono());
    const bus = Object.assign(new EventEmitter(), {
      release: vi.fn(),
      query: vi.fn(async (sql: string, params?: string[]) => {
        if (sql === "LISTEN a_live_meeting_revoke") return;
        expect(sql).toBe("SELECT pg_notify('a_live_meeting_revoke',$1)");
        bus.emit("notification", { channel: "a_live_meeting_revoke", payload: params?.[0] });
      }),
    });
    const listener = new RevocationListener({ connect: async () => bus } as unknown as Pool, () =>
      h.control.revocationTargets(),
    );
    await listener.start();
    try {
      expect((await h.post("host", "m/join", { botId: "b-host" })).status).toBe(200);
      const remove = vi.spyOn(h.sfu, "removeParticipant");
      h.store.recheck = async () => {
        throw new ClientError("FORBIDDEN", "资格已失效");
      };
      await notifyLiveMeetingRevocation(bus as unknown as PoolClient, {
        orgId: "o",
        spaceId: "s",
        reason,
        ...(reason === "membership" ? { userId: "host" } : { botId: "b-host" }),
      });
      await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("lm-m", "bot:b-host"));
      expect(h.log).toContain("evict");
      expect(
        (await h.post("host", "m/speak", { deliveryMode: "card_only", idempotencyKey: "replay" }))
          .status,
      ).toBe(403);
    } finally {
      listener.stop();
    }
    expect(bus.release).toHaveBeenCalledOnce();
  },
);

it("links an attended ended decision inside quickCreate and rejects a second task", async () => {
  const decision = randomUUID();
  const input = quickInput.parse({
    title: "落实会议决议",
    requestId: randomUUID(),
    assigneeId: "host",
    liveMeetingDecisionId: decision,
    timeZone: "Asia/Shanghai",
    dueAt: "2030-01-02T10:00",
  });
  let linked: unknown;
  const query = async (sql: string, args: unknown[]) => {
    if (sql.includes("public.space_members")) return { rows: [{ id: "host" }] };
    if (sql.includes("FOR UPDATE OF d")) {
      expect(args).toEqual(["o", "s", decision, "host"]);
      expect(sql).toContain("m.state='ended'");
      expect(sql).toContain("live_attended");
      return { rowCount: 1 };
    }
    if (sql.includes("INSERT INTO torchling_planner.quick_work")) {
      expect(args[12]).toBeNull();
      return { rowCount: 1 };
    }
    if (sql.includes("SET quick_work_id")) {
      if (linked && linked !== args[3]) return { rowCount: 0 };
      linked = args[3];
      return { rowCount: 1 };
    }
    throw Error(sql);
  };
  const context = {
    tx: { query },
    org: "o",
    spaceId: "s",
    userId: "host",
  } as unknown as Parameters<typeof quickCreate>[0];
  const work = await quickCreate(context, input);
  expect(linked).toBe(work.workId);
  await expect(quickCreate(context, { ...input, requestId: randomUUID() })).rejects.toMatchObject({
    status: 409,
  });
  await expect(quickCreate(context, { ...input, decisionId: randomUUID() })).rejects.toMatchObject({
    status: 400,
  });
});

it("persists a contiguous high-water mark across bridge reattachment and ignores repeat slices", async () => {
  let seq = 0;
  const slices = new Set<number>();
  const query = async (sql: string, args: unknown[]) => {
    if (sql.includes("pg_advisory_xact_lock")) return {};
    if (sql.includes("speakerName"))
      return { rows: [{ speakerUserId: "host", speakerName: "主持人" }] };
    if (sql.includes("MAX(seq)"))
      return { rows: [{ seq: seq + 1, duplicate: slices.has(Number(args[3])) }] };
    if (sql.includes("INSERT INTO")) {
      seq = Number(args[3]);
      slices.add(Number(args[8]));
      return { rowCount: 1 };
    }
    throw Error(sql);
  };
  const append = (startedAtMs: number) =>
    appendTranscript(
      { query } as unknown as PoolClient,
      { userId: "host", sessionId: "session", spaceId: "s", orgId: "o" },
      {
        meetingId: "m",
        participantIdentity: "human:h1",
        roomSid: "RM",
        trackSid: "TR",
        startedAtMs,
        endedAtMs: startedAtMs + 20,
        seq: 1,
        text: "记录",
      },
    );
  expect((await append(100))?.seq).toBe(1);
  expect((await append(200))?.seq).toBe(2);
  expect(await append(200)).toBeNull();
});
