import { Button, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSave } from "../../../lib/query/query";
import type { Listing } from "../meetings/client";
import { center, request } from "../meetings/client";
import type { Scope } from "./EventGrid";
import { changeBody, key, localInput, path, writeEvent } from "./EventGrid";
import type { NativeEvent } from "./model";
import { WaveError, waveRequest } from "./wave5/schedule-work-api";

type Preview = {
  recipients: string[];
  title: string;
  startAt: string;
  endAt: string;
  previewHash: string;
};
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
  const [range, setRange] = useState("single"),
    [emails, setEmails] = useState(""),
    [preview, setPreview] = useState<Preview>();
  const [showMeetings, show] = useState(false),
    [confirm, set] = useState(false);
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
  const inspect = useSave({
    save: () =>
      waveRequest<Preview>(path + "/invite/preview", scope.spaceId, {
        ...changeBody(event),
        recipients: emails.split(/[,，\s]+/).filter(Boolean),
      }),
    onSaved: setPreview,
    failed: "请核对收件人和日程",
  });
  if (!event.own)
    return (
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
    );
  return (
    <div className="grid gap-3">
      <details>
        <summary className="cursor-pointer">调整时间或取消</summary>
        <div className="grid gap-3 py-2">
          {event.seriesId && (
            <OptionSelect
              aria-label="应用范围"
              value={range}
              onValueChange={setRange}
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
                onChange={(e) => setStart(e.target.value)}
              />
            </FieldLabel>
            <FieldLabel>
              结束{event.allDay ? "（不含）" : ""}
              <Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </FieldLabel>
          </div>
          <div className="flex gap-2">
            <Button
              disabled={save.pending || !start || !end || start >= end}
              onClick={() =>
                save.run({
                  action: "reschedule",
                  extra: {
                    startAt: start,
                    endAt: end,
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  },
                })
              }
            >
              改期
            </Button>
            <Button
              variant="destructive-secondary"
              disabled={save.pending}
              onClick={() => (confirm ? save.run({ action: "cancel" }) : set(true))}
            >
              {confirm ? "确认取消日程" : "取消日程"}
            </Button>
          </div>
        </div>
      </details>
      {range === "single" && !event.tainted && (
        <>
          {event.meetingId ? (
            <a
              href={
                center +
                "/" +
                event.meetingId +
                "?" +
                new URLSearchParams({ spaceId: scope.spaceId })
              }
            >
              查看关联会议
            </a>
          ) : (
            <details onToggle={(e) => show(e.currentTarget.open)}>
              <summary>关联我的会议</summary>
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
              <a
                className="block underline"
                href={center + "?" + new URLSearchParams({ spaceId: scope.spaceId })}
              >
                会议与决议
              </a>
            </details>
          )}
          <details>
            <summary>记录外部邀请</summary>
            <FieldLabel>
              收件人
              <Input
                value={emails}
                onChange={(e) => {
                  setPreview(undefined);
                  setEmails(e.target.value);
                }}
              />
            </FieldLabel>
            <Button disabled={inspect.pending || !emails} onClick={() => inspect.run()}>
              预览邀请
            </Button>
            {preview && (
              <section>
                <p>
                  {preview.title} · {new Date(preview.startAt).toLocaleString()} 至{" "}
                  {new Date(preview.endAt).toLocaleString()}
                </p>
                <p>
                  {preview.recipients.join("、")} · 无附件 · 第 {event.revision} 版
                </p>
                <Button
                  disabled={save.pending}
                  onClick={() =>
                    save.run({
                      action: "invite/confirm",
                      extra: { recipients: preview.recipients, previewHash: preview.previewHash },
                    })
                  }
                >
                  确认记录，不发信
                </Button>
              </section>
            )}
          </details>
        </>
      )}
    </div>
  );
}
