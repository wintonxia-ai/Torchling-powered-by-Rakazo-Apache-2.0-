import { useQueryClient } from "@tanstack/react-query";
import type { DragEvent } from "react";
import { useRef } from "react";
import { useSave } from "../../../lib/query/query";
import type { NativeEvent } from "./model";
import { isoDay } from "./model";
import { WaveError, waveRequest } from "./wave5/schedule-work-api";

export type Scope = { uid: string; spaceId: string };
export type Slot = { start: Date; end: Date; allDay: boolean };
export const path = "schedule/events";
export const key = ({ uid, spaceId }: Scope) => ["torchling", uid, "native-events", spaceId];
export const localInput = (d: Date) =>
  isoDay(d) +
  "T" +
  String(d.getHours()).padStart(2, "0") +
  ":" +
  String(d.getMinutes()).padStart(2, "0");
export function slot(day: Date, hour: number, through = hour): Slot {
  const start = new Date(day),
    end = new Date(day);
  start.setHours(Math.max(0, Math.min(hour, through)), 0, 0, 0);
  end.setHours(hour < 0 ? 24 : Math.max(hour, through) + 1, 0, 0, 0);
  return { start, end, allDay: hour < 0 };
}
export function changeBody(event: NativeEvent, scope = "single") {
  return {
    eventId: event.id,
    baseRevision: event.revision,
    seriesRevision: scope === "single" ? undefined : event.seriesRevision,
    requestId: crypto.randomUUID(),
    occurrenceKey: event.occurrenceKey,
    scope,
  };
}
type Feed = { events: NativeEvent[] };
type Receipt = { event: NativeEvent; cancelled?: boolean };
export async function writeEvent(scope: Scope, suffix: string, body: { requestId: string }) {
  try {
    return await waveRequest<Receipt>(path + suffix, scope.spaceId, body);
  } catch (error) {
    if (error instanceof WaveError && error.status < 500) throw error;
    return waveRequest<Receipt>(path + "/receipt", scope.spaceId, { requestId: body.requestId });
  }
}
export function useEventGrid(
  scope: Scope,
  from: string,
  to: string,
  events: NativeEvent[],
  create: (s: Slot) => void,
) {
  const client = useQueryClient(),
    active = [...key(scope), from, to];
  const drag = useRef<{ event: NativeEvent } | { day: Date; hour: number } | null>(null);
  const move = useSave({
    save: async ({ event, start }: { event: NativeEvent; start: Date }) => {
      const end = new Date(start.getTime() + Date.parse(event.endAt) - Date.parse(event.startAt));
      const body = {
        ...changeBody(event),
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
      await client.cancelQueries({ queryKey: active, exact: true });
      const before = client.getQueryData<Feed>(active);
      const current = before?.events.find((e) => e.id === event.id);
      if (!current?.own || current.revision !== event.revision) throw Error("日程已更新");
      const optimistic = { ...current, startAt: body.startAt, endAt: body.endAt };
      client.setQueryData<Feed>(active, {
        events: before!.events.map((e) => (e.id === event.id ? optimistic : e)),
      });
      try {
        const result = await writeEvent(scope, "/reschedule", body);
        client.setQueryData<Feed>(
          active,
          (data) =>
            data && {
              ...data,
              events: data.events.map((e) =>
                e.id === event.id && e.revision <= result.event.revision ? result.event : e,
              ),
            },
        );
        return result;
      } catch (error) {
        if (error instanceof WaveError && [401, 403].includes(error.status))
          client.removeQueries({ queryKey: key(scope) });
        else {
          client.setQueryData<Feed>(
            active,
            (data) =>
              data && {
                ...data,
                events: data.events.map((e) =>
                  e.id === event.id &&
                  e.revision === event.revision &&
                  e.startAt === optimistic.startAt
                    ? current
                    : e,
                ),
              },
          );
          await client.invalidateQueries({ queryKey: key(scope) });
        }
        throw error;
      }
    },
    failed: "改期失败，已重新核对日程",
    stale: [key(scope)],
  });
  return {
    eventProps(id: string) {
      const event = events.find((e) => "native:" + e.id === id);
      if (!event?.own || event.allDay || move.pending) return {};
      return {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          drag.current = { event };
          e.dataTransfer.setData("text/plain", "日程");
        },
        onDragEnd: () => {
          drag.current = null;
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
          e.preventDefault();
          move.run({
            event,
            start: new Date(Date.parse(event.startAt) + (e.key === "ArrowUp" ? -1 : 1) * 1800000),
          });
        },
      };
    },
    cellProps(
      day: Date,
      hour: number,
      work: { onDrop: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void },
    ) {
      return {
        onDragOver: (e: DragEvent) => {
          if (drag.current) e.preventDefault();
          else work.onDragOver(e);
        },
        onDrop: (e: DragEvent) => {
          const source = drag.current;
          drag.current = null;
          if (!source) return work.onDrop(e);
          e.preventDefault();
          if (hour < 0) return;
          if ("event" in source) move.run({ event: source.event, start: slot(day, hour).start });
          else if (isoDay(source.day) === isoDay(day)) create(slot(day, source.hour, hour));
        },
      };
    },
    blank(day: Date, hour: number) {
      return (
        <button
          type="button"
          aria-label={isoDay(day) + (hour < 0 ? " 全天" : " " + hour + "时") + " 新建日程"}
          className="absolute inset-0 rounded hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
          draggable={hour >= 0}
          onDragStart={(e) => {
            drag.current = { day, hour };
            e.dataTransfer.setData("text/plain", "时段");
          }}
          onDragEnd={() => {
            drag.current = null;
          }}
          onClick={() => create(slot(day, hour))}
        />
      );
    },
  };
}
