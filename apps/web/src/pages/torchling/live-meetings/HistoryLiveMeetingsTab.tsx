import type { LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { Button, toast } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryUserId } from "../../../lib/query/query";
import { convertDecisionToQuickWork } from "../tasks/wave5/work-overview-api";
import { LiveMeetingApiError, liveMeetingRequest, liveMeetingRoomPath } from "./client";

type LiveDecision = {
  decisionId: string;
  workDecisionId: string;
  title: string;
  summary: string;
};

export function HistoryLiveMeetingsTab({
  spaceId,
  spaceIds,
}: {
  spaceId: string;
  spaceIds?: readonly string[];
}) {
  const uid = useQueryUserId();
  const idsKey = JSON.stringify(spaceIds ?? [spaceId]);
  const [meetings, setMeetings] = useState<LiveMeetingSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<LiveDecision[]>([]);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [converting, setConverting] = useState<string | null>(null);
  const convertingRef = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    const ids: string[] = JSON.parse(idsKey);
    const controller = new AbortController();
    setError(null);
    setMeetings([]);
    setOpenId(null);
    void Promise.all(
      ids.map(async (id) => {
        const data = await liveMeetingRequest(
          id,
          "history",
          {},
          undefined,
          controller.signal,
        ).catch((error: unknown) => {
          if (error instanceof LiveMeetingApiError && error.status === 403) return null;
          throw error;
        });
        if (!data) return null;
        return data.meetings.map((meeting) => ({
          ...meeting,
          spaceId: meeting.spaceId || id,
        }));
      }),
    )
      .then((groups) => {
        if (!active) return;
        setMeetings(groups.flatMap((group) => group ?? []));
        if (groups.includes(null)) setError("部分空间的会议记录不可用。");
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "无法读取历史在线会议");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [idsKey]);

  async function openDecisions(meeting: LiveMeetingSummary) {
    setOpenId(meeting.meetingId);
    setDecisionError(null);
    setDecisions([]);
    try {
      const data = await liveMeetingRequest(meeting.spaceId, "decisions", {}, meeting.meetingId);
      setDecisions(data.decisions);
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : "无法读取本场决议");
    }
  }

  async function convert(decision: LiveDecision, meeting: LiveMeetingSummary) {
    if (!uid || convertingRef.current) return;
    convertingRef.current = decision.decisionId;
    setConverting(decision.decisionId);
    try {
      await convertDecisionToQuickWork(meeting.spaceId, {
        requestId: crypto.randomUUID(),
        title: decision.summary || decision.title,
        assigneeId: uid,
        liveMeetingDecisionId: decision.decisionId,
      });
      toast.success("已生成任务，可前往任务中心或对话中细化");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "决议转任务失败，请重试。");
    } finally {
      convertingRef.current = null;
      setConverting(null);
    }
  }

  return (
    <section className="space-y-3" data-testid="history-live-meetings">
      <p className="text-body-sm text-muted-foreground">
        散会后的在线会议纪要与决议汇入此处，来源微标为「在线会议」。
      </p>
      {error && <p role="alert">{error}</p>}
      {meetings.length === 0 && !error ? (
        <p>暂无历史在线会议。</p>
      ) : (
        meetings.map((meeting) => (
          <article key={`${meeting.spaceId}:${meeting.meetingId}`} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{meeting.title}</h2>
              <span className="rounded-md bg-muted px-2 py-1 text-caption">在线会议</span>
            </div>
            <p className="text-caption text-muted-foreground">
              会议号 {meeting.meetingNumber} {meeting.state === "ended" ? "已结束" : meeting.state}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link
                className="underline"
                to={liveMeetingRoomPath(meeting.meetingId, meeting.spaceId)}
              >
                查看纪要
              </Link>
              <Button
                size="sm"
                variant="outline"
                data-testid={`convert-decision-${meeting.meetingId}`}
                onClick={() => void openDecisions(meeting)}
              >
                决议转任务
              </Button>
            </div>
            {openId === meeting.meetingId && (
              <div className="mt-3 space-y-2" data-testid="live-meeting-decisions">
                {decisionError && <p role="alert">{decisionError}</p>}
                {!decisionError && decisions.length === 0 ? (
                  <p>本场暂无决议，无法转任务。</p>
                ) : (
                  decisions.map((decision) => (
                    <div key={decision.decisionId} className="space-y-2 py-2">
                      <p className="font-medium">{decision.title}</p>
                      <p className="text-muted-foreground">{decision.summary}</p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={converting === decision.decisionId}
                        onClick={() => void convert(decision, meeting)}
                      >
                        {converting === decision.decisionId ? "生成中…" : "转为任务"}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            )}
          </article>
        ))
      )}
    </section>
  );
}

export function MeetingSourceBadge({ source }: { source: "live" | "review" }) {
  return (
    <span className="rounded-md bg-muted px-2 py-1 text-caption">
      {source === "live" ? "在线会议" : "AI 评审会"}
    </span>
  );
}
