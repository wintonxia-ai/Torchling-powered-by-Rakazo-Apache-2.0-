import type { LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { Button } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { QuickForm } from "../tasks/QuickForm";
import { liveMeetingRequest, liveMeetingRoomPath } from "./client";

type LiveDecision = {
  decisionId: string;
  workDecisionId: string;
  title: string;
  summary: string;
};

export function HistoryLiveMeetingsTab({ spaceId }: { spaceId: string }) {
  const [meetings, setMeetings] = useState<LiveMeetingSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<LiveDecision[]>([]);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [convert, setConvert] = useState<LiveDecision | null>(null);
  useEffect(() => {
    let active = true;
    void liveMeetingRequest(spaceId, "history", {})
      .then((data) => {
        if (active) setMeetings(data.meetings);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "无法读取历史在线会议");
      });
    return () => {
      active = false;
    };
  }, [spaceId]);

  async function openDecisions(meeting: LiveMeetingSummary) {
    setOpenId(meeting.meetingId);
    setDecisionError(null);
    setDecisions([]);
    try {
      const data = await liveMeetingRequest(spaceId, "decisions", {}, meeting.meetingId);
      setDecisions(data.decisions);
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : "无法读取本场决议");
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
          <article key={meeting.meetingId} className="rounded-xl border bg-card px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{meeting.title}</h2>
              <span className="rounded-md bg-muted px-2 py-1 text-caption">在线会议</span>
            </div>
            <p className="text-caption text-muted-foreground">
              会议号 {meeting.meetingNumber} ·{" "}
              {meeting.state === "ended" ? "已结束" : meeting.state}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link className="underline" to={liveMeetingRoomPath(meeting.meetingId, spaceId)}>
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
              <Link
                className="underline"
                to={`/w/tasks/meetings?${new URLSearchParams({ tab: "decisions", spaceId })}`}
              >
                打开决议台账
              </Link>
            </div>
            {openId === meeting.meetingId && (
              <div className="mt-3 space-y-2" data-testid="live-meeting-decisions">
                {decisionError && <p role="alert">{decisionError}</p>}
                {!decisionError && decisions.length === 0 ? (
                  <p>本场暂无决议，无法转任务。</p>
                ) : (
                  decisions.map((decision) => (
                    <div key={decision.decisionId} className="rounded-lg border px-3 py-2">
                      <p className="font-medium">{decision.title}</p>
                      <p className="text-muted-foreground">{decision.summary}</p>
                      <Button size="sm" variant="outline" onClick={() => setConvert(decision)}>
                        转为任务
                      </Button>
                    </div>
                  ))
                )}
              </div>
            )}
          </article>
        ))
      )}
      {convert && (
        <QuickForm
          spaceId={spaceId}
          liveMeetingDecisionId={convert.decisionId}
          decision={{ summary: convert.summary, meeting_decision_id: convert.decisionId }}
          close={() => setConvert(null)}
          onCreated={() => setConvert(null)}
        />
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
