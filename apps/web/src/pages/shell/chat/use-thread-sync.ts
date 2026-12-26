import { useTimeout } from "@rakazo/chat-ui/hooks";
import type {
  AppBootstrap,
  Bot,
  ComputerStatus,
  Group,
  ProductEvent,
  RoutineHistory,
  ThreadSnapshot,
} from "@rakazo/contracts";
import {
  activeThreadRuns,
  createRefreshCoalescer,
  isRunTerminalEvent,
  isRunWorking,
  isThreadSnapshotEvent,
  messageUnreadFor,
  needsThreadSnapshotAfterEvent,
  reconcileRefreshedThread,
  reduceThreadSnapshot,
  rememberTerminalRun,
  runThreadSubscription,
} from "@rakazo/core";
import { fetchFresh } from "@rakazo/core/query";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  newLogoAvatarActivitySource,
  openLogoAvatarActivityFeed,
  webLogoAvatarActivity,
} from "../../../lib/bots/logo-avatar-activity.js";
import {
  firstVisibleTranscriptRow,
  transcriptCanSnapAfterFrame,
  transcriptIsNearEnd,
} from "../../../lib/chat/transcript-scroll";
import { relistPagesForBlocks } from "../../../lib/pages/page-actions";
import { markOnce } from "../../../lib/platform/performance";
import type { SpaceQueries } from "../../../lib/query/query";
import { queryClient } from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import {
  isComputerStatusEvent,
  prependThreadMessagePage,
  reduceComputerStatus,
} from "../../../lib/query/thread-events";
import { useEventListener } from "../../../lib/use-event-listener";
import { createStreamStatusStore } from "../../../shell-v3/workbench/StreamConnectionBanner";
import type { ComputerState } from "../computers/use-computer";
import type { useBrowserNotifications } from "../use-browser-notifications";
import type { ThreadState } from "./use-thread-state";

function syncComputerCaches(next: ComputerStatus | null) {
  if (!next?.botId) return;
  for (const prefix of ["workbench-computer-status", "managed-desktop"] as const) {
    queryClient.setQueriesData<ComputerStatus | undefined>({ queryKey: [prefix] }, (prev) =>
      prev && prev.botId === next.botId
        ? {
            ...prev,
            ...next,
            managedDesktop: next.managedDesktop ?? prev.managedDesktop,
          }
        : prev,
    );
  }
}

function applyThreadEvent(
  event: ProductEvent,
  commitSnapshot: (next: ThreadSnapshot | null) => void,
  commitComputer: (next: ComputerStatus | null) => void,
  snapshotRef: RefObject<ThreadSnapshot | null>,
  computerRef: RefObject<ComputerStatus | null>,
) {
  if (isThreadSnapshotEvent(event)) {
    const next = reduceThreadSnapshot(snapshotRef.current, event);
    commitSnapshot(next);
  }
  if (isComputerStatusEvent(event)) {
    const next = reduceComputerStatus(computerRef.current, event);
    commitComputer(next);
    syncComputerCaches(next);
  }
}

/** Loads the open chat, keeps it live, and pages in its older history. */
export function useThreadSync({
  rpc,
  queries,
  thread,
  computerState,
  seed,
  active,
  inGroup,
  groupId,
  activeGroup,
  activeBotId,
  activeGroupId,
  botsRef,
  searchParamsRef,
  refreshBots,
  notifyBrowserForEvent,
  markBotReadIfVisible,
  markGroupReadOnReply,
  meId,
  routeThreadId,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  queries: SpaceQueries;
  thread: ThreadState;
  computerState: ComputerState;
  seed: AppBootstrap | undefined;
  active: Bot | undefined;
  inGroup: boolean;
  groupId: string | undefined;
  activeGroup: Group | undefined;
  activeBotId: RefObject<string | undefined>;
  activeGroupId: RefObject<string | undefined>;
  botsRef: RefObject<Bot[]>;
  searchParamsRef: RefObject<URLSearchParams>;
  refreshBots: (includeArchived?: boolean) => Promise<void>;
  notifyBrowserForEvent: ReturnType<typeof useBrowserNotifications>["notifyBrowserForEvent"];
  markBotReadIfVisible: (botId: string) => void;
  markGroupReadOnReply: (groupId: string) => void;
  /** The signed-in person: another member's message is new to them, their own is not. */
  meId: string | undefined;
  routeThreadId?: string;
}) {
  const botTarget = (id: string) =>
    routeThreadId ? { botId: id, threadId: routeThreadId } : { botId: id };
  const viewedThreadId = routeThreadId ?? active?.threadId;
  const {
    snapshot,
    snapshotRef,
    commitSnapshot,
    updateSnapshot,
    setRoutines,
    setRoutinesBotId,
    setTaughtSkills,
    setTaughtSkillsBotId,
    bootstrappedThread,
    expandedHistoryThread,
    historyEpoch,
    messageScroll,
    pinnedAroundRef,
    resetHistory,
  } = thread;
  const {
    computerRef,
    commitComputer,
    cacheComputerFor,
    showCachedComputer,
    computerOpenRef,
    computerBotIdRef,
    refreshComputerScreen,
    isOwnControlEvent,
    isOwnAnswer,
  } = computerState;
  function readControlEventScreen(botId: string, event: ProductEvent) {
    const own =
      event.payload.answered === true
        ? isOwnAnswer(botId)
        : isOwnControlEvent(botId, event.type, event.payload.leaseId);
    if (!own) void refreshComputerScreen(botId).catch(() => undefined);
    return own;
  }

  // All recovery hints share the open thread's event refresh queue. Timers only
  // read the committed snapshot, even when the feed has stopped completely.
  const streamStatus = useRef(createStreamStatusStore()).current;
  const recovery = useRef<{ id: string; read: () => Promise<void> } | null>(null);
  const recover = () => {
    const target = recovery.current;
    if (target && target.id === activeBotId.current && !inGroup && !pinnedAroundRef.current)
      void bestEffort("check reply status", target.read());
  };
  useEventListener(window, "focus", recover);
  useEventListener(window, "online", recover);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") recover();
  });
  const [tick, setTick] = useState(0);
  const watching =
    active &&
    active.id === snapshot?.botId &&
    viewedThreadId === snapshot?.threadId &&
    snapshot?.run?.trigger === "user" &&
    (snapshot.run.status === "queued" || snapshot.run.status === "running");
  useTimeout(
    () => {
      recover();
      setTick((t) => t + 1);
    },
    watching ? 20_000 : null,
    JSON.stringify([
      meId,
      active?.spaceId,
      active?.threadId,
      snapshot?.run?.id,
      snapshot?.cursor,
      tick,
    ]),
  );
  const threadRefreshEpoch = useRef(0);
  const [threadRead, setThreadRead] = useState<{
    botId: string;
    threadId: string;
    spaceId: string;
    status: "loading" | "ready" | "denied" | "failed";
    routineOffer?: ProductEvent;
  }>();
  function readStatus(id: string, status: NonNullable<typeof threadRead>["status"]) {
    if (active && active.id === id && activeBotId.current === id)
      setThreadRead((previous) => ({
        botId: id,
        threadId: viewedThreadId ?? active.threadId,
        spaceId: active.spaceId,
        status,
        routineOffer:
          status === "ready" &&
          previous?.botId === id &&
          previous.spaceId === active.spaceId &&
          previous.threadId === viewedThreadId
            ? previous.routineOffer
            : undefined,
      }));
  }
  const groupRefreshEpoch = useRef(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const readerScrollEpoch = useRef(0);
  const pendingSnaps = useRef(new Set<number>());
  useEventListener(
    document,
    "scroll",
    (event) => {
      if (event.target === messageScroll.current) readerScrollEpoch.current += 1;
    },
    true,
  );
  useEffect(() => {
    return () => {
      readerScrollEpoch.current += 1;
      for (const frame of pendingSnaps.current) window.cancelAnimationFrame(frame);
      pendingSnaps.current.clear();
    };
  }, [messageScroll]);

  // A very fast run can finish over SSE while its threads.send response is still
  // returning. Do not let that late receipt resurrect terminal work as queued.
  const terminalRunReceipts = useRef(new Set<string>());

  /**
   * Each chat's last snapshot, so reopening it paints at once. The live load and
   * subscription still run and replace it, so it is only ever a first frame.
   */
  function cachedThreadKey(target: { botId: string; threadId?: string } | { groupId: string }) {
    return queries.threads.get.queryKey({ input: target });
  }

  function snapTranscriptToEndAfterFrame() {
    const queuedElement = messageScroll.current;
    if (!queuedElement) return;
    const queuedScrollTop = queuedElement.scrollTop;
    const epoch = historyEpoch.current;
    const readerEpoch = readerScrollEpoch.current;
    const botId = activeBotId.current;
    const groupId = activeGroupId.current;
    const frame = window.requestAnimationFrame(() => {
      pendingSnaps.current.delete(frame);
      if (
        epoch !== historyEpoch.current ||
        readerEpoch !== readerScrollEpoch.current ||
        botId !== activeBotId.current ||
        groupId !== activeGroupId.current
      )
        return;
      const element = messageScroll.current;
      if (!element) return;
      if (transcriptCanSnapAfterFrame(element, queuedElement, queuedScrollTop)) {
        element.scrollTop = element.scrollHeight;
      } else if (element !== queuedElement && !queuedElement.isConnected) {
        // A bot switch remounts the transcript, so the queued element is the
        // detached one. The scroll epoch still guards the replacement's reader position.
        element.scrollTop = element.scrollHeight;
      }
    });
    pendingSnaps.current.add(frame);
  }

  async function refreshGroupThread(id: string, signal?: AbortSignal) {
    if (id !== activeGroupId.current || signal?.aborted)
      throw new DOMException("已切换会话", "AbortError");
    const readerEpoch = readerScrollEpoch.current;
    const preRequestElement = messageScroll.current;
    const stickToEnd = !preRequestElement || transcriptIsNearEnd(preRequestElement);
    markOnce("rk:renderer:thread-request-start");
    const request = ++groupRefreshEpoch.current;
    const snap = await rpc.threads.get({ groupId: id }, signal ? { signal } : undefined);
    markOnce("rk:renderer:thread-response");
    if (activeGroupId.current !== id || request !== groupRefreshEpoch.current) return snap;
    const reconciled = reconcileRefreshedThread(
      snapshotRef.current,
      snap,
      computerRef.current,
      expandedHistoryThread.current === snap.threadId,
    );
    // Re-read the scroller: the await gave a chat switch time to remount the
    // transcript, so the pre-request element may now be detached. The replacement
    // can start at the top; only stick if no scroll occurred during the load.
    const scrollElement = messageScroll.current;
    const transcriptRemounted = scrollElement !== null && scrollElement !== preRequestElement;
    webLogoAvatarActivity.reconcile(snap);
    commitSnapshot(reconciled.snapshot);
    if (!computerOpenRef.current) commitComputer(null);
    setRoutines([]);
    setRoutinesBotId(null);
    // Keep the search-jump viewport; expandedHistoryThread merge still accepts live messages.
    if (
      stickToEnd &&
      readerEpoch === readerScrollEpoch.current &&
      (transcriptRemounted || !scrollElement || transcriptIsNearEnd(scrollElement)) &&
      expandedHistoryThread.current !== snap.threadId
    ) {
      snapTranscriptToEndAfterFrame();
    }
    return snap;
  }

  /** `readScreen: false` leaves the screen to a caller that already reads it. */
  async function refreshThread(
    id: string,
    signal?: AbortSignal,
    { readScreen = true }: { readScreen?: boolean } = {},
  ) {
    if (id !== activeBotId.current || active?.id !== id || signal?.aborted)
      throw new DOMException("已切换会话", "AbortError");
    const readerEpoch = readerScrollEpoch.current;
    const preRequestElement = messageScroll.current;
    const stickToEnd = !preRequestElement || transcriptIsNearEnd(preRequestElement);
    markOnce("rk:renderer:thread-request-start");
    const epoch = historyEpoch.current;
    const request = ++threadRefreshEpoch.current;
    // Apply threads.get as soon as it returns so stop/takeover status is not held behind
    // routines/skills/screen fetches (progress can advance the cursor meanwhile).
    const snap = await rpc.threads
      .get(botTarget(id), signal ? { signal } : undefined)
      .catch((error: unknown) => {
        if (
          !signal?.aborted &&
          request === threadRefreshEpoch.current &&
          epoch === historyEpoch.current
        ) {
          const reason = error as { code?: string; status?: number } | null;
          readStatus(
            id,
            reason?.status === 403 ||
              reason?.status === 401 ||
              reason?.status === 404 ||
              reason?.code === "FORBIDDEN" ||
              reason?.code === "UNAUTHORIZED" ||
              reason?.code === "NOT_FOUND" ||
              (routeThreadId && (reason?.code === "ISOLATION" || reason?.status === 404))
              ? "denied"
              : "failed",
          );
        }
        throw error;
      });
    markOnce("rk:renderer:thread-response");
    if (
      activeBotId.current !== id ||
      snap.groupId ||
      (snap.botId !== undefined && snap.botId !== id) ||
      (viewedThreadId && snap.threadId !== viewedThreadId) ||
      signal?.aborted ||
      epoch !== historyEpoch.current ||
      request !== threadRefreshEpoch.current
    ) {
      return snap;
    }
    readStatus(id, "ready");
    // Re-read the scroller: the await gave a bot switch time to remount the
    // transcript, so the pre-request element may now be detached. The replacement
    // can start at the top; only stick if no scroll occurred during the load.
    const scrollElement = messageScroll.current;
    const transcriptRemounted = scrollElement !== null && scrollElement !== preRequestElement;
    const reconciled = reconcileRefreshedThread(
      snapshotRef.current,
      snap,
      computerRef.current,
      expandedHistoryThread.current === snap.threadId,
    );
    webLogoAvatarActivity.reconcile(snap);
    commitSnapshot(reconciled.snapshot);
    commitComputer(reconciled.computer);
    cacheComputerFor(id, { computer: reconciled.computer });
    if (
      stickToEnd &&
      readerEpoch === readerScrollEpoch.current &&
      (transcriptRemounted || !scrollElement || transcriptIsNearEnd(scrollElement)) &&
      expandedHistoryThread.current !== snap.threadId
    ) {
      snapTranscriptToEndAfterFrame();
    }
    void Promise.all([
      // Runs after routine changes too, so an older read in flight is not reused.
      fetchFresh(queryClient, queries.routines.list.queryOptions({ input: { botId: id } })).catch(
        () => null,
      ),
      fetchFresh(queryClient, queries.skills.list.queryOptions({ input: { botId: id } })).catch(
        () => null,
      ),
      readScreen ? refreshComputerScreen(id).catch(() => null) : null,
    ]).then(([routines, skills]) => {
      if (
        activeBotId.current !== id ||
        epoch !== historyEpoch.current ||
        request !== threadRefreshEpoch.current
      ) {
        return;
      }
      if (routines) {
        setRoutines(routines);
        setRoutinesBotId(id);
      }
      if (skills) {
        setTaughtSkills(skills);
        setTaughtSkillsBotId(id);
      }
    });
    return snap;
  }

  /** An open run history that already lists the finished run shows its outcome without its poll. */
  function refreshRoutineHistory(runId: string | null | undefined) {
    if (!runId) return;
    void queryClient.invalidateQueries({
      queryKey: queries.routines.history.key(),
      predicate: (query) =>
        (query.state.data as { pages?: RoutineHistory[] } | undefined)?.pages?.some((page) =>
          page.runs.some((run) => run.id === runId),
        ) ?? false,
    });
  }

  async function loadOlderMessages() {
    const targetBotId = inGroup ? undefined : active?.id;
    const targetGroupId = inGroup ? groupId : undefined;
    const snapshotMatchesTarget = targetGroupId
      ? snapshot?.groupId === targetGroupId
      : snapshot?.botId === targetBotId;
    if (
      (!targetBotId && !targetGroupId) ||
      !snapshotMatchesTarget ||
      snapshot?.olderCursor == null ||
      loadingOlder
    )
      return;
    pinnedAroundRef.current = null;
    const scrollElement = messageScroll.current;
    // Hold the first visible row steady: a plain height delta would also count
    // content appended at the bottom while the older page was loading.
    const anchorRow = firstVisibleTranscriptRow(scrollElement);
    const anchorTop = anchorRow?.offsetTop ?? null;
    const previousHeight = scrollElement?.scrollHeight ?? 0;
    const epoch = historyEpoch.current;
    const before = snapshot.olderCursor;
    const stillCurrent = () =>
      epoch === historyEpoch.current &&
      activeBotId.current === targetBotId &&
      activeGroupId.current === targetGroupId;
    setLoadingOlder(true);
    try {
      const page = await rpc.threads.messages({
        ...(targetGroupId ? { groupId: targetGroupId } : botTarget(targetBotId!)),
        before,
      });
      if (!stillCurrent()) return;
      expandedHistoryThread.current = page.threadId;
      updateSnapshot((prev) => prependThreadMessagePage(prev, page));
      window.requestAnimationFrame(() => {
        const element = messageScroll.current;
        // The saved row and height belong to this history and this particular viewport.
        if (!element || element !== scrollElement || !stillCurrent()) return;
        element.scrollTop +=
          anchorRow?.isConnected && anchorTop !== null
            ? anchorRow.offsetTop - anchorTop
            : element.scrollHeight - previousHeight;
      });
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    if (!active) return;
    readStatus(active.id, "loading");
    const pendingJump = searchParamsRef.current.get("m");
    if (!pendingJump) {
      pinnedAroundRef.current = null;
    }
    showCachedComputer(active.id);
    expandedHistoryThread.current = null;
    historyEpoch.current += 1;
    const threadKey = cachedThreadKey(botTarget(active.id));
    const cachedThread = pendingJump
      ? undefined
      : (queryClient.getQueryData(threadKey) ??
        (seed?.thread?.botId === active.id ? seed.thread : undefined));
    if (
      cachedThread &&
      cachedThread.botId === active.id &&
      cachedThread.threadId === viewedThreadId &&
      (snapshotRef.current?.botId !== active.id ||
        snapshotRef.current?.threadId !== viewedThreadId) &&
      (active.threadStatus === undefined ||
        activeThreadRuns(cachedThread).some((run) => isRunWorking(run.status)) ===
          isRunWorking(active.threadStatus))
    )
      commitSnapshot(cachedThread);
    const sidebarRefresh = createRefreshCoalescer(() => refreshBots());
    const abort = new AbortController();
    const snapshotRefresh = createRefreshCoalescer(() => refreshThread(active.id, abort.signal));
    recovery.current = { id: active.id, read: snapshotRefresh.invalidate };
    let subscribed = false;
    const avatarSource = newLogoAvatarActivitySource();
    streamStatus.set("idle");
    void runThreadSubscription({
      signal: abort.signal,
      onStatusChange: (status) => streamStatus.set(status),
      loadInitial: async () => {
        const primed = bootstrappedThread.current;
        bootstrappedThread.current = null;
        // Pending search jumps load the around-page separately; avoid replacing it with latest.
        if (primed?.botId === active.id && (!routeThreadId || primed.threadId === routeThreadId)) {
          readStatus(active.id, "ready");
          return primed;
        }
        if (!pendingJump) return refreshThread(active.id, abort.signal);
        try {
          const head = await rpc.threads.get(botTarget(active.id), { signal: abort.signal });
          if (!abort.signal.aborted) readStatus(active.id, "ready");
          return head;
        } catch (error) {
          if (!abort.signal.aborted)
            readStatus(
              active.id,
              ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND", "ISOLATION"].includes(
                (error as { code?: string } | null)?.code ?? "",
              )
                ? "denied"
                : "failed",
            );
          throw error;
        }
      },
      loadHead: () => rpc.threads.head(botTarget(active.id), { signal: abort.signal }),
      refresh: snapshotRefresh.invalidate,
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor, signal) => {
        if (subscribed && !pinnedAroundRef.current)
          void bestEffort("refresh reconnected thread", snapshotRefresh.invalidate());
        subscribed = true;
        return openLogoAvatarActivityFeed(avatarSource, snapshotRef.current, cursor, signal, () =>
          rpc.threads.subscribe({ ...botTarget(active.id), cursor }, { signal }),
        );
      },
      beforeEvent: (event) => {
        webLogoAvatarActivity.apply(avatarSource, event);
        rememberTerminalRun(terminalRunReceipts.current, event);
      },
      applyEvent: (event) =>
        applyThreadEvent(event, commitSnapshot, commitComputer, snapshotRef, computerRef),
      onEvent: (event, initial) => {
        const currentBot = botsRef.current.find((bot) => bot.id === active.id);
        if (
          event.type === "thread.cleared" ||
          (event.type === "thread.meta" && event.payload.notice === "first-routine-offer")
        ) {
          setThreadRead((read) =>
            read?.status === "ready" &&
            read.spaceId === event.spaceId &&
            read.botId === event.botId &&
            read.threadId === event.threadId
              ? { ...read, routineOffer: event.type === "thread.cleared" ? undefined : event }
              : read,
          );
        }
        notifyBrowserForEvent(
          event,
          initial.threadId,
          initial.cursor,
          true,
          currentBot?.name ?? active.name,
          currentBot?.notifyOnFinish ?? false,
          undefined,
        );
        if (event.type === "thread.cleared") resetHistory();
        if (event.type === "bot.archived") {
          void refreshBots(true).catch(() => undefined);
        } else if (
          event.type === "bot.spawned" ||
          event.type === "bot.deleted" ||
          event.type === "bot.updated" ||
          event.type === "group.created" ||
          event.type === "run.started" ||
          isRunTerminalEvent(event) ||
          event.type === "thread.cleared"
        ) {
          void sidebarRefresh.invalidate().catch(() => undefined);
        }
        if (event.type === "thread.message.created") {
          const blocks = (event.payload.blocks as Array<{ kind?: string }>) ?? [];
          relistPagesForBlocks(queries, queryClient, blocks);
          if (blocks.some((block) => block.kind === "child_bot")) {
            void sidebarRefresh.invalidate().catch(() => undefined);
          }
          if (messageUnreadFor(event.payload, meId)) markBotReadIfVisible(active.id);
        }
        if (needsThreadSnapshotAfterEvent(event) || event.type === "skill.teaching.stopped") {
          // waiting_input: reconcile ask cards if a stale post-send refresh raced SSE.
          void bestEffort("refresh thread snapshot", snapshotRefresh.invalidate());
        } else if (isComputerStatusEvent(event)) {
          // Keep right-rail ComputerCard and top-bar ManagedDesktop caches aligned with live SSE events.
          void queryClient.invalidateQueries({ queryKey: ["workbench-computer-status"] });
          void queryClient.invalidateQueries({ queryKey: ["managed-desktop"] });
          // This tab's own take or release already reads the new screen.
          const own = readControlEventScreen(active.id, event);
          // In a shared Space the event does not say who took control; the snapshot does. An own
          // grant may still be someone else's while this tab's call is out, so it reconciles too.
          if (event.type === "computer.takeover.granted" && computerRef.current?.shared) {
            if (own)
              void refreshThread(active.id, undefined, { readScreen: false }).catch(
                () => undefined,
              );
            else void snapshotRefresh.invalidate().catch(() => undefined);
          }
        }
        if (isRunTerminalEvent(event)) refreshRoutineHistory(event.runId);
      },
    });
    return () => {
      recovery.current = null;
      sidebarRefresh.dispose();
      snapshotRefresh.dispose();
      abort.abort();
      webLogoAvatarActivity.resetSource(avatarSource);
      const left = snapshotRef.current;
      if (
        left?.botId === active.id &&
        left.threadId === viewedThreadId &&
        !left.groupId &&
        !queryClient.getQueryState(threadKey)?.isInvalidated
      )
        queryClient.setQueryData(threadKey, left);
    };
  }, [
    active?.id,
    active?.spaceId,
    active?.threadId,
    routeThreadId,
    markBotReadIfVisible,
    notifyBrowserForEvent,
    meId,
  ]);

  useEffect(() => {
    if (!groupId || !activeGroup) return;
    const pendingJump = searchParamsRef.current.get("m");
    if (!pendingJump) {
      pinnedAroundRef.current = null;
      expandedHistoryThread.current = null;
    }
    historyEpoch.current += 1;
    const threadKey = cachedThreadKey({ groupId });
    const cachedThread = pendingJump ? undefined : queryClient.getQueryData(threadKey);
    if (cachedThread && snapshotRef.current?.groupId !== groupId) commitSnapshot(cachedThread);
    const sidebarRefresh = createRefreshCoalescer(() => refreshBots());
    const snapshotRefresh = createRefreshCoalescer(() => refreshGroupThread(groupId));
    const abort = new AbortController();
    const avatarSource = newLogoAvatarActivitySource();
    streamStatus.set("idle");
    void runThreadSubscription({
      signal: abort.signal,
      onStatusChange: (status) => streamStatus.set(status),
      loadInitial: () =>
        pendingJump
          ? rpc.threads.get({ groupId }, { signal: abort.signal })
          : refreshGroupThread(groupId, abort.signal),
      loadHead: () => rpc.threads.head({ groupId }, { signal: abort.signal }),
      refresh: () => refreshGroupThread(groupId, abort.signal),
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor, signal) =>
        openLogoAvatarActivityFeed(avatarSource, snapshotRef.current, cursor, signal, () =>
          rpc.threads.subscribe({ groupId, cursor }, { signal }),
        ),
      beforeEvent: (event) => webLogoAvatarActivity.apply(avatarSource, event),
      applyEvent: (event) =>
        applyThreadEvent(
          event,
          commitSnapshot,
          (next) => {
            if (isComputerStatusEvent(event) && event.botId !== computerBotIdRef.current) return;
            commitComputer(next);
          },
          snapshotRef,
          computerRef,
        ),
      onEvent: (event, initial) => {
        const eventBot = botsRef.current.find((bot) => bot.id === event.botId);
        notifyBrowserForEvent(
          event,
          initial.threadId,
          initial.cursor,
          true,
          eventBot?.name ?? activeGroup.name,
          true,
          groupId,
        );
        if (event.type === "thread.message.created" && messageUnreadFor(event.payload, meId)) {
          markGroupReadOnReply(groupId);
        }
        if (event.type === "thread.message.created") {
          relistPagesForBlocks(
            queries,
            queryClient,
            (event.payload.blocks as Array<{ kind?: string }>) ?? [],
          );
        }
        if (
          event.type === "run.started" ||
          event.type === "bot.updated" ||
          event.type === "group.updated" ||
          isRunTerminalEvent(event)
        ) {
          void sidebarRefresh.invalidate().catch(() => undefined);
        }
        if (needsThreadSnapshotAfterEvent(event)) {
          // waiting_input: reconcile ask cards if a stale post-send refresh raced SSE.
          void bestEffort("refresh group snapshot", snapshotRefresh.invalidate());
        }
        // The initiating tab already reads the screen; request answers do not change it.
        const computerBotId = computerBotIdRef.current;
        if (isComputerStatusEvent(event) && computerBotId && event.botId === computerBotId) {
          void queryClient.invalidateQueries({ queryKey: ["workbench-computer-status"] });
          void queryClient.invalidateQueries({ queryKey: ["managed-desktop"] });
          readControlEventScreen(computerBotId, event);
        }
        if (isRunTerminalEvent(event)) refreshRoutineHistory(event.runId);
      },
    });
    return () => {
      sidebarRefresh.dispose();
      snapshotRefresh.dispose();
      abort.abort();
      webLogoAvatarActivity.resetSource(avatarSource);
      const left = snapshotRef.current;
      if (left?.groupId === groupId) queryClient.setQueryData(threadKey, left);
    };
  }, [activeGroup?.id, groupId, notifyBrowserForEvent, markGroupReadOnReply, meId]);

  // Memoized children take these, so they stay referentially stable across renders.
  const refreshThreadRef = useRef(refreshThread);
  refreshThreadRef.current = refreshThread;
  const refreshGroupThreadRef = useRef(refreshGroupThread);
  refreshGroupThreadRef.current = refreshGroupThread;
  const loadOlderMessagesRef = useRef(loadOlderMessages);
  loadOlderMessagesRef.current = loadOlderMessages;
  const loadOlder = useCallback(() => loadOlderMessagesRef.current(), []);
  const refreshActiveThread = useCallback(async () => {
    const groupId = activeGroupId.current;
    if (groupId) {
      await refreshGroupThreadRef.current(groupId);
      return;
    }
    const id = activeBotId.current;
    if (!id) return;
    if (recovery.current?.id === id) await recovery.current.read();
    else await refreshThreadRef.current(id);
  }, []);

  return {
    threadRead,
    streamStatus,
    refreshThread,
    refreshGroupThread,
    refreshThreadRef,
    refreshGroupThreadRef,
    refreshActiveThread,
    loadOlder,
    loadingOlder,
    terminalRunReceipts,
  };
}
