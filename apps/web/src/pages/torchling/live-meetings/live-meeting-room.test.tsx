// @vitest-environment jsdom

import type {
  LiveMeetingBotEligibility,
  LiveMeetingSeat,
  LiveMeetingSummary,
} from "@rakazo/contracts/live-meetings";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotEligibilityPicker } from "./BotEligibilityPicker";
import { parseLiveMeetingCard } from "./client";
import { GroupMeetingCard } from "./GroupMeetingCard";
import type { LiveMeetingRoomFixture } from "./LiveMeetingRoomPage";
import { LiveMeetingRoomPage, uidFromJoin } from "./LiveMeetingRoomPage";
import { MyBotConsole } from "./MyBotConsole";
import { PreJoinDialog } from "./PreJoinDialog";
import { applyLiveMeetingFrame } from "./use-livekit-room";

const disconnect = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("livekit-client", () => ({
  RoomEvent: {
    DataReceived: "dataReceived",
    ActiveSpeakersChanged: "activeSpeakersChanged",
    Disconnected: "disconnected",
    Reconnected: "reconnected",
    TrackSubscribed: "trackSubscribed",
    TrackUnsubscribed: "trackUnsubscribed",
  },
  Room: class {
    disconnect = disconnect;
    connect = vi.fn(async () => undefined);
    on() {
      return this;
    }
    localParticipant = {
      identity: "human:owner",
      setCameraEnabled: vi.fn(async () => undefined),
      setMicrophoneEnabled: vi.fn(async () => undefined),
      setScreenShareEnabled: vi.fn(async () => undefined),
    };
  },
}));

const meeting: LiveMeetingSummary = {
  meetingId: "meeting",
  meetingNumber: "012345678",
  title: "周会",
  spaceId: "space",
  hostUserId: "host",
  groupId: null,
  calendarEventId: null,
  state: "active",
  scheduledAt: null,
  startedAt: "2026-12-26T04:00:00Z",
  endedAt: null,
  humanCount: 2,
  botCount: 1,
  minutesFileId: null,
};

const seats: LiveMeetingSeat[] = [
  { kind: "human", seatId: "h1", userId: "owner", name: "主人", state: "listening" },
  { kind: "human", seatId: "h2", userId: "host", name: "主持", state: "listening" },
  {
    kind: "bot",
    seatId: "b1",
    botId: "bot-1",
    name: "研发助手",
    broughtByUserId: "owner",
    state: "listening",
  },
];

function fixture(uid: string, extra: Partial<LiveMeetingRoomFixture> = {}): LiveMeetingRoomFixture {
  return {
    meeting,
    seats,
    transcripts: [],
    cards: [],
    uid,
    ttsAvailable: true,
    ownerNames: { owner: "张伟" },
    ...extra,
  };
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const send = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
    onchange: null,
  }));
  vi.stubGlobal("fetch", send.mockReset());
  vi.stubGlobal("crypto", { randomUUID: () => "once-key-1" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(node: React.ReactNode) {
  await act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>));
}

it.each(["active", "ended"] as const)(
  "renders the server's %s group message without leaking the private title",
  async (state) => {
    // Exercise the real server serializer without pulling API sources into the web project.
    const { syncGroupCard, meetingMessage } = await vi.importActual<{
      syncGroupCard: (
        transport: {
          resolve: (meetingId: string) => Promise<unknown>;
          upsert: (target: unknown, card: unknown) => Promise<void>;
        },
        org: string,
        room: LiveMeetingSummary,
        count: number,
      ) => Promise<void>;
      meetingMessage: (
        room: LiveMeetingSummary,
        card: unknown,
      ) => { body: string; requestId: string };
    }>("../../../../../api/src/torchling/live-meetings-runtime/group-card-sync");
    const room = {
      ...meeting,
      state,
      groupId: "group",
      minutesFileId: state === "ended" ? "file" : null,
    };
    await syncGroupCard(
      {
        resolve: async (meetingId) => ({
          orgId: "org",
          spaceId: room.spaceId,
          groupId: "group",
          meetingId,
          kind: "group",
        }),
        upsert: async (_, card) => {
          const { body, requestId } = meetingMessage(room, card);
          expect(requestId).toMatch(/^1080[0-9a-f]{4}-[0-9a-f]{4}-8/);
          expect(body).not.toContain(room.title);
          const parsed = parseLiveMeetingCard(body);
          if (!parsed) throw Error("server card incompatible");
          await render(<GroupMeetingCard card={parsed} spaceId={room.spaceId} />);
        },
      },
      "org",
      room,
      3,
    );
    expect(host.textContent).toContain(state === "ended" ? "查看纪要与 3 项待办" : "在会 2 人");
  },
);

it("renders desktop 1280 and mobile 390 control labels without clipping", async () => {
  await render(<LiveMeetingRoomPage fixture={fixture("owner")} />);
  expect(host.querySelector('[data-layout="desktop"]')).not.toBeNull();
  expect(host.textContent).toContain("共享转写运行中 · 1 位 Bot 静默听会");
  expect(host.textContent).toContain("让我的 Bot 发言");
  expect(host.textContent).toContain("停止发言");
  expect(host.textContent).toContain("静音");
  expect(host.textContent).toContain("离开");
  await render(<LiveMeetingRoomPage compact fixture={fixture("owner")} />);
  const room = host.querySelector('[data-testid="live-meeting-room"]')!;
  expect(room.getAttribute("data-layout")).toBe("mobile");
  expect(host.querySelector('[data-testid="meeting-controls"]')?.textContent).toContain(
    "让我的 Bot 发言",
  );
  expect(host.querySelector('[data-testid="meeting-controls"]')?.textContent).toContain("离开");
  expect(host.textContent).toContain("实时听记");
  expect(host.textContent).toContain("Bot 卡片");
  expect(
    [...host.querySelectorAll("button")].filter((button) => button.textContent === "字幕"),
  ).toHaveLength(0);
});

it("keeps a single Bot 卡片 and 实时听记 tab group on compact and 390px phone layouts", async () => {
  const countTabs = () => {
    const buttons = [...host.querySelectorAll("button")];
    return {
      cards: buttons.filter((button) => button.textContent === "Bot 卡片").length,
      transcripts: buttons.filter((button) => button.textContent === "实时听记").length,
      captions: buttons.filter((button) => button.textContent === "字幕").length,
    };
  };
  await render(<LiveMeetingRoomPage compact fixture={fixture("owner")} />);
  expect(host.querySelector('[data-layout="mobile"]')).not.toBeNull();
  expect(countTabs()).toEqual({ cards: 1, transcripts: 1, captions: 0 });

  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 844px"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
    onchange: null,
  }));
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  await render(<LiveMeetingRoomPage fixture={fixture("owner")} />);
  expect(host.querySelector('[data-layout="mobile"]')).not.toBeNull();
  expect(countTabs()).toEqual({ cards: 1, transcripts: 1, captions: 0 });
});

it("isolates owner, guest and host bot actions", async () => {
  await render(
    <MyBotConsole
      meetingId="meeting"
      spaceId="space"
      uid="owner"
      hostUserId="host"
      seats={seats}
      ttsAvailable
      open
      onOpenChange={() => undefined}
    />,
  );
  expect(host.textContent).toContain("悄悄先给我看");
  expect(host.querySelector('[data-testid="direct-card-only"]')).not.toBeNull();

  await render(
    <MyBotConsole
      meetingId="meeting"
      spaceId="space"
      uid="guest"
      hostUserId="host"
      seats={seats}
      ttsAvailable
      open
      onOpenChange={() => undefined}
    />,
  );
  expect(host.textContent).not.toContain("悄悄先给我看");
  expect(host.textContent).toContain("仅主人可触发该 Bot 发言");
  expect(host.textContent).not.toContain("请出该 Bot");

  await render(
    <MyBotConsole
      meetingId="meeting"
      spaceId="space"
      uid="host"
      hostUserId="host"
      seats={seats}
      ttsAvailable
      open
      onOpenChange={() => undefined}
    />,
  );
  expect(host.textContent).toContain("停止播报");
  expect(host.textContent).toContain("请出该 Bot");
  expect(host.textContent).not.toContain("悄悄先给我看");
});

it("sends privatePrompt only with private_preview and publishes without a second prompt", async () => {
  send.mockResolvedValue(
    Response.json({ turnId: "turn-1", deliveryMode: "private_preview", degradedReason: null }),
  );
  await render(
    <MyBotConsole
      meetingId="meeting"
      spaceId="space"
      uid="owner"
      hostUserId="host"
      seats={seats}
      ttsAvailable
      open
      onOpenChange={() => undefined}
    />,
  );
  const input = host.querySelector<HTMLInputElement>('input[aria-label="私密密语"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "先给我看草稿");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === "悄悄先给我看")!.click();
  });
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  const previewBody = JSON.parse(String(send.mock.calls[0]?.[1]?.body));
  expect(previewBody.deliveryMode).toBe("private_preview");
  expect(previewBody.privatePrompt).toBe("先给我看草稿");

  send.mockResolvedValue(
    Response.json({ turnId: "turn-2", deliveryMode: "card_only", degradedReason: null }),
  );
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-testid="direct-card-only"]')!.click();
  });
  await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThan(1));
  const direct = JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body));
  expect(direct.deliveryMode).toBe("card_only");
  expect(direct).not.toHaveProperty("privatePrompt");
});

it("shows a gentle TTS fallback instead of blocking", async () => {
  await render(
    <MyBotConsole
      meetingId="meeting"
      spaceId="space"
      uid="owner"
      hostUserId="host"
      seats={seats}
      ttsAvailable={false}
      open
      onOpenChange={() => undefined}
    />,
  );
  expect(host.textContent).toContain("当前企业未配置语音合成，已自动切换为文字卡片输出");
});

it("shows non-dumb eligibility reasons and pre-join anchor with camera off", async () => {
  const bots: LiveMeetingBotEligibility[] = [
    { botId: "ok", name: "合格助手", eligible: true, reasonCode: null, humanReasonZh: null },
    {
      botId: "mail",
      name: "无邮箱",
      eligible: false,
      reasonCode: "NO_EXTERNAL_MAILBOX",
      humanReasonZh: "未开通对外邮箱身份",
    },
    {
      botId: "skill",
      name: "无技能",
      eligible: false,
      reasonCode: "MISSING_LIVE_MEETING_SKILL",
      humanReasonZh: "未装配在线会议技能",
    },
  ];
  await render(<BotEligibilityPicker bots={bots} selectedId={null} onSelect={() => undefined} />);
  expect(host.textContent).toContain("未开通对外邮箱身份");
  expect(host.textContent).toContain("去身份与邮箱开通 ↗");
  expect(host.textContent).toContain("未装配在线会议技能");
  expect(host.textContent).toContain("1 键装配");
  expect(host.querySelector("button[disabled]")).toBeNull();

  await render(
    <PreJoinDialog spaceId="space" mode="create" onClose={() => undefined} bots={bots} />,
  );
  expect(document.body.textContent).toContain("大家实时说话，我的 Bot 只听不插嘴，我点了才说");
  expect(document.body.textContent).toContain("摄像头默认关闭");
});

it("mounts the live-meeting skill with the strict bot-skills contract and reports a full slot", async () => {
  const bots: LiveMeetingBotEligibility[] = [
    {
      botId: "skill",
      name: "无技能",
      eligible: false,
      reasonCode: "MISSING_LIVE_MEETING_SKILL",
      humanReasonZh: "未装配在线会议技能",
    },
  ];
  send.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/bot-skills?bot=")) {
      return Response.json({
        revision: 4,
        catalog: [
          {
            skill: "builtin:office:live-meeting",
            version: "1.0.0",
            sourceKind: "platform_builtin",
          },
        ],
      });
    }
    if (url.endsWith("/bot-skills") && init?.method === "POST") {
      return Response.json({ error: "slot full" }, { status: 409 });
    }
    return Response.json({});
  });
  await render(
    <PreJoinDialog spaceId="space" mode="create" onClose={() => undefined} bots={bots} />,
  );
  await act(async () => {
    [...document.body.querySelectorAll("button")]
      .find((button) => button.textContent === "1 键装配")!
      .click();
  });
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("技能槽已满，请到技能面板替换后再装配在线会议技能"),
  );
  const post = send.mock.calls.find((call) => String(call[0]).endsWith("/bot-skills"));
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    action: "mount",
    botId: "skill",
    skill: "builtin:office:live-meeting",
    version: "1.0.0",
    sourceKind: "platform_builtin",
    expectedRevision: 4,
    initialState: "enabled",
  });
});

it("matches human:uid and refuses to impersonate the first human seat", () => {
  expect(uidFromJoin(seats, "human:h1")).toBe("owner");
  expect(uidFromJoin(seats, "owner")).toBe("owner");
  expect(uidFromJoin(seats, "human:owner")).toBe("owner");
  expect(uidFromJoin(seats, "human:stranger")).toBe("");
});

it("stops a bot with the live turn id instead of a hardcoded token", async () => {
  send.mockResolvedValue(Response.json({ ok: true }));
  await render(
    <MyBotConsole
      meetingId="meeting"
      spaceId="space"
      uid="owner"
      hostUserId="host"
      seats={seats}
      ttsAvailable
      open
      onOpenChange={() => undefined}
      activeTurnIdByBot={{ "bot-1": "turn-live" }}
    />,
  );
  await act(async () => {
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "停止发言")!
      .click();
  });
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({
    botId: "bot-1",
    turnId: "turn-live",
  });
});

it("evicts the bot without disabling human controls", () => {
  const next = applyLiveMeetingFrame(
    "owner",
    {
      seats,
      publicCards: [],
      privatePreview: null,
      activeTurnIdByBot: { "bot-1": "turn" },
      terminal: null,
    },
    {
      type: "meeting.revoked",
      meetingId: "meeting",
      seq: 7,
      seatId: "b1",
      reasonCode: "MISSING_LIVE_MEETING_SKILL",
    },
  );
  expect(next.terminal).toBeNull();
  expect(next.seats.find((s) => s.seatId === "b1")?.state).toBe("evicted");
  expect(next.botNotice).toContain("技能已停用");
  expect(next.activeTurnIdByBot).toEqual({});
});

it("applies all seven live-meeting frames and isolates private previews", () => {
  const empty = {
    seats,
    publicCards: [],
    privatePreview: null,
    activeTurnIdByBot: {},
    terminal: null,
  };
  const visual = {
    title: "草稿",
    body: "仅主人可见",
    references: [],
  };
  const afterSeat = applyLiveMeetingFrame("owner", empty, {
    type: "seat.state",
    meetingId: "meeting",
    seq: 1,
    seat: { ...(seats[2] as Extract<LiveMeetingSeat, { kind: "bot" }>), state: "speaking" },
  });
  expect(afterSeat.seats.find((seat) => seat.kind === "bot")?.state).toBe("speaking");
  const afterCard = applyLiveMeetingFrame("owner", afterSeat, {
    type: "bot.card",
    meetingId: "meeting",
    seq: 2,
    botId: "bot-1",
    turnId: "turn-9",
    visual_card: { title: "公开", body: "会议室可见", references: [] },
  });
  expect(afterCard.publicCards).toHaveLength(1);
  expect(afterCard.activeTurnIdByBot["bot-1"]).toBe("turn-9");
  const leaked = applyLiveMeetingFrame("guest", afterCard, {
    type: "bot.private_preview",
    meetingId: "meeting",
    seq: 3,
    botId: "bot-1",
    turnId: "turn-9",
    recipientUserId: "owner",
    visual_card: visual,
  });
  expect(leaked.privatePreview).toBeNull();
  expect(leaked.publicCards).toHaveLength(1);
  const owned = applyLiveMeetingFrame("owner", afterCard, {
    type: "bot.private_preview",
    meetingId: "meeting",
    seq: 3,
    botId: "bot-1",
    turnId: "turn-9",
    recipientUserId: "owner",
    visual_card: visual,
  });
  expect(owned.privatePreview?.card.body).toBe("仅主人可见");
  const progressed = applyLiveMeetingFrame("owner", owned, {
    type: "bot.tool_progress",
    meetingId: "meeting",
    seq: 4,
    botId: "bot-1",
    turnId: "turn-9",
    recipientUserId: null,
    tool: "space_read",
    status: "started",
  });
  expect(progressed.publicCards[0]?.tools?.[0]?.tool).toBe("space_read");
  const transcriptOnly = applyLiveMeetingFrame("owner", progressed, {
    type: "transcript.final",
    meetingId: "meeting",
    seq: 5,
    trackSid: "t1",
    startedAtMs: 1,
    endedAtMs: 2,
    speakerUserId: "owner",
    speakerName: "主人",
    text: "hello",
  });
  expect(transcriptOnly.publicCards).toHaveLength(1);
  expect(
    applyLiveMeetingFrame("owner", progressed, {
      type: "meeting.revoked",
      meetingId: "meeting",
      seq: 6,
      seatId: "h1",
      reasonCode: "EVICTED",
    }).terminal?.kind,
  ).toBe("revoked");
  expect(
    applyLiveMeetingFrame("owner", progressed, {
      type: "meeting.ended",
      meetingId: "meeting",
      seq: 7,
      endedAt: "2026-12-26T05:00:00Z",
    }).terminal?.kind,
  ).toBe("ended");
});

it("renews the LiveKit token without disconnecting a healthy room", async () => {
  vi.useFakeTimers();
  disconnect.mockClear();
  send.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/transcripts")) return Response.json({ transcripts: [], hasMore: false });
    if (url.includes("/token/renew")) {
      return Response.json({
        token: "next-token",
        serverUrl: "wss://livekit.example",
        participantIdentity: "human:owner",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ttlSeconds: 300,
      });
    }
    return Response.json({ ok: true });
  });
  await render(
    <LiveMeetingRoomPage
      fixture={fixture("owner", {
        connection: {
          token: "first-token",
          serverUrl: "wss://livekit.example",
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
          ttlSeconds: 300,
        },
      })}
    />,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(40_000);
  });
  expect(send.mock.calls.some((call) => String(call[0]).includes("/token/renew"))).toBe(true);
  expect(disconnect).not.toHaveBeenCalled();
  vi.useRealTimers();
});
