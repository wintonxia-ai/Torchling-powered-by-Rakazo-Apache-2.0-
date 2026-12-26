import type { ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { replaceComposerDraft, writeComposerRetryNonce } from "../../lib/composer/composer-draft";
import { useEventListener } from "../../lib/use-event-listener";
import { useKeepAliveActive } from "../KeepAliveHost";
import { readWorkbench } from "./target";
import { useInsight } from "./use-insight";

export type CleanTopicBoundary = {
  generation: number;
  startSeq: number;
  nextMessageSeq: number;
};

export type StoredTopicBoundary = {
  generation: number;
  startSeq: number;
};

export type TopicResetDetail = {
  uid: string;
  spaceId: string;
  botId: string;
  threadId: string;
  generation?: number;
  startSeq?: number;
};

export const TOPIC_RESET_EVENT = "torchling:topic-reset";

const TOPIC_BOUNDARY_STORAGE_PREFIX = "torchling:topic-boundary:v1:";
const LIVE_ROW_PREFIXES = ["progress:", "subagent:", "pending:"];

function contextBoundaryPath(botId: string, threadId: string): string {
  const params = new URLSearchParams({ bot: botId, thread: threadId });
  return `/insights/context?${params}`;
}

function boundaryStorageKey(uid: string, spaceId: string, botId: string, threadId: string): string {
  return `${TOPIC_BOUNDARY_STORAGE_PREFIX}${encodeURIComponent(uid)}:${encodeURIComponent(spaceId)}:${encodeURIComponent(botId)}:${encodeURIComponent(threadId)}`;
}

export function readStoredTopicBoundary(
  uid: string,
  spaceId: string,
  botId: string,
  threadId: string,
): StoredTopicBoundary | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(boundaryStorageKey(uid, spaceId, botId, threadId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTopicBoundary> | null;
    if (
      !parsed ||
      typeof parsed.startSeq !== "number" ||
      !Number.isSafeInteger(parsed.startSeq) ||
      parsed.startSeq <= 0
    ) {
      return null;
    }
    const generation =
      typeof parsed.generation === "number" &&
      Number.isSafeInteger(parsed.generation) &&
      parsed.generation >= 0
        ? parsed.generation
        : 1;
    return { generation, startSeq: parsed.startSeq };
  } catch {
    return null;
  }
}

export function writeStoredTopicBoundary(
  uid: string,
  spaceId: string,
  botId: string,
  threadId: string,
  boundary: StoredTopicBoundary | null,
): void {
  if (typeof window === "undefined") return;
  const key = boundaryStorageKey(uid, spaceId, botId, threadId);
  try {
    if (boundary && Number.isSafeInteger(boundary.startSeq) && boundary.startSeq > 0) {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          generation:
            Number.isSafeInteger(boundary.generation) && boundary.generation >= 0
              ? boundary.generation
              : 1,
          startSeq: boundary.startSeq,
        }),
      );
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }
}

export function isMessageWithinTopicBoundary(
  message: Pick<ThreadMessage, "id" | "seq">,
  startSeq: number,
): boolean {
  if (startSeq <= 0) return true;
  if (LIVE_ROW_PREFIXES.some((prefix) => message.id.startsWith(prefix))) return true;
  return !Number.isFinite(message.seq) || message.seq >= startSeq;
}

/**
 * Slices a thread snapshot to the active clean topic (`seq >= startSeq`) so messages from earlier
 * topics stay archived in the right-hand Context review modal instead of leaking into the main
 * chat transcript after a clean-topic reset or a full page reload.
 */
export function applyTopicBoundaryToSnapshot(
  snapshot: ThreadSnapshot | null,
  startSeq: number | null | undefined,
): ThreadSnapshot | null {
  if (!snapshot || !startSeq || startSeq <= 0) return snapshot;
  const messages = snapshot.messages.filter((message) =>
    isMessageWithinTopicBoundary(message, startSeq),
  );
  const olderCursor =
    snapshot.olderCursor != null && snapshot.olderCursor <= startSeq ? null : snapshot.olderCursor;
  const hasCurrentMessages = messages.some(
    (message) => !LIVE_ROW_PREFIXES.some((prefix) => message.id.startsWith(prefix)),
  );
  const staleFailedRun =
    snapshot.run?.status === "failed" && !hasCurrentMessages && !(snapshot.activeRuns?.length ?? 0);
  const run = staleFailedRun ? null : snapshot.run;
  if (
    messages.length === snapshot.messages.length &&
    olderCursor === snapshot.olderCursor &&
    run === snapshot.run
  ) {
    return snapshot;
  }
  return {
    ...snapshot,
    messages,
    olderCursor,
    run,
  };
}

/**
 * Tracks the active clean-topic `startSeq` for a personal primary Bot thread, combining:
 * 1) synchronous localStorage state (prevents old-message flash on F5 reload),
 * 2) live `TOPIC_RESET_EVENT` notifications (instant switch on button click), and
 * 3) authoritative server boundary from `/insights/context` (shared with the Context panel).
 */
export function useTopicBoundaryStartSeq({
  enabled,
  uid,
  spaceId,
  botId,
  threadId,
}: {
  enabled: boolean;
  uid: string | undefined;
  spaceId: string | undefined;
  botId: string | undefined;
  threadId: string | undefined;
}): number {
  const slotActive = useKeepAliveActive();
  const scope =
    enabled && uid && spaceId && botId && threadId ? { uid, spaceId, botId, threadId } : null;
  const scopeKey = scope
    ? boundaryStorageKey(scope.uid, scope.spaceId, scope.botId, scope.threadId)
    : null;
  const [localBoundary, setLocalBoundary] = useState<{
    key: string;
    generation: number;
    startSeq: number;
    fromEvent: boolean;
  } | null>(() => {
    if (!scope || !scopeKey) return null;
    const stored = readStoredTopicBoundary(scope.uid, scope.spaceId, scope.botId, scope.threadId);
    return stored ? { key: scopeKey, ...stored, fromEvent: false } : null;
  });

  useEventListener(
    slotActive && typeof window !== "undefined" ? (window as EventTarget) : null,
    TOPIC_RESET_EVENT,
    (event) => {
      if (!scope || !scopeKey) return;
      const detail = (event as CustomEvent<TopicResetDetail>).detail;
      if (
        detail.uid !== scope.uid ||
        detail.botId !== scope.botId ||
        detail.threadId !== scope.threadId ||
        (detail.spaceId && detail.spaceId !== scope.spaceId)
      ) {
        return;
      }
      const nextStartSeq =
        typeof detail.startSeq === "number" && detail.startSeq > 0 ? detail.startSeq : 0;
      const nextGeneration =
        typeof detail.generation === "number" && detail.generation >= 0
          ? detail.generation
          : nextStartSeq > 0
            ? 1
            : 0;
      setLocalBoundary({
        key: scopeKey,
        generation: nextGeneration,
        startSeq: nextStartSeq,
        fromEvent: true,
      });
    },
  );

  const insight = useInsight<{
    conversationId?: string;
    boundary?: CleanTopicBoundary;
  }>(
    {
      uid: scope?.uid ?? "",
      bot: scope?.botId ?? "",
      thread: scope?.threadId,
    },
    "context",
    undefined,
    Boolean(scope),
  );

  const envelope = insight.data;
  const serverBoundary =
    scope &&
    envelope &&
    (!envelope.uid || envelope.uid === scope.uid) &&
    (!envelope.botId || envelope.botId === scope.botId) &&
    (!envelope.data?.conversationId || envelope.data.conversationId === scope.threadId) &&
    envelope.data?.boundary &&
    typeof envelope.data.boundary.startSeq === "number"
      ? envelope.data.boundary
      : null;

  const isFetching = Boolean((insight as { isFetching?: boolean }).isFetching);
  const localForScope =
    scope && scopeKey
      ? localBoundary?.key === scopeKey
        ? localBoundary
        : (() => {
            const stored = readStoredTopicBoundary(
              scope.uid,
              scope.spaceId,
              scope.botId,
              scope.threadId,
            );
            return stored ? { key: scopeKey, ...stored, fromEvent: false } : null;
          })()
      : null;

  const scopeUid = scope?.uid;
  const scopeSpaceId = scope?.spaceId;
  const scopeBotId = scope?.botId;
  const scopeThreadId = scope?.threadId;
  const serverGen = serverBoundary?.generation;
  const serverStartSeq = serverBoundary?.startSeq;
  const localGen = localForScope?.generation;
  const localStartSeq = localForScope?.startSeq;
  const localFromEvent = localForScope?.fromEvent;

  useEffect(() => {
    if (
      !scopeUid ||
      !scopeSpaceId ||
      !scopeBotId ||
      !scopeThreadId ||
      !scopeKey ||
      serverGen === undefined ||
      serverStartSeq === undefined ||
      isFetching
    ) {
      return;
    }
    if (serverStartSeq > 0) {
      if (
        localGen === undefined ||
        localStartSeq === undefined ||
        serverGen > localGen ||
        (serverGen === localGen && serverStartSeq >= localStartSeq)
      ) {
        writeStoredTopicBoundary(scopeUid, scopeSpaceId, scopeBotId, scopeThreadId, {
          generation: serverGen,
          startSeq: serverStartSeq,
        });
        setLocalBoundary((prev) =>
          prev?.key === scopeKey &&
          prev.generation === serverGen &&
          prev.startSeq === serverStartSeq &&
          !prev.fromEvent
            ? prev
            : {
                key: scopeKey,
                generation: serverGen,
                startSeq: serverStartSeq,
                fromEvent: false,
              },
        );
      }
    } else if (serverGen === 0 && !localFromEvent) {
      writeStoredTopicBoundary(scopeUid, scopeSpaceId, scopeBotId, scopeThreadId, null);
      setLocalBoundary((prev) => (prev?.key === scopeKey ? null : prev));
    }
  }, [
    isFetching,
    localFromEvent,
    localGen,
    localStartSeq,
    scopeBotId,
    scopeKey,
    scopeSpaceId,
    scopeThreadId,
    scopeUid,
    serverGen,
    serverStartSeq,
  ]);

  if (!scope) return 0;
  if (localForScope && serverBoundary) {
    if (isFetching) return Math.max(localForScope.startSeq, serverBoundary.startSeq);
    if (serverBoundary.generation > localForScope.generation) {
      return Math.max(0, serverBoundary.startSeq);
    }
    if (serverBoundary.generation === localForScope.generation) {
      return Math.max(localForScope.startSeq, serverBoundary.startSeq);
    }
    if (
      serverBoundary.generation === 0 &&
      serverBoundary.startSeq === 0 &&
      !localForScope.fromEvent
    ) {
      return 0;
    }
    return localForScope.startSeq;
  }
  if (serverBoundary) return Math.max(0, serverBoundary.startSeq);
  if (localForScope) return localForScope.startSeq;
  return 0;
}

export function dispatchTopicReset(detail: TopicResetDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<TopicResetDetail>(TOPIC_RESET_EVENT, { detail }));
}

async function readBoundary(
  uid: string,
  botId: string,
  threadId: string,
): Promise<CleanTopicBoundary> {
  const envelope = await readWorkbench<{
    uid: string;
    data?: { boundary?: CleanTopicBoundary };
  }>(uid, contextBoundaryPath(botId, threadId));
  const boundary = envelope?.data?.boundary;
  if (!boundary) throw new Error("当前会话不支持新开干净会话");
  return boundary;
}

/**
 * Opens a fresh topic boundary on the existing thread (`POST .../new-topic`) without deleting
 * audit `messages`/`events`. If a run is active/stuck (or if the server responds 409), stops the
 * run via `stopRun()` first, reloads the latest boundary, and retries cleanly.
 */
export async function openCleanTopic({
  uid,
  spaceId,
  botId,
  threadId,
  running = false,
  stopRun,
  boundary: initialBoundary,
  requestId,
  fetchBoundary,
}: {
  uid: string;
  spaceId: string;
  botId: string;
  threadId: string;
  running?: boolean;
  stopRun: () => Promise<unknown>;
  boundary?: CleanTopicBoundary;
  requestId?: string;
  fetchBoundary?: () => Promise<CleanTopicBoundary>;
}): Promise<{ generation: number; startSeq: number }> {
  const loadBoundary = fetchBoundary ?? (() => readBoundary(uid, botId, threadId));
  let stopped = false;

  if (running) {
    await stopRun();
    stopped = true;
  }

  let current = !stopped && initialBoundary ? initialBoundary : await loadBoundary();

  // Already at a clean empty topic boundary: avoid a guaranteed 409 from `open_topic`.
  if (current.nextMessageSeq <= current.startSeq) {
    return {
      generation: current.generation,
      startSeq: current.startSeq,
    };
  }

  const post = (target: CleanTopicBoundary, id: string) =>
    fetch(`/api/v1/torchling/workbench/threads/${encodeURIComponent(threadId)}/new-topic`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
      body: JSON.stringify({
        botId,
        expectedVersion: target.generation,
        nextMessageSeq: target.nextMessageSeq,
        requestId: id,
      }),
    });

  const firstRequestId = requestId ?? crypto.randomUUID();
  let res = await post(current, firstRequestId);

  // 409 rescue: stop any stuck/active run, refresh boundary, and retry once.
  if (res.status === 409) {
    if (!stopped) {
      await stopRun();
      stopped = true;
    }
    const latest = await loadBoundary().catch(() => current);
    if (latest.nextMessageSeq <= latest.startSeq) {
      return {
        generation: latest.generation,
        startSeq: latest.startSeq,
      };
    }
    const changed =
      latest.generation !== current.generation || latest.nextMessageSeq !== current.nextMessageSeq;
    current = latest;
    res = await post(current, changed ? crypto.randomUUID() : firstRequestId);
  }

  if (!res.ok) {
    throw new Error(res.status === 409 ? "请先停止运行或刷新会话" : "当前会话不可用");
  }
  const payload = (await res.json().catch(() => ({}))) as {
    generation?: number;
    startSeq?: number;
  };
  return {
    generation: payload.generation ?? current.generation + 1,
    startSeq: payload.startSeq ?? current.nextMessageSeq,
  };
}

/**
 * Smoothly resets local draft, delivery/insights/workbench query caches, persists the active topic
 * boundary so F5 reloads stay clean, and notifies the active chat area without `location.reload()`.
 */
export function finishCleanTopicReset({
  client,
  uid,
  spaceId,
  botId,
  threadId,
  generation,
  startSeq,
}: {
  client: QueryClient;
  uid: string;
  spaceId: string;
  botId: string;
  threadId: string;
  generation?: number;
  startSeq?: number;
}): void {
  const nextBoundary =
    typeof startSeq === "number" && startSeq > 0 ? { generation: generation ?? 1, startSeq } : null;
  writeStoredTopicBoundary(uid, spaceId, botId, threadId, nextBoundary);
  replaceComposerDraft(`bot:${botId}`, "", []);
  writeComposerRetryNonce(`bot:${botId}`, null);
  client.removeQueries({
    queryKey: ["torchling", "thread-delivery", uid, spaceId, botId, threadId],
  });
  client.setQueriesData({ queryKey: ["torchling", "insights", uid, botId] }, (old: unknown) => {
    if (!old || typeof old !== "object" || !("data" in old)) return old;
    const envelope = old as {
      data?: {
        conversationId?: string;
        boundary?: CleanTopicBoundary;
        topics?: unknown[];
      };
    };
    if (
      !envelope.data?.boundary ||
      (envelope.data.conversationId && envelope.data.conversationId !== threadId)
    ) {
      return old;
    }
    return {
      ...envelope,
      data: {
        ...envelope.data,
        boundary: nextBoundary
          ? {
              ...envelope.data.boundary,
              generation: nextBoundary.generation,
              startSeq: nextBoundary.startSeq,
              nextMessageSeq: Math.max(
                envelope.data.boundary.nextMessageSeq,
                nextBoundary.startSeq,
              ),
            }
          : {
              ...envelope.data.boundary,
              generation: 0,
              startSeq: 0,
              nextMessageSeq: 0,
            },
        topics: [],
      },
    };
  });
  void client.invalidateQueries({ queryKey: ["torchling", "insights", uid, botId] });
  void client.invalidateQueries({ queryKey: ["torchling", "workbench", uid] });
  dispatchTopicReset({ uid, spaceId, botId, threadId, generation, startSeq });
}
