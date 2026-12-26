import type {
  ComputerStatus,
  ProductEvent,
  RunStatus,
  ThreadMessagePage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import {
  activeThreadRuns,
  canRetryRun,
  isActive,
  prependThreadHistoryPage,
  TOOL_REPLY_FAILURE,
} from "@rakazo/core";

const computerStates: ReadonlySet<unknown> = new Set<ComputerStatus["state"]>([
  "stopped",
  "booting",
  "running",
  "suspended",
  "error",
]);

// A new send may reach the thread before its run replaces the failed one.
// Keep the durable messages and run intact for history and status checks.
function supersededFailure(snapshot: ThreadSnapshot) {
  const run = snapshot.run;
  if (snapshot.groupId || run?.status !== "failed" || run.threadId !== snapshot.threadId)
    return false;
  if (
    snapshot.activeRuns?.some(
      (next) =>
        next.id !== run.id &&
        next.threadId === run.threadId &&
        next.botId === run.botId &&
        Date.parse(next.createdAt) >= Date.parse(run.createdAt),
    )
  )
    return true;
  const source = snapshot.messages.find(
    (m) => m.threadId === run.threadId && m.role === "user" && m.runId === run.id,
  );
  return snapshot.messages.some(
    (m) =>
      m.threadId === run.threadId &&
      m.role === "user" &&
      m.id !== source?.id &&
      (source?.seq != null && m.seq != null
        ? m.seq > source.seq
        : Date.parse(m.createdAt) > Date.parse(source?.createdAt ?? run.createdAt)),
  );
}

/** Resolve against the durable source link. Never infer a match from text or row order. */
export function directRunReceipt(
  snapshot: ThreadSnapshot | null,
  userId: string | undefined,
  spaceId: string | undefined,
) {
  const run = snapshot?.run;
  if (
    !snapshot ||
    snapshot.groupId ||
    !spaceId ||
    !userId ||
    !run ||
    run.trigger !== "user" ||
    run.userId !== userId ||
    !snapshot.botId ||
    snapshot.botId !== run.botId ||
    run.threadId !== snapshot.threadId ||
    supersededFailure(snapshot) ||
    (run.status !== "running" && run.status !== "queued" && run.status !== "failed")
  )
    return null;
  const source = snapshot.messages.find(
    (message) =>
      message.role === "user" &&
      message.threadId === snapshot.threadId &&
      message.runId === run.id &&
      (!message.author || message.author.id === userId),
  );
  if (!source) return null;
  const tool =
    run.error === TOOL_REPLY_FAILURE || run.error?.startsWith("出站历史与本轮输入不一致") === true;
  return {
    key: JSON.stringify([userId, spaceId, snapshot.threadId, source.id, run.id]),
    sourceMessageId: source.id,
    runId: run.id,
    status: run.status,
    progress: snapshot.cursor,
    tool,
    retryable: !tool && canRetryRun(run, userId),
  };
}
export type DirectRunReceipt = NonNullable<ReturnType<typeof directRunReceipt>>;

/** Reason the newest run stopped, until the reader dismisses that run's failure. */
export function threadRunError(
  snapshot: ThreadSnapshot | null,
  dismissedRunIds?: ReadonlySet<string>,
): string | null {
  const run = snapshot?.run;
  if (
    !snapshot ||
    run?.status !== "failed" ||
    dismissedRunIds?.has(run.id) ||
    supersededFailure(snapshot)
  )
    return null;
  return run.error ?? null;
}

export function clearActiveThreadRuns(snapshot: ThreadSnapshot): ThreadSnapshot {
  const runIds = new Set(activeThreadRuns(snapshot).map((run) => run.id));
  const computer = snapshot.computer?.busyBotName
    ? { ...snapshot.computer, busyBotName: null }
    : snapshot.computer;
  return {
    ...snapshot,
    run: null,
    activeRuns: [],
    messages: snapshot.messages.filter(
      (message) =>
        !message.runId || !runIds.has(message.runId) || !message.id.startsWith("progress:"),
    ),
    computer,
  };
}

export function prependThreadMessagePage(
  prev: ThreadSnapshot | null,
  page: ThreadMessagePage,
): ThreadSnapshot | null {
  return prependThreadHistoryPage(prev, page);
}

export function userHoldsComputerControl(
  computer:
    | Pick<ComputerStatus, "controlHolder" | "controlBotId" | "controlledByOther">
    | null
    | undefined,
  botId: string | undefined,
): boolean {
  return Boolean(
    botId &&
      computer?.controlHolder === "user" &&
      computer.controlBotId === botId &&
      !computer.controlledByOther,
  );
}

/** True while a live bot run holds the computer, so a boot would be refused as busy. */
export function computerBusyWithRun(
  computer: Pick<ComputerStatus, "busyBotName"> | null | undefined,
  runStatus?: string | null,
): boolean {
  if (!computer?.busyBotName) return false;
  // terminal/idle clears the block even if busyBotName is briefly stale while the executor still
  // holds the lease in finally.
  if (!runStatus || runStatus === "waiting_takeover") return false;
  return isActive(runStatus as RunStatus);
}

/**
 * The panel only reconnects a computer that is already running; starting a stopped one waits
 * for the user to open it, so showing the panel or switching bots never boots a sandbox.
 * Reconnect must use computer.boot — never computer.recover (that destroys the sandbox).
 */
export function computerPanelNeedsScreen(
  state: ComputerStatus["state"] | undefined,
  screenUrl?: string | null,
): boolean {
  return state === "running" && !screenUrl;
}

export function reduceComputerStatus(
  prev: ComputerStatus | null,
  event: ProductEvent,
): ComputerStatus | null {
  if (!prev) return prev;
  if (!isComputerStatusEvent(event)) return prev;
  if (event.botId !== prev.botId) return prev;
  if (event.type === "computer.takeover.requested") {
    return prev.takeoverRequested && prev.busyBotName === null
      ? prev
      : { ...prev, takeoverRequested: true, busyBotName: null };
  }
  if (event.type === "computer.takeover.granted") {
    // The event does not say whose lease it is; the status read that follows does.
    return prev.controlHolder === "user" &&
      prev.controlBotId === event.botId &&
      prev.controlLeaseId === event.payload.leaseId
      ? prev
      : { ...prev, controlHolder: "user", controlBotId: event.botId, controlLeaseId: undefined };
  }
  if (event.type === "computer.takeover.released") {
    // Answering the bot's request ends the request; handing back ends control.
    if (event.payload.answered === true) {
      return prev.takeoverRequested ? { ...prev, takeoverRequested: false } : prev;
    }
    // A late event about an earlier lease never ends the control this viewer holds now.
    if (prev.controlLeaseId && event.payload.leaseId !== prev.controlLeaseId) return prev;
    return prev.controlHolder === "none" &&
      prev.controlBotId === null &&
      !prev.controlledByOther &&
      !prev.controlLeaseId
      ? prev
      : {
          ...prev,
          controlHolder: "none",
          controlBotId: null,
          controlledByOther: undefined,
          controlLeaseId: undefined,
        };
  }
  const status = event.payload.status;
  if (!isComputerState(status)) return prev;
  const screenAvailable = status === "running" || status === "booting" || prev.screenAvailable;
  if (status === prev.state && screenAvailable === prev.screenAvailable) return prev;
  return {
    ...prev,
    state: status,
    screenAvailable,
  };
}

export function isComputerStatusEvent(event: ProductEvent): boolean {
  return (
    event.type === "computer.status" ||
    event.type === "computer.takeover.requested" ||
    event.type === "computer.takeover.granted" ||
    event.type === "computer.takeover.released"
  );
}

function isComputerState(value: unknown): value is ComputerStatus["state"] {
  return computerStates.has(value);
}

export function screenMissing(options: {
  state: ComputerStatus["state"] | undefined;
  runsOnUserMachine: boolean | undefined;
  booting: boolean;
  screenUrlLoaded: boolean;
  embeddedUrl: string | null;
}): boolean {
  return (
    options.state === "running" &&
    !options.runsOnUserMachine &&
    !options.booting &&
    options.screenUrlLoaded &&
    !options.embeddedUrl
  );
}

export function screenReadLoaded(
  issued: ComputerStatus["state"] | undefined,
  current: ComputerStatus["state"] | undefined,
): boolean {
  return issued === "running" && current === "running";
}
