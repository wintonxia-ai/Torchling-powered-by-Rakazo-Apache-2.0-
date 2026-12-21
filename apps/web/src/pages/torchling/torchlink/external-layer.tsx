import { Checkbox, FieldLabel, SectionHeading } from "@rakazo/ui-web";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { isoDay } from "../connected/model";
import { adapterOptions, useConnection } from "./connection";

type Props = { uid: string; spaceId: string; weeks: string[]; search: string; enabled: boolean };
type Entry = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  label: string;
  detail: string;
};

async function readWeek(weekStart: string, spaceId: string, signal: AbortSignal) {
  const { createTorchlinkCalendarLayer, HttpDataAdapter } = await import(
    "../../../vendor/torchlink-mount"
  );
  signal.throwIfAborted();
  const layer = createTorchlinkCalendarLayer(new HttpDataAdapter(adapterOptions(spaceId, signal)));
  const result: Entry[] = [];
  const [events, availability] = await Promise.allSettled([
    layer.fetchExternalEvents(weekStart),
    layer.fetchExternalFreeBusy({ weekStart }),
  ]);
  const validWeek = events.status === "fulfilled" && events.value.weekStart === weekStart;
  if (!validWeek && availability.status === "rejected") return null;
  if (validWeek) {
    for (const event of events.value.events) {
      if (
        !event.readOnlyInHostSchedule ||
        event.status === "cancelled" ||
        event.status === "declined"
      )
        continue;
      result.push({
        id: `event:${event.id}`,
        date: event.date,
        startTime: event.startTime,
        endTime: event.endTime,
        label: event.isPrivateBusyBlock ? "私人忙碌" : event.title,
        detail: event.timezone,
      });
    }
  }
  if (availability.status === "fulfilled") {
    const preview = availability.value;
    for (const slot of preview.slots) {
      const label =
        slot.status === "unknown"
          ? "外部忙闲未知"
          : slot.status === "unavailable"
            ? "外部忙碌"
            : slot.status === "proposed"
              ? "外部待确认"
              : slot.isConfirmedFree
                ? "外部可约"
                : "外部忙闲未知";
      result.push({
        id: ["slot", slot.date, slot.startTime, slot.endTime].join(":"),
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        label,
        detail: `${preview.inviteeName} · ${preview.timezone}`,
      });
    }
  }
  return result;
}

export function useExternalLayer({ uid, spaceId, weeks, search, enabled }: Props) {
  const status = useConnection(uid, spaceId, enabled);
  const [show, setShow] = useState(true);
  const visible = enabled && status.data === true && !status.isError;
  const active = show && visible;
  const queries = useQueries({
    queries: (visible ? weeks : []).map((week) => ({
      queryKey: ["torchling", uid, "torchlink", spaceId, "week", week],
      enabled: active,
      retry: false,
      gcTime: 0,
      queryFn: ({ signal }: { signal: AbortSignal }) => readWeek(week, spaceId, signal),
    })),
  });
  const byDay = new Map<string, Map<string, Entry>>();
  if (active)
    for (const query of queries) {
      if (query.isError) continue;
      for (const entry of query.data ?? []) {
        if (!entry.label.toLowerCase().includes(search.trim().toLowerCase())) continue;
        const day = byDay.get(entry.date) ?? new Map<string, Entry>();
        day.set(entry.id, entry);
        byDay.set(entry.date, day);
      }
    }
  const controls = visible && (
    <section aria-label="外部日程" className="space-y-2">
      <SectionHeading variant="label">外部日程</SectionHeading>
      <FieldLabel className="flex min-h-9 items-center gap-2 rounded-md px-1 has-data-checked:bg-transparent dark:has-data-checked:bg-transparent md:w-full">
        <Checkbox
          aria-label="外部会议与忙闲"
          checked={show}
          onCheckedChange={(value) => setShow(value === true)}
        />
        外部会议与忙闲
      </FieldLabel>
    </section>
  );
  function marker(day: Date, id: string) {
    const items = byDay.get(isoDay(day));
    if (!items?.size) return null;
    return (
      <span
        id={id}
        className="pointer-events-none flex min-w-0 items-center gap-1 text-caption text-muted-foreground"
      >
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-tone-jade" />
        <span className="sr-only">外部日程</span>
        {items.size}
        {Array.from(items.values(), (item) => (
          <span className="sr-only" data-torchlink-readonly="" key={item.id}>
            ，{item.label}
          </span>
        ))}
      </span>
    );
  }
  function entries(day: Date, hour?: number) {
    const items = byDay.get(isoDay(day));
    if (!items) return null;
    return [...items.values()]
      .filter((item) => hour === undefined || Number(item.startTime.split(":")[0]) === hour)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((item) => (
        <div
          key={item.id}
          data-torchlink-readonly=""
          className="min-w-0 wrap-anywhere py-1 text-label"
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium tabular-nums">
              {item.startTime}–{item.endTime}
            </span>
            <span className="text-muted-foreground">只读</span>
          </div>
          <div>{item.label}</div>
          <div className="text-caption text-muted-foreground">{item.detail}</div>
        </div>
      ));
  }
  const connected = visible && queries.some((query) => query.isSuccess && query.data !== null);
  return { controls, entries, marker, active, connected };
}
