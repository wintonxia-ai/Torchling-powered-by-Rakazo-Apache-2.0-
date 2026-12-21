import { Button, Checkbox, FieldLabel, SectionHeading } from "@rakazo/ui-web";
import { CalendarClock, CircleDashed, Diamond, Flag, Repeat2, Timer } from "lucide-react";
import type { DragEvent } from "react";
import { Suspense, useEffect, useRef, useState } from "react";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { lazyComponent } from "../../../../lib/platform/preload-recovery";
import { useWorkSchedule } from "../data";
import type { LayerName, WorkBlock } from "../model";
import { isoDay, workLayers } from "../model";

import { displayCode, displayText, WaveError } from "./schedule-work-api";

const ReschedulePreviewDialog = lazyComponent(() =>
  import("./ReschedulePreviewDialog").then((m) => m.ReschedulePreviewDialog),
);
const icons = {
  taskDue: Flag,
  execBlocks: Timer,
  milestones: Diamond,
  goalDue: CalendarClock,
  routines: Repeat2,
};
type Props = {
  uid: string;
  spaces?: string[];
  from: string;
  to: string;
  search: string;
  onUnauthorized: () => void;
};
type Selected = { item: WorkBlock; date?: string; hour?: number };
function identity(item: WorkBlock) {
  return JSON.stringify([
    item.spaceId,
    item.objectId,
    item.layer,
    item.blockId,
    item.dateVersion,
    item.day,
  ]);
}
function title(item: WorkBlock) {
  return [displayCode(item.code), displayText(item.title)].filter(Boolean).join(" ");
}
export function useWorkLayer({ uid, spaces, from, to, search, onUnauthorized }: Props) {
  const enabled = !!spaces?.length;
  const query = useWorkSchedule(uid, from, to, spaces);
  const [hidden, hide] = useState<LayerName[]>([]);
  const [drawer, open] = useState(false);
  const [selection, select] = useState<Selected>();
  const origin = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLButtonElement>(null);
  const dragging = useRef<WorkBlock | null>(null);
  const allowed = enabled && query.isSuccess && !query.isFetching;
  const keyword = search.trim().toLowerCase();
  const rows = allowed
    ? query.data.rows.filter(
        (item) =>
          (spaces?.includes(item.spaceId) || (!item.spaceId && !item.canReschedule)) &&
          !hidden.includes(item.layer) &&
          title(item).toLowerCase().includes(keyword),
      )
    : [];
  const unscheduled = rows.filter((i) => !i.day && i.layer !== "routines");
  const current = selection && rows.find((i) => identity(i) === identity(selection.item));
  useEffect(() => {
    if (query.error instanceof WaveError && query.error.status === 401) onUnauthorized();
  }, [query.error, onUnauthorized]);
  useEffect(() => {
    if (!allowed) {
      select(undefined);
      open(false);
      dragging.current = null;
    }
  }, [allowed]);
  function close() {
    select(undefined);
    open(false);
    requestAnimationFrame(() =>
      (origin.current?.isConnected ? origin.current : fallback.current)?.focus(),
    );
  }
  function drop(date: Date, hour?: number) {
    return {
      onDragOver: (event: DragEvent) => {
        if (dragging.current) event.preventDefault();
      },
      onDrop: (event: DragEvent) => {
        const item = dragging.current;
        dragging.current = null;
        if (!item?.canReschedule || !rows.includes(item)) return;
        event.preventDefault();
        select({ item, date: isoDay(date), hour });
      },
    };
  }
  function entries(date: Date, hour?: number) {
    const day = isoDay(date);
    return rows
      .filter((i) => i.day === day && (hour === undefined || hour === i.hour))
      .sort((a, b) => a.hour - b.hour || a.time.localeCompare(b.time))
      .map((item) => {
        const Icon = icons[item.layer];
        const label = [workLayers[item.layer], item.time, title(item), item.risk ? "有风险" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={identity(item)}
            type="button"
            aria-label={label}
            title={label}
            draggable={item.canReschedule}
            onDragStart={(e) => {
              dragging.current = item;
              origin.current = e.currentTarget;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", displayCode(item.code));
            }}
            onDragEnd={() => {
              dragging.current = null;
            }}
            onClick={(e) => {
              origin.current = e.currentTarget;
              select({ item });
            }}
            className={
              "relative z-[1] flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-start text-body-sm text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary max-sm:min-h-9 " +
              (item.layer === "milestones" || item.layer === "goalDue"
                ? "bg-primary/10"
                : "bg-muted")
            }
          >
            <Icon
              size={14}
              className={
                "shrink-0 " +
                (item.layer === "milestones"
                  ? "fill-primary text-primary"
                  : "text-muted-foreground")
              }
            />
            <span className="truncate">
              <span className="font-medium tabular-nums">
                {item.time || displayCode(item.code)}
              </span>{" "}
              {displayText(item.title)}
              {item.risk ? " · 有风险" : ""}
            </span>
          </button>
        );
      });
  }
  const controls = enabled && (
    <section
      className="min-w-0 space-y-2 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-2"
      aria-label="工作图层"
    >
      <SectionHeading variant="label">工作图层</SectionHeading>
      {query.isError ? (
        <div className="text-body-sm">
          暂时无法读取工作，请重选空间或
          <Button variant="text" onClick={() => void query.refetch()}>
            重试
          </Button>
        </div>
      ) : (
        <>
          {allowed && query.data.partial && (
            <Button variant="text" onClick={() => void query.refetch()}>
              部分空间暂不可用，重试
            </Button>
          )}
          {(Object.keys(workLayers) as LayerName[]).map((key) => {
            const Icon = icons[key];
            return (
              <FieldLabel
                key={key}
                className="flex min-h-9 items-center gap-2 rounded-md px-1 has-data-checked:bg-transparent dark:has-data-checked:bg-transparent md:w-full"
              >
                <Checkbox
                  aria-label={workLayers[key]}
                  checked={!hidden.includes(key)}
                  onCheckedChange={(v) =>
                    hide((old) => (v ? old.filter((k) => k !== key) : [...old, key]))
                  }
                />
                {workLayers[key]}
                <Icon
                  size={15}
                  className={
                    "ms-auto " +
                    (key === "milestones" ? "fill-primary text-primary" : "text-muted-foreground")
                  }
                />
              </FieldLabel>
            );
          })}
          <Button
            ref={fallback}
            variant="secondary"
            className="w-full"
            onClick={(e) => {
              origin.current = e.currentTarget;
              open(true);
            }}
          >
            <CircleDashed />
            未排期{allowed ? ` · ${unscheduled.length}` : ""}
          </Button>
        </>
      )}
      {drawer && allowed && !selection && (
        <TorchlingModal title="未排期" onClose={close} returnFocus={fallback}>
          {unscheduled.length === 0 ? (
            <p>当前筛选下没有待排期的工作。</p>
          ) : (
            unscheduled.map((item) => (
              <div
                key={identity(item)}
                className="flex items-center justify-between gap-3 border-b pb-3"
              >
                <div className="min-w-0 wrap-anywhere">
                  {title(item)}
                  <p className="text-label text-muted-foreground">
                    {item.planned ? `拟定 ${item.planned}，尚未启用提醒` : "尚无日期"}
                  </p>
                </div>
                <Button
                  variant="outline"
                  onClick={() => {
                    open(false);
                    select({ item });
                  }}
                >
                  {item.canReschedule ? "安排日期" : "查看"}
                </Button>
              </div>
            ))
          )}
        </TorchlingModal>
      )}
      {current && (
        <Suspense fallback={<p role="status">正在读取改期选项…</p>}>
          <ReschedulePreviewDialog
            key={identity(current)}
            uid={uid}
            item={current}
            date={selection?.date}
            hour={selection?.hour}
            close={close}
            returnFocus={origin}
            refresh={() => void query.refetch()}
          />
        </Suspense>
      )}
    </section>
  );
  return { available: allowed, controls, entries, drop };
}
export function WorkScheduleLayer({ layer }: { layer: ReturnType<typeof useWorkLayer> }) {
  return layer.controls;
}
