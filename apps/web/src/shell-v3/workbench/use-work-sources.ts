import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useEventListener } from "../../lib/use-event-listener";
import type { Detail, ListResult, Work } from "../../pages/torchling/tasks";
import { getWork, listWork } from "../../pages/torchling/tasks/api";
import type { Checked, Snapshot } from "../../pages/torchling/tasks/workbench-source";
import {
  detailSource,
  directoryVersion,
  returnKey,
  sourceName,
} from "../../pages/torchling/tasks/workbench-source";
import { authorizedList, navigationKey, verifyAccess } from "../navigation-cache";
import { useWorkspace } from "../workspace-context";

export type Scope = "" | "open" | "pending_review" | "returned" | "mine";
type Filter = Exclude<Scope, "mine">;
type Shortcut = Pick<Work, "id" | "title" | "state" | "leadBot" | "revision"> & {
  origin: string;
  mine: boolean;
};
type Page = { items: Shortcut[]; complete: boolean };
type SourceChecks = {
  checked: Checked;
  controller: AbortController;
  pending?: Promise<void>;
};
function assignedToMe(row: Work, uid: string) {
  if (row.state === "open" || row.state === "returned") return row.creator?.id === uid;
  return row.state === "pending_review" && row.reviewer?.id === uid && !!row.currentDeliveryId;
}

// A detail trip may carry only the answer to a source check. Never reuse a title,
// a delivery, or even a negative check after a directory refresh or a new revision.
function useChecked(uid: string, spaceId: string | null, epoch: number, hidden: boolean) {
  const client = useQueryClient();
  const { key } = useLocation();
  const [entry] = useState(key);
  const checked = useMemo<Checked>(() => {
    const saved = client.getQueryData<Snapshot>(returnKey);
    if (
      !hidden &&
      epoch === 0 &&
      saved?.uid === uid &&
      saved.spaceId === spaceId &&
      saved.entry === entry &&
      saved.directory &&
      saved.directory === directoryVersion(client, uid)
    )
      return new Map(saved.checked);
    return new Map();
  }, [client, uid, spaceId, entry, epoch, hidden]);
  const checks = useMemo<SourceChecks>(
    () => ({ checked, controller: new AbortController() }),
    [checked],
  );
  useLayoutEffect(() => {
    client.removeQueries({ queryKey: returnKey, exact: true });
    if (checks.controller.signal.aborted) checks.controller = new AbortController();
    return () => checks.controller.abort();
  }, [client, checks]);
  const remember = (workId: string) => {
    // Returning from detail may change a task's state or authority, even if the
    // list's normal freshness window has not elapsed.
    void client.invalidateQueries({
      queryKey: ["torchling", "shortcuts", uid, spaceId],
      refetchType: "none",
    });
    const directory = directoryVersion(client, uid);
    if (directory && spaceId)
      client.setQueryData<Snapshot>(returnKey, {
        uid,
        spaceId,
        entry: key,
        workId,
        directory,
        checked: new Map(checked),
      });
  };
  return { checks, remember };
}

function useResume() {
  const [hidden, hide] = useState(document.hidden);
  const [epoch, advance] = useState(0);
  const burst = useRef<{ start: number; seen: Set<string> }>(null);
  function suspend() {
    burst.current = null;
    hide(true);
  }
  function resume(event: Event) {
    if (document.hidden) {
      suspend();
      return;
    }
    hide(false);
    // Browser restore signals can arrive in separate event turns. Another
    // background transition or the same signal again always starts a new read.
    const prior = burst.current;
    if (prior && !prior.seen.has(event.type) && Math.abs(event.timeStamp - prior.start) < 500) {
      prior.seen.add(event.type);
      return;
    }
    burst.current = { start: event.timeStamp, seen: new Set([event.type]) };
    advance((value) => value + 1);
  }
  useEventListener(window, "blur", () => {
    burst.current = null;
  });
  useEventListener(window, "pagehide", suspend);
  useEventListener(window, "pageshow", resume);
  useEventListener(window, "focus", resume);
  useEventListener(document, "visibilitychange", resume);
  return { epoch, hidden, refresh: () => advance((value) => value + 1) };
}

function validate(result: ListResult | Detail, uid: string, spaceId: string | null) {
  if (result.me.id !== uid || result.space.id !== spaceId) throw Error("账号或空间已变化");
}
async function readList(
  uid: string,
  spaceId: string | null,
  filter: Filter,
  signal: AbortSignal,
): Promise<Page> {
  const rows = new Map<string, Shortcut>();
  let offset = 0;
  for (;;) {
    const page = await listWork(
      { limit: offset ? 100 : 10, offset: offset || undefined, state: filter || undefined },
      { spaceId, signal },
    );
    signal.throwIfAborted();
    validate(page, uid, spaceId);
    const before = rows.size;
    for (const work of page.items) {
      const { id, title, state, leadBot, revision } = work;
      rows.set(id, {
        id,
        title,
        state,
        leadBot,
        revision,
        origin: sourceName(work),
        mine: assignedToMe(work, uid),
      });
    }
    if (!page.hasMore) {
      return { items: [...rows.values()], complete: page.hasMore === false };
    }
    if (before === rows.size) throw Error("任务分页未推进");
    offset += page.items.length;
  }
}

function resolveOrigin(row: Shortcut, checked: Checked) {
  const previous = checked.get(row.id);
  return previous && previous.revision === row.revision ? previous.origin : row.origin;
}

async function checkSources(
  rows: Shortcut[],
  uid: string,
  spaceId: string | null,
  querySignal: AbortSignal,
  checks: SourceChecks,
) {
  // Filters can change while a batch is running. Its lifetime belongs to the
  // authorization round. Only that round may finish or reuse those four reads.
  const {
    checked,
    controller: { signal },
  } = checks;
  let cursor = 0;
  while (cursor < rows.length) {
    while (checks.pending) await checks.pending;
    querySignal.throwIfAborted();
    signal.throwIfAborted();
    const batch: Shortcut[] = [];
    while (cursor < rows.length && batch.length < 4) {
      const row = rows[cursor++]!;
      const previous = checked.get(row.id);
      if (previous !== null && !row.origin && (!previous || previous.revision !== row.revision))
        batch.push(row);
    }
    if (!batch.length) break;
    checks.pending = Promise.all(
      batch.map(async (row) => {
        const detail = await getWork(row.id, { spaceId, signal });
        signal.throwIfAborted();
        validate(detail, uid, spaceId);
        if (
          detail.work.id !== row.id ||
          (typeof row.revision === "number" && detail.work.revision !== row.revision)
        )
          throw Error("任务已变化");
        checked.set(row.id, detailSource(detail.work));
      }),
    ).then(() => {
      checks.pending = undefined;
    });
    await checks.pending;
  }
  querySignal.throwIfAborted();
  return new Map(rows.map((row) => [row.id, resolveOrigin(row, checked)]));
}

const options = {
  ...verifyAccess,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
} as const;
export function useRecentWork(scope: Scope = "", verify = false) {
  const {
    data: { uid },
    activeSpaceId: spaceId,
  } = useWorkspace();
  const { epoch, hidden, refresh } = useResume();
  const client = useQueryClient();
  const { checks, remember } = useChecked(uid, spaceId, epoch, hidden);
  const checkingDirectory =
    useIsFetching({ queryKey: ["torchling", "directory", uid], exact: true }) > 0;
  const key = ["torchling", "shortcuts", uid, spaceId, navigationKey(uid, spaceId), epoch, hidden];
  // Only an already observed full list may shortcut a filtered read. A previous
  // visit's cached pages must not broaden a new server-side filter.
  const available = client.getQueryCache().find<Page>({
    queryKey: [...key, ""],
    exact: true,
    type: "active",
  })?.state.data;
  const filter = scope === "mine" || available?.complete ? "" : scope;
  const enabled = !!uid && !!spaceId && !hidden;
  const list = useQuery({
    ...options,
    // A foreground re-entry starts a new authorization round. Never reuse a
    // matching local counter from an earlier mount, or cache any detail checks.
    ...(epoch === 0 && !hidden && !verify ? authorizedList : verifyAccess),
    queryKey: [...key, filter],
    enabled,
    queryFn: ({ signal }) => readList(uid, spaceId, filter, signal),
  });
  const reusable = !verify && epoch === 0 && !hidden && !checkingDirectory;
  const page = reusable || (list.isSuccess && !list.isFetching) ? list.data : undefined;
  const origins = useQuery({
    ...options,
    queryKey: [...key, filter, "sources", list.dataUpdatedAt],
    enabled: enabled && verify && !!page,
    staleTime: Infinity,
    refetchOnMount: false,
    queryFn: async ({ signal }) => {
      if (!page) throw Error("列表暂不可用");
      return checkSources(page.items, uid, spaceId, signal, checks);
    },
  });
  const isError = (list.isError && !page) || (verify && origins.isError);
  const isFetching = !enabled || checkingDirectory || !page || (verify && !origins.isSuccess);
  const rows = page?.items;
  const items =
    isError || isFetching
      ? []
      : (rows ?? [])
          .filter(
            (row) =>
              checks.checked.get(row.id) !== null &&
              (scope === "mine" ? row.mine : !scope || row.state === scope),
          )
          .map((row) => {
            const current = checks.checked.get(row.id);
            if (current && current.revision === row.revision)
              return { ...row, origin: current.origin };
            return verify ? { ...row, origin: origins.data?.get(row.id) ?? "" } : row;
          });
  return {
    isError,
    isFetching,
    isRefreshing: !!page && list.isFetching,
    data: { items },
    refetch: refresh,
    remember,
  };
}
