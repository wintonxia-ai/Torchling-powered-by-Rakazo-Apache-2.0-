import { Button, Checkbox, FieldLabel, SectionHeading } from "@rakazo/ui-web";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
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

async function optionalRead<T>(request: Promise<T>) {
  try {
    return await request;
  } catch (error) {
    if (denied(error)) throw error;
    return null;
  }
}

// The configured flag describes the host. Verify this user's access before
// requesting the remaining weeks, reusing the probe as the first week.
async function readCalendar(weeks: string[], spaceId: string, signal: AbortSignal) {
  const { createTorchlinkCalendarLayer, HttpDataAdapter } = await import(
    "../../../vendor/torchlink-mount"
  );
  signal.throwIfAborted();
  const layer = createTorchlinkCalendarLayer(new HttpDataAdapter(adapterOptions(spaceId, signal)));
  async function readWeek(weekStart: string) {
    signal.throwIfAborted();
    const result: Entry[] = [];
    const events = await optionalRead(layer.fetchExternalEvents(weekStart));
    signal.throwIfAborted();
    const preview = await optionalRead(layer.fetchExternalFreeBusy({ weekStart }));
    if (events?.weekStart !== weekStart && !preview) return null;
    if (events?.weekStart === weekStart) {
      for (const event of events.events) {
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
    if (preview) {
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
  const [first, ...rest] = weeks;
  if (!first) return null;
  const probe = await readWeek(first);
  if (!probe) return null;
  const remaining = await Promise.all(rest.map(readWeek));
  return probe.concat(...remaining.map((week) => week ?? []));
}

function denied(error: unknown) {
  return (
    !!error &&
    typeof error === "object" &&
    "status" in error &&
    (error.status === 401 || error.status === 403)
  );
}

export function useExternalLayer({ uid, spaceId, weeks, search, enabled }: Props) {
  const status = useConnection(uid, spaceId, enabled);
  const [show, setShow] = useState(true);
  const visible = enabled && status.data === true && !status.isError;
  const scope = JSON.stringify([uid, spaceId]);
  const [blocked, setBlocked] = useState<string>();
  const active = show && visible && blocked !== scope;
  const [query] = useQueries({
    queries: (active ? [weeks] : []).map((range) => ({
      queryKey: ["torchling", uid, "torchlink", spaceId, "week", ...range],
      ...authorizedList,
      placeholderData: keepScopedData(uid, spaceId),
      refetchOnWindowFocus: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        try {
          return await readCalendar(range, spaceId, signal);
        } catch (error) {
          if (!signal.aborted && denied(error)) setBlocked(scope);
          throw error;
        }
      },
    })),
  });
  const byDay = new Map<string, Map<string, Entry>>();
  if (active && query?.isSuccess)
    for (const entry of query.data ?? []) {
      if (!entry.label.toLowerCase().includes(search.trim().toLowerCase())) continue;
      const day = byDay.get(entry.date) ?? new Map<string, Entry>();
      day.set(entry.id, entry);
      byDay.set(entry.date, day);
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
      {blocked === scope && show && (
        <Button variant="outline" size="sm" onClick={() => setBlocked(undefined)}>
          重试外部日历
        </Button>
      )}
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
  const connected = visible && blocked !== scope && !!query?.isSuccess && query.data !== null;
  return { controls, entries, marker, active, connected };
}
