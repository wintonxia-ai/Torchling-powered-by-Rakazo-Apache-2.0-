import { Trans, useLingui } from "@lingui/react/macro";
import type { Artifact, Bot } from "@rakazo/contracts";
import type { ArtifactDateFilter } from "@rakazo/core";
import {
  firstDayOfWeek,
  localCalendarDay,
  matchesArtifactDateFilter,
  matchesArtifactQuery,
} from "@rakazo/core";
import { writeSaved } from "@rakazo/core/query";
import { buttonVariants, OptionSelect, ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, LayoutGrid, List } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { IconTooltip } from "../../components/IconTooltip";
import { Notice } from "../../components/Notice";
import { WindowChrome } from "../../components/WindowChrome";
import { takeInitialBootstrap } from "../../lib/bootstrap";
import { desktopBridge } from "../../lib/platform/desktop";
import { createStoredPreference } from "../../lib/preferences/stored-preference";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { useRedrawAtMidnight } from "../shell/chat/use-redraw-at-midnight";
import { PreviewPane } from "./ArtifactPreviewPane";
import { ArtifactsToolbar } from "./ArtifactsToolbar";
import type { ArtifactSummary } from "./artifacts-parts";
import {
  BotFilter,
  BrowsingPane,
  EmptyArtifacts,
  IndexPane,
  SearchToggle,
  useArtifactSearch,
} from "./artifacts-parts";

type ViewMode = "grid" | "list";
const viewModePreference = createStoredPreference<ViewMode>({
  key: "rakazo:artifacts-view-mode",
  parse: (raw) => (raw === "list" ? "list" : "grid"),
  serialize: (mode) => mode,
});
const embeddedPreference = createStoredPreference<ViewMode>({
  key: "torchling:files-view-mode",
  parse: (raw) => (raw === "grid" ? "grid" : "list"),
  serialize: (mode) => mode,
});
const LIST_PAGE_SIZE = 60;

const NO_BOTS: Bot[] = [];

type ArtifactListProps = {
  surface?: "embedded" | "dialog";
  include?: (file: Artifact) => boolean;
  order?: ReadonlyMap<string, number>;
  onViewed?: (id: string) => void;
  onUnavailable?: (id: string) => void;
};

export function ArtifactsPage({
  surface,
  include,
  order,
  onViewed,
  onUnavailable,
}: ArtifactListProps = {}) {
  const { artifactId } = useParams<{ artifactId?: string }>();
  const navigate = useNavigate();
  const search = useArtifactSearch();
  const today = useRedrawAtMidnight();
  const { t } = useLingui();
  const [activeBotId, setActiveBotId] = useState<string | null>(null);
  const preference = surface === "embedded" ? embeddedPreference : viewModePreference;
  const viewMode = preference.use();
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<ArtifactDateFilter>("all");
  const [madeByBots, setMadeByBots] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ArtifactSummary | null>(null);

  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  // The space's bootstrap is where the shell keeps what it last loaded, bots included.
  const bots =
    useQuery({
      queryKey: queries.bootstrap.queryKey({ input: {} }),
      queryFn: () => takeInitialBootstrap(),
      select: (bootstrap) => bootstrap.bots,
    }).data ?? NO_BOTS;
  const listingOptions = queries.artifacts.listSpace.infiniteOptions({
    input: (cursor: string | undefined) => ({
      botId: activeBotId ?? undefined,
      madeByBots,
      ...(cursor ? { cursor } : {}),
      limit: LIST_PAGE_SIZE,
    }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const listing = useInfiniteQuery({
    ...listingOptions,
    // Paint the last seen list immediately when returning to the page, then
    // refresh in the background; cache collection follows the query client.
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
  });
  useEventListener(window, "focus", () => void listing.refetch());
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) void listing.refetch();
  });
  const denied = listing.isError && !(listing.error instanceof TypeError);
  const items = useMemo(
    () => (denied ? null : (listing.data?.pages.flatMap((page) => page.items) ?? null)),
    [listing.data, denied],
  );
  const nextCursor = listing.data?.pages.at(-1)?.nextCursor ?? null;
  const loadingMore = listing.isFetchingNextPage;
  const loadError =
    listing.error && !items ? errorText(listing.error, t`Could not load artifacts.`) : null;
  // A failed refresh over the cached list is still said; a failed next page keeps Load more.
  const refreshError =
    listing.data && listing.isRefetchError
      ? errorText(listing.error, t`Could not load artifacts.`)
      : null;

  function loadMore() {
    // A failed page keeps what is shown so Load more can be retried.
    if (nextCursor && !listing.isFetchingNextPage) void listing.fetchNextPage();
  }

  useEffect(() => {
    setMaximized(false);
  }, [artifactId]);

  const botsById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots]);

  const { i18n } = useLingui();
  const locale = i18n.locale;
  const filteredItems = useMemo(() => {
    if (!items) return null;
    const current = localCalendarDay(new Date());
    const weekStartsOn = dateFilter === "week" ? firstDayOfWeek(locale) : 0;
    const matching = items.filter(
      (item) =>
        (!include || include(item)) &&
        matchesArtifactDateFilter(
          localCalendarDay(new Date(item.createdAt)),
          current,
          dateFilter,
          weekStartsOn,
        ) &&
        matchesArtifactQuery(item, searchQuery),
    );
    if (order)
      matching.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
    return matching;
    // `today` is listed so the midnight tick invalidates cached date filters.
  }, [items, searchQuery, dateFilter, today, locale, include, order]);

  const clientFilterActive =
    Boolean(include) || searchQuery.trim().length > 0 || dateFilter !== "all";
  const autoFetchedCursorRef = useRef<string | null>(null);

  useEffect(() => {
    autoFetchedCursorRef.current = null;
  }, [searchQuery, dateFilter, activeBotId, madeByBots]);

  // Search and date filters only see loaded pages, so keep paging until something matches.
  useEffect(() => {
    if (!clientFilterActive || !nextCursor || loadingMore || items === null) return;
    if (filteredItems && filteredItems.length > 0) return;
    if (autoFetchedCursorRef.current === nextCursor) return;
    autoFetchedCursorRef.current = nextCursor;
    void loadMore();
  }, [clientFilterActive, nextCursor, loadingMore, items, filteredItems]);

  const remove = useSave({
    save: async (artifact: ArtifactSummary, rpc) => {
      await rpc.artifacts.remove({ artifactId: artifact.id });
      // Gone from this list at once, even when reading it again fails.
      await writeSaved(queryClient, listingOptions.queryKey, (current) => ({
        pages: (current?.pages ?? []).map((page) => ({
          ...page,
          items: page.items.filter((item) => item.id !== artifact.id),
        })),
        pageParams: current?.pageParams ?? [],
      }));
    },
    // Listings for other bots may hold it too.
    stale: [queries.artifacts.listSpace.key()],
    onSaved: (_removed, artifact) => {
      onUnavailable?.(artifact.id);
      if (artifactId === artifact.id) navigate({ pathname: "/app/artifacts", search });
      setPendingDelete(null);
    },
  });

  const serverFilterActive = activeBotId !== null || madeByBots;
  const filtersActive = serverFilterActive || clientFilterActive;
  // Nothing to narrow down yet, so the page stays a clean empty state.
  const showFilters = serverFilterActive || (items !== null && (items.length > 0 || !!nextCursor));

  function clearFilters() {
    setSearchQuery("");
    setDateFilter("all");
    setActiveBotId(null);
    setMadeByBots(false);
  }

  const emptyState = (
    <EmptyArtifacts
      filtered={filtersActive}
      onClearFilters={clearFilters}
      nextCursor={nextCursor}
      loadingMore={loadingMore}
      onLoadMore={loadMore}
    />
  );

  return (
    <div className="flex h-full min-w-0 flex-col bg-background text-foreground/90">
      <header className="app-drag flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
        {desktopBridge() ? <WindowChrome /> : null}
        <div className="flex min-w-fit flex-1 items-center gap-1">
          {surface !== "embedded" && (
            <IconTooltip label={t`Back`}>
              <Link
                to="/app"
                aria-label={t`Back`}
                className={buttonVariants({
                  variant: "ghost",
                  size: "icon",
                  className: "app-no-drag text-muted-foreground",
                })}
              >
                <ChevronLeft />
              </Link>
            </IconTooltip>
          )}
          <h1 className="font-medium text-foreground">
            <Trans>Artifacts</Trans>
          </h1>
        </div>
        <ArtifactsToolbar bots={bots} />
        {showFilters ? (
          <div className="app-no-drag flex flex-wrap items-center gap-2">
            <SearchToggle query={searchQuery} onQueryChange={setSearchQuery} />
            {bots.length > 1 ? (
              <BotFilter bots={bots} value={activeBotId} onValueChange={setActiveBotId} />
            ) : null}
            <OptionSelect
              aria-label={t`Filter by date`}
              className="w-fit"
              value={dateFilter}
              onValueChange={setDateFilter}
              options={[
                { value: "all", label: t`All time` },
                { value: "today", label: t`Today` },
                { value: "week", label: t`This week` },
                { value: "month", label: t`This month` },
              ]}
            />
            <OptionSelect
              aria-label={t`Filter by who made it`}
              className="w-fit"
              value={madeByBots ? "bots" : "all"}
              onValueChange={(value) => setMadeByBots(value === "bots")}
              options={[
                { value: "all", label: t`All files` },
                { value: "bots", label: t`Made by bots` },
              ]}
            />
            {!artifactId ? (
              <ToggleGroup
                value={[viewMode]}
                onValueChange={([next]) => {
                  if (next) preference.set(next as ViewMode);
                }}
                spacing={1}
                className="h-8 rounded-lg border border-input p-0.5"
              >
                <IconTooltip label={t`Card view`}>
                  <ToggleGroupItem
                    value="grid"
                    aria-label={t`Card view`}
                    className="aspect-square h-full w-auto min-w-0 rounded-md px-0 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                  >
                    <LayoutGrid className="size-3.5" />
                  </ToggleGroupItem>
                </IconTooltip>
                <IconTooltip label={t`List view`}>
                  <ToggleGroupItem
                    value="list"
                    aria-label={t`List view`}
                    className="aspect-square h-full w-auto min-w-0 rounded-md px-0 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                  >
                    <List className="size-3.5" />
                  </ToggleGroupItem>
                </IconTooltip>
              </ToggleGroup>
            ) : null}
          </div>
        ) : null}
      </header>

      {refreshError ? <Notice tone="error">{refreshError}</Notice> : null}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {artifactId ? (
          <>
            {!maximized ? (
              <IndexPane
                items={filteredItems}
                loadError={loadError}
                botsById={botsById}
                selectedId={artifactId}
                onRequestDelete={setPendingDelete}
                nextCursor={nextCursor}
                loadingMore={loadingMore}
                onLoadMore={loadMore}
                empty={emptyState}
              />
            ) : null}
            {!denied && (
              <PreviewPane
                key={artifactId}
                artifactId={artifactId}
                onViewed={onViewed}
                onDenied={onUnavailable}
                maximized={maximized}
                onToggleMaximize={() => setMaximized((value) => !value)}
              />
            )}
          </>
        ) : (
          <BrowsingPane
            items={filteredItems}
            loadError={loadError}
            viewMode={surface === "embedded" && viewMode === "list" ? "table" : viewMode}
            botsById={botsById}
            onRequestDelete={setPendingDelete}
            nextCursor={nextCursor}
            loadingMore={loadingMore}
            onLoadMore={loadMore}
            empty={emptyState}
          />
        )}
      </div>

      {pendingDelete && !denied ? (
        <ConfirmDialog
          onCancel={() => {
            setPendingDelete(null);
            remove.reset();
          }}
          title={<Trans>Delete "{pendingDelete.name}"?</Trans>}
          description={
            pendingDelete.versionCount > 1 ? (
              <>
                <Trans>
                  This deletes all {pendingDelete.versionCount} versions of this artifact. This
                  can't be undone.
                </Trans>
                <span className="block">永久删除且不可恢复。</span>
              </>
            ) : (
              <>
                <Trans>This can't be undone.</Trans>
                <span className="block">永久删除且不可恢复。</span>
              </>
            )
          }
          error={remove.error ? errorText(remove.error, t`Could not delete this artifact.`) : null}
          busy={remove.pending}
          onConfirm={() => remove.run(pendingDelete)}
          confirmLabel={remove.pending ? <Trans>Deleting…</Trans> : <Trans>Delete</Trans>}
        />
      ) : null}
    </div>
  );
}

export type { ArtifactSummary };
