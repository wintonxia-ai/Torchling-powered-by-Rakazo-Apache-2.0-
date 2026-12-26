import { useLingui } from "@lingui/react/macro";
import type { Bot, Group, ThreadSnapshot } from "@rakazo/contracts";
import { MEETING_CALENDAR_RETURN_PARAM } from "@rakazo/contracts";
import { BotAvatar, Button, GroupAvatar } from "@rakazo/ui-web";
import {
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Menu,
  MessageSquarePlus,
  MessagesSquare,
  MoreHorizontal,
  Phone,
  Repeat,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  cloneElement,
  isValidElement,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { IconTooltip } from "../../../components/IconTooltip";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";
import { useEventListener } from "../../../lib/use-event-listener";
import {
  useEvolutionAccess,
  usePersonalEvolutionAccess,
} from "../../../shell-v3/enterprise-access";
import { useKeepAliveActive, useKeepAliveRouteSnapshot } from "../../../shell-v3/KeepAliveHost";

const MeetingsDialog = lazy(() => import("../meetings/meetings-dialog"));

/** The floating header over the transcript: navigation, the chat's name, call and governance history. */
export function ChatHeader({
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  phoneCallsEnabled,
  meetingsEnabled,
  voiceReady,
  callUnavailableReason,
  inCall,
  panelOpen,
  onOpenNavigation,
  onTogglePanel,
  onCall,
  onNewTopic,
  newTopicPending = false,
  embeddedActions,
  desktopAction,
}: {
  desktopAction?: ReactNode;
  embeddedActions?: ReactNode;
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  phoneCallsEnabled: boolean;
  meetingsEnabled?: boolean;
  /** False while the voice status loads or no voice is connected; the button then opens voice settings. */
  voiceReady: boolean;
  /** Shown as a restrained disabled tooltip when enterprise real-time voice is not enabled. */
  callUnavailableReason?: string;
  inCall: boolean;
  panelOpen: boolean;
  onOpenNavigation: () => void;
  onTogglePanel: () => void;
  onCall: (bot: Bot) => void;
  /** Shown only for the private primary Bot to open a clean topic boundary without deleting audit history. */
  onNewTopic?: () => void;
  newTopicPending?: boolean;
}) {
  const { t } = useLingui();
  const evolution = useEvolutionAccess(undefined, active?.spaceId);
  const personalEvolution = usePersonalEvolutionAccess(undefined, active?.spaceId);
  const macChrome = windowChromeKind(desktopBridge()) === "darwin";
  const header = useRef<HTMLDivElement>(null);
  const embedded = Boolean(embeddedActions);
  const embeddedBot = embedded && active && !inGroup;
  const openDrawer = useRef<HTMLElement | null>(null);
  const returnToSettings = useRef(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreContainerRef = useRef<HTMLDivElement>(null);
  useEventListener(moreOpen ? document : null, "pointerdown", (event) => {
    if (moreContainerRef.current && !moreContainerRef.current.contains(event.target as Node)) {
      setMoreOpen(false);
    }
  });
  useEventListener(moreOpen ? document : null, "keydown", (event) => {
    if (event.key === "Escape") setMoreOpen(false);
  });
  // The shell's rails live outside the viewport-based panel width calculation.
  useLayoutEffect(() => {
    if (!embedded) return;
    const shell = header.current?.closest<HTMLElement>('[data-testid="shell-root"]');
    const drawer = shell?.querySelector<HTMLElement>('[data-testid="side-panel"]');
    const trigger = header.current?.querySelector<HTMLButtonElement>(
      inGroup ? '[data-testid="bot-settings-trigger"]' : '[data-testid="routines-trigger"]',
    );
    if (!shell || !trigger) return;
    if (!panelOpen) {
      if (!returnToSettings.current) return;
      returnToSettings.current = false;
      const covered = trigger.closest("main[inert]");
      if (!covered) {
        trigger.focus({ preventScroll: true });
        return;
      }
      // A full-width panel releases the main column in the shell's next commit.
      const release = new MutationObserver(() => {
        if (covered.hasAttribute("inert")) return;
        release.disconnect();
        if (document.activeElement === document.body || drawer?.contains(document.activeElement))
          trigger.focus({ preventScroll: true });
      });
      release.observe(covered, { attributeFilter: ["inert"] });
      return () => release.disconnect();
    }
    if (!drawer || (!inGroup && !drawer.matches('[data-panel="routine"], [data-panel="routines"]')))
      return;
    openDrawer.current = drawer;
    const resize = () => {
      const overlay = shell.clientWidth < 960;
      drawer.classList.toggle("absolute!", overlay);
      drawer.classList.toggle("max-w-full!", overlay);
      drawer.classList.toggle("shadow-2xl", overlay);
      drawer.classList.toggle("max-w-1/2!", !overlay);
    };
    resize();
    // Let the shell remember the opener before moving focus to a floating drawer.
    let mounted = true;
    queueMicrotask(() => {
      if (mounted && shell.clientWidth < 960 && document.activeElement === trigger)
        drawer.focus({ preventScroll: true });
    });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(shell);
    return () => {
      mounted = false;
      openDrawer.current = null;
      observer?.disconnect();
      returnToSettings.current =
        drawer.contains(document.activeElement) ||
        (document.activeElement === document.body && !!trigger?.closest("main[inert]"));
      drawer.classList.remove("absolute!", "max-w-full!", "shadow-2xl", "max-w-1/2!");
    };
  }, [embedded, panelOpen, inGroup]);
  const secondaryActions = (
    <>
      {embeddedBot && onNewTopic ? (
        <Button
          variant="ghost"
          size="sm"
          data-testid="new-topic-trigger"
          aria-label="新开干净会话"
          title="新开干净会话"
          disabled={newTopicPending}
          className="app-no-drag h-8 min-w-8 shrink-0 px-1.5 text-muted-foreground hover:text-foreground sm:h-9 sm:px-2.5"
          onClick={() => {
            setMoreOpen(false);
            onNewTopic();
          }}
        >
          <MessageSquarePlus
            aria-hidden
            data-icon="inline-start"
            strokeWidth={1.75}
            className="size-4 shrink-0"
          />
          <span className="sr-only sm:not-sr-only">新开干净会话</span>
        </Button>
      ) : null}
      {embeddedBot ? (
        <Button
          variant="ghost"
          size="sm"
          data-testid="routines-trigger"
          aria-label={t`Routines`}
          title={t`Routines`}
          aria-expanded={panelOpen}
          className="app-no-drag h-8 min-w-8 shrink-0 px-1.5 text-muted-foreground aria-expanded:bg-accent aria-expanded:text-foreground sm:h-9 sm:px-2.5"
          onClick={() => {
            setMoreOpen(false);
            // Only the editor's own Back and Close controls can discard a draft.
            const drawer = openDrawer.current;
            if (drawer?.dataset.panel === "routine") drawer.focus({ preventScroll: true });
            else onTogglePanel();
          }}
        >
          <Repeat
            aria-hidden
            data-icon="inline-start"
            strokeWidth={1.75}
            className="size-4 shrink-0"
          />
          <span className="sr-only sm:not-sr-only">{t`Routines`}</span>
        </Button>
      ) : null}
      {embeddedBot && desktopAction}
      {isValidElement<{ to?: string; children: ReactNode }>(embeddedActions) &&
      embeddedActions.type === Link &&
      typeof embeddedActions.props.to === "string" &&
      embeddedActions.props.to.startsWith("/w/org/ai-workflow?")
        ? (embeddedActions.props.to.includes("scope=personal_home")
            ? personalEvolution
            : evolution) &&
          cloneElement(embeddedActions, {}, <ClipboardCheck className="size-5" aria-hidden />)
        : embeddedActions}
      {(phoneCallsEnabled || Boolean(callUnavailableReason)) && !inGroup && active ? (
        callUnavailableReason && !inCall ? (
          <IconTooltip label={callUnavailableReason}>
            <Button
              variant="floating"
              size="icon-lg"
              data-testid="call-button"
              data-unavailable=""
              aria-label={callUnavailableReason}
              title={callUnavailableReason}
              disabled
              className="app-no-drag size-8 shrink-0 cursor-not-allowed opacity-50 sm:size-10"
            >
              <Phone strokeWidth={1.75} className="size-4.5" />
            </Button>
          </IconTooltip>
        ) : (
          <IconTooltip label={inCall ? t`Open call` : t`Call`}>
            <Button
              variant="floating"
              size="icon-lg"
              data-testid="call-button"
              aria-label={inCall ? t`Open call` : t`Call`}
              onClick={() => {
                setMoreOpen(false);
                onCall(active);
              }}
              data-active={inCall ? "" : undefined}
              data-voice-ready={voiceReady ? "" : undefined}
              className="app-no-drag size-8 shrink-0 sm:size-10"
            >
              <Phone strokeWidth={1.75} className="size-4.5" />
            </Button>
          </IconTooltip>
        )
      ) : null}
      {meetingsEnabled && !inGroup && active ? (
        <MeetingsControl key={active.id} botId={active.id} />
      ) : null}
    </>
  );
  return (
    <div
      ref={header}
      data-testid="chat-header"
      className={
        embeddedActions
          ? "absolute inset-x-0 top-0 z-10 flex min-w-0 items-center gap-0.5 border-b bg-dialog/95 px-1.5 py-1.5 backdrop-blur-md sm:gap-2 sm:px-4 sm:py-2 [&>div:last-child]:ms-auto [&>div:last-child]:min-w-0 max-sm:[&>div:last-child]:overflow-visible sm:[&>div:last-child]:overflow-x-auto [&~div_[data-testid=message-bot-bubble]]:rounded-tl-sm [&~div_[data-testid=message-bot-bubble]]:border [&~div_[data-testid=message-bot-bubble]]:bg-card [&~div_[data-testid=message-user-bubble]]:rounded-tr-sm [&~div_[data-testid=message-user-bubble]]:border [&~div_[data-testid=message-user-bubble]]:border-tone-jade/25"
          : "pointer-events-none absolute inset-x-0 top-0 z-10 grid max-md:bg-background grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-2 px-3 pt-2 pb-3 md:px-[22px] [&_button]:pointer-events-auto"
      }
    >
      <div className="flex items-center">
        {macChrome && !embeddedActions ? <WindowChrome className="md:hidden" /> : null}
        <Button
          variant="floating"
          size="icon-lg"
          data-navigation-trigger=""
          aria-label={t`Open navigation`}
          onClick={onOpenNavigation}
          className="app-no-drag size-8 shrink-0 sm:size-10 md:hidden"
        >
          <Menu strokeWidth={1.75} className="size-4.5" />
        </Button>
      </div>
      {/* With no bot or group the chip has nothing to open, so it is left out. */}
      {embeddedBot ? (
        <div
          data-testid="workbench-bot-identity"
          title={active.name}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-card px-1 py-1 sm:flex-initial sm:gap-2 sm:px-2"
        >
          <span className="shrink-0">
            <BotAvatar
              avatarSet={active.avatarSet}
              color={active.color}
              identity={active.id}
              size={26}
              status={active.status}
            />
          </span>
          <span className="min-w-0 truncate text-body font-medium sm:text-body-lg" dir="auto">
            {active.name}
          </span>
        </div>
      ) : inGroup || active ? (
        <Button
          variant="floating"
          data-testid="bot-settings-trigger"
          aria-expanded={panelOpen}
          onClick={onTogglePanel}
          aria-label={
            embedded
              ? `${inGroup ? (activeGroup?.name ?? t`Group`) : active?.name}，${inGroup ? "群聊设置" : "资料与设置"}`
              : undefined
          }
          title={panelOpen ? "收起资料与设置" : "打开资料与设置"}
          size="lg"
          className="app-no-drag min-w-0 gap-2 rounded-full ps-1 pe-3 aria-expanded:bg-accent aria-expanded:ring-1 aria-expanded:ring-tone-jade/50"
        >
          {inGroup ? (
            <GroupAvatar
              members={activeSnapshot?.members ?? activeGroup?.members ?? []}
              size={26}
            />
          ) : active ? (
            <BotAvatar
              avatarSet={active.avatarSet}
              color={active.color}
              identity={active.id}
              size={26}
              status={active.status}
            />
          ) : null}
          <span className="min-w-0">
            <span className="block truncate text-body-lg font-medium text-foreground" dir="auto">
              {inGroup
                ? (activeGroup?.name ?? activeSnapshot?.groupName ?? t`Group`)
                : active?.name}
            </span>
          </span>
          {embedded && inGroup && (
            <span className="shrink-0 text-label text-muted-foreground">群聊设置</span>
          )}
          {embedded && (
            <ChevronRight
              aria-hidden="true"
              className={panelOpen ? "rotate-180 text-tone-jade" : "text-muted-foreground"}
            />
          )}
        </Button>
      ) : (
        <div />
      )}
      <div
        ref={moreContainerRef}
        className={
          embeddedBot
            ? "relative flex max-w-[46%] shrink-0 items-center gap-0.5 sm:max-w-3/5 sm:gap-2"
            : "flex items-center justify-self-end gap-2"
        }
      >
        {embeddedBot ? (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              data-testid="chat-header-more-trigger"
              aria-label="更多操作"
              title="更多操作"
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              className="app-no-drag shrink-0 text-muted-foreground hover:text-foreground sm:hidden"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <MoreHorizontal aria-hidden="true" strokeWidth={1.75} className="size-4.5" />
            </Button>
            <div
              data-testid="chat-header-secondary-actions"
              data-mobile-open={moreOpen ? "true" : "false"}
              className={
                moreOpen
                  ? "max-sm:absolute max-sm:end-0 max-sm:top-full max-sm:z-30 max-sm:mt-1.5 max-sm:flex max-sm:w-max max-sm:max-w-[calc(100vw-1.5rem)] max-sm:flex-wrap max-sm:items-center max-sm:justify-end max-sm:gap-1.5 max-sm:rounded-xl max-sm:border max-sm:border-border max-sm:bg-popover max-sm:p-2 max-sm:shadow-lg sm:flex sm:items-center sm:gap-2"
                  : "max-sm:hidden sm:flex sm:items-center sm:gap-2"
              }
            >
              {secondaryActions}
            </div>
          </>
        ) : (
          secondaryActions
        )}
      </div>
    </div>
  );
}

function MeetingsControl({ botId }: { botId: string }) {
  const { t } = useLingui();
  const slotActive = useKeepAliveActive();
  const snapshot = useKeepAliveRouteSnapshot();
  const livePath = useParams();
  const routeBotId = slotActive ? livePath.botId : snapshot.pathParams.botId;
  const [liveParams, setLiveSearchParams] = useSearchParams();
  const searchParams = slotActive ? liveParams : snapshot.params;
  const returningToCalendar =
    routeBotId === botId && searchParams.get(MEETING_CALENDAR_RETURN_PARAM) === "1";
  const [view, setView] = useState<"closed" | "meetings" | "calendar">(
    returningToCalendar ? "calendar" : "closed",
  );
  useEffect(() => {
    if (!slotActive || !returningToCalendar) return;
    const next = new URLSearchParams(searchParams);
    next.delete(MEETING_CALENDAR_RETURN_PARAM);
    setLiveSearchParams(next, { replace: true });
  }, [returningToCalendar, searchParams, setLiveSearchParams, slotActive]);
  return (
    <>
      <IconTooltip label={t`外派参会助手`}>
        <Button
          variant="floating"
          size="icon-lg"
          aria-label={t`外派参会助手`}
          title={t`外派参会助手 / External Meeting Bot`}
          onClick={() => setView("meetings")}
          className="app-no-drag size-8 shrink-0 sm:size-10"
        >
          <span className="relative inline-flex">
            <MessagesSquare strokeWidth={1.75} className="size-4.5" />
            <ExternalLink strokeWidth={1.75} className="absolute -end-1 -top-1 size-2.5" />
          </span>
        </Button>
      </IconTooltip>
      {view !== "closed" ? (
        <Suspense>
          <MeetingsDialog
            botId={botId}
            showCalendar={view === "calendar"}
            onClose={() => setView("closed")}
          />
        </Suspense>
      ) : null}
    </>
  );
}
