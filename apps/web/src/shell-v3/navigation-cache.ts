import type { QueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

export const authorizedList = {
  meta: { navigationList: true },
  staleTime: 15_000,
  gcTime: 300_000,
  refetchOnMount: "always",
  retry: false,
} as const;
export const verifyAccess = {
  staleTime: 0,
  gcTime: 0,
  refetchOnMount: "always",
  retry: false,
} as const;

type Access = {
  sessionEpoch: number;
  uid: string | null;
  org: string | null;
  permissionEpoch: number;
  blocked: 401 | 403 | null;
};
let access: Access = { sessionEpoch: 0, uid: null, org: null, permissionEpoch: 0, blocked: null };
let start: number | undefined;
let controller = new AbortController();
const listeners = new Set<() => void>();
const cleanup = new Set<() => void>();
const previews = new Set<string>();

export const navigationAccess = () => access;
export function useNavigationAccess() {
  return useSyncExternalStore(subscribe, navigationAccess, navigationAccess);
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function onNavigationReset(listener: () => void) {
  cleanup.add(listener);
  return () => {
    cleanup.delete(listener);
  };
}

export function navigationKey(uid: string | null, space: string | null) {
  const { sessionEpoch, org, permissionEpoch } = access;
  // A single-tenant install can omit activeOrganizationId; the server binds
  // that session to its configured company on this origin.
  const company = org ?? (typeof location === "undefined" ? null : location.origin);
  return { sessionEpoch, uid, org: company, space, permissionEpoch };
}

export function navigationSignal(signal?: AbortSignal | null) {
  if (!access.uid) return signal ?? undefined;
  return signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
}

export function trackPreview(url: string) {
  if (url.startsWith("blob:")) previews.add(url);
  return () => {
    if (previews.delete(url)) URL.revokeObjectURL(url);
  };
}

export function clearNavigationQueries(client: QueryClient) {
  void client.cancelQueries({}, { revert: false, silent: true });
  client.removeQueries();
  client.getMutationCache().clear();
}

function reset(next: Access) {
  // Cover portals too, before either cancellation callbacks or React's commit can run.
  if (listeners.size && typeof document !== "undefined") {
    document.body.setAttribute("data-navigation-reset", "");
  }
  const old = controller;
  try {
    if (access.uid) sessionStorage.removeItem("torchling:workspace-selection:" + access.uid);
    sessionStorage.removeItem("rk:preload-recovery-state");
  } catch {
    // The in-memory boundary also works in storage-restricted tabs.
  }
  access = {
    ...next,
    sessionEpoch: access.sessionEpoch + 1,
    permissionEpoch: access.permissionEpoch + 1,
  };
  controller = new AbortController();
  old.abort();
  if (typeof document !== "undefined") {
    for (const node of document.querySelectorAll('[src^="blob:"], [href^="blob:"]')) {
      const url = node.getAttribute("src") ?? node.getAttribute("href");
      if (url?.startsWith("blob:")) previews.add(url);
    }
  }
  for (const url of previews) URL.revokeObjectURL?.(url);
  previews.clear();
  snapshots.clear();
  for (const listener of cleanup) listener();
  for (const listener of listeners) listener();
}

export function bindNavigationSession(uid: string | null, org: string | null, created?: number) {
  if (access.uid === uid && access.org === org && start === created) return;
  start = created;
  if (!access.sessionEpoch && !access.uid && !access.blocked) {
    access = { ...access, uid, org, sessionEpoch: 1 };
    for (const listener of listeners) listener();
    return;
  }
  reset({ ...access, uid, org, blocked: null });
}

/** Report only refusals from the request's original login. Unknown scope fails closed. */
export function reportNavigationStatus(status: number, epoch = access.sessionEpoch) {
  if (
    (status !== 401 && status !== 403) ||
    !access.uid ||
    epoch !== access.sessionEpoch ||
    access.blocked
  )
    return;
  reset({ ...access, blocked: status });
}

export function invalidateNavigation(epoch = access.sessionEpoch) {
  if (epoch === access.sessionEpoch && !access.blocked) reset(access);
}

// Legacy workspace endpoints do not all expose HTTP status to the calling hooks.
// Install only for the authenticated employee app and only wrap same-origin API reads/writes.
export function guardWorkspaceRequests(report: (status: number, epoch: number) => void) {
  const original = window.fetch;
  const guarded: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input), window.location.href);
    if (url.origin !== window.location.origin) return original.call(window, input, init);
    const epoch = access.sessionEpoch;
    if (
      url.pathname === "/api/auth/sign-out" &&
      (init?.method ?? request?.method)?.toUpperCase() === "POST"
    )
      reportNavigationStatus(401, epoch);
    if (!/^\/api\/(?:v1\/)?torchling(?:\/|$)/.test(url.pathname))
      return original.call(window, input, init);
    const signal = navigationSignal(init?.signal ?? request?.signal);
    const response = await original.call(window, input, { ...init, signal });
    signal?.throwIfAborted();
    if (response.status === 401 || response.status === 403) report(response.status, epoch);
    return response;
  };
  window.fetch = guarded;
  return () => {
    if (window.fetch === guarded) window.fetch = original;
  };
}

type Snapshot = {
  filter?: string;
  expanded?: string[];
  selection?: string;
  anchor?: string;
  top?: number;
  offset?: number;
};
const snapshots = new Map<string, Snapshot>();
export function pageMemory(uid: string, space: string | null, page: string) {
  const epoch = access.sessionEpoch;
  const id = JSON.stringify([navigationKey(uid, space), page]);
  const current = () =>
    epoch === access.sessionEpoch && !access.blocked && (!access.uid || access.uid === uid);
  return {
    read() {
      if (!current()) return;
      const value = snapshots.get(id);
      if (value) {
        snapshots.delete(id);
        snapshots.set(id, value);
        return { ...value };
      }
    },
    save(value: Snapshot) {
      if (!current()) return;
      const next = { ...snapshots.get(id), ...value };
      snapshots.delete(id);
      snapshots.set(id, next);
      for (const key of snapshots.keys()) {
        if (snapshots.size <= 3) break;
        snapshots.delete(key);
      }
    },
  };
}

export function usePageScroll(uid: string, space: string | null, page: string, ready = true) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !ready) return;
    const memory = pageMemory(uid, space, page);
    const saved = memory.read();
    // Do not persist an arbitrary link, search string, token or document URL.
    const rows = () =>
      Array.from(element.querySelectorAll<HTMLElement>('a[href^="/w/"], a[href^="/app/"]'));
    const anchor = (item: HTMLElement) => item.getAttribute("href")?.split(/[?#]/, 1)[0];
    const offset = (row: HTMLElement) =>
      row.getBoundingClientRect().top - element.getBoundingClientRect().top;
    const restore = () => {
      if (!saved?.top) return true;
      const row = saved.anchor && rows().find((item) => anchor(item) === saved.anchor);
      if (row) {
        element.scrollTop += offset(row) - (saved.offset ?? 0);
        return true;
      }
      if (element.scrollHeight - element.clientHeight < saved.top) return false;
      element.scrollTop = saved.top;
      return true;
    };
    const observer = new MutationObserver(() => {
      if (element.scrollTop || restore()) observer.disconnect();
    });
    if (!restore()) observer.observe(element, { subtree: true, childList: true });
    return () => {
      observer.disconnect();
      const row = element.scrollTop ? rows().find((item) => offset(item) >= 0) : undefined;
      memory.save({
        top: element.scrollTop,
        anchor: row && anchor(row),
        offset: row && offset(row),
      });
    };
  }, [uid, space, page, ready]);
  return ref;
}
