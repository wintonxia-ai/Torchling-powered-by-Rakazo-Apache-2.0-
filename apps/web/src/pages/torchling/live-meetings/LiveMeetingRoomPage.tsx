import type {
  LiveMeetingResponse,
  LiveMeetingSeat,
  LiveMeetingSummary,
  LiveMeetingTranscript,
} from "@rakazo/contracts/live-meetings";
import { Button } from "@rakazo/ui-web";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useEventListener } from "../../../lib/use-event-listener";
import { liveMeetingRequest } from "./client";
import { LiveMeetingTopBar } from "./LiveMeetingTopBar";
import type { MeetingCardItem } from "./MeetingSidePanel";
import { MeetingSidePanel } from "./MeetingSidePanel";
import { MeetingStage } from "./MeetingStage";
import { MyBotConsole } from "./MyBotConsole";
import type { LivekitConnection } from "./use-livekit-room";
import { useLivekitRoom } from "./use-livekit-room";

const NARROW_QUERY = "(max-width: 844px)";

export type LiveMeetingRoomFixture = {
  meeting: LiveMeetingSummary;
  seats: LiveMeetingSeat[];
  transcripts: LiveMeetingTranscript[];
  cards: MeetingCardItem[];
  uid: string;
  ttsAvailable: boolean;
  ownerNames?: Record<string, string>;
  connection?: LivekitConnection | null;
};

function useNarrowLayout(forced?: boolean) {
  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(NARROW_QUERY)
      : null;
  const [narrow, setNarrow] = useState(forced ?? media?.matches ?? false);
  useEventListener(forced === undefined ? media : null, "change", (event) => {
    setNarrow(event.matches);
  });
  return forced ?? narrow;
}

export function uidFromJoin(seats: LiveMeetingSeat[], participantIdentity: string): string {
  const stripped = participantIdentity.replace(/^human:/, "");
  const bySeat = seats.find((seat) => seat.kind === "human" && seat.seatId === stripped);
  if (bySeat?.kind === "human") return bySeat.userId;
  const self = seats.find(
    (seat) =>
      seat.kind === "human" && (seat.userId === participantIdentity || seat.userId === stripped),
  );
  return self && self.kind === "human" ? self.userId : "";
}

function fixtureFromJoin(data: LiveMeetingResponse<"join">): LiveMeetingRoomFixture {
  return {
    meeting: data.meeting,
    seats: data.seats,
    transcripts: [],
    cards: [],
    uid: uidFromJoin(data.seats, data.connection.participantIdentity),
    ttsAvailable: data.ttsAvailable,
    connection: {
      token: data.connection.token,
      serverUrl: data.connection.serverUrl,
      expiresAt: data.connection.expiresAt,
      ttlSeconds: data.connection.ttlSeconds,
    },
  };
}

export function LiveMeetingRoomPage({
  fixture,
  compact,
  pinned,
  onActive,
}: {
  pinned?: { spaceId: string; meetingId: string; join?: LiveMeetingResponse<"join"> };
  onActive?: (meeting: LiveMeetingSummary | null) => void;
  fixture?: LiveMeetingRoomFixture;
  compact?: boolean;
}) {
  const params = useParams();
  const [search] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const meetingId = fixture?.meeting.meetingId ?? pinned?.meetingId ?? params.meetingId ?? "";
  const spaceId = fixture?.meeting.spaceId ?? pinned?.spaceId ?? search.get("spaceId") ?? "";
  const [handed] = useState(() =>
    pinned
      ? pinned.join
      : (location.state as { liveMeetingJoin?: LiveMeetingResponse<"join"> } | null)
          ?.liveMeetingJoin,
  );
  const [joined, setJoined] = useState<LiveMeetingRoomFixture | null>(
    fixture ?? (handed?.meeting.meetingId === meetingId ? fixtureFromJoin(handed) : null),
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"transcript" | "cards">("transcript");
  const [turnMap, setTurnMap] = useState<Record<string, string>>({});
  const [stopError, setStopError] = useState<string | null>(null);
  const mobile = useNarrowLayout(compact);
  const live = useLivekitRoom({
    meetingId,
    spaceId,
    uid: joined?.uid ?? fixture?.uid ?? "",
    connection: joined?.connection ?? null,
    enabled: Boolean(joined?.connection),
    initialSeats: joined?.seats ?? fixture?.seats,
  });

  useEffect(() => {
    if (fixture) {
      setJoined(fixture);
      setLoadError(null);
      return;
    }
    if (handed?.meeting.meetingId === meetingId) {
      setJoined(fixtureFromJoin(handed));
      setLoadError(null);
      return;
    }
    if (!meetingId || !spaceId) {
      setLoadError("缺少会议编号或空间信息，无法打开会议室。");
      return;
    }
    let active = true;
    setLoadError(null);
    void liveMeetingRequest(spaceId, "join", {}, meetingId)
      .then((data) => {
        if (!active) return;
        setJoined(fixtureFromJoin(data));
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : "无法进入会议室");
      });
    return () => {
      active = false;
    };
  }, [fixture, handed, meetingId, spaceId]);

  const meeting = joined?.meeting;
  const [left, setLeft] = useState(false);
  useEffect(() => {
    onActive?.(!left && !live.terminal && meeting ? meeting : null);
  }, [onActive, meeting, left, live.terminal]);
  const seats = (live.seats.length ? live.seats : (joined?.seats ?? [])).filter(
    (s) => s.state !== "evicted" && s.state !== "left",
  );
  const transcripts = joined?.transcripts.length ? joined.transcripts : live.transcripts;
  const cards = live.publicCards.length ? live.publicCards : (joined?.cards ?? []);
  const uid = joined?.uid ?? "";
  const mine = seats.find((seat) => seat.kind === "bot" && seat.broughtByUserId === uid);
  const mineTurn =
    mine && mine.kind === "bot"
      ? (live.activeTurnIdByBot[mine.botId] ?? turnMap[mine.botId])
      : undefined;
  const speaking = Boolean(mine && mine.kind === "bot" && mine.state === "speaking" && mineTurn);
  const ownerNames = joined?.ownerNames;
  const ttsAvailable = joined?.ttsAvailable ?? true;
  const waiting = useMemo(() => !meeting && !loadError, [meeting, loadError]);
  const blocked = Boolean(live.terminal);

  if (loadError) {
    return (
      <p className="p-6" role="alert">
        {loadError}
      </p>
    );
  }
  if (waiting || !meeting) {
    return <p className="p-6">正在打开在线会议室…</p>;
  }

  async function leave() {
    try {
      await liveMeetingRequest(spaceId, "leave", {}, meetingId);
    } catch {
      /* leave the page even if the control plane is unreachable */
    }
    setLeft(true);
    navigate("/w/calendar");
  }

  async function stopMine() {
    if (mine?.kind !== "bot" || !mineTurn) return;
    try {
      await liveMeetingRequest(spaceId, "stop", { botId: mine.botId, turnId: mineTurn }, meetingId);
      setStopError(null);
    } catch (error) {
      setStopError(error instanceof Error ? error.message : "停止失败");
    }
  }

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground"
      data-testid="live-meeting-room"
      data-layout={mobile ? "mobile" : "desktop"}
    >
      <LiveMeetingTopBar meeting={meeting} seats={seats} ownerNames={ownerNames} />
      {live.botNotice && (
        <p className="border-b px-3 py-2 text-body-sm" role="status">
          {live.botNotice}
        </p>
      )}
      {live.terminal && (
        <p className="border-b px-3 py-2 text-body-sm" role="status" data-testid="meeting-terminal">
          {live.terminal.message}
        </p>
      )}
      {(live.error || stopError) && (
        <p className="border-b px-3 py-2 text-body-sm text-destructive" role="status">
          {live.error ?? stopError}
        </p>
      )}
      <div className={`flex min-h-0 min-w-0 flex-1 ${mobile ? "flex-col" : ""}`}>
        <MeetingStage
          seats={seats}
          ownerNames={ownerNames}
          activeSpeaker={live.activeSpeaker}
          sharing={live.sharing}
          compact={mobile}
        />
        {mobile ? (
          <div className="min-w-0 border-t">
            <div className="flex flex-wrap gap-2 p-2">
              <Button
                size="sm"
                variant={mobileTab === "transcript" ? "secondary" : "ghost"}
                onClick={() => setMobileTab("transcript")}
              >
                字幕
              </Button>
              <Button
                size="sm"
                variant={mobileTab === "cards" ? "secondary" : "ghost"}
                onClick={() => setMobileTab("cards")}
              >
                Bot 卡片
              </Button>
            </div>
            <MeetingSidePanel
              transcripts={mobileTab === "transcript" ? transcripts : []}
              cards={mobileTab === "cards" ? cards : []}
              compact
            />
          </div>
        ) : (
          <MeetingSidePanel transcripts={transcripts} cards={cards} />
        )}
      </div>
      <div className="min-w-0 border-t p-3">
        <MyBotConsole
          meetingId={meetingId}
          spaceId={spaceId}
          uid={uid}
          hostUserId={meeting.hostUserId}
          seats={seats}
          ttsAvailable={ttsAvailable}
          sharing={live.sharing}
          open={consoleOpen || mobile}
          onOpenChange={setConsoleOpen}
          privatePreview={live.privatePreview}
          activeTurnIdByBot={{ ...turnMap, ...live.activeTurnIdByBot }}
          onTurn={(botId, turnId) => setTurnMap((prev) => ({ ...prev, [botId]: turnId }))}
          disabled={blocked}
        />
      </div>
      <footer
        className="flex min-w-0 flex-wrap items-center justify-center gap-2 border-t bg-card p-3"
        data-testid="meeting-controls"
      >
        <Button data-testid="bot-speak" disabled={blocked} onClick={() => setConsoleOpen(true)}>
          {mine ? "让我的 Bot 发言" : "查看 Bot 状态"}
        </Button>
        <Button
          variant="outline"
          data-testid="bot-stop"
          disabled={blocked || !speaking}
          onClick={() => void stopMine()}
        >
          停止发言
        </Button>
        <Button
          variant="outline"
          data-testid="mic-toggle"
          disabled={blocked}
          onClick={() => void live.setMic(!live.micEnabled)}
        >
          {live.micEnabled ? "静音" : "取消静音"}
        </Button>
        {!mobile && (
          <>
            <Button
              variant="outline"
              disabled={blocked}
              onClick={() => void live.setCamera(!live.cameraEnabled)}
            >
              {live.cameraEnabled ? "关闭摄像头" : "打开摄像头"}
            </Button>
            <Button
              variant="outline"
              disabled={blocked}
              onClick={() => void live.setShare(!live.sharing)}
            >
              共享屏幕
            </Button>
            <Button variant="outline" onClick={() => setConsoleOpen((value) => !value)}>
              我的 Bot
            </Button>
          </>
        )}
        <Button variant="destructive" data-testid="leave-meeting" onClick={() => void leave()}>
          离开
        </Button>
      </footer>
    </div>
  );
}
