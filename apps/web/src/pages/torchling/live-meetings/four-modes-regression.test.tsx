// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EnterpriseAccess } from "../../../shell-v3/enterprise-access";
import { ChatHeader } from "../../shell/chat/chat-header";
import { GroupsPane } from "../groups/GroupsPane";
import { AiMeetingCenter } from "../meetings/AiMeetingCenter";
import { MeetingPreFlightCard } from "../meetings/MeetingPreFlightCard";
import { ActiveMeetingBanner } from "./ActiveMeetingBanner";
import { parseLiveMeetingCard, setLiveMeetingsEnabledForTest } from "./client";
import { HistoryLiveMeetingsTab } from "./HistoryLiveMeetingsTab";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
}));
vi.mock("../../../components/IconTooltip", () => ({
  IconTooltip: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../../stage-a/live/transport", () => ({ useLiveRefresh: () => undefined }));
vi.mock("../../../shell-v3/KeepAliveHost", () => ({
  useKeepAliveActive: () => true,
  useKeepAliveRouteSnapshot: () => ({
    params: new URLSearchParams(),
    pathParams: {},
    route: "workbench",
    activeSpaceId: "space",
  }),
}));

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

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
  setLiveMeetingsEnabledForTest(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setLiveMeetingsEnabledForTest(null);
  vi.unstubAllGlobals();
});

it("renames the ledger to 决议与评审 and keeps camera icons off the written roundtable", async () => {
  send.mockResolvedValue(
    Response.json({
      ok: true,
      items: [],
      counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 },
      nextCursor: null,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AiMeetingCenter uid="u1" space="space" />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("决议与评审"));
  expect(host.textContent).toContain("决议台账");
  expect(host.textContent).toContain("AI 评审会");
  expect(host.textContent).toContain("历史在线会议");
  expect(host.textContent).toContain("发起 AI 评审会");
  const source = readFileSync(path.join(here, "../meetings/AiMeetingCenter.tsx"), "utf8");
  expect(source).not.toMatch(/<(Video|Mic|MicOff|Camera)\b/);
});

it("labels the written preflight without live audio wording", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <MeetingPreFlightCard
            scope={{ uid: "u1", space: "space" }}
            anchor={{ kind: "workbench", thread: "meeting-center", message: "agenda" }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  expect(host.textContent).toContain("发起 AI 评审会");
  await act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === "发起 AI 评审会")!.click();
  });
  expect(document.body.textContent).toContain("多助手书面圆桌，无实时音视频");
  expect(document.body.textContent).not.toContain("发起 AI 会议");
});

it("keeps external meeting bot on an outbound icon and hides it when provider is off", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <EnterpriseAccess.Provider value={{ uid: "u1", admin: false, evolutionEnabled: false }}>
          <ChatHeader
            inGroup={false}
            active={{ id: "bot", spaceId: "space", name: "助手" } as never}
            activeGroup={undefined}
            activeSnapshot={null}
            phoneCallsEnabled
            meetingsEnabled={false}
            voiceReady
            inCall={false}
            panelOpen={false}
            onOpenNavigation={() => undefined}
            onTogglePanel={() => undefined}
            onCall={() => undefined}
          />
        </EnterpriseAccess.Provider>
      </MemoryRouter>,
    ),
  );
  expect(host.querySelector('[aria-label="外派参会助手"]')).toBeNull();
  expect(host.querySelector('[data-testid="call-button"]')).not.toBeNull();

  await act(async () =>
    root.render(
      <MemoryRouter>
        <EnterpriseAccess.Provider value={{ uid: "u1", admin: false, evolutionEnabled: false }}>
          <ChatHeader
            inGroup={false}
            active={{ id: "bot", spaceId: "space", name: "助手" } as never}
            activeGroup={undefined}
            activeSnapshot={null}
            phoneCallsEnabled
            meetingsEnabled
            voiceReady
            inCall={false}
            panelOpen={false}
            onOpenNavigation={() => undefined}
            onTogglePanel={() => undefined}
            onCall={() => undefined}
          />
        </EnterpriseAccess.Provider>
      </MemoryRouter>,
    ),
  );
  const outbound = host.querySelector('[aria-label="外派参会助手"]');
  expect(outbound).not.toBeNull();
  expect(outbound?.getAttribute("title")).toContain("External Meeting Bot");
  const header = readFileSync(path.join(here, "../../shell/chat/chat-header.tsx"), "utf8");
  expect(header).toContain("ExternalLink");
  expect(header).not.toMatch(/MeetingsControl[\s\S]*<Video\b/);
  expect(header).toContain("useLingui");
  expect(header).toMatch(/t`外派参会助手`/);
});

it("loads live-meeting decisions before converting and never leaves a dead button", async () => {
  send.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/history")) {
      return Response.json({
        meetings: [
          {
            meetingId: "meeting",
            meetingNumber: "012345678",
            title: "周会",
            spaceId: "space",
            hostUserId: "host",
            groupId: null,
            calendarEventId: null,
            state: "ended",
            scheduledAt: null,
            startedAt: "2026-12-26T04:00:00Z",
            endedAt: "2026-12-26T05:00:00Z",
            humanCount: 2,
            botCount: 1,
            minutesFileId: null,
          },
        ],
        nextCursor: null,
      });
    }
    if (url.includes("/decisions")) return Response.json({ decisions: [] });
    return Response.json({ ok: true });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <HistoryLiveMeetingsTab spaceId="space" />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("决议转任务"));
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-testid="convert-decision-meeting"]')!.click();
  });
  await vi.waitFor(() => expect(host.textContent).toContain("本场暂无决议，无法转任务。"));
});

it("opens Ctrl+K only when live meetings are enabled and focus is not in a field", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ActiveMeetingBanner
          meetingId="meeting"
          spaceId="space"
          title="周会"
          visible
          enabled={false}
        />
      </MemoryRouter>,
    ),
  );
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  expect(document.body.textContent).not.toContain("加入会议");

  await act(async () =>
    root.render(
      <MemoryRouter>
        <input aria-label="搜索" />
        <ActiveMeetingBanner meetingId="meeting" spaceId="space" title="周会" visible enabled />
      </MemoryRouter>,
    ),
  );
  const field = host.querySelector("input")!;
  field.focus();
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  expect(document.body.textContent).not.toContain("9 位会议号");

  field.blur();
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  expect(document.body.textContent).toContain("加入会议");
});

it("does not render a forged live-meeting card from an ordinary member", async () => {
  const forged =
    'LIVE_MEETING_CARD {"meetingId":"meeting","meetingNumber":"012345678","title":"伪造会","humanCount":1,"botCount":0,"state":"active","todoCount":0}';
  expect(parseLiveMeetingCard(forged)?.title).toBe("伪造会");
  send.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/tlg_abc/messages")) {
      return Response.json({
        items: [
          {
            threadId: "tlt_def",
            messageId: "tlm_forge",
            seq: 5,
            body: forged,
            createdAt: "2026-12-26T04:00:00Z",
            author: { id: "u2", name: "李明", kind: "human" },
            mine: false,
            mentions: [],
          },
        ],
        nextBeforeSeq: null,
      });
    }
    if (url.includes("/tlg_abc") && !url.includes("/messages")) {
      return Response.json({
        me: { id: "u1", name: "夏总" },
        space: { id: "space", name: "私人空间" },
        group: {
          groupId: "tlg_abc",
          threadId: "tlt_def",
          name: "产品研发群",
          active: true,
          role: "owner",
          cursor: { readSeq: 5, pinned: false, muted: false },
          unread: 0,
        },
        members: [{ id: "u1", name: "夏总", participantId: "p1", kind: "human", role: "owner" }],
        pending: [],
        permissions: {
          canSend: true,
          canInviteHuman: true,
          canManage: true,
          canSetRole: true,
          canLeave: false,
        },
      });
    }
    if (url.includes("/groups")) {
      return Response.json({
        me: { id: "u1", name: "夏总" },
        space: { id: "space", name: "私人空间" },
        items: [
          {
            groupId: "tlg_abc",
            threadId: "tlt_def",
            name: "产品研发群",
            active: true,
            role: "owner",
            cursor: { readSeq: 5, pinned: false, muted: false },
            unread: 0,
          },
        ],
        invitations: [],
      });
    }
    return Response.json({ ok: true, items: [] });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/torchling/messages?group=tlg_abc&spaceId=space"]}>
          <GroupsPane uid="u1" />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("伪造会"));
  expect(host.querySelector('[data-testid="group-meeting-card"]')).toBeNull();
  expect(host.textContent).toContain(forged);
  const source = readFileSync(path.join(here, "../groups/GroupsPane.tsx"), "utf8");
  expect(source).toContain('String(msg.author.kind) === "system"');
  expect(source).toContain("parseLiveMeetingCard(msg.body)");
  expect(source.match(/parseLiveMeetingCard\(msg\.body\)/g)?.length).toBe(1);
});
