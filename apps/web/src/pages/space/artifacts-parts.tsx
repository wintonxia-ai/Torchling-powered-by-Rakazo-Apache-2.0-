import { Trans, useLingui } from "@lingui/react/macro";
import type { Artifact, Bot } from "@rakazo/contracts";
import { artifactTypeLabel } from "@rakazo/core";

import {
  BotAvatar,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ListSearchInput,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { FileCode2, FileText, ImageIcon, Search, SearchX, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { IconTooltip } from "../../components/IconTooltip";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useBoundSpaceId } from "../../lib/query/space-rpc";

export type ArtifactSummary = Artifact & { versionCount: number };

export function useArtifactSearch() {
  const [params] = useSearchParams();
  const spaceId = useBoundSpaceId();
  const next = new URLSearchParams(params);
  if (spaceId) next.set("spaceId", spaceId);
  return next.toString();
}

export function BrowsingPane({
  items,
  loadError,
  viewMode,
  botsById,
  onRequestDelete,
  nextCursor,
  loadingMore,
  onLoadMore,
  empty,
}: {
  items: ArtifactSummary[] | null;
  loadError: string | null;
  viewMode: "grid" | "list" | "table";
  botsById: Map<string, Bot>;
  onRequestDelete: (artifact: ArtifactSummary) => void;
  nextCursor: string | null;
  loadingMore: boolean;
  onLoadMore: () => void;
  empty: ReactNode;
}) {
  const { t } = useLingui();
  if (items === null) {
    return (
      <div className="grid flex-1 place-items-center text-body text-muted-foreground/80">
        {loadError ?? <Spinner aria-label={t`Loading…`} />}
      </div>
    );
  }
  if (viewMode === "table") {
    return (
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3">
        <FileTable items={items} bots={botsById} onDelete={onRequestDelete} />
        {items.length === 0 ? (
          empty
        ) : nextCursor ? (
          <LoadMoreButton loading={loadingMore} onClick={onLoadMore} />
        ) : null}
      </div>
    );
  }
  if (items.length === 0) return empty;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      {viewMode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
          {items.map((item) => (
            <ArtifactCard
              key={item.id}
              artifact={item}
              bot={item.botId ? botsById.get(item.botId) : undefined}
              onRequestDelete={onRequestDelete}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border">
          {items.map((item) => (
            <ArtifactRow
              key={item.id}
              artifact={item}
              bot={item.botId ? botsById.get(item.botId) : undefined}
              onRequestDelete={onRequestDelete}
            />
          ))}
        </div>
      )}
      {nextCursor ? <LoadMoreButton loading={loadingMore} onClick={onLoadMore} /> : null}
    </div>
  );
}

export function IndexPane({
  items,
  loadError,
  botsById,
  selectedId,
  onRequestDelete,
  nextCursor,
  loadingMore,
  onLoadMore,
  empty,
}: {
  items: ArtifactSummary[] | null;
  loadError: string | null;
  botsById: Map<string, Bot>;
  selectedId: string;
  onRequestDelete: (artifact: ArtifactSummary) => void;
  nextCursor: string | null;
  loadingMore: boolean;
  onLoadMore: () => void;
  empty: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <aside className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-e border-border">
      {items === null ? (
        <div className="grid flex-1 place-items-center p-6 text-center text-body text-muted-foreground/80">
          {loadError ?? <Spinner aria-label={t`Loading…`} />}
        </div>
      ) : items.length === 0 ? (
        empty
      ) : (
        <div className="flex flex-col divide-y divide-border">
          {items.map((item) => (
            <ArtifactRow
              key={item.id}
              artifact={item}
              bot={item.botId ? botsById.get(item.botId) : undefined}
              active={item.id === selectedId}
              onRequestDelete={onRequestDelete}
            />
          ))}
          {nextCursor ? (
            <div className="p-3">
              <LoadMoreButton loading={loadingMore} onClick={onLoadMore} />
            </div>
          ) : null}
        </div>
      )}
    </aside>
  );
}

function FileTable({
  items,
  bots,
  onDelete,
}: {
  items: ArtifactSummary[];
  bots: Map<string, Bot>;
  onDelete: (item: ArtifactSummary) => void;
}) {
  const { t } = useLingui();
  const search = useArtifactSearch();
  return (
    <Table aria-label={t`空间文件`}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t`文件名`}</TableHead>
          <TableHead scope="col">{t`来源 Bot`}</TableHead>
          <TableHead scope="col">{t`大小`}</TableHead>
          <TableHead scope="col">{t`版本`}</TableHead>
          <TableHead scope="col">{t`创建时间`}</TableHead>
          <TableHead scope="col">
            <span className="sr-only">{t`操作`}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="max-w-md whitespace-normal">
              <Link
                className="flex items-center gap-2 break-all font-medium hover:underline"
                to={{ pathname: `/app/artifacts/${encodeURIComponent(item.id)}`, search }}
              >
                <ArtifactMimeIcon mimeType={item.mimeType} small />
                {item.name}
              </Link>
              {item.description && (
                <p className="line-clamp-2 text-body-sm text-muted-foreground">
                  {item.description}
                </p>
              )}
            </TableCell>
            <TableCell>{(item.botId && bots.get(item.botId)?.name) || "–"}</TableCell>
            <TableCell>{item.size.toLocaleString()} B</TableCell>
            <TableCell>v{item.version}</TableCell>
            <TableCell>
              <time dateTime={item.createdAt}>{formatRelativeTime(item.createdAt)}</time>
            </TableCell>
            <TableCell>
              <IconTooltip label={t`Delete ${item.name}`}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t`Delete ${item.name}`}
                  onClick={() => onDelete(item)}
                >
                  <Trash2 />
                </Button>
              </IconTooltip>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function LoadMoreButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  const { t } = useLingui();
  return (
    <div className="mt-4 flex justify-center">
      <Button
        variant="outline"
        size="sm"
        disabled={loading}
        onClick={onClick}
        aria-label={t`Load more`}
      >
        {loading ? <Spinner aria-label={t`Loading…`} /> : null}
        <Trans>Load more</Trans>
      </Button>
    </div>
  );
}

export function EmptyArtifacts({
  filtered,
  onClearFilters,
  nextCursor,
  loadingMore,
  onLoadMore,
}: {
  filtered: boolean;
  onClearFilters: () => void;
  nextCursor: string | null;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const { t } = useLingui();
  if (nextCursor) {
    return (
      <Empty>
        {loadingMore ? (
          <Spinner aria-label={t`Loading…`} />
        ) : (
          <EmptyDescription>
            <Trans>No matching artifacts on this page.</Trans>
          </EmptyDescription>
        )}
        <LoadMoreButton loading={loadingMore} onClick={onLoadMore} />
      </Empty>
    );
  }
  if (filtered) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle>
            <Trans>No matching artifacts</Trans>
          </EmptyTitle>
        </EmptyHeader>
        <Button variant="outline" onClick={onClearFilters}>
          <Trans>Clear filters</Trans>
        </Button>
      </Empty>
    );
  }
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia>
          <ArtifactStackArt />
        </EmptyMedia>
        <EmptyTitle>
          <Trans>No artifacts yet</Trans>
        </EmptyTitle>
        <EmptyDescription>
          <Trans>Files your bots create, like reports, docs and images, collect here.</Trans>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function ArtifactStackArt() {
  const sheet =
    "absolute bottom-0 flex h-20 w-16 flex-col rounded-xl border border-border bg-card shadow-sm";
  return (
    <div aria-hidden="true" className="relative h-24 w-44">
      <div
        className={`${sheet} start-3 origin-bottom -rotate-10 items-start justify-center ps-3 text-muted-foreground`}
      >
        <ImageIcon className="size-5" strokeWidth={1.6} />
      </div>
      <div
        className={`${sheet} end-3 origin-bottom rotate-10 items-end justify-center pe-3 text-muted-foreground`}
      >
        <FileCode2 className="size-5" strokeWidth={1.6} />
      </div>
      <div className={`${sheet} inset-x-0 mx-auto h-22 w-17 gap-1.5 p-2.5 shadow-md`}>
        <FileText className="mb-1 size-4 text-foreground/80" strokeWidth={1.8} />
        <span className="h-1 w-full rounded-full bg-muted-foreground/25" />
        <span className="h-1 w-4/5 rounded-full bg-muted-foreground/25" />
        <span className="h-1 w-full rounded-full bg-muted-foreground/25" />
        <span className="h-1 w-3/5 rounded-full bg-muted-foreground/25" />
      </div>
    </div>
  );
}

export function SearchToggle({
  query,
  onQueryChange,
}: {
  query: string;
  onQueryChange: (query: string) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(query.length > 0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!query && document.activeElement !== inputRef.current) setOpen(false);
  }, [query]);

  if (!open && !query) {
    return (
      <IconTooltip label={t`Search`}>
        <Button
          variant="outline"
          size="icon"
          aria-label={t`Search`}
          className="text-muted-foreground"
          onClick={() => setOpen(true)}
        >
          <Search />
        </Button>
      </IconTooltip>
    );
  }
  return (
    <search
      className="w-56 max-w-full animate-in fade-in-0 slide-in-from-right-2 duration-150"
      onBlur={() => {
        if (!query.trim()) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        onQueryChange("");
        setOpen(false);
      }}
    >
      <ListSearchInput
        query={query}
        setQuery={onQueryChange}
        label={t`Search artifacts`}
        placeholder={t`Search artifacts…`}
        inputRef={inputRef}
      />
    </search>
  );
}

const ALL_BOTS = "all";

export function BotFilter({
  bots,
  value,
  onValueChange,
}: {
  bots: Bot[];
  value: string | null;
  onValueChange: (botId: string | null) => void;
}) {
  const { t } = useLingui();
  const botsById = new Map(bots.map((bot) => [bot.id, bot]));
  return (
    <Select
      value={value ?? ALL_BOTS}
      onValueChange={(next) => onValueChange(next === ALL_BOTS || !next ? null : next)}
    >
      <SelectTrigger aria-label={t`Filter by bot`} className="max-w-44">
        <SelectValue>
          {(selected: string) => {
            const bot = botsById.get(selected);
            return bot ? <BotOption bot={bot} /> : t`All bots`;
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value={ALL_BOTS}>{t`All bots`}</SelectItem>
          {bots.map((bot) => (
            <SelectItem key={bot.id} value={bot.id}>
              <BotOption bot={bot} />
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function BotOption({ bot }: { bot: Bot }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <BotAvatar
        avatarSet={bot.avatarSet}
        color={bot.color}
        identity={bot.id}
        size={16}
        status={bot.status}
      />
      <span className="truncate">{bot.name}</span>
    </span>
  );
}

function ArtifactCard({
  artifact,
  bot,
  onRequestDelete,
}: {
  artifact: ArtifactSummary;
  bot: Bot | undefined;
  onRequestDelete: (artifact: ArtifactSummary) => void;
}) {
  const { t } = useLingui();
  const search = useArtifactSearch();
  return (
    <div className="group relative">
      <Link
        to={{ pathname: `/app/artifacts/${artifact.id}`, search }}
        className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 text-foreground hover:bg-accent/40"
      >
        <div className="flex items-start justify-between">
          <span className="grid h-9 w-9 place-items-center rounded-md bg-accent text-accent-foreground">
            <ArtifactMimeIcon mimeType={artifact.mimeType} />
          </span>
          <div className="flex items-center gap-1.5">
            {artifact.versionCount > 1 ? (
              <span className="rounded-md bg-muted px-2 py-1 text-caption font-semibold text-muted-foreground">
                {`v${artifact.version}`}
              </span>
            ) : null}
            <span className="rounded-md bg-muted px-2 py-1 text-caption font-semibold text-muted-foreground">
              {artifactTypeLabel(artifact.mimeType)}
            </span>
          </div>
        </div>
        <div className="min-w-0">
          <div className="truncate text-body-lg font-semibold">{artifact.name}</div>
          {artifact.description ? (
            <div className="mt-1 line-clamp-2 text-body-sm leading-relaxed text-muted-foreground">
              {artifact.description}
            </div>
          ) : null}
        </div>
        <div className="mt-auto flex items-center gap-2 text-label text-muted-foreground">
          {bot ? (
            <>
              <BotAvatar
                avatarSet={bot.avatarSet}
                color={bot.color}
                identity={bot.id}
                size={20}
                status={bot.status}
              />
              <span className="min-w-0 flex-1 truncate">{bot.name}</span>
            </>
          ) : (
            <span className="flex-1" />
          )}
          <span className="shrink-0">{formatRelativeTime(artifact.createdAt)}</span>
        </div>
      </Link>
      <IconTooltip label={t`Delete ${artifact.name}`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Delete ${artifact.name}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRequestDelete(artifact);
          }}
          className="absolute bottom-3 end-3 bg-card text-muted-foreground opacity-0 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <Trash2 strokeWidth={1.9} />
        </Button>
      </IconTooltip>
    </div>
  );
}

function ArtifactRow({
  artifact,
  bot,
  active,
  onRequestDelete,
}: {
  artifact: ArtifactSummary;
  bot: Bot | undefined;
  active?: boolean;
  onRequestDelete: (artifact: ArtifactSummary) => void;
}) {
  const { t } = useLingui();
  const search = useArtifactSearch();
  return (
    <div className={`group relative ${active ? "bg-accent/60" : "hover:bg-accent/40"}`}>
      <Link
        to={{ pathname: `/app/artifacts/${artifact.id}`, search }}
        className="flex flex-col gap-1 px-4 py-3 pe-10"
      >
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px] bg-accent text-accent-foreground">
            <ArtifactMimeIcon mimeType={artifact.mimeType} small />
          </span>
          <span className="min-w-0 flex-1 truncate text-body font-medium">{artifact.name}</span>
          {artifact.versionCount > 1 ? (
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-caption font-semibold text-muted-foreground">
              {`v${artifact.version}`}
            </span>
          ) : null}
        </div>
        {artifact.description ? (
          <div className="ps-8 text-body-sm leading-snug text-muted-foreground">
            {artifact.description}
          </div>
        ) : null}
        <div className="flex items-center gap-1.5 ps-8 text-label text-muted-foreground">
          {bot ? (
            <>
              <BotAvatar
                avatarSet={bot.avatarSet}
                color={bot.color}
                identity={bot.id}
                size={14}
                status={bot.status}
              />
              <span className="me-1 max-w-[140px] truncate">{bot.name}</span>
            </>
          ) : null}
          <span>{formatRelativeTime(artifact.createdAt)}</span>
        </div>
      </Link>
      <IconTooltip label={t`Delete ${artifact.name}`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Delete ${artifact.name}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRequestDelete(artifact);
          }}
          className="absolute inset-y-0 end-2 my-auto text-muted-foreground opacity-0 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <Trash2 strokeWidth={1.9} />
        </Button>
      </IconTooltip>
    </div>
  );
}

function ArtifactMimeIcon({ mimeType, small }: { mimeType: string; small?: boolean }) {
  const size = small ? 12 : 16;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {mimeType === "text/html" ? (
        <>
          <polyline points="8 6 2 12 8 18" />
          <polyline points="16 6 22 12 16 18" />
        </>
      ) : (
        <>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </>
      )}
    </svg>
  );
}
