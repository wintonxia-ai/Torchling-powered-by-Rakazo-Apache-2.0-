import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryUserId } from "../../../../lib/query/query";
import { useEventListener } from "../../../../lib/use-event-listener";
import { reportNavigationStatus } from "../../../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import { request, WorkApiError } from "../api";
import type {
  ConversationTarget,
  Draft,
  IntentResult,
  Mechanism,
  Overview,
  OverviewItem,
} from "../types";

export type LiveOverviewItem = OverviewItem & {
  statusNote?: string | null;
  parked?: boolean;
  followupRoutineId?: string | null;
  isPersonalLightweight?: boolean;
  assigneeId?: string;
  reviewerId?: string;
  aiWorkId?: string | null;
  reviewer?: { id: string; name: string };
};

export function isPersonalLightweightTask(
  item: {
    isPersonalLightweight?: boolean;
    allowedActions?: readonly string[];
    quick?: boolean;
    assigneeId?: string;
    reviewerId?: string;
    aiWorkId?: string | null;
    assignee?: { id: string } | null;
    reviewer?: { id: string } | null;
  },
  _uid?: string | null,
) {
  if (item.isPersonalLightweight === true) return true;
  const actions = item.allowedActions ?? [];
  return actions.includes("complete") || actions.includes("reopen");
}

export function workMessage(error: unknown) {
  if (!(error instanceof WorkApiError)) return "暂时无法读取，请重试。";
  const known: Record<string, string> = {
    BOARD_ITEM_CLAIMED: "分工已被领取，请核对最新占用情况。",
    SEAL_QUORUM_INCOMPLETE: "缺独立判断，双方锁稿后才可开封。",
    SELF_SIGN_OR_DISPUTE_PARTY_FORBIDDEN: "请改派未参与制作或争议的独立成员。",
    PLACEHOLDER_CRITERIA_FORBIDDEN: "请填写可核验的验收标准。",
  };
  return (
    known[error.code ?? ""] ??
    ([401, 403, 404].includes(error.status)
      ? "无法访问，请重新选择空间或任务。"
      : error.status === 409
        ? "版本已变化，请刷新后核对。"
        : "操作未完成，请核对内容后重试。")
  );
}

export function writeWork<T>(
  spaceId: string,
  path: string,
  input: object,
  method: "POST" | "PATCH" | "DELETE" = "POST",
) {
  return request<T>(path, { method, body: JSON.stringify(input) }, { spaceId });
}

export function deleteQuickWork(spaceId: string, workId: string) {
  return writeWork<{ ok: true; workId: string; deleted: true }>(
    spaceId,
    "/quick/" + encodeURIComponent(workId),
    { spaceId },
    "DELETE",
  );
}

export function completeQuickWork(spaceId: string, workId: string) {
  return writeWork<{ ok: true; workId: string }>(
    spaceId,
    "/quick/" + encodeURIComponent(workId) + "/state",
    { action: "complete" },
  );
}

export function reopenQuickWork(spaceId: string, workId: string) {
  return writeWork<{ ok: true; workId: string }>(
    spaceId,
    "/quick/" + encodeURIComponent(workId) + "/state",
    { action: "reopen" },
  );
}

function defaultQuickDueLocal() {
  const due = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}T${pad(due.getHours())}:${pad(due.getMinutes())}`;
}

export function convertDecisionToQuickWork(
  spaceId: string,
  input: {
    requestId: string;
    title: string;
    assigneeId: string;
    decisionId?: string;
    liveMeetingDecisionId?: string;
  },
) {
  const title = input.title.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!title) throw new WorkApiError("决议摘要为空，无法生成任务。", 400);
  return writeWork<{ workId: string }>(spaceId, "/quick", {
    requestId: input.requestId,
    title,
    spaceId,
    assigneeId: input.assigneeId,
    reviewerId: input.assigneeId,
    dueAt: defaultQuickDueLocal(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    decisionId: input.liveMeetingDecisionId ? undefined : input.decisionId,
    liveMeetingDecisionId: input.liveMeetingDecisionId,
  });
}

export function startIntent(draft: Draft, idempotencyKey: string, collabMechanism: Mechanism) {
  const { spaceId, source, title, objective, scope, deliverable, leadBotId, criteria, reviewerId } =
    draft;
  return writeWork<IntentResult>(spaceId, "-intents", {
    // A manual intent has no thread to resolve its space. The intake schema
    // explicitly accepts this selection, unlike the other strict write bodies.
    ...(source ? {} : { spaceId }),
    source: source ? { threadId: source.threadId, messageId: source.messageId } : null,
    title,
    objective,
    scope,
    deliverable,
    leadBotId,
    idempotencyKey,
    collabMechanism,
    criteria: criteria || null,
    reviewerId: reviewerId || null,
    originKind: source ? "managed_group" : "manual",
  });
}
export function completeIntent(
  spaceId: string,
  id: string,
  intentRevision: number,
  { criteria, reviewerId }: { criteria?: string; reviewerId?: string },
) {
  return writeWork<IntentResult>(
    spaceId,
    "-intents/" + encodeURIComponent(id) + "/requirements",
    { intentRevision, criteria, reviewerId },
    "PATCH",
  );
}
export function appendSupplement(
  spaceId: string,
  id: string,
  requestId: string,
  diffSummary: string,
  expectedRevision: number,
  target: ConversationTarget,
  linkManual = false,
) {
  if (target.spaceId && target.spaceId !== spaceId)
    throw new WorkApiError("会话与任务空间不一致。", 400);
  if (
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 1 ||
    (linkManual && !target.messageId)
  )
    throw new WorkApiError("请重新核对任务版本与关联消息。", 400);
  return writeWork<{ ok: true; supplementVersion: number; replayed: boolean }>(
    spaceId,
    "/" + encodeURIComponent(id) + "/supplements",
    {
      requestId,
      expectedRevision,
      diffSummary,
      threadId: target.threadId,
      messageId: target.messageId,
      linkManual: linkManual || undefined,
    },
  );
}
type CollabWrite =
  | ["seal", { dispatchId: string; slotKey: string; body: string; draftVersion: string }]
  | [
      "unseal",
      {
        dispatchId: string;
        decisionKind: "unseal" | "switch_public_review";
        targetVersion: string;
      },
    ]
  | [
      "unseal",
      {
        dispatchId: string;
        decisionKind: "exposure_detected";
        targetVersion: string;
        exposure: { bot: string; channel: string };
      },
    ]
  | ["claim", { dispatchId: string; slotKey: string; boardVersion: number }];
export function collabAction(spaceId: string, id: string, ...[action, payload]: CollabWrite) {
  const base = "/" + encodeURIComponent(id) + "/collab/";
  const { dispatchId } = payload;
  if (!dispatchId?.trim()) throw new WorkApiError("请重新读取派发批次。", 400);
  if (action === "claim") {
    const { slotKey, boardVersion } = payload;
    if (!slotKey?.trim() || !Number.isInteger(boardVersion) || boardVersion < 1)
      throw new WorkApiError("请重新读取分工板。", 400);
    return writeWork<unknown>(spaceId, base + "board/" + encodeURIComponent(slotKey) + "/claim", {
      dispatchId,
      boardVersion,
    });
  }
  if (action === "seal") {
    const { slotKey, body, draftVersion } = payload;
    if (!slotKey?.trim() || !body?.trim() || !draftVersion?.trim())
      throw new WorkApiError("请核对锁稿版本。", 400);
    return writeWork<unknown>(spaceId, base + action, { dispatchId, slotKey, body, draftVersion });
  }
  const { decisionKind, targetVersion } = payload;
  if (!targetVersion?.trim()) throw new WorkApiError("请核对开封版本。", 400);
  return writeWork<unknown>(spaceId, base + action, {
    dispatchId,
    decisionKind,
    targetVersion,
    exposure: decisionKind === "exposure_detected" ? payload.exposure : undefined,
  });
}

class ChangedSelection extends WorkApiError {
  constructor(readonly remaining: Overview["visibleSpaces"]) {
    super("请重新选择空间。", 403);
  }
}

export async function getWorkOverview(filters: URLSearchParams, signal: AbortSignal) {
  let result: Overview;
  try {
    result = await request<Overview>("-overview?" + filters, undefined, {
      signal,
      global: true,
    });
  } catch (error) {
    if (error instanceof WorkApiError && (error.status === 401 || error.status === 403))
      reportNavigationStatus(error.status);
    throw error;
  }
  signal.throwIfAborted();
  const spaces = new Set(result.visibleSpaces?.map((s) => s.id));
  const selected = filters.getAll("spaceId");
  if (
    !result.ok ||
    result.spaceRevoked ||
    [...result.items, ...(result.needsMe ?? [])].some(
      (item) =>
        !spaces.has(item.spaceId) ||
        !item.allowedActions.includes("view") ||
        (selected.length && !selected.includes(item.spaceId)),
    ) ||
    result.groups.some(
      (g) => !spaces.has(g.spaceId) || (selected.length && !selected.includes(g.spaceId)),
    )
  )
    throw new WorkApiError("请重新选择空间。", 403);
  // Never render rows or counts for a stale filter. Only the authorized intersection
  // may still be offered as a target for a new task.
  if (selected.some((s) => !spaces.has(s)))
    throw new ChangedSelection(result.visibleSpaces.filter((s) => selected.includes(s.id)));
  return result;
}

// The shell refreshes the account directory after a committed roster notification.
// Re-read through the authenticated work API. The notification contains no task data.
export function useWorkChanges(reload: () => void) {
  const client = useQueryClient(),
    uid = useQueryUserId();
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        const [root, name, who] = event.query.queryKey;
        if (root === "torchling" && name === "directory" && who === uid) reload();
      }),
    [client, uid, reload],
  );
}

type OverviewPage = {
  key: string;
  uid: string | null;
  data?: Overview;
  error?: string;
  remaining?: Overview["visibleSpaces"];
  denied?: boolean;
  fetching?: boolean;
};

function sameUserSnapshot(
  page: OverviewPage | undefined,
  uid: string | null,
): page is OverviewPage & { data: Overview } {
  return !!page && page.uid === uid && !!uid && !!page.data && !page.denied;
}

// Re-read the authorized range as a unit. Never append fresh counts to a cached first page.
export function useOverview(search: string, depth = 1, anchor?: string) {
  const [version, bump] = useState(0);
  const reload = useCallback(() => bump((v) => v + 1), []);
  const uid = useQueryUserId();
  useWorkChanges(reload);
  const key = JSON.stringify([uid, search, depth, anchor, version]);
  const [page, set] = useState<OverviewPage>();
  const generation = useRef(0);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") reload();
  });
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) reload();
  });
  useEventListener(window, "focus", reload);
  useEventListener(window, "online", reload);
  useLiveRefresh(
    reload,
    () => {
      generation.current++;
      set({ key, uid, denied: true, error: "访问范围已变化，请重新选择空间。" });
    },
    "execution",
  );
  useEffect(() => {
    // Same uid keeps the last authorized snapshot while the next filter or silent
    // refresh is in flight. A uid change, empty search, or prior deny drops it now.
    set((prev) =>
      search && sameUserSnapshot(prev, uid)
        ? { key, uid, data: prev.data, fetching: true }
        : undefined,
    );
    if (!search) return;
    const current = ++generation.current;
    const controller = new AbortController();
    const params = new URLSearchParams(search);
    const rows = new Map<string, OverviewItem>();
    const seen = new Set<string>();
    async function run() {
      let previous: string | undefined;
      for (let i = 1; ; i++) {
        const data = await getWorkOverview(params, controller.signal);
        if (generation.current !== current) return;
        const identity = JSON.stringify([data.visibleSpaces, data.counts, data.groups]);
        if (previous && previous !== identity) throw new WorkApiError("请刷新。", 409);
        previous = identity;
        for (const item of data.items) rows.set(item.workId, item);
        if (!data.nextCursor || (i >= depth && (!anchor || rows.has(anchor)))) {
          set({
            key,
            uid,
            data: { ...data, items: [...rows.values()] },
            fetching: false,
          });
          return;
        }
        if (seen.has(data.nextCursor) || !data.items.length) throw Error("分页未推进");
        seen.add(data.nextCursor);
        params.set("cursor", data.nextCursor);
      }
    }
    void run().catch((error) => {
      if (!controller.signal.aborted && current === generation.current)
        set({
          key,
          uid,
          remaining: error instanceof ChangedSelection ? error.remaining : undefined,
          denied: error instanceof WorkApiError && [401, 403].includes(error.status),
          fetching: false,
          error:
            error instanceof WorkApiError && error.status >= 500 && error.status < 600
              ? "任务服务暂时不可用，请稍后点击重试"
              : error instanceof WorkApiError && error.status === 404
                ? "任务服务暂不可用，请重试或联系管理员"
                : workMessage(error),
        });
    });
    return () => controller.abort();
  }, [key, search, depth, anchor, uid]);
  if (page?.key === key)
    return {
      data: page.data,
      error: page.error,
      remaining: page.remaining,
      denied: page.denied,
      fetching: page.fetching === true,
      reload,
    };
  // First paint after a same-uid key change still holds the previous snapshot.
  if (search && sameUserSnapshot(page, uid)) return { data: page.data, fetching: true, reload };
  return { fetching: Boolean(search), reload };
}
