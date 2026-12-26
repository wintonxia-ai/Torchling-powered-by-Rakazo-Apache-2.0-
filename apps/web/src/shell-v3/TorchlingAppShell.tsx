import { useLingui } from "@lingui/react/macro";
import type { LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { Button, Spinner, toast } from "@rakazo/ui-web";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import type { ReactElement } from "react";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ErrorBoundary, SectionLoadFailed } from "../components/ErrorBoundary";
import { PageLoading } from "../components/PageLoading";
import { resolveCrossPageQuoteSelection } from "../lib/chat/quote-selection";
import { appendComposerDraftQuote, composerDraftKey } from "../lib/composer/composer-draft";
import { i18n } from "../lib/locale/i18n";
import { desktopBridge } from "../lib/platform/desktop";
import { setUiAppearance } from "../lib/preferences/ui-appearance";
import { createSpaceRpc } from "../lib/query/rpc";
import { useEventListener } from "../lib/use-event-listener";
import {
  isApplePlatform,
  isComposingKey,
  isEditableTarget,
  isQuoteShortcut,
} from "../pages/shell/shell-shortcuts";
import { useReportedUiLocale } from "../pages/shell/use-reported-ui-locale";
import { AccountMenu } from "../pages/torchling/account/AccountMenu";
import { MeetingSlot } from "../pages/torchling/Home";
import { ActiveMeetingBanner } from "../pages/torchling/live-meetings/ActiveMeetingBanner";
import { useLiveMeetingsEnabled } from "../pages/torchling/live-meetings/client";
import { TitleBar } from "../stage-a/runtime/TitleBar";
import { Forbidden } from "./Forbidden";
import { MailKeepAlive } from "./MailKeepAlive";
import { useNavigationAccess } from "./navigation-cache";
import { navigation } from "./registry";
import { preloadSection, warmSections } from "./section-loaders";
import { settingsPage } from "./settings-registry";
import { ActiveSpace, useWorkspace, WorkspaceContextProvider } from "./workspace-context";

export function WorkspaceTheme() {
  useLayoutEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const restore = [html, body].map((node) => {
      const previous = node.dataset.torchlingWorkspace;
      node.dataset.torchlingWorkspace = "v3";
      return () => {
        if (previous === undefined) delete node.dataset.torchlingWorkspace;
        else node.dataset.torchlingWorkspace = previous;
      };
    });
    // The generated selectors follow data-theme on both roots, including body portals.
    // Mirror only inline deployment overrides. Copying computed values freezes the palette.
    for (const name of Array.from(body.style)) {
      if (!name.startsWith("--") || !getComputedStyle(html).getPropertyValue(name)) continue;
      const value = html.style.getPropertyValue(name);
      const priority = html.style.getPropertyPriority(name);
      html.style.setProperty(
        name,
        body.style.getPropertyValue(name),
        body.style.getPropertyPriority(name),
      );
      restore.push(() => html.style.setProperty(name, value, priority));
    }
    return () => {
      for (const reset of restore) reset();
    };
  }, []);
  return (
    <style>{`
    [data-torchling-modal]:has(.harness-controls) > header button {
      min-height: 36px;
      min-width: 36px;
    }
    [data-torchling-modal]:has(.harness-controls) > header button:focus-visible,
    .harness-controls :focus-visible, [aria-label="组织权限"] :focus-visible {
      outline: 2px solid var(--foreground);
      outline-offset: 2px;
    }
    body:has([data-torchling-modal] .harness-controls) [data-harness-scroll] {
      overflow-y: hidden;
    }
  `}</style>
  );
}

export function TorchlingAppShell({ uid }: { uid: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <WorkspaceTheme />
      <TitleBar
        onPair={() => {
          if (pathname === "/w/capability/harness")
            window.dispatchEvent(new CustomEvent("torchling-harness-open-pair"));
          else void navigate("/w/capability/harness", { state: { openLocalPair: true } });
        }}
      />
      <div className="torch-viewport relative flex h-dvh max-h-dvh min-h-0 w-full overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground">
        <div className="torch-app-frame relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:m-3.5 md:flex-row md:rounded-[18px]">
          <WorkspaceContextProvider uid={uid}>
            <Frame />
          </WorkspaceContextProvider>
        </div>
      </div>
    </>
  );
}
function RefreshStatus() {
  const client = useQueryClient();
  const pending = useIsFetching({
    type: "active",
    predicate: (query) => query.meta?.navigationList === true && query.state.data !== undefined,
  });
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (
          event.type === "updated" &&
          event.action.type === "error" &&
          event.query.meta?.navigationList &&
          event.query.isActive() &&
          event.query.state.data !== undefined
        )
          toast.error("更新失败，仍显示上次的列表", { id: "navigation-refresh" });
      }),
    [client],
  );
  return pending ? (
    <span
      role="status"
      className="pointer-events-none absolute end-2 top-2 z-10 text-muted-foreground"
    >
      <Spinner className="size-3" aria-hidden />
      <span className="sr-only">正在更新列表</span>
    </span>
  ) : null;
}
function ReminderBadge({ uid, space }: { uid: string; space: string }) {
  const access = useNavigationAccess();
  const { data, isError } = useQuery({
    queryKey: [
      "torchling",
      uid,
      "native-events",
      space,
      "reminders",
      access.org,
      access.sessionEpoch,
      access.permissionEpoch,
    ],
    enabled: !access.blocked && (!access.uid || access.uid === uid),
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/torchling/schedule/events/reminders", {
        mode: "same-origin",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        headers: { "x-rakazo-space-id": space },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) throw Error();
      const value: unknown = await response.json();
      return value &&
        typeof value === "object" &&
        "count" in value &&
        typeof value.count === "number" &&
        Number.isSafeInteger(value.count)
        ? value.count
        : 0;
    },
  });
  if (!data || data < 1 || isError || access.blocked) return null;
  return (
    <span
      role="status"
      title={data + " 项日程即将开始"}
      className="absolute end-1 top-1 rounded-full bg-primary px-1 text-caption text-primary-foreground"
    >
      {data}
      <span className="sr-only"> 项日程即将开始</span>
    </span>
  );
}
function Frame() {
  const { t } = useLingui();
  const { data, route, activeSpaceId, lastMessages, rememberedBot, debugView, denied } =
    useWorkspace();
  const navigate = useNavigate();
  const [params, set] = useSearchParams();
  const linked = settingsPage(params.get("settings"));
  const section = route.split("/")[0];
  const inRoom = section === "live-meetings";
  const enabled = useLiveMeetingsEnabled(denied ? "" : (activeSpaceId ?? ""));
  const [room, setRoom] = useState<ReactElement | null>(null);
  const [meeting, setMeeting] = useState<LiveMeetingSummary | null>(null);
  const slot = useMemo(() => ({ mount: setRoom, report: setMeeting }), []);
  useEffect(() => {
    if (denied || (!inRoom && !meeting)) setRoom(null);
    if (denied) setMeeting(null);
  }, [denied, inRoom, meeting]);
  const manage = data.admin === true || debugView;
  const localeRpc = useMemo(() => createSpaceRpc(null), []);
  // Keep /w/* language switches persisted immediately to user.locale without duplicating
  // useWorkbenchConversation's reporting on /w/workbench or firing extra requests on mount.
  const localeBaselineRef = useRef<string | null>(i18n.locale || null);
  if (section === "workbench") {
    localeBaselineRef.current = i18n.locale || null;
  }
  useReportedUiLocale(
    localeRpc,
    denied || section === "workbench" ? undefined : localeBaselineRef.current,
  );
  useEventListener(!denied && section !== "workbench" ? window : null, "keydown", (event) => {
    if (event.defaultPrevented || isComposingKey(event)) return;
    if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
    const host = { desktop: Boolean(desktopBridge()), apple: isApplePlatform() };
    if (!isQuoteShortcut(event, host)) return;
    const selected = resolveCrossPageQuoteSelection(window.getSelection());
    if (!selected) return;
    const targetBot =
      data.bots.find((bot) => bot.isMain) ??
      data.bots.find((bot) => bot.id === rememberedBot) ??
      data.bots[0];
    if (!targetBot) return;
    if (!appendComposerDraftQuote(composerDraftKey({ botId: targetBot.id }), selected.text)) {
      return;
    }
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    const privateSpace = data.spaces.find((space) => space.kind === "private")?.id;
    const next = new URLSearchParams({ privateBot: targetBot.id });
    if (privateSpace) next.set("spaceId", privateSpace);
    void navigate(`/w/workbench?${next.toString()}`);
  });
  useEffect(() => {
    if (!denied) return warmSections(route, manage);
  }, [denied, route, manage]);
  return (
    <>
      {!inRoom && (
        <nav
          aria-label="主导航"
          data-mobile-nav="bottom"
          className="torch-rail order-2 flex w-full shrink-0 flex-row items-center gap-0.5 overflow-x-auto overflow-y-hidden border-t border-sidebar-border bg-sidebar px-1.5 py-1 md:order-none md:w-[68px] md:flex-col md:gap-1 md:overflow-x-hidden md:overflow-y-auto md:border-e md:border-t-0 md:py-3"
        >
          <Link
            aria-label="炬灵消息"
            onPointerEnter={() => void preloadSection("messages")}
            onFocus={() => void preloadSection("messages")}
            to={lastMessages}
            className="hidden shrink-0 rounded-lg focus-visible:ring-2 focus-visible:ring-ring md:block"
          >
            <img
              src="/yansheng/torchling/torchling-logo.png"
              className="size-10 object-contain"
              alt="炬灵"
            />
          </Link>
          <div
            aria-hidden="true"
            className="mb-2 hidden text-caption font-semibold tracking-widest text-primary md:block"
          >
            炬灵
          </div>
          {navigation
            .filter(([id]) => id !== "manage" || data.admin === true || debugView)
            .map(([id, label, Icon]) => (
              <Link
                key={id}
                onPointerEnter={() => void preloadSection(id)}
                onFocus={() => void preloadSection(id)}
                aria-current={section === id ? "page" : undefined}
                to={
                  id === "manage" && !data.admin
                    ? "/w/manage/debug"
                    : id === "calendar"
                      ? "/w/schedule"
                      : id === "messages"
                        ? lastMessages
                        : `/w/${id}`
                }
                className="torch-rail-link relative flex shrink-0 flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-caption text-muted-foreground motion-safe:transition hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-tone-gold/12 aria-[current=page]:font-medium aria-[current=page]:text-primary aria-[current=page]:shadow-xs aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-primary/40 max-md:min-w-12 md:w-full md:gap-1 md:px-0 md:py-2 md:text-label"
              >
                <Icon className="size-4.5 md:size-5" strokeWidth={1.75} />
                {label}
                {id === "calendar" && !denied && activeSpaceId && (
                  <ReminderBadge uid={data.uid} space={activeSpaceId} />
                )}
              </Link>
            ))}
          <div className="ms-auto flex shrink-0 flex-row items-center gap-0.5 border-s border-sidebar-border ps-1 md:ms-0 md:mt-auto md:w-full md:flex-col md:gap-1 md:border-s-0 md:border-t md:ps-0 md:pt-2">
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground"
              aria-label={t`切换明暗主题`}
              title={t`切换明暗主题`}
              onClick={() =>
                setUiAppearance(
                  document.documentElement.dataset.theme === "light" ? "dark" : "light",
                )
              }
            >
              <Sun aria-hidden="true" className="hidden dark:block" />
              <Moon aria-hidden="true" className="dark:hidden" />
            </Button>
            <AccountMenu
              linked={denied || section === "settings" ? null : linked}
              onDismiss={() => {
                const next = new URLSearchParams(params);
                next.delete("settings");
                next.delete("space");
                set(next, { replace: true });
              }}
              uid={data.uid}
              name={data.people.find((p) => p.id === data.uid)?.name ?? ""}
            />
          </div>
        </nav>
      )}
      <div className="torch-main-canvas order-1 relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [contain:layout] md:order-none">
        {!denied && !inRoom && (meeting || enabled) && (
          <ActiveMeetingBanner
            meetingId={meeting?.meetingId ?? ""}
            spaceId={meeting?.spaceId ?? activeSpaceId ?? ""}
            title={meeting?.title ?? ""}
            visible={!!meeting}
            enabled={enabled && !meeting}
          />
        )}
        {!denied && room && (
          <div className={inRoom ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
            <ErrorBoundary key={room.key} fallback={<SectionLoadFailed />}>
              <Suspense fallback={<PageLoading />}>{room}</Suspense>
            </ErrorBoundary>
          </div>
        )}
        <div className={inRoom && room && !denied ? "hidden" : "flex min-h-0 min-w-0 flex-1"}>
          <MailKeepAlive>
            <RefreshStatus />
            {denied ? (
              <Forbidden />
            ) : (
              <ActiveSpace
                key={JSON.stringify([
                  data.uid,
                  section === "workbench" ? "workbench" : activeSpaceId,
                ])}
              >
                <ErrorBoundary key={route} fallback={<SectionLoadFailed />}>
                  <Suspense
                    fallback={
                      <PageLoading screen={section === "workbench" ? "workbench" : undefined} />
                    }
                  >
                    <MeetingSlot.Provider value={slot}>
                      <Outlet />
                    </MeetingSlot.Provider>
                  </Suspense>
                </ErrorBoundary>
              </ActiveSpace>
            )}
          </MailKeepAlive>
        </div>
      </div>
    </>
  );
}
