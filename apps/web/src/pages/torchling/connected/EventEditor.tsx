import { Button, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { SpaLink } from "../../../components/SpaLink";
import { useSave } from "../../../lib/query/query";
import { useLiveMeetingsEnabled } from "../live-meetings/client";
import { PreJoinDialog } from "../live-meetings/PreJoinDialog";
import type { Listing } from "../meetings/client";
import { center, request } from "../meetings/client";
import type { Scope } from "./EventGrid";
import { changeBody, key, localInput, writeEvent } from "./EventGrid";
import type { NativeEvent } from "./model";
import { EventInvitations } from "./NativeEvents";
import { WaveError } from "./wave5/schedule-work-api";

export function EventEditor({
  event,
  scope,
  close,
}: {
  event: NativeEvent;
  scope: Scope;
  close: () => void;
}) {
  const client = useQueryClient();
  const [start, setStart] = useState(localInput(new Date(event.startAt))),
    [end, setEnd] = useState(localInput(new Date(event.endAt)));
  const [expanded, setExpanded] = useState(false);
  const [range, setRange] = useState("single");
  const [showMeetings, show] = useState(false),
    [confirm, set] = useState(false);
  const liveMeetingsEnabled = useLiveMeetingsEnabled(scope.spaceId);
  const [liveOpen, setLiveOpen] = useState(false);
  const meetings = useQuery({
    queryKey: [...key(scope), "meetings"],
    enabled: showMeetings && event.own,
    retry: false,
    queryFn: ({ signal }) =>
      request<Listing>(
        scope.spaceId,
        "?" + new URLSearchParams({ spaceId: scope.spaceId }),
        undefined,
        undefined,
        signal,
      ),
  });
  const save = useSave({
    save: ({ action, extra }: { action: string; extra?: object }) =>
      writeEvent(scope, "/" + action, { ...changeBody(event, range), ...extra }),
    stale: [key(scope)],
    onSaved: close,
    onFailed: (e) => {
      if (e instanceof WaveError && [401, 403].includes(e.status)) {
        client.removeQueries({ queryKey: key(scope) });
        close();
      } else void client.invalidateQueries({ queryKey: key(scope) });
    },
    failed: "日程已变化，请核对后重试",
  });
  if (!event.own)
    return (
      <div className="grid gap-2">
        <div className="flex gap-2">
          {[
            ["accepted", "接受"],
            ["tentative", "待定"],
            ["declined", "拒绝"],
          ].map(([response, label]) => (
            <Button
              key={response}
              disabled={save.pending || event.response === response}
              onClick={() => save.run({ action: "respond", extra: { response } })}
            >
              {label}
            </Button>
          ))}
        </div>
        {save.error && (
          <Notice tone="error">{save.error.message || "日程已变化，请核对后重试"}</Notice>
        )}
      </div>
    );
  return (
    <div className="grid gap-3">
      <p role="status" className="text-body-sm text-muted-foreground">
        已开启：开始前 15 分钟站内提醒
      </p>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        data-testid="event-reschedule-toggle"
        aria-expanded={expanded}
        disabled={save.pending}
        onClick={() => {
          setExpanded(!expanded);
          set(false);
          setRange("single");
          save.reset();
        }}
      >
        调整时间或取消
      </Button>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          data-testid={confirm ? "event-cancel-confirm-btn" : "event-cancel-btn"}
          variant={confirm ? "destructive" : "destructive-secondary"}
          disabled={save.pending}
          onClick={() => {
            if (confirm) save.run({ action: "cancel" });
            else {
              save.reset();
              set(true);
            }
          }}
        >
          {confirm ? "确认仅取消本地日程" : "取消日程"}
        </Button>
        {confirm && (
          <Button
            variant="ghost"
            disabled={save.pending}
            onClick={() => {
              set(false);
              save.reset();
            }}
          >
            放弃
          </Button>
        )}
      </div>
      {confirm && (
        <p role="status" className="text-body-sm text-muted-foreground">
          {event.tainted
            ? "请再点一次确认取消该本地日程，或点击「放弃」保留。"
            : "请再点一次确认取消本地日程，或点击「放弃」保留。如需通知邮箱收件人，请先在邮件邀请中发送取消通知。"}
        </p>
      )}

      {expanded && (
        <div className="grid gap-3 py-2">
          {event.seriesId && (
            <OptionSelect
              aria-label="应用范围"
              value={range}
              onValueChange={(nextRange) => {
                set(false);
                setRange(nextRange);
                save.reset();
              }}
              options={[
                { value: "single", label: "仅本次" },
                { value: "future", label: "本次及以后" },
                { value: "series", label: "整个系列" },
              ]}
            />
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <FieldLabel>
              开始
              <Input
                type="datetime-local"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  save.reset();
                }}
              />
            </FieldLabel>
            <FieldLabel>
              结束{event.allDay ? "（不含）" : ""}
              <Input
                type="datetime-local"
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                  save.reset();
                }}
              />
            </FieldLabel>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={save.pending || !start || !end || start >= end}
              onClick={() => {
                set(false);
                save.run({
                  action: "reschedule",
                  extra: {
                    startAt: start,
                    endAt: end,
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  },
                });
              }}
            >
              改期
            </Button>
          </div>
        </div>
      )}
      {!event.tainted && event.source !== "external_mail" && (
        <EventInvitations
          key={JSON.stringify([
            scope.uid,
            scope.spaceId,
            event.id,
            event.revision,
            event.seriesRevision,
          ])}
          scope={scope}
          event={event}
        />
      )}

      {save.error && (
        <Notice tone="error">{save.error.message || "日程已变化，请核对后重试"}</Notice>
      )}
      {range === "single" && !event.tainted && (
        <>
          {liveMeetingsEnabled && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="font-medium">附带在线会议</p>
              <p className="text-body-sm text-muted-foreground">
                实时音视频，一键入会。与 AI 评审会分开创建。
              </p>
              <Button variant="outline" onClick={() => setLiveOpen(true)}>
                为此时段准备在线会议
              </Button>
              {liveOpen && (
                <PreJoinDialog
                  spaceId={scope.spaceId}
                  calendarEventId={event.id}
                  mode="create"
                  onClose={() => setLiveOpen(false)}
                />
              )}
            </div>
          )}
          {event.meetingId ? (
            <SpaLink
              to={
                center +
                "/" +
                event.meetingId +
                "?" +
                new URLSearchParams({ spaceId: scope.spaceId })
              }
              onClick={close}
            >
              查看关联 AI 评审会
            </SpaLink>
          ) : (
            <details onToggle={(e) => show(e.currentTarget.open)}>
              <summary>关联 AI 评审会（书面圆桌）</summary>
              {meetings.data?.items
                .filter((m) => m.host_user_id === scope.uid)
                .map((m) => (
                  <Button
                    variant="ghost"
                    key={m.meeting_id}
                    onClick={() =>
                      save.run({ action: "meeting", extra: { meetingId: m.meeting_id } })
                    }
                  >
                    {m.title}
                  </Button>
                ))}
              <SpaLink
                className="block underline"
                to={center + "?" + new URLSearchParams({ spaceId: scope.spaceId })}
                onClick={close}
              >
                决议与评审
              </SpaLink>
            </details>
          )}
        </>
      )}
    </div>
  );
}
