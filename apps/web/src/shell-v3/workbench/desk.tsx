import { Button, Input } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Menu, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ErrorBoundary, SectionLoadFailed } from "../../components/ErrorBoundary";
import { WorkbenchLoading } from "../../components/PageLoading";
import { createSpaceRpc } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { AiOrgInternalWorkflowPanel } from "../../pages/torchling/workflows/AiOrgInternalWorkflowPanel";
import { useLiveRefresh } from "../../stage-a/live/transport";
import { navigationAccess, pageMemory, usePageScroll, verifyAccess } from "../navigation-cache";
import { useServiceStatus } from "../service-status";
import { deniedAssignments } from "../space-selection";
import { useWorkspace } from "../workspace-context";
import { AvatarGrid } from "./avatar-grid";
import { Divider, drawerDirectoryStyle, PaneLayout } from "./columns";
import { usePrivateBotCreation } from "./private-bot";
import { SpaceTasks } from "./space-tasks";
import { Supervision } from "./supervision";
import type { Card, Roster } from "./target";
import { DeskContext, readWorkbench, selectCard, withoutRevoked } from "./target";

function Directory({
  roster,
  selected,
  open,
  close,
  error,
  retry,
  createBot,
}: {
  roster?: Roster;
  selected?: Card;
  open: boolean;
  close: () => void;
  error: boolean;
  retry: () => void;
  createBot?: () => void;
}) {
  const { data, activeSpaceId } = useWorkspace();
  const memory = pageMemory(data.uid, activeSpaceId, "workbench");
  const [filter, setFilter] = useState(() => memory.read()?.filter ?? "");
  const scroll = usePageScroll(data.uid, activeSpaceId, "workbench", !!roster);
  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="收起会话目录"
          className="absolute inset-0 z-40 bg-foreground/20 md:hidden"
          onClick={close}
        />
      )}
      <aside
        aria-label="工作台会话"
        data-testid="workbench-directory"
        className={`${drawerDirectoryStyle} min-h-0 max-w-full border-t-2 border-t-tone-gold/50 bg-sidebar bg-linear-to-b from-tone-gold/10 via-transparent to-tone-jade/5 max-md:shadow-lg md:relative md:flex md:[&+hr]:z-30 ${open ? "absolute inset-y-0 start-0 z-50 flex" : "hidden"}`}
      >
        <div className="flex shrink-0 items-center gap-2 px-2.5 pt-2.5 pb-1.5">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label="搜索工作台"
              placeholder="搜索 Bot 或空间"
              className="ps-8"
              value={filter}
              onChange={(e) => {
                memory.save({ filter: e.target.value });
                setFilter(e.target.value);
              }}
            />
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="收起目录"
            className="md:hidden"
            onClick={close}
          >
            <X />
          </Button>
        </div>
        <Link
          to="/w/space/company"
          onClick={close}
          className="mx-2 mb-1 flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-body-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Building2 className="size-4 shrink-0" />
          企业公共空间
        </Link>
        <div
          ref={scroll}
          data-workbench-scroll=""
          data-testid="workbench-scroll"
          className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
        >
          {error && (
            <p role="alert" className="px-4 text-body-sm">
              目录暂时不可用{" "}
              <Button size="xs" onClick={retry}>
                重试
              </Button>
            </p>
          )}
          {roster ? (
            <AvatarGrid
              createBot={createBot}
              roster={roster}
              selected={selected}
              filter={filter}
              close={close}
            />
          ) : (
            !error && <p className="px-4 py-1.5 text-label text-muted-foreground">正在读取目录…</p>
          )}
        </div>
        {selected && roster && (
          <SpaceTasks
            key={JSON.stringify([
              roster.uid,
              selected.spaceId,
              selected.botId,
              selected.assignmentId,
            ])}
            uid={roster.uid}
            card={selected}
          />
        )}
      </aside>
      <Divider side="left" />
    </>
  );
}

export function Workbench({ renderChat }: { renderChat: () => ReactNode }) {
  const { data, activeSpaceId, rememberedBot, rememberedAssignment, assignmentUnavailable } =
    useWorkspace();
  const { uid, spaces } = data;
  const { assignmentId: explicitAssignment, botId, groupId } = useParams();
  const assignmentId = explicitAssignment ?? rememberedAssignment;
  const [params] = useSearchParams();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search, location.key]);
  useEventListener(window, "popstate", () => setOpen(false));
  const [drafts] = useState(() => new Map<string, string>());
  const client = useQueryClient();
  const rosterKey = ["torchling", "workbench", uid];
  const denied = deniedAssignments(uid);
  const deniedKey = denied.queryKey;
  // A new mandate always has a new ID. Mask the denied ID even when a stale
  // directory response arrives after the detail endpoint reported access loss.
  const { data: revoked } = useQuery(denied);
  const epoch = navigationAccess().sessionEpoch;
  const revoke = (id: string) => {
    if (epoch !== navigationAccess().sessionEpoch) return;
    drafts.delete(id);
    const previous = client.getQueryData<string[]>(deniedKey) ?? [];
    if (previous.includes(id)) return;
    const removed = [...previous, id];
    client.setQueryData(deniedKey, removed);
    void client.cancelQueries({ queryKey: rosterKey, exact: true }, { revert: false });
    client.setQueryData<Roster>(rosterKey, (old) => old && withoutRevoked(old, removed));
    client.removeQueries({ queryKey: ["torchling", "supervision", uid, id] });
    void client.invalidateQueries({ queryKey: rosterKey, exact: true });
  };
  useLiveRefresh(
    () => {
      if (query.isEnabled) void query.refetch({ cancelRefetch: false });
      if (overview.isEnabled) void overview.refetch({ cancelRefetch: false });
    },
    () => {
      drafts.clear();
      setOpen(false);
    },
  );
  const query = useQuery({
    queryKey: rosterKey,
    // The roster contains private previews and live mandates, not just Bot labels.
    ...verifyAccess,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const fresh = await readWorkbench<Roster>(uid, "", signal);
      return withoutRevoked(fresh, client.getQueryData<string[]>(deniedKey) ?? []);
    },
  });
  const { states, overview } = useServiceStatus(
    data,
    query.data?.supervision.map((card) => card.botId) ?? [],
  );
  const roster = useMemo(() => {
    if (!query.isFetchedAfterMount || query.isError || !query.data) return undefined;
    const fresh = withoutRevoked(query.data, revoked);
    const names = new Map(spaces?.map((s) => [s.id, s.name]));
    const rename = (card: Card) => ({
      ...card,
      workspace: names.get(card.spaceId) ?? card.workspace,
    });
    return {
      ...fresh,
      supervision: fresh.supervision.filter((card) => states.get(card.botId) === "active"),
      personal: fresh.personal.map(rename),
      organizations: fresh.organizations.map((t) => ({ ...t, bots: t.bots.map(rename) })),
    };
  }, [query.isFetchedAfterMount, query.isError, query.data, revoked, spaces, states]);
  const creation = usePrivateBotCreation(roster?.personal[0]?.avatarSet, () => setOpen(false));
  const card =
    roster && !assignmentUnavailable
      ? selectCard(
          roster,
          activeSpaceId,
          botId ?? params.get("privateBot") ?? rememberedBot,
          assignmentId,
        )
      : undefined;
  const spaceId = card?.spaceId ?? activeSpaceId;
  const rpc = useMemo(() => createSpaceRpc(spaceId), [spaceId]);
  const target = card?.assignmentId ?? card?.botId ?? groupId;
  useEffect(() => {
    if (!roster) return;
    const available = new Set(
      [...roster.supervision, ...roster.organizations.flatMap((t) => t.bots)].map(
        (c) => c.assignmentId,
      ),
    );
    for (const k of drafts.keys()) if (!available.has(k)) drafts.delete(k);
  }, [drafts, roster]);
  const openMenu = useCallback(() => setOpen(true), []);
  const openCreatedBot = creation.home === spaceId ? creation.created : undefined;
  const deskContextValue = useMemo(
    () =>
      spaceId
        ? {
            uid,
            card,
            spaceId,
            rpc,
            open: openMenu,
            openCreatedBot,
          }
        : null,
    [uid, card, spaceId, rpc, openMenu, openCreatedBot],
  );
  const loading = <WorkbenchLoading />;
  return (
    <div
      data-testid="workbench-shell"
      className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {creation.dialog}
      <PaneLayout>
        <Directory
          key={activeSpaceId}
          createBot={creation.open}
          roster={roster}
          selected={card}
          open={open}
          close={() => setOpen(false)}
          error={query.isError || overview.isError}
          retry={() => {
            if (overview.isError) void overview.refetch();
            void query.refetch();
          }}
        />
        <div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          data-testid="shell-root"
          data-target={target}
        >
          {card?.teamId && (
            <AiOrgInternalWorkflowPanel teamId={card.teamId} spaceId={card.spaceId} compact />
          )}
          <ErrorBoundary
            key={JSON.stringify([uid, spaceId, target])}
            fallback={<SectionLoadFailed />}
          >
            <Suspense fallback={loading}>
              {spaceId &&
              roster &&
              (card || groupId) &&
              (!assignmentId || !revoked.includes(assignmentId)) ? (
                card?.assignmentId ? (
                  <Supervision
                    uid={uid}
                    assignment={card.assignmentId}
                    card={card}
                    drafts={drafts}
                    openMenu={openMenu}
                    refresh={() => void query.refetch()}
                    revoke={revoke}
                  />
                ) : (
                  <DeskContext.Provider value={deskContextValue}>
                    <SpaceRpcProvider spaceId={spaceId}>{renderChat()}</SpaceRpcProvider>
                  </DeskContext.Provider>
                )
              ) : query.isPending || overview.isLoading ? (
                loading
              ) : (
                <div className="m-auto p-4 text-body-sm">
                  <Button variant="ghost" className="md:hidden" onClick={openMenu}>
                    <Menu />
                    选择会话
                  </Button>
                  <p role="status">
                    {assignmentUnavailable || (assignmentId && revoked.includes(assignmentId))
                      ? "当前会话不可用，已无权访问该岗位。"
                      : query.isError
                        ? "工作台暂时不可用"
                        : botId || params.get("privateBot")
                          ? "指定 Bot 尚未就绪，暂时无法发送。"
                          : "当前会话不可用，请选择其他 Bot。"}
                  </p>
                  {roster &&
                    !assignmentId &&
                    !assignmentUnavailable &&
                    !query.isError &&
                    !overview.isError && (
                      <nav aria-label="开始协作" className="mt-3 flex flex-wrap gap-3">
                        <Link to="/w/tasks" className="rounded-lg bg-secondary px-3 py-2">
                          交办一项工作 · 选择空间
                        </Link>
                        <Link to="/w/messages" className="rounded-lg border px-3 py-2">
                          加入团队协作
                        </Link>
                      </nav>
                    )}
                </div>
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </PaneLayout>
    </div>
  );
}
