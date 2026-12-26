import {
  Badge,
  Button,
  Checkbox,
  FieldLabel,
  Input,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SectionHeading,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { skipToken, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus, Video } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useLiveMeetingsEnabled } from "../live-meetings/client";
import { PreJoinDialog } from "../live-meetings/PreJoinDialog";
import { useExternalLayer } from "../torchlink/external-layer";
import type { CalendarEvent } from "./content";
import { fetchCalendarDetail, fetchCalendarEvents } from "./content";
import { EventEditor } from "./EventEditor";
import type { Slot } from "./EventGrid";
import { slot, useEventGrid } from "./EventGrid";
import { calendarExamples } from "./Examples";
import type { SectionAccount } from "./model";
import {
  dayKey,
  dayLabel,
  isoDay,
  monthCells,
  monthTitle,
  sameDay,
  timeOf,
  timeRange,
  weekdays,
} from "./model";
import { NativeForm, useNativeEvents } from "./NativeEvents";
import { ReadUnavailable } from "./ReadUnavailable";
import { useWorkLayer, WorkScheduleLayer } from "./wave5/WorkScheduleLayer";

type Period = "day" | "week" | "month";
const periods = { day: "日", week: "周", month: "月" };
const writeNote = "外部会议当前仅支持查看。";

function plusDays(day: Date, delta: number) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + delta);
}
function plusMonths(day: Date, delta: number) {
  const y = day.getFullYear();
  const m = day.getMonth() + delta;
  return new Date(y, m, Math.min(day.getDate(), new Date(y, m + 1, 0).getDate()));
}

function dayEvents(events: CalendarEvent[], day: Date) {
  const start = plusDays(day, 0).getTime();
  const limit = plusDays(day, 1).getTime();
  return events.filter((item) => {
    const from = Date.parse(item.startsAt);
    return from < limit && Math.max(Date.parse(item.endsAt), from + 1) > start;
  });
}

function MiniMonth({ day, pick }: { day: Date; pick: (d: Date) => void }) {
  const year = day.getFullYear(),
    month = day.getMonth();
  return (
    <nav aria-label="迷你月历" className="min-w-48 flex-1">
      <div className="mb-2 flex items-center justify-between">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="迷你月历上个月"
          onClick={() => pick(plusMonths(day, -1))}
        >
          <ChevronLeft />
        </Button>
        <strong className="text-body-sm">{monthTitle(year, month)}</strong>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="迷你月历下个月"
          onClick={() => pick(plusMonths(day, 1))}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="grid grid-cols-7 justify-items-center gap-y-1">
        {weekdays.map((d) => (
          <span key={d} className="text-caption text-muted-foreground">
            {d}
          </span>
        ))}
        {monthCells(year, month).map(({ date, inMonth }) => (
          <Button
            key={dayKey(date)}
            aria-label={`选择${dayLabel(date)}`}
            aria-pressed={sameDay(day, date)}
            size="icon-xs"
            variant={sameDay(day, date) ? "default" : "ghost"}
            className={inMonth ? "text-caption" : "text-caption text-muted-foreground "}
            onClick={() => pick(date)}
          >
            {date.getDate()}
          </Button>
        ))}
      </div>
    </nav>
  );
}

const sourceStyles = [
  [
    "data-checked:border-tone-jade data-checked:bg-tone-jade dark:data-checked:bg-tone-jade",
    "border-tone-jade bg-tone-jade/10",
  ],
  [
    "data-checked:border-tone-sky data-checked:bg-tone-sky dark:data-checked:bg-tone-sky",
    "border-tone-sky bg-tone-sky/10",
  ],
  [
    "data-checked:border-tone-gold data-checked:bg-tone-gold dark:data-checked:bg-tone-gold",
    "border-tone-gold bg-tone-gold/10",
  ],
  [
    "data-checked:border-tone-violet data-checked:bg-tone-violet dark:data-checked:bg-tone-violet",
    "border-tone-violet bg-tone-violet/10",
  ],
  [
    "data-checked:border-success data-checked:bg-success dark:data-checked:bg-success",
    "border-success bg-success/10",
  ],
] as const;
function sourceStyle(index: number) {
  return sourceStyles[index % sourceStyles.length] ?? sourceStyles[0];
}
// A timed event belongs to the slot of its local start, or midnight on continuation days.
function agendaSegment(item: CalendarEvent, day: Date) {
  if (item.allDay === true) return { hour: -1, label: "全天", startLabel: "全天", item };
  const start = new Date(item.startsAt);
  const end = new Date(item.endsAt);
  const limit = plusDays(day, 1);
  const continued = !sameDay(start, day);
  const hour = continued ? 0 : start.getHours();
  const startLabel = continued ? "00:00" : timeOf(start);
  const from = continued ? `跨日续段 ${startLabel}` : startLabel;
  const until = end >= limit ? "24:00" : timeOf(end);
  return { hour, startLabel, label: `${from} 至 ${until}${end > limit ? "（跨日）" : ""}`, item };
}

const slots = Array.from({ length: 25 }, (_, index) => index - 1);
function hourLabel(hour: number) {
  return hour < 0 ? "全天" : `${String(hour).padStart(2, "0")}:00`;
}

function Agenda({
  grid,
  events,
  days,
  pick,
  selected,
  open,
  tone,
  work,
  external,
}: {
  grid?: ReturnType<typeof useEventGrid>;
  external: ReturnType<typeof useExternalLayer>;
  work: ReturnType<typeof useWorkLayer>;
  events: CalendarEvent[];
  days: Date[];
  pick: (day: Date) => void;
  selected: Date;
  open: (id: string) => void;
  tone: (event: CalendarEvent) => string;
}) {
  function eventButton(
    { item, label, startLabel }: ReturnType<typeof agendaSegment>,
    compact: boolean,
  ) {
    return (
      <button
        {...grid?.eventProps(item.id)}
        key={item.id}
        data-event-id={item.id.replace(/^external:/, "")}
        type="button"
        title={`${label} ${item.title}`}
        aria-label={`${label} ${item.title}`}
        className={`w-full min-w-0 rounded-md border-s-[3px] px-1.5 text-start text-body-sm hover:ring-1 hover:ring-tone-jade/40 ${tone(item)} ${compact ? "flex items-center gap-1 py-1" : "block py-1.5"}`}
        onClick={() => open(item.id)}
      >
        <span className="block shrink-0 truncate text-caption tabular-nums text-muted-foreground">
          {compact ? startLabel : label}
        </span>
        <span className="block truncate font-medium">{item.title}</span>
      </button>
    );
  }
  return (
    <section
      aria-label={days.length === 1 ? "日视图" : "周视图"}
      className="grid shrink-0 grid-flow-col divide-x"
      style={{
        gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(${days.length === 1 ? "0" : "8rem"}, 1fr))`,
        gridTemplateRows:
          work.available || external.active
            ? "auto repeat(25, minmax(4rem,auto))"
            : "auto repeat(25, 4rem)",
        minWidth: days.length === 1 ? 0 : "59.5rem",
      }}
    >
      <div className="sticky start-0 z-20 row-span-full grid grid-rows-subgrid bg-dialog text-center text-caption tabular-nums text-muted-foreground">
        <span className="sticky top-0 z-10 bg-dialog py-1.5">时间</span>
        {slots.map((hour) => (
          <span key={hour} data-hour={hour} className="border-b pt-1.5">
            {hourLabel(hour)}
          </span>
        ))}
      </div>
      {days.map((day) => {
        const items = dayEvents(events, day).map((item) => agendaSegment(item, day));
        return (
          <section
            key={dayKey(day)}
            aria-label={dayLabel(day)}
            className="row-span-full grid min-w-0 grid-cols-1 grid-rows-subgrid"
          >
            <Button
              variant={sameDay(selected, day) ? "secondary" : "ghost"}
              size="sm"
              aria-label={dayLabel(day)}
              aria-pressed={sameDay(selected, day)}
              onClick={() => pick(day)}
              className="sticky top-0 z-10 w-full rounded-none bg-card aria-pressed:text-tone-jade"
            >
              周{weekdays[(day.getDay() + 6) % 7]} {day.getMonth() + 1}/{day.getDate()}
            </Button>
            {slots.map((hour) => {
              const cell = items.filter((segment) => segment.hour === hour);
              const crowded = cell.length > 2;
              return (
                <div
                  key={hour}
                  data-hour={hour}
                  {...(grid?.cellProps(day, hour, work.drop(day, hour)) ?? work.drop(day, hour))}
                  className="relative min-h-0 min-w-0 border-b p-1 [&>*:nth-child(n+3)]:relative [&>button+button]:mt-0.5"
                >
                  <span className="sr-only">{hourLabel(hour)}</span>
                  {grid?.blank(day, hour)}
                  {work.entries(day, hour)}
                  {external.entries(day, hour)}
                  {cell
                    .slice(0, crowded ? 1 : 2)
                    .map((segment) => eventButton(segment, cell.length > 1))}
                  {crowded && (
                    <Popover>
                      <PopoverTrigger
                        render={<Button size="xs" variant="ghost" className="w-full" />}
                      >
                        另有 {cell.length - 1} 项
                      </PopoverTrigger>
                      <PopoverContent className="max-h-72 max-w-[85vw] gap-1 overflow-y-auto [&>button]:shrink-0">
                        <SectionHeading variant="label">
                          {dayLabel(day)}{" "}
                          <span className="ms-2 text-muted-foreground">{hourLabel(hour)}</span>
                        </SectionHeading>
                        {cell.slice(1).map((segment) => eventButton(segment, false))}
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </section>
  );
}

export function CalendarSection({
  uid,
  spaceId,
  onUnauthorized,
  account,
  contentAvailable,
  preview,
  heading,
  connectionBanner,
  example,
  tutorial = false,
  nativeSpaces,
  workSpaces,
}: {
  nativeSpaces?: { id: string; name?: string; kind: string }[];
  workSpaces?: string[];
  connectionBanner?: ReactNode;
  example?: ReactNode;
  tutorial?: boolean;
  heading: ReactNode;
  uid: string;
  spaceId: string;
  onUnauthorized: () => void;
  account: SectionAccount;
  contentAvailable: boolean;
  preview: boolean;
}) {
  const today = new Date();
  const [params] = useSearchParams();
  const dateParam = params.get("date");
  const [creating, setCreating] = useState<Slot | null>(null);
  const [nativeSpace, chooseSpace] = useState(spaceId);
  const [inspected, inspect] = useState("");
  const [selected, pick] = useState(() => {
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      const [year, month, day] = dateParam.split("-").map(Number);
      const next = new Date(year!, month! - 1, day);
      if (!Number.isNaN(next.getTime())) return next;
    }
    return plusDays(today, 0);
  });
  const [period, setPeriod] = useState<Period>("month");
  const liveMeetingsEnabled = useLiveMeetingsEnabled(spaceId);
  const [liveDialog, setLiveDialog] = useState<"create" | "join" | null>(null);
  useEffect(() => {
    if (!dateParam || !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) return;
    const [year, month, day] = dateParam.split("-").map(Number);
    const next = new Date(year!, month! - 1, day);
    if (Number.isNaN(next.getTime())) return;
    pick(next);
    setPeriod("day");
  }, [dateParam]);
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [previous, remember] = useState({ id: account.id, state: account.state, preview });
  if (
    account.id !== previous.id ||
    account.state !== previous.state ||
    preview !== previous.preview
  ) {
    remember({ id: account.id, state: account.state, preview });
    inspect("");
    setHidden(new Set());
    if (previous.id) setSearch("");
  }
  const y = selected.getFullYear(),
    m = selected.getMonth();
  const cells = monthCells(y, m);
  const weekStart = plusDays(selected, -((selected.getDay() + 6) % 7));
  const days =
    period === "day" ? [selected] : Array.from({ length: 7 }, (_, i) => plusDays(weekStart, i));
  const start = period === "month" ? cells[0]!.date : days[0]!;
  const end = plusDays(start, period === "month" ? cells.length : days.length);
  const from = start.toISOString(),
    to = end.toISOString();
  const work = useWorkLayer({
    uid,
    spaces: tutorial ? undefined : workSpaces,
    from: isoDay(start),
    to: isoDay(end),
    search,
    onUnauthorized,
  });
  const weeks =
    period === "month"
      ? cells.filter((_, i) => i % 7 === 0).map(({ date }) => isoDay(date))
      : [isoDay(weekStart)];
  const external = useExternalLayer({
    uid,
    spaceId,
    weeks,
    search,
    enabled: !tutorial && !!spaceId && !!workSpaces?.length,
  });
  const [lesson] = useState(() => (tutorial ? calendarExamples() : null));
  const readable = !tutorial && account.state === "connected" && contentAvailable;
  const events = useQuery({
    queryKey: tutorial
      ? ["torchling", "tutorial", "calendar"]
      : [
          "torchling",
          uid,
          "connected",
          "calendar",
          spaceId,
          readable ? account.id : null,
          preview,
          { from, to },
        ],
    enabled: readable,
    queryFn: tutorial
      ? skipToken
      : ({ signal }) =>
          fetchCalendarEvents({
            preview,
            spaceId,
            onUnauthorized,
            accountId: account.id,
            from,
            to,
            signal,
          }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  const response = tutorial
    ? lesson
    : readable && !events.isFetching && !events.isError && events.data?.kind === "ready"
      ? events.data.value
      : null;
  const scope = {
    uid,
    spaceId: nativeSpaces?.some((s) => s.id === nativeSpace) ? nativeSpace : spaceId,
  };
  // The workspace route supplies the work layer even with no connected account.
  // A standalone external account reader remains read-only.
  const workspaceCalendar = !tutorial && workSpaces !== undefined;
  const native = useNativeEvents(scope, from, to, workspaceCalendar);
  const grid = useEventGrid(scope, from, to, native.query.data?.events ?? [], setCreating);
  const rows = [
    ...native.rows,
    ...(response?.items ?? []).map((e) => ({ ...e, id: "external:" + e.id })),
  ];
  const local = native.rows.find((e) => e.id === inspected);
  const calendars = new Map((response?.calendars ?? []).map((c) => [c.id, c.name]));
  for (const event of rows) {
    const source = event.calendarId ?? account.id;
    if (!calendars.has(source)) calendars.set(source, event.calendarName || account.displayName);
  }
  if (!calendars.size && account.id) calendars.set(account.id, account.displayName);
  const visible = rows
    .filter(
      (event) =>
        !hidden.has(event.calendarId ?? account.id) &&
        event.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const selectedEvent = visible.find((item) => item.id === inspected);
  const detail = useQuery({
    queryKey: tutorial
      ? ["torchling", "tutorial", "event"]
      : [
          "torchling",
          uid,
          "connected",
          "calendar",
          spaceId,
          account.id,
          preview,
          "event",
          selectedEvent?.id,
        ],
    enabled: !!selectedEvent && !local && readable && preview,
    queryFn: tutorial
      ? skipToken
      : ({ signal }) =>
          fetchCalendarDetail({
            preview,
            spaceId,
            onUnauthorized,
            accountId: account.id,
            eventId: inspected.slice("external:".length),
            signal,
          }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  const focused =
    local || !preview
      ? selectedEvent
      : !detail.isFetching &&
          !detail.isError &&
          detail.data?.kind === "ready" &&
          "external:" + detail.data.value.id === selectedEvent?.id
        ? detail.data.value
        : null;
  const tone = (event: CalendarEvent) =>
    sourceStyle([...calendars.keys()].indexOf(event.calendarId ?? account.id))[1];
  const move = (delta: number) =>
    pick(
      period === "month"
        ? plusMonths(selected, delta)
        : plusDays(selected, period === "week" ? 7 * delta : delta),
    );
  const markerId = useId();
  const selectedExternal = external.entries(selected);
  const layerOnly = external.connected && !readable;
  const unit = period === "month" ? "个月" : period === "week" ? "周" : "一天";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        {heading}
        {layerOnly && <Badge variant="secondary">外部日程只读</Badge>}
        {example}
        {!layerOnly && account.providerLabel && (
          <Badge variant={preview ? "jade" : "secondary"}>{account.providerLabel}</Badge>
        )}
        {!layerOnly && (
          <span className="max-w-40 truncate text-body-sm">{account.displayName}</span>
        )}
        <Input
          type="search"
          size="sm"
          className="w-44"
          placeholder="搜索日程"
          aria-label="搜索日程"
          disabled={!spaceId && !response && !work.available && !external.active}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Tabs className="ms-auto" value={period} onValueChange={(v) => setPeriod(v as Period)}>
          <TabsList aria-label="日程视图">
            {(Object.keys(periods) as Period[]).map((key) => (
              <TabsTrigger key={key} value={key}>
                {periods[key]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {workspaceCalendar && (
          <Button size="sm" onClick={() => setCreating(slot(selected, 9))}>
            <Plus aria-hidden className="size-4" />
            新建日程
          </Button>
        )}
        {!tutorial && (
          <details className="relative ms-auto text-body-sm">
            <summary className="cursor-pointer rounded-md border px-3 py-1.5">
              同步外部日历（选填）
            </summary>
            <div className="absolute end-0 z-30 mt-1 max-h-[65vh] w-80 max-w-[85vw] space-y-2 overflow-auto rounded-lg border bg-popover p-3 shadow-sm">
              {!external.connected && connectionBanner}
              {external.controls}
              <p>外部日历只读</p>
            </div>
          </details>
        )}
      </header>
      {creating && !tutorial && (
        <NativeForm
          key={JSON.stringify([uid, scope.spaceId])}
          scope={scope}
          slot={creating}
          from={from}
          to={to}
          close={() => setCreating(null)}
          saved={(d) => {
            pick(d);
            setSearch("");
            setHidden(new Set());
            setCreating(null);
          }}
        />
      )}
      {native.query.isError && !tutorial && (
        <Button variant="text" onClick={() => void native.query.refetch()}>
          个人日程读取失败，重试
        </Button>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:gap-y-2 md:flex-row">
        <aside className="flex min-w-0 shrink-0 flex-wrap gap-4 overflow-y-auto overscroll-contain border-e bg-dialog px-4 py-3 max-md:max-h-[min(24rem,46dvh)] max-md:gap-y-2 max-md:pb-[max(1rem,env(safe-area-inset-bottom))] md:block md:w-[248px] md:space-y-5">
          <div className="max-md:hidden">
            <MiniMonth day={selected} pick={pick} />
          </div>
          {nativeSpaces && nativeSpaces.length > 1 && (
            <OptionSelect
              aria-label="日程空间"
              value={scope.spaceId}
              options={nativeSpaces.map((s, i) => ({
                value: s.id,
                label: s.name || (s.kind === "private" ? "个人空间" : "协作空间 " + (i + 1)),
              }))}
              onValueChange={(v) => {
                inspect("");
                setCreating(null);
                chooseSpace(v);
              }}
            />
          )}
          <WorkScheduleLayer layer={work} />

          <div hidden={!calendars.size} className="space-y-2">
            <SectionHeading variant="label">{tutorial ? "示例日历" : "我的日历"}</SectionHeading>
            {account.id && !calendars.size && (
              <p className="text-label text-muted-foreground">等待连接日历</p>
            )}
            {[...calendars].map(([id, name], index) => (
              <FieldLabel key={id} className="flex min-w-0 items-center gap-2">
                <Checkbox
                  aria-label={name}
                  className={`data-checked:text-background ${sourceStyle(index)[0]}`}
                  checked={!hidden.has(id)}
                  onCheckedChange={(checked) =>
                    setHidden((prev) => {
                      const next = new Set(prev);
                      if (checked) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                />
                <span className="truncate">{name}</span>
              </FieldLabel>
            ))}
          </div>
          {(native.rows.length > 0 || response || !!selectedExternal?.length) &&
            period === "month" && (
              <section
                aria-label="已选日期"
                aria-live="polite"
                className="min-w-0 w-full space-y-2 border-t pt-3 max-md:order-first max-md:max-h-24 max-md:shrink-0 max-md:overflow-y-auto max-md:pb-2"
              >
                <SectionHeading variant="label">{dayLabel(selected)}</SectionHeading>
                {selectedExternal}
                {!selectedExternal?.length && dayEvents(visible, selected).length === 0 ? (
                  <p className="text-label text-muted-foreground">这天没有日程。</p>
                ) : (
                  dayEvents(visible, selected).map((event) => (
                    <button
                      type="button"
                      onClick={() => inspect(event.id)}
                      key={event.id}
                      className={
                        "block w-full wrap-anywhere rounded-lg border-s-[3px] p-2 text-start text-body-sm " +
                        tone(event)
                      }
                    >
                      <span className="block text-label text-muted-foreground">
                        {timeRange(event)}
                      </span>
                      {event.title}
                    </button>
                  ))
                )}
              </section>
            )}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col overflow-auto">
          <div className="flex flex-wrap items-center gap-1 border-b px-3 py-2">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`上${unit}`}
              onClick={() => move(-1)}
            >
              <ChevronLeft />
            </Button>
            <Button size="sm" variant="outline" onClick={() => pick(plusDays(new Date(), 0))}>
              今天
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`下${unit}`} onClick={() => move(1)}>
              <ChevronRight />
            </Button>
            <SectionHeading as="h2" variant="title" aria-label="日程月份" className="ms-2">
              {monthTitle(y, m)}
            </SectionHeading>
            {liveMeetingsEnabled && (
              <>
                <Button size="sm" onClick={() => setLiveDialog("create")}>
                  <Video className="size-4" />
                  立即开会
                </Button>
                <Button size="sm" variant="outline" onClick={() => setLiveDialog("join")}>
                  加入会议
                </Button>
              </>
            )}
            {(readable || tutorial) && (
              <span className="ms-auto text-label text-muted-foreground">{writeNote}</span>
            )}
          </div>
          {liveDialog && (
            <PreJoinDialog
              spaceId={spaceId}
              mode={liveDialog}
              onClose={() => setLiveDialog(null)}
            />
          )}
          {!readable ? null : events.data?.kind === "unavailable" ? (
            <ReadUnavailable
              label={external.connected ? "个人日历" : "日程"}
              retry={() => void events.refetch()}
            />
          ) : events.isError ? (
            <Notice tone="error">
              日程读取失败。
              <Button variant="text" onClick={() => void events.refetch()}>
                重试
              </Button>
            </Notice>
          ) : events.data?.kind === "denied" ? (
            <Notice tone="error">无权读取该账号的日程。</Notice>
          ) : events.isFetching ? (
            <p role="status" className="px-3 text-body-sm">
              正在读取日程…
            </p>
          ) : null}
          {period === "month" ? (
            <section
              aria-label="月视图"
              className="grid w-full min-w-0 flex-1 grid-cols-7 grid-rows-[max-content_repeat(6,minmax(5.5rem,auto))]"
            >
              {weekdays.map((day) => (
                <span
                  key={day}
                  className="border-b bg-muted/60 py-2 text-center text-label text-muted-foreground"
                >
                  {day}
                </span>
              ))}
              {cells.map(({ date, inMonth }) => {
                const chips = dayEvents(visible, date);
                const chosen = sameDay(date, selected);
                const description = markerId + isoDay(date);
                const marker = external.marker(date, description);
                return (
                  <div
                    key={dayKey(date)}
                    {...work.drop(date)}
                    className={`relative flex min-w-0 flex-col gap-0.5 border-e border-b p-1 ${chosen ? "bg-primary/5 ring-1 ring-inset ring-primary/50" : sameDay(date, today) ? "bg-tone-gold/5" : ""} ${inMonth ? "" : "bg-muted/20"}`}
                  >
                    <Button
                      aria-label={dayLabel(date)}
                      aria-describedby={marker ? description : undefined}
                      size="icon-xs"
                      variant={sameDay(date, today) ? "default" : "ghost"}
                      aria-pressed={chosen}
                      onClick={() => {
                        pick(date);
                        if (workspaceCalendar) setCreating(slot(date, 9));
                      }}
                      className="static rounded-full text-label after:absolute after:inset-0"
                    >
                      {date.getDate()}
                    </Button>
                    {work.entries(date)}
                    {marker}
                    {chips.slice(0, 2).map((event) => (
                      <button
                        type="button"
                        onClick={() => inspect(event.id)}
                        key={event.id}
                        className={
                          "relative truncate rounded text-start border-s-[3px] px-1 py-0.5 text-label " +
                          tone(event)
                        }
                      >
                        {event.title}
                      </button>
                    ))}
                    {chips.length > 2 && (
                      <span className="pointer-events-none text-caption text-muted-foreground">
                        另有 {chips.length - 2} 项
                      </span>
                    )}
                  </div>
                );
              })}
            </section>
          ) : (
            <Agenda
              grid={workspaceCalendar ? grid : undefined}
              external={external}
              work={work}
              open={inspect}
              tone={tone}
              events={visible}
              selected={selected}
              pick={pick}
              days={days}
            />
          )}
        </div>
      </div>
      {selectedEvent && (
        <TorchlingModal title={focused?.title ?? "日程详情"} onClose={() => inspect("")}>
          {focused ? (
            <>
              <p className="text-body-sm text-tone-jade">{focused.calendarName}</p>
              <p>
                {dayLabel(new Date(focused.startsAt))} {timeRange(focused)}
              </p>
              {!focused.allDay &&
                !sameDay(new Date(focused.startsAt), new Date(focused.endsAt)) && (
                  <p>结束日期 {dayLabel(new Date(focused.endsAt))}</p>
                )}
              {local && (
                <>
                  <span>{local.timeZone}</span>
                  <EventEditor
                    key={local.id + local.event.revision}
                    scope={scope}
                    event={local.event}
                    close={() => inspect("")}
                  />
                </>
              )}
              {focused.description && (
                <p className="whitespace-pre-wrap text-muted-foreground">{focused.description}</p>
              )}
            </>
          ) : detail.isFetching ? (
            <p role="status">正在读取日程…</p>
          ) : detail.data?.kind === "denied" ? (
            <Notice tone="error">无权读取该日程。</Notice>
          ) : (
            <ReadUnavailable label="日程详情" retry={() => void detail.refetch()} />
          )}
        </TorchlingModal>
      )}
    </div>
  );
}
