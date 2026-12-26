import { useTimeout } from "@rakazo/chat-ui/hooks";
import type {
  LiveMeetingFrame,
  LiveMeetingSeat,
  LiveMeetingTranscript,
  LiveMeetingVisualCard,
} from "@rakazo/contracts/live-meetings";
import {
  LiveMeetingFrameSchema,
  reconcileLiveMeetingTranscripts,
} from "@rakazo/contracts/live-meetings";
import { useEffect, useMemo, useRef, useState } from "react";
import { liveMeetingRequest } from "./client";
import type { MeetingCardItem } from "./MeetingSidePanel";

export type LivekitConnection = {
  token: string;
  serverUrl: string;
  expiresAt: string;
  ttlSeconds: number;
};

export type LiveMeetingTerminal = {
  kind: "revoked" | "ended";
  message: string;
};

export type LiveMeetingRoomLive = {
  seats: LiveMeetingSeat[];
  publicCards: MeetingCardItem[];
  privatePreview: MeetingCardItem | null;
  activeTurnIdByBot: Record<string, string>;
  botNotice?: string;
  terminal: LiveMeetingTerminal | null;
};

export type LivekitRoomState = {
  connected: boolean;
  duplicateTab: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  sharing: boolean;
  activeSpeaker: string | null;
  transcripts: LiveMeetingTranscript[];
  lastSeq: number;
  error: string | null;
} & LiveMeetingRoomLive;

type TrackLike = {
  attach: () => HTMLMediaElement;
  detach: () => HTMLMediaElement[] | undefined;
};

type RoomLike = {
  disconnect: () => Promise<void> | void;
  localParticipant: {
    setMicrophoneEnabled: (on: boolean) => Promise<unknown>;
    setCameraEnabled: (on: boolean) => Promise<unknown>;
    setScreenShareEnabled: (on: boolean) => Promise<unknown>;
    identity: string;
  };
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
};

const emptyLive: LiveMeetingRoomLive = {
  seats: [],
  publicCards: [],
  privatePreview: null,
  activeTurnIdByBot: {},
  terminal: null,
};

const empty: LivekitRoomState = {
  connected: false,
  duplicateTab: false,
  micEnabled: true,
  cameraEnabled: false,
  sharing: false,
  activeSpeaker: null,
  transcripts: [],
  lastSeq: 0,
  error: null,
  ...emptyLive,
};

export function renewDelayMs(expiresAt: string, now = Date.now()) {
  return Math.max(5_000, Date.parse(expiresAt) - now - 60_000);
}

function decodeFrame(payload: unknown): LiveMeetingFrame | null {
  try {
    const text =
      typeof payload === "string"
        ? payload
        : payload instanceof Uint8Array
          ? new TextDecoder().decode(payload)
          : "";
    return LiveMeetingFrameSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export function mergeTranscriptChunks(
  meetingId: string,
  lastSeq: number,
  current: readonly LiveMeetingTranscript[],
  incoming: readonly LiveMeetingTranscript[],
  pending: readonly LiveMeetingTranscript[] = [],
) {
  const merged = reconcileLiveMeetingTranscripts(meetingId, lastSeq, [
    ...current,
    ...pending,
    ...incoming,
  ]);
  const ready = [...current.filter((row) => row.seq <= lastSeq), ...merged.ready];
  const bySeq = new Map(ready.map((row) => [row.seq, row]));
  const ordered = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  return {
    transcripts: ordered,
    pending: merged.pending,
    lastSeq: merged.lastSeq,
    display: [...ordered].sort((a, b) => a.startedAtMs - b.startedAtMs || a.seq - b.seq),
  };
}

function cardItem(
  turnId: string,
  botName: string,
  card: LiveMeetingVisualCard,
  tools?: MeetingCardItem["tools"],
): MeetingCardItem {
  return { turnId, botName, card, tools };
}

export function applyLiveMeetingFrame(
  uid: string,
  current: LiveMeetingRoomLive,
  frame: LiveMeetingFrame,
  botName = frame.type.startsWith("bot.") && "botId" in frame ? frame.botId : "助手",
): LiveMeetingRoomLive {
  if (frame.type === "seat.state") {
    const seats = current.seats.filter((seat) => seat.seatId !== frame.seat.seatId);
    return { ...current, seats: [...seats, frame.seat] };
  }
  if (frame.type === "bot.card") {
    const next = cardItem(frame.turnId, botName, frame.visual_card);
    const publicCards = [
      ...current.publicCards.filter((item) => item.turnId !== frame.turnId),
      next,
    ];
    return {
      ...current,
      publicCards,
      activeTurnIdByBot: { ...current.activeTurnIdByBot, [frame.botId]: frame.turnId },
    };
  }
  if (frame.type === "bot.private_preview") {
    if (frame.recipientUserId !== uid) return current;
    return {
      ...current,
      privatePreview: cardItem(frame.turnId, botName, frame.visual_card),
      activeTurnIdByBot: { ...current.activeTurnIdByBot, [frame.botId]: frame.turnId },
    };
  }
  if (frame.type === "bot.tool_progress") {
    if (frame.recipientUserId && frame.recipientUserId !== uid) return current;
    const tools = [{ tool: frame.tool, status: frame.status }];
    const patch = (item: MeetingCardItem): MeetingCardItem =>
      item.turnId === frame.turnId
        ? {
            ...item,
            tools: [...(item.tools ?? []).filter((row) => row.tool !== frame.tool), ...tools],
          }
        : item;
    return {
      ...current,
      publicCards: current.publicCards.map(patch),
      privatePreview:
        current.privatePreview && current.privatePreview.turnId === frame.turnId
          ? patch(current.privatePreview)
          : current.privatePreview,
      activeTurnIdByBot: { ...current.activeTurnIdByBot, [frame.botId]: frame.turnId },
    };
  }
  if (frame.type === "meeting.revoked") {
    const seat = current.seats.find((s) => s.seatId === frame.seatId);
    if (!seat) return current;
    if (seat.kind === "bot") {
      const mine = seat.broughtByUserId === uid;
      const activeTurnIdByBot = { ...current.activeTurnIdByBot };
      delete activeTurnIdByBot[seat.botId];
      const reason =
        frame.reasonCode === "NO_EXTERNAL_MAILBOX"
          ? "邮箱身份已失效"
          : frame.reasonCode === "MISSING_LIVE_MEETING_SKILL"
            ? "在线会议技能已停用"
            : frame.reasonCode === "BOT_ARCHIVED"
              ? "助手已归档"
              : frame.reasonCode === "SPACE_ACCESS_REVOKED"
                ? "空间权限已失效"
                : "已被请出会议";
      return {
        ...current,
        activeTurnIdByBot,
        privatePreview: mine ? null : current.privatePreview,
        botNotice: seat.name + "：" + reason,
        seats: current.seats.map((s) =>
          s.seatId === seat.seatId ? { ...seat, state: "evicted" } : s,
        ),
      };
    }
    if (seat.userId !== uid) return current;
    return {
      ...current,
      terminal: { kind: "revoked", message: "你已无法继续留在本场会议，操作已停止。" },
    };
  }
  if (frame.type === "meeting.ended") {
    return {
      ...current,
      terminal: { kind: "ended", message: "会议已结束，操作已停止。" },
    };
  }
  return current;
}

export function useLivekitRoom(options: {
  meetingId: string;
  spaceId: string;
  uid: string;
  connection: LivekitConnection | null;
  enabled: boolean;
  initialSeats?: LiveMeetingSeat[];
}) {
  const { meetingId, spaceId, uid, connection, enabled, initialSeats } = options;
  const [state, setState] = useState<LivekitRoomState>({
    ...empty,
    seats: initialSeats ?? [],
  });
  const roomRef = useRef<RoomLike | null>(null);
  const lastSeqRef = useRef(0);
  const transcriptsRef = useRef<LiveMeetingTranscript[]>([]);
  const pendingRef = useRef<LiveMeetingTranscript[]>([]);
  const tokenRef = useRef<LivekitConnection | null>(connection);
  const liveRef = useRef<LiveMeetingRoomLive>({ ...emptyLive, seats: initialSeats ?? [] });
  const mediaSinkRef = useRef<HTMLDivElement | null>(null);
  const tracksRef = useRef<TrackLike[]>([]);
  const serverUrl = connection?.serverUrl ?? "";
  const connectedOnce = Boolean(connection);
  const [renewKey, setRenewKey] = useState(connection?.expiresAt ?? "");
  const renewIn = useMemo(() => {
    const expiresAt = tokenRef.current?.expiresAt ?? connection?.expiresAt;
    if (!enabled || !expiresAt) return null;
    return renewDelayMs(expiresAt);
  }, [connection?.expiresAt, enabled, renewKey]);

  useEffect(() => {
    if (!connection) return;
    if (!roomRef.current) tokenRef.current = connection;
    setRenewKey(connection.expiresAt);
  }, [connection]);

  useEffect(() => {
    liveRef.current = { ...liveRef.current, seats: initialSeats ?? liveRef.current.seats };
    setState((prev) => ({ ...prev, seats: initialSeats ?? prev.seats }));
  }, [initialSeats]);

  useTimeout(
    () => {
      if (!tokenRef.current) return;
      void liveMeetingRequest(spaceId, "renewToken", {}, meetingId)
        .then((next) => {
          tokenRef.current = {
            token: next.token,
            serverUrl: next.serverUrl,
            expiresAt: next.expiresAt,
            ttlSeconds: next.ttlSeconds,
          };
          setRenewKey(next.expiresAt);
        })
        .catch((error: unknown) => {
          setState((prev) => ({
            ...prev,
            error: error instanceof Error ? error.message : "无法续期会议室令牌",
          }));
        });
    },
    renewIn,
    renewKey,
  );

  async function catchUpTranscripts() {
    const catchUp = await liveMeetingRequest(
      spaceId,
      "transcripts",
      { lastSeq: lastSeqRef.current },
      meetingId,
    );
    const merged = mergeTranscriptChunks(
      meetingId,
      lastSeqRef.current,
      transcriptsRef.current,
      catchUp.transcripts,
      pendingRef.current,
    );
    lastSeqRef.current = merged.lastSeq;
    transcriptsRef.current = merged.transcripts;
    pendingRef.current = merged.pending;
    setState((prev) => ({
      ...prev,
      transcripts: merged.display,
      lastSeq: merged.lastSeq,
    }));
    return merged.pending.length > 0;
  }

  useEffect(() => {
    lastSeqRef.current = 0;
    transcriptsRef.current = [];
    pendingRef.current = [];
    liveRef.current = { ...emptyLive, seats: initialSeats ?? [] };
    setState({ ...empty, seats: initialSeats ?? [] });
  }, [meetingId]);

  useEffect(() => {
    if (!enabled || !connectedOnce) return;
    let cancelled = false;
    const decoder = new TextDecoder();
    const sink = document.createElement("div");
    sink.hidden = true;
    sink.setAttribute("data-live-meeting-media", "1");
    document.body.append(sink);
    mediaSinkRef.current = sink;

    function publishLive(next: LiveMeetingRoomLive) {
      liveRef.current = next;
      setState((prev) => ({ ...prev, ...next }));
    }

    function onFrame(frame: LiveMeetingFrame) {
      if (frame.meetingId !== meetingId) return;
      if (frame.type === "transcript.final") {
        const merged = mergeTranscriptChunks(
          meetingId,
          lastSeqRef.current,
          transcriptsRef.current,
          [frame],
          pendingRef.current,
        );
        lastSeqRef.current = merged.lastSeq;
        transcriptsRef.current = merged.transcripts;
        pendingRef.current = merged.pending;
        setState((prev) => ({
          ...prev,
          transcripts: merged.display,
          lastSeq: merged.lastSeq,
        }));
        if (merged.pending.length > 0) void catchUpTranscripts();
        return;
      }
      publishLive(applyLiveMeetingFrame(uid, liveRef.current, frame));
    }

    async function connect() {
      try {
        const lk = await import("livekit-client");
        if (cancelled) return;
        const start = tokenRef.current;
        if (!start) return;
        const room = new lk.Room({ adaptiveStream: true, dynacast: true }) as unknown as RoomLike;
        roomRef.current = room;
        room.on(lk.RoomEvent.DataReceived, (payload: unknown) => {
          const bytes = payload instanceof Uint8Array ? payload : undefined;
          const frame = decodeFrame(
            bytes ?? (typeof payload === "string" ? payload : decoder.decode()),
          );
          if (frame) onFrame(frame);
        });
        room.on(lk.RoomEvent.ActiveSpeakersChanged, (speakers: unknown) => {
          const first = Array.isArray(speakers) ? (speakers[0] as { identity?: string }) : null;
          setState((prev) => ({ ...prev, activeSpeaker: first?.identity ?? null }));
        });
        room.on(lk.RoomEvent.Disconnected, () => {
          setState((prev) => ({ ...prev, connected: false }));
        });
        room.on(lk.RoomEvent.Reconnected, () => {
          void catchUpTranscripts();
        });
        room.on(lk.RoomEvent.TrackSubscribed, (track: unknown) => {
          const media = track as TrackLike;
          if (typeof media.attach !== "function") return;
          tracksRef.current.push(media);
          mediaSinkRef.current?.append(media.attach());
        });
        room.on(lk.RoomEvent.TrackUnsubscribed, (track: unknown) => {
          const media = track as TrackLike;
          tracksRef.current = tracksRef.current.filter((item) => item !== media);
          media.detach?.();
        });
        await (
          room as unknown as { connect: (url: string, token: string) => Promise<void> }
        ).connect(start.serverUrl, start.token);
        await room.localParticipant.setCameraEnabled(false);
        await room.localParticipant.setMicrophoneEnabled(true);
        if (cancelled) {
          await room.disconnect();
          return;
        }
        await catchUpTranscripts();
        setState((prev) => ({
          ...prev,
          connected: true,
          cameraEnabled: false,
          error: null,
        }));
      } catch (error) {
        if (!cancelled)
          setState((prev) => ({
            ...prev,
            connected: false,
            error: error instanceof Error ? error.message : "无法连接会议室",
          }));
      }
    }
    void connect();
    return () => {
      cancelled = true;
      const room = roomRef.current;
      roomRef.current = null;
      for (const track of tracksRef.current) track.detach?.();
      tracksRef.current = [];
      mediaSinkRef.current?.remove();
      mediaSinkRef.current = null;
      void room?.disconnect();
      setState((prev) => ({ ...prev, connected: false }));
    };
  }, [connectedOnce, enabled, meetingId, serverUrl, spaceId, uid]);

  async function setMic(on: boolean) {
    await roomRef.current?.localParticipant.setMicrophoneEnabled(on);
    setState((prev) => ({ ...prev, micEnabled: on }));
  }
  async function setCamera(on: boolean) {
    await roomRef.current?.localParticipant.setCameraEnabled(on);
    setState((prev) => ({ ...prev, cameraEnabled: on }));
  }
  async function setShare(on: boolean) {
    await roomRef.current?.localParticipant.setScreenShareEnabled(on);
    setState((prev) => ({ ...prev, sharing: on }));
  }

  return { ...state, setMic, setCamera, setShare };
}
