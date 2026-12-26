import {
  Badge,
  BotAvatar,
  Button,
  Input,
  SectionHeading,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Menu, PanelRight, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ErrorBoundary, SectionLoadFailed } from "../../components/ErrorBoundary";
import { WorkbenchLoading } from "../../components/PageLoading";
import { createSpaceRpc } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { CompanyPrivateChat } from "../../pages/shell/chat/CompanyPrivateChat";
import type { PublicGuide } from "../../pages/shell/chat/PublicBotGuide";
import type { Turn } from "../../pages/shell/chat/private-chat/history";
import { AiOrgInternalWorkflowPanel } from "../../pages/torchling/workflows/AiOrgInternalWorkflowPanel";
import { useLiveRefresh } from "../../stage-a/live/transport";
import type { PublicBot } from "../directory";
import { useKeepAliveActive, useKeepAliveRouteSnapshot } from "../KeepAliveHost";
import { navigationAccess, pageMemory, usePageScroll, verifyAccess } from "../navigation-cache";
import { useServiceStatus } from "../service-status";
import { deniedAssignments } from "../space-selection";
import { useWorkspace } from "../workspace-context";
import { AvatarGrid } from "./avatar-grid";
import { Divider, detailStyle, drawerDirectoryStyle, PaneLayout } from "./columns";
import { CompanionDirectory } from "./companion-session";
import { ServiceContext } from "./insight-panels";
import { usePrivateBotCreation } from "./private-bot";
import { PublicBotServiceSummary } from "./public-bot-details";
import { SpaceTasks } from "./space-tasks";
import { Supervision } from "./supervision";
import type { Card, Roster } from "./target";
import { DeskContext, publicBotCard, readWorkbench, selectCard, withoutRevoked } from "./target";

function PublicBotWorkbenchView({
  uid,
  admin,
  bot,
  goalContext,
  openMenu,
  badge,
}: {
  uid: string;
  admin: boolean;
  bot: PublicBot;
  goalContext: boolean;
  openMenu: () => void;
  badge?: string;
}) {
  const [drawer, setDrawer] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [botMeta, setBotMeta] = useState<{
    bot: string;
    guide: PublicGuide | null;
    turns: Turn[];
  } | null>(null);
  const onAccess = useCallback(
    (id: string, allowed: boolean) => {
      if (id === bot.id) setBlocked(!allowed);
    },
    [bot.id],
  );
  const onMeta = useCallback((meta: { bot: string; guide: PublicGuide | null; turns: Turn[] }) => {
    setBotMeta(meta);
  }, []);
  const activeGuide = botMeta?.bot === bot.id ? botMeta.guide : null;
  const activeTurns = botMeta?.bot === bot.id ? botMeta.turns : undefined;
  const detailContent = (
    <div className="space-y-3">
      <SectionHeading variant="title">服务详情</SectionHeading>
      <section aria-label="岗位名片" className="torch-card-elevated space-y-3 rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <div className="shrink-0">
            <BotAvatar
              size={44}
              identity={bot.id}
              color={activeGuide?.color ?? "teal"}
              avatarSet={activeGuide?.avatarSet ?? "rakazo"}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p
              data-testid="public-bot-detail-name"
              className="break-words text-body-md font-semibold leading-snug"
            >
              {bot.name}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="violet">{badge ?? (bot.projectId ? "项目助手" : "公共 Bot")}</Badge>
              <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                <span aria-hidden className="size-2 rounded-full bg-tone-jade" />
                在线
              </span>
            </div>
          </div>
        </div>
      </section>
      {admin ? (
        <ServiceContext
          key={bot.id}
          uid={uid}
          bot={bot.id}
          projectId={bot.projectId}
          admin
          guide={activeGuide}
          turns={activeTurns}
          summary={bot.summary}
          onJump={() => setDrawer(false)}
        />
      ) : (
        <PublicBotServiceSummary
          key={bot.id}
          bot={bot.id}
          projectId={bot.projectId}
          guide={activeGuide}
          turns={activeTurns}
          summary={bot.summary}
        />
      )}
    </div>
  );
  const detailSheet = !blocked ? (
    <Sheet open={drawer} onOpenChange={setDrawer}>
      <SheetTrigger
        render={
          <Button
            className="xl:hidden"
            aria-label="打开工作台详情"
            title="工作台详情"
            variant="ghost"
            size="icon"
          />
        }
      >
        <PanelRight />
      </SheetTrigger>
      <SheetContent className="overflow-y-auto p-4">
        <SheetTitle>工作台详情</SheetTitle>
        {drawer ? detailContent : null}
      </SheetContent>
    </Sheet>
  ) : null;
  return (
    <div data-testid="workbench-public-bot-chat" className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <CompanyPrivateChat
          key={bot.id}
          bot={bot.id}
          hasPreview={Boolean(bot.summary)}
          retired={false}
          onAccess={onAccess}
          onMeta={onMeta}
          projectId={bot.projectId}
          name={bot.name}
          headerActions={detailSheet}
          goalContext={goalContext}
          openMenu={openMenu}
        />
      </div>
      {!blocked && (
        <>
          <Divider side="right" />
          <aside
            aria-label="工作台详情"
            data-testid="public-bot-workbench-detail"
            className={detailStyle}
          >
            {detailContent}
          </aside>
        </>
      )}
    </div>
  );
}

function Directory({
  roster,
  selected,
  open,
  close,
  error,
  retry,
  createBot,
  onSelectPublicBot,
}: {
  roster?: Roster;
  selected?: Card;
  open: boolean;
  close: () => void;
  error: boolean;
  retry: () => void;
  createBot?: () => void;
  onSelectPublicBot?: (botId: string) => void;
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
              onSelectPublicBot={onSelectPublicBot}
            />
          ) : (
            !error && <p className="px-4 py-1.5 text-label text-muted-foreground">正在读取目录…</p>
          )}
        </div>
        {selected && selected.mode !== "public" && roster && (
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
  const slotActive = useKeepAliveActive();
  const snapshot = useKeepAliveRouteSnapshot();
  const livePath = useParams();
  const {
    assignmentId: explicitAssignment,
    botId,
    groupId,
  } = slotActive ? livePath : snapshot.pathParams;
  const assignmentId = explicitAssignment ?? rememberedAssignment;
  const [liveParams, setLiveSearchParams] = useSearchParams();
  const params = slotActive ? liveParams : snapshot.params;
  const setSearchParams: typeof setLiveSearchParams = (next, opts) => {
    if (slotActive) setLiveSearchParams(next, opts);
  };
  const location = useLocation();
  const pathname = slotActive ? location.pathname : snapshot.pathname;
  const search = slotActive ? location.search : snapshot.search;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(false);
  }, [pathname, search, location.key]);
  useEventListener(slotActive ? window : null, "popstate", () => setOpen(false));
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
  const candidatePublicBots = useMemo(
    () =>
      (data.publicBots ?? []).filter(
        (b) =>
          !b.projectId &&
          (b.scope === undefined || b.scope === "public") &&
          !(data.bots ?? []).some((p) => p.id === b.id),
      ),
    [data.publicBots, data.bots],
  );
  const serviceStatusIds = useMemo(
    () => [
      ...new Set([
        ...(query.data?.supervision.map((card) => card.botId) ?? []),
        ...candidatePublicBots.map((bot) => bot.id),
      ]),
    ],
    [query.data?.supervision, candidatePublicBots],
  );
  const { states, overview } = useServiceStatus(data, serviceStatusIds);
  const activePublicBots = useMemo(
    () => candidatePublicBots.filter((bot) => states.get(bot.id) === "active"),
    [candidatePublicBots, states],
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
      supervision: fresh.supervision
        .filter((card) => states.get(card.botId) === "active")
        .map(rename),
      publicBots: activePublicBots.map(publicBotCard),
      projectBots: (fresh.projectBots ?? []).map(rename),
      personal: fresh.personal.map(rename),
      organizations: fresh.organizations.map((t) => ({ ...t, bots: t.bots.map(rename) })),
    };
  }, [
    query.isFetchedAfterMount,
    query.isError,
    query.data,
    revoked,
    spaces,
    states,
    activePublicBots,
  ]);
  const requestedProjectBotId = params.get("projectBot")?.trim() || undefined;
  const requestedProjectSpaceId = params.get("spaceId")?.trim() || undefined;
  const selectedProjectBot = useMemo(() => {
    if (!requestedProjectBotId || !roster) return undefined;
    return (roster.projectBots ?? []).find(
      (card) =>
        card.botId === requestedProjectBotId &&
        (!requestedProjectSpaceId || card.spaceId === requestedProjectSpaceId),
    );
  }, [requestedProjectBotId, requestedProjectSpaceId, roster]);
  const requestedPublicBotId = params.get("publicBot")?.trim() || undefined;
  const selectedPublicBot = useMemo(
    () =>
      requestedPublicBotId
        ? activePublicBots.find((bot) => bot.id === requestedPublicBotId)
        : undefined,
    [activePublicBots, requestedPublicBotId],
  );
  const waitingPublicBot = Boolean(
    requestedPublicBotId && !selectedPublicBot && (query.isPending || overview.isLoading),
  );
  useEffect(() => {
    if (
      !slotActive ||
      !requestedPublicBotId ||
      selectedPublicBot ||
      !roster ||
      overview.isLoading ||
      overview.isError
    )
      return;
    const next = new URLSearchParams(params);
    next.delete("publicBot");
    setSearchParams(next, { replace: true });
  }, [
    slotActive,
    requestedPublicBotId,
    selectedPublicBot,
    roster,
    overview.isLoading,
    overview.isError,
    params,
    setSearchParams,
  ]);
  const selectPublicBot = useCallback(
    (id: string) => {
      const next = new URLSearchParams();
      next.set("publicBot", id);
      setSearchParams(next);
    },
    [setSearchParams],
  );
  const onSelectPublicBot =
    pathname === "/w/workbench" || pathname === "/w/workbench/" ? selectPublicBot : undefined;
  const creation = usePrivateBotCreation(roster?.personal[0]?.avatarSet, () => setOpen(false));
  const card =
    roster && !assignmentUnavailable && !waitingPublicBot && !selectedProjectBot
      ? selectCard(
          roster,
          activeSpaceId,
          botId ?? params.get("privateBot") ?? rememberedBot,
          assignmentId,
          selectedPublicBot?.id,
          requestedProjectBotId,
        )
      : selectedProjectBot;
  const spaceId = card?.spaceId || activeSpaceId;
  const rpc = useMemo(() => createSpaceRpc(spaceId), [spaceId]);
  const target =
    selectedProjectBot?.botId ??
    selectedPublicBot?.id ??
    card?.assignmentId ??
    card?.botId ??
    groupId;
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
            visualStudioOrg: data.visualStudioOrg,
            visualStudioHybrid: data.visualStudioHybrid,
            card,
            spaceId,
            rpc,
            open: openMenu,
            openCreatedBot,
          }
        : null,
    [
      uid,
      card,
      spaceId,
      rpc,
      openMenu,
      openCreatedBot,
      data.visualStudioOrg,
      data.visualStudioHybrid,
    ],
  );
  const loading = <WorkbenchLoading />;
  return (
    <div
      data-testid="workbench-shell"
      className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {creation.dialog}
      <PaneLayout>
        <CompanionDirectory
          unreadCount={
            roster
              ? [
                  ...roster.personal,
                  ...roster.supervision,
                  ...roster.organizations.flatMap((t) => t.bots),
                  ...(roster.publicBots ?? []),
                  ...(roster.projectBots ?? []),
                ].reduce((n, b) => n + b.unread, 0)
              : 0
          }
        >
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
            onSelectPublicBot={onSelectPublicBot}
          />
        </CompanionDirectory>
        <div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          data-testid="shell-root"
          data-target={target}
        >
          {!selectedPublicBot && card?.teamId && (
            <AiOrgInternalWorkflowPanel teamId={card.teamId} spaceId={card.spaceId} compact />
          )}
          <ErrorBoundary
            key={JSON.stringify([
              uid,
              selectedProjectBot ? "project" : selectedPublicBot ? "public" : spaceId,
              target,
            ])}
            fallback={<SectionLoadFailed />}
          >
            <Suspense fallback={loading}>
              {waitingPublicBot ? (
                loading
              ) : selectedProjectBot ? (
                <PublicBotWorkbenchView
                  key={selectedProjectBot.botId}
                  uid={uid}
                  admin={data.admin === true}
                  bot={{
                    id: selectedProjectBot.botId,
                    name: selectedProjectBot.name,
                    projectId: selectedProjectBot.spaceId,
                    color: selectedProjectBot.color,
                    avatarSet: selectedProjectBot.avatarSet,
                    summary: selectedProjectBot.preview,
                  }}
                  badge="项目助手"
                  goalContext={params.has("goalId")}
                  openMenu={openMenu}
                />
              ) : selectedPublicBot ? (
                <PublicBotWorkbenchView
                  key={selectedPublicBot.id}
                  uid={uid}
                  admin={data.admin === true}
                  bot={selectedPublicBot}
                  goalContext={params.has("goalId")}
                  openMenu={openMenu}
                />
              ) : spaceId &&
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
