import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import type { Scope, Slot } from "./EventGrid";
import { key, localInput, path, writeEvent } from "./EventGrid";
import type { NativeEvent } from "./model";
import { isoDay } from "./model";
import { WaveError, waveRequest } from "./wave5/schedule-work-api";

export function useNativeEvents(scope: Scope, from: string, to: string, enabled: boolean) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...key(scope), from, to],
    enabled: enabled && !!scope.spaceId && !!scope.uid,
    gcTime: 0,
    retry: false,
    refetchInterval: enabled ? 30000 : false,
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
          event: e,
          id: "native:" + e.id,
          calendarId: "native",
          calendarName: "我的日程",
          title: (e.reminded ? "即将开始 · " : "") + e.title,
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
  slot,
  close,
  saved,
}: {
  scope: Scope;
  slot: Slot;
  close: () => void;
  saved: (value: Date) => void;
}) {
  const client = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(""),
    [notes, setNotes] = useState("");
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [allDay, toggle] = useState(slot.allDay);
  const [start, setStart] = useState(localInput(slot.start)),
    [end, setEnd] = useState(slot.allDay ? isoDay(slot.start) + "T00:00" : localInput(slot.end));
  const [frequency, setFrequency] = useState("once"),
    [count, setCount] = useState(4);
  const [attendees, select] = useState<string[]>([]);
  const people = useQuery({
    queryKey: [...key(scope), "people"],
    queryFn: ({ signal }) =>
      waveRequest<{ name: string; userRef: string }[]>(
        path + "/people",
        scope.spaceId,
        undefined,
        signal,
      ),
    retry: false,
    gcTime: 0,
  });
  const invalid = allDay ? start.slice(0, 10) > end.slice(0, 10) : start >= end;
  const busy = useQuery({
    queryKey: [...key(scope), "busy", attendees, start, end, zone, allDay],
    enabled:
      attendees.length > 0 &&
      !invalid &&
      !!start &&
      !!end &&
      !allDay &&
      zone === Intl.DateTimeFormat().resolvedOptions().timeZone,
    queryFn: ({ signal }) =>
      waveRequest<{ userRef: string; status: string }[]>(
        path + "/busy",
        scope.spaceId,
        {
          userRefs: attendees,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
        },
        signal,
      ),
    retry: false,
    gcTime: 0,
  });
  const save = useSave({
    save: () => {
      const next = new Date(end.slice(0, 10) + "T00:00:00Z");
      next.setUTCDate(next.getUTCDate() + 1);
      const body = {
        attendees,
        repeat: frequency === "once" ? undefined : { frequency, count },
        requestId,
        title,
        allDay,
        notes,
        timeZone: zone.trim(),
        startAt: allDay ? start.slice(0, 10) + "T00:00" : start,
        endAt: allDay ? next.toISOString().slice(0, 10) + "T00:00" : end,
      };
      return writeEvent(scope, "", body);
    },
    failed: "日程保存失败，请核对时间和时区",
    stale: [key(scope)],
    onSaved: (result) => saved(new Date(result.event.startAt)),
    onFailed: (error) => {
      if (error instanceof WaveError && [401, 403].includes(error.status)) {
        client.removeQueries({ queryKey: key(scope) });
        close();
      }
    },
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
        <OptionSelect
          aria-label="重复"
          value={frequency}
          onValueChange={setFrequency}
          options={[
            { value: "once", label: "不重复" },
            { value: "daily", label: "每天" },
            { value: "weekly", label: "每周" },
            { value: "monthly", label: "每月" },
          ]}
        />
        {frequency !== "once" && (
          <FieldLabel>
            重复次数
            <Input
              type="number"
              min={2}
              max={64}
              value={count}
              onChange={(e) => setCount(e.target.valueAsNumber)}
            />
          </FieldLabel>
        )}
        <details>
          <summary>邀请同事（{attendees.length}）</summary>
          {people.isError && <p>暂时无法获取同事列表</p>}
          {Array.isArray(people.data) &&
            people.data
              .filter((p) => p.userRef !== scope.uid)
              .map((p) => {
                const state = busy.data?.find((b) => b.userRef === p.userRef)?.status;
                return (
                  <FieldLabel key={p.userRef}>
                    <Checkbox
                      checked={attendees.includes(p.userRef)}
                      onCheckedChange={(on) =>
                        select((prev) =>
                          on ? [...prev, p.userRef] : prev.filter((id) => id !== p.userRef),
                        )
                      }
                    />
                    {p.name}
                    {attendees.includes(p.userRef) &&
                      (state === "busy" ? " 忙碌" : state === "free" ? " 空闲" : " 忙闲未知")}
                  </FieldLabel>
                );
              })}
        </details>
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
