import type { QueryClient } from "@tanstack/react-query";
import { replaceComposerDraft, writeComposerRetryNonce } from "../../lib/composer/composer-draft";
import { readWorkbench } from "./target";
import { route } from "./use-insight";

export type CleanTopicBoundary = {
  generation: number;
  startSeq: number;
  nextMessageSeq: number;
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
  }>(uid, route({ uid, bot: botId, thread: threadId }, "context"));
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
 * Smoothly resets local draft, delivery/insights/workbench query caches, and notifies the active
 * chat area to refresh its thread snapshot without any full-page `window.location.reload()`.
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
  replaceComposerDraft(`bot:${botId}`, "", []);
  writeComposerRetryNonce(`bot:${botId}`, null);
  client.removeQueries({
    queryKey: ["torchling", "thread-delivery", uid, spaceId, botId, threadId],
  });
  void client.invalidateQueries({ queryKey: ["torchling", "insights", uid, botId] });
  void client.invalidateQueries({ queryKey: ["torchling", "workbench", uid] });
  dispatchTopicReset({ uid, spaceId, botId, threadId, generation, startSeq });
}
