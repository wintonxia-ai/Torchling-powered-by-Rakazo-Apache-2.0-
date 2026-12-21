import type { QueryClient } from "@tanstack/react-query";
import type { Detail, Work, WorkDetailBody } from "./types";

// A null entry is unavailable (pending or rejected). A verified task with no
// visible relationship has a revision and an empty origin instead.
export type Checked = Map<string, { revision: number; origin: string } | null>;
export type WorkbenchTarget = { uid: string; spaceId: string; entry: string; workId: string };
export type Snapshot = WorkbenchTarget & { directory: string; checked: Checked };
export const returnKey = ["torchling", "workbench-return"];

export function directoryVersion(client: QueryClient, uid: string) {
  const state = client.getQueryState(["torchling", "directory", uid]);
  if (state?.fetchStatus !== "idle" || state.status !== "success" || state.isInvalidated) return "";
  return `${state.dataUpdatedAt}/${state.dataUpdateCount}`;
}

export function sourceName(work: Work) {
  const source = "source" in work ? work.source : null;
  if ("source" in work && source === null) return "";
  if (typeof work.sourceLabel === "string" && work.sourceLabel.trim())
    return work.sourceLabel.trim();
  if (typeof source === "string") return source.trim();
  return groupOrigin(source);
}

function groupOrigin(source: unknown) {
  if (
    source &&
    typeof source === "object" &&
    "threadId" in source &&
    "messageId" in source &&
    typeof source.threadId === "string" &&
    source.threadId.trim() &&
    typeof source.messageId === "string" &&
    source.messageId.trim()
  )
    return "群消息";
  return "";
}

// Only a visible pair in a detail response proves a group association.
// Never copy the pair itself or prefer a stale list label over an explicit null.
export function detailSource(work: WorkDetailBody) {
  const origin = groupOrigin(work.source);
  if (work.source !== null && !origin) throw Error("无法核实任务来源。");
  return { revision: work.revision, origin };
}

export function discardSource(client: QueryClient, target: WorkbenchTarget) {
  const saved = client.getQueryData<Snapshot>(returnKey);
  if (
    !saved ||
    saved.uid !== target.uid ||
    saved.spaceId !== target.spaceId ||
    saved.entry !== target.entry ||
    saved.workId !== target.workId ||
    !saved.directory ||
    saved.directory !== directoryVersion(client, target.uid)
  )
    return;
  const checked = new Map(saved.checked);
  checked.set(target.workId, null);
  return client.setQueryData<Snapshot>(returnKey, { ...saved, checked });
}

// Compare by identity: only the pending snapshot for this read can be completed.
export function recordDetailSource(
  client: QueryClient,
  target: WorkbenchTarget,
  pending: Snapshot | undefined,
  result: Detail,
) {
  if (
    result.me.id !== target.uid ||
    result.space.id !== target.spaceId ||
    result.work.id !== target.workId
  )
    throw Error("账号、空间或任务已变化，请重新打开任务。");
  if (!pending) return;
  if (
    client.getQueryData(returnKey) !== pending ||
    directoryVersion(client, target.uid) !== pending.directory
  )
    throw Error("工作台授权已变化，请重新打开任务。");
  const checked = new Map(pending.checked);
  checked.set(target.workId, detailSource(result.work));
  client.setQueryData<Snapshot>(returnKey, { ...pending, checked });
}
