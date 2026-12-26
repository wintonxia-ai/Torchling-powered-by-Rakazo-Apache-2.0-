import { Button, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { PageLoading } from "../../components/PageLoading";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../lib/query/query";
import type {
  Detail,
  Listing,
  Meeting,
  Preflight,
  Template,
} from "../../pages/torchling/meetings/client";
import { meetingRate, request, titles, useMeetings } from "../../pages/torchling/meetings/client";
import { useKeepAliveActive } from "../KeepAliveHost";
import { reportNavigationStatus } from "../navigation-cache";

const AiMeetingRoom = lazy(() =>
  import("../../pages/torchling/meetings/AiMeetingRoom").then((mod) => ({
    default: mod.AiMeetingRoom,
  })),
);

export type RoundtableTarget = {
  uid: string;
  teamId: string;
  spaceId: string;
  name: string;
};

type Session = RoundtableTarget & {
  kind: "roundtable" | "history";
  meetingId: string | null;
};

let session: Session | null = null;
const listeners = new Set<() => void>();
const hosts: symbol[] = [];

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openAiOrgRoundtable(target: RoundtableTarget) {
  session = { ...target, kind: "roundtable", meetingId: null };
  emit();
}

export function openAiOrgHistory(target: RoundtableTarget) {
  session = { ...target, kind: "history", meetingId: null };
  emit();
}

export function closeAiOrgRoundtable() {
  session = null;
  emit();
}

function useSession() {
  return useSyncExternalStore(
    subscribe,
    () => session,
    () => session,
  );
}

function useHostOwner() {
  const token = useRef(Symbol("ai-org-roundtable"));
  useEffect(() => {
    hosts.push(token.current);
    emit();
    return () => {
      const index = hosts.indexOf(token.current);
      if (index >= 0) hosts.splice(index, 1);
      emit();
    };
  }, []);
  const owner = useSyncExternalStore(
    subscribe,
    () => hosts[0] ?? null,
    () => hosts[0] ?? null,
  );
  return owner === token.current;
}

export function AiOrgRoundtableHost() {
  const mine = useHostOwner();
  const current = useSession();
  const liveUid = useQueryUserId();
  const slotActive = useKeepAliveActive();
  const { pathname, search } = useLocation();
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!slotActive) closeAiOrgRoundtable();
  }, [slotActive]);
  useEffect(() => {
    if (current && liveUid !== current.uid) closeAiOrgRoundtable();
  }, [current, liveUid]);
  useEffect(() => {
    const key = `${pathname}|${search}`;
    if (!current) {
      opened.current = null;
      return;
    }
    if (opened.current === null) opened.current = key;
    else if (opened.current !== key) closeAiOrgRoundtable();
  }, [current, pathname, search]);
  if (!mine || !current || !slotActive || liveUid !== current.uid) return null;
  return <RoundtableDialog session={current} />;
}

function paneKey(current: Session) {
  return `${current.uid}:${current.spaceId}:${current.meetingId ?? ""}`;
}

function RoundtableDialog({ session: current }: { session: Session }) {
  const title = current.kind === "history" ? "历史群聊记录（只读）" : "圆桌讨论";
  return (
    <TorchlingModal
      title={title}
      size="wide"
      onClose={closeAiOrgRoundtable}
      layout={current.meetingId ? "reader" : "form"}
    >
      {current.kind === "history" ? (
        <HistoryPane key={paneKey(current)} uid={current.uid} spaceId={current.spaceId} />
      ) : current.meetingId ? (
        <MeetingPane key={paneKey(current)} session={current} />
      ) : (
        <LaunchPane key={paneKey(current)} session={current} />
      )}
    </TorchlingModal>
  );
}

function LaunchPane({ session: current }: { session: Session }) {
  const [topic, setTopic] = useState("");
  const [kind, setKind] = useState<Template>("expert_panel");
  const [preview, setPreview] = useState<Preflight>();
  const [reconsider, setReconsider] = useState<string>();
  const scope = { uid: current.uid, space: current.spaceId };
  const recent = useMeetings<Listing>(scope, "?limit=5");
  const launch = useSave({
    save: async () => {
      const checked = await request<Preflight>(current.spaceId, "/preflight", {
        sourceHostKind: "workbench",
        sourceThreadId: "meeting-center",
        sourceMessageId: "agenda",
        spaceId: current.spaceId,
        topic: topic.trim(),
        templateKind: kind,
      });
      setPreview(checked);
      if (checked.suggestedParticipants.length < 2) return { started: false as const };
      if (checked.similarDecisions.length && !reconsider) return { started: false as const };
      const seats = checked.suggestedParticipants.slice(0, 5);
      const created = await request<{ meeting: Meeting }>(current.spaceId, "", {
        sourceHostKind: "workbench",
        sourceThreadId: "meeting-center",
        sourceMessageId: "agenda",
        title: topic.trim(),
        templateKind: kind,
        advisoryOnly: true,
        decisionOwnerUserId: current.uid,
        maxRounds: kind === "blind_vote" ? 1 : 2,
        maxCostFen: 500,
        rateVersion: checked.rate?.version ?? meetingRate.version,
        reconsiderId: reconsider,
        voteThreshold: kind === "blind_vote" ? Math.floor(seats.length / 2) + 1 : undefined,
        participants: seats.map((seat, index) => ({
          participantKind: "bot",
          participantId: seat.id,
          role:
            kind === "blind_vote"
              ? "voter"
              : kind === "red_blue_review"
                ? index
                  ? "challenger"
                  : "proposer"
                : "expert",
        })),
      });
      await request(current.spaceId, `/${created.meeting.meeting_id}/start`, {
        expectedVersion: created.meeting.version,
        mode: "autonomous",
      });
      return { started: true as const, meetingId: created.meeting.meeting_id };
    },
    failed: "圆桌讨论未能开始",
    onSaved: (result) => {
      if (result.started && session?.uid === current.uid && session.spaceId === current.spaceId) {
        session = { ...session, meetingId: result.meetingId };
      }
      emit();
    },
  });
  const short = (preview?.suggestedParticipants.length ?? 2) < 2;
  return (
    <div className="space-y-3">
      <label className="block text-body-sm" htmlFor="ai-org-roundtable-topic">
        讨论议题
        <Input
          id="ai-org-roundtable-topic"
          aria-label="讨论议题"
          className="mt-1"
          maxLength={140}
          value={topic}
          onChange={(event) => {
            setTopic(event.target.value);
            setPreview(undefined);
            setReconsider(undefined);
          }}
        />
      </label>
      <OptionSelect
        aria-label="讨论模式"
        value={kind}
        onValueChange={(value) => {
          setKind(value as Template);
          setPreview(undefined);
          setReconsider(undefined);
        }}
        options={Object.entries(titles).map(([value, label]) => ({ value, label }))}
      />
      {short && (
        <p role="status" className="text-body-sm text-muted-foreground">
          当前组织在岗席位不足 2 位，请先增配席位后再开启圆桌讨论
        </p>
      )}
      {preview?.similarDecisions.length ? (
        <div className="space-y-2">
          <p className="text-body-sm">已有同题结论，可先查看或发起复议。</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const id = preview.similarDecisions[0]?.meeting_id;
                if (id && session) {
                  session = { ...session, meetingId: id };
                  emit();
                }
              }}
            >
              查看已有结论
            </Button>
            <Button
              variant={reconsider ? "default" : "secondary"}
              size="sm"
              aria-pressed={!!reconsider}
              onClick={() => setReconsider(preview.similarDecisions[0]?.meeting_decision_id)}
            >
              发起复议
            </Button>
          </div>
        </div>
      ) : null}
      <Button disabled={!topic.trim() || launch.pending || short} onClick={() => launch.run()}>
        {launch.pending ? "正在开会…" : reconsider ? "确认发起复议" : "立即开会"}
      </Button>
      {recent.data?.items.length ? (
        <ul className="space-y-1">
          {recent.data.items.map((item) => (
            <li key={item.meeting_id}>
              <Button
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  if (!session) return;
                  session = { ...session, meetingId: item.meeting_id };
                  emit();
                }}
              >
                {item.title}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function MeetingPane({ session: current }: { session: Session }) {
  const scope = { uid: current.uid, space: current.spaceId };
  const read = useMeetings<Detail>(scope, `/${encodeURIComponent(current.meetingId ?? "")}`);
  const back = () => {
    if (!session) return;
    session = { ...session, meetingId: null };
    emit();
  };
  if (read.isError) return <Notice tone="error">会议不可用或权限已变更。</Notice>;
  if (!read.data) return <PageLoading />;
  return (
    <Suspense fallback={<PageLoading />}>
      <AiMeetingRoom
        data={read.data}
        scope={scope}
        back={back}
        refresh={() => void read.refetch()}
        ledger={null}
      />
    </Suspense>
  );
}

async function groupJson<T>(spaceId: string, path: string): Promise<T> {
  const response = await fetch(`/api/torchling/groups${path}`, {
    cache: "no-store",
    credentials: "include",
    headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
  });
  if (response.status === 401 || response.status === 403) reportNavigationStatus(response.status);
  if (!response.ok) throw Error("群记录不可用");
  return response.json() as Promise<T>;
}

function HistoryPane({ uid, spaceId }: { uid: string; spaceId: string }) {
  const [groupId, setGroupId] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ["torchling", "ai-org-history", uid, spaceId],
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const page = await groupJson<{ items?: { groupId: string; name: string }[] }>(spaceId, "");
      const items = page.items ?? [];
      const kept: { groupId: string; name: string }[] = [];
      for (const item of items) {
        const messages = await groupJson<{ items?: unknown[] }>(
          spaceId,
          `/${encodeURIComponent(item.groupId)}/messages?limit=1`,
        );
        if ((messages.items ?? []).length) kept.push(item);
      }
      return kept;
    },
  });
  const messages = useQuery({
    queryKey: ["torchling", "ai-org-history-messages", uid, spaceId, groupId],
    enabled: !!groupId,
    gcTime: 0,
    retry: false,
    queryFn: () =>
      groupJson<{ items?: { messageId: string; author: { name: string }; body: string }[] }>(
        spaceId,
        `/${encodeURIComponent(groupId ?? "")}/messages`,
      ),
  });
  if (list.isError) return <Notice tone="error">历史群聊暂时不可用。</Notice>;
  if (!list.data) return <PageLoading />;
  if (!list.data.length)
    return <p className="text-body-sm text-muted-foreground">暂无历史群聊记录。</p>;
  if (!groupId)
    return (
      <ul className="space-y-1">
        {list.data.map((item) => (
          <li key={item.groupId}>
            <Button
              variant="ghost"
              className="w-full justify-start"
              onClick={() => setGroupId(item.groupId)}
            >
              {item.name}
            </Button>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="space-y-3">
      <Button variant="ghost" size="sm" onClick={() => setGroupId(null)}>
        返回历史列表
      </Button>
      {messages.isError ? (
        <Notice tone="error">历史消息暂时不可用。</Notice>
      ) : messages.isPending || !messages.data ? (
        <PageLoading />
      ) : (
        (messages.data.items ?? []).map((message) => (
          <article key={message.messageId} className="rounded-lg border p-3 text-body-sm">
            <p className="text-muted-foreground">{message.author.name}</p>
            <p>{message.body}</p>
          </article>
        ))
      )}
    </div>
  );
}
