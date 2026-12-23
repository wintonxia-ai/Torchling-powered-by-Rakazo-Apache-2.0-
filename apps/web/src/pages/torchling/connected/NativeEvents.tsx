import { Button, Checkbox, Field, FieldGroup, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

type NativeEvent = {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  allDay: boolean;
  notes: string;
};

import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import { isoDay } from "./model";
import { waveRequest } from "./wave5/schedule-work-api";

type Scope = { uid: string; spaceId: string };
const path = "schedule/events";
const key = ({ uid, spaceId }: Scope) => ["torchling", uid, "native-events", spaceId];
export function useNativeEvents(scope: Scope, from: string, to: string, enabled: boolean) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...key(scope), from, to],
    enabled: enabled && !!scope.spaceId && !!scope.uid,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      waveRequest<{ events: NativeEvent[] }>(
        path + "?" + new URLSearchParams({ from, to }),
        scope.spaceId,
        undefined,
        signal,
      ),
  });
  useLiveRefresh(
    () => {
      if (enabled && scope.spaceId) void query.refetch();
    },
    () => client.removeQueries({ queryKey: key(scope) }),
    "execution",
  );
  const rows =
    query.isError || !enabled
      ? []
      : (query.data?.events ?? []).map((e) => ({
          id: "native:" + e.id,
          calendarId: "native",
          calendarName: "我的日程",
          title: e.title,
          description: e.notes,
          startsAt: e.startAt,
          endsAt: e.endAt,
          allDay: e.allDay,
          timeZone: e.timeZone,
        }));
  return { rows, query };
}
export function NativeForm({
  scope,
  date,
  close,
  saved,
}: {
  scope: Scope;
  date: Date;
  close: () => void;
  saved: (value: Date) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(""),
    [notes, setNotes] = useState("");
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [allDay, toggle] = useState(false);
  const [start, setStart] = useState(() => isoDay(date) + "T09:00"),
    [end, setEnd] = useState(() => isoDay(date) + "T10:00");
  const invalid = allDay ? start.slice(0, 10) > end.slice(0, 10) : start >= end;
  const save = useSave({
    save: () => {
      const next = new Date(end.slice(0, 10) + "T00:00:00Z");
      next.setUTCDate(next.getUTCDate() + 1);
      return waveRequest<{ event: NativeEvent }>(path, scope.spaceId, {
        requestId,
        title,
        allDay,
        notes,
        timeZone: zone.trim(),
        startAt: allDay ? start.slice(0, 10) + "T00:00" : start,
        endAt: allDay ? next.toISOString().slice(0, 10) + "T00:00" : end,
      });
    },
    failed: "日程保存失败，请核对时间和时区",
    stale: [key(scope)],
    onSaved: (result) => saved(new Date(result.event.startAt)),
  });
  return (
    <TorchlingModal
      onClose={close}
      title="新建日程"
      busy={save.pending}
      footer={
        <>
          <Button variant="outline" disabled={save.pending} onClick={close}>
            取消
          </Button>
          <Button
            disabled={save.pending || !title.trim() || !start || !end || invalid || !zone.trim()}
            onClick={() => save.run()}
          >
            创建日程
          </Button>
        </>
      }
    >
      <FieldGroup className="shrink-0 gap-4">
        <Field>
          <FieldLabel htmlFor="event-title">标题</FieldLabel>
          <Input
            id="event-title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
          />
        </Field>
        <FieldLabel className="flex items-center gap-2">
          <Checkbox checked={allDay} onCheckedChange={(v) => toggle(!!v)} />
          全天
        </FieldLabel>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["开始时间", start, setStart],
              ["结束时间", end, setEnd],
            ] as const
          ).map(([label, v, set]) => (
            <Field className="min-w-0" key={label}>
              <FieldLabel>{label}</FieldLabel>
              <Input
                aria-label={label}
                type={allDay ? "date" : "datetime-local"}
                value={allDay ? v.slice(0, 10) : v}
                onChange={(e) =>
                  set(
                    allDay && e.target.value
                      ? e.target.value + (v.slice(10) || "T00:00")
                      : e.target.value,
                  )
                }
              />
            </Field>
          ))}
        </div>
        {invalid && <p role="alert">请核对起止时间。</p>}
        <Field>
          <FieldLabel htmlFor="event-zone">时区</FieldLabel>
          <Input
            id="event-zone"
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            placeholder="Asia/Shanghai"
            maxLength={80}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="event-notes">备注（选填）</FieldLabel>
          <Textarea
            id="event-notes"
            rows={3}
            value={notes}
            maxLength={4000}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
      </FieldGroup>
    </TorchlingModal>
  );
}
export function RemoveEvent({ scope, id, close }: { scope: Scope; id: string; close: () => void }) {
  const [confirm, set] = useState(false);
  const remove = useSave({
    save: async () => {
      const r = await fetch("/api/torchling/" + path, {
        method: "DELETE",
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
        headers: { "x-rakazo-space-id": scope.spaceId, "content-type": "application/json" },
        body: JSON.stringify({ id: id.slice("native:".length) }),
      });
      if (!r.ok) throw Error("请检查日程是否已删除或权限已变化。");
    },
    stale: [key(scope)],
    failed: "删除日程失败",
    onSaved: close,
  });
  return (
    <Button
      variant="destructive-secondary"
      disabled={remove.pending}
      onClick={() => (confirm ? remove.run() : set(true))}
    >
      {confirm ? "确认删除" : "删除日程"}
    </Button>
  );
}
