import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { Search } from "lucide-react";
import type { ReactNode } from "react";

export const tasksModuleChip =
  "rounded-lg px-3 py-2 text-body-sm text-muted-foreground hover:bg-muted aria-pressed:bg-accent aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-sm:min-h-9";

export type TasksModuleStat = {
  id: string;
  label: string;
  value: number | string;
  pressed: boolean;
  onClick: () => void;
  extra?: ReactNode;
  tone?: string;
};

export type TasksModuleSpace = { id: string; name: string };

export type TasksModuleView = {
  id: string;
  label: string;
  icon?: ReactNode;
  pressed: boolean;
  onClick: () => void;
};

export function TasksModuleShell({
  title,
  scopeLabel,
  count,
  unit = "项",
  primary,
  stats,
  statsLabel,
  statsClassName = "grid-cols-2 md:grid-cols-4",
  spaces,
  selectedSpaceIds,
  lockedSpaceLabel,
  onSelectAllSpaces,
  onToggleSpace,
  searchLabel,
  searchPlaceholder,
  searchValue,
  onSearch,
  filters,
  filtered,
  onClear,
  views,
  children,
}: {
  title: string;
  scopeLabel: string;
  count?: number;
  unit?: string;
  primary?: ReactNode;
  stats: TasksModuleStat[];
  statsLabel: string;
  statsClassName?: string;
  spaces: TasksModuleSpace[];
  selectedSpaceIds: string[];
  lockedSpaceLabel?: string;
  onSelectAllSpaces: () => void;
  onToggleSpace: (id: string) => void;
  searchLabel: string;
  searchPlaceholder: string;
  searchValue: string;
  onSearch: (value: string) => void;
  filters?: ReactNode;
  filtered?: boolean;
  onClear?: () => void;
  views?: TasksModuleView[];
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1520px] flex-col gap-4 px-3 py-4 md:gap-6 md:px-9 md:py-8 [overflow-wrap:anywhere] max-sm:[&_button]:min-h-9">
      <header className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
        <div>
          <SectionHeading as="h2" variant="heading">
            {title}
          </SectionHeading>
          <p className="mt-1 flex flex-wrap items-baseline gap-2 text-body-sm text-muted-foreground">
            <span>{scopeLabel}</span>
            {count !== undefined && (
              <span>
                {count} {unit}
              </span>
            )}
          </p>
        </div>
        {primary ? <div className="flex flex-wrap items-center gap-2">{primary}</div> : null}
      </header>
      <section
        aria-label={statsLabel}
        className={"grid gap-2 rounded-xl bg-muted/50 p-2 " + statsClassName}
      >
        {stats.map((stat) => (
          <button
            type="button"
            key={stat.id}
            aria-pressed={stat.pressed}
            className="rounded-lg px-3 py-3 text-start hover:bg-card/50 aria-pressed:bg-card aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-ring md:px-5"
            onClick={stat.onClick}
          >
            <span className="flex flex-wrap items-center justify-between gap-1 text-label text-muted-foreground">
              {stat.label}
              {stat.extra}
            </span>
            <strong
              className={"mt-1 block text-heading2 font-semibold tabular-nums " + (stat.tone ?? "")}
            >
              {stat.value}
            </strong>
          </button>
        ))}
      </section>
      <div className="space-y-3">
        <fieldset
          className="flex items-center gap-1 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible"
          aria-label="空间筛选"
        >
          <button
            className={tasksModuleChip}
            type="button"
            aria-pressed={!selectedSpaceIds.length}
            onClick={onSelectAllSpaces}
          >
            {lockedSpaceLabel ?? "全部可见空间"}
          </button>
          {spaces.map((space) => (
            <button
              className={tasksModuleChip}
              key={space.id}
              type="button"
              aria-pressed={selectedSpaceIds.includes(space.id)}
              onClick={() => onToggleSpace(space.id)}
            >
              {space.name}
            </button>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex w-full items-center gap-1 sm:w-80"
            onSubmit={(event) => {
              event.preventDefault();
              onSearch(String(new FormData(event.currentTarget).get("q") ?? "").trim());
            }}
          >
            <Input
              key={searchValue}
              aria-label={searchLabel}
              name="q"
              defaultValue={searchValue}
              placeholder={searchPlaceholder}
              maxLength={160}
            />
            <Button type="submit" variant="ghost" aria-label="搜索">
              <Search />
            </Button>
          </form>
          {filters}
          {filtered && onClear ? (
            <Button variant="ghost" onClick={onClear}>
              清除筛选
            </Button>
          ) : null}
          {views?.length ? (
            <div className="flex flex-wrap items-center gap-1 sm:ms-auto">
              {views.map((view) => (
                <button
                  key={view.id}
                  type="button"
                  className={`${tasksModuleChip} inline-flex items-center gap-2`}
                  aria-pressed={view.pressed}
                  onClick={view.onClick}
                >
                  {view.icon}
                  {view.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {children}
    </main>
  );
}
