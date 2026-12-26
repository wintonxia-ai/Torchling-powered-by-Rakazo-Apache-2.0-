import type { QueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { Directory } from "./directory";
import type { Roster } from "./workbench/target";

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
export function keepScopedData(...scopes: (string | null | undefined)[]) {
  return <T>(previousData: T | undefined, previousQuery?: { queryKey: readonly unknown[] }) =>
    previousData !== undefined &&
    scopes.length > 0 &&
    scopes.every((scope) => typeof scope === "string" && scope.length > 0) &&
    navigationAccess().uid !== null &&
    !navigationAccess().blocked &&
    scopes.every((scope) => previousQuery?.queryKey.includes(scope))
      ? previousData
      : undefined;
}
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

// A roster signal can arrive before the archive RPC returns. Limit the
// exception to this tab's pending removal of this one private Bot.
const archiving = new Set<string>();
type DissolveHold = { spaceId: string; botIds: Set<string> };
const dissolvingOrgs = new Map<string, DissolveHold>();
onNavigationReset(() => {
  archiving.clear();
  dissolvingOrgs.clear();
});
export function isArchiving(uid: string, botId: string) {
  return archiving.has(JSON.stringify([access.sessionEpoch, uid, botId]));
}
function dissolveKey(uid: string, teamId: string) {
  return JSON.stringify([access.sessionEpoch, uid, teamId]);
}
export function beginDissolveAiOrg(
  uid: string,
  teamId: string,
  spaceId: string,
  botIds: Iterable<string> = [],
) {
  dissolvingOrgs.set(dissolveKey(uid, teamId), { spaceId, botIds: new Set(botIds) });
}
export function endDissolveAiOrg(uid: string, teamId: string) {
  dissolvingOrgs.delete(dissolveKey(uid, teamId));
}
function dissolvingHold(uid: string) {
  const holds: DissolveHold[] = [];
  for (const [key, hold] of dissolvingOrgs) {
    const parsed = JSON.parse(key) as [number, string, string];
    if (parsed[0] === access.sessionEpoch && parsed[1] === uid) holds.push(hold);
  }
  return holds;
}
export function isDissolvingSpace(uid: string, spaceId: string) {
  return dissolvingHold(uid).some((hold) => hold.spaceId === spaceId);
}
export function isDissolvingBot(uid: string, botId: string) {
  return dissolvingHold(uid).some((hold) => hold.botIds.has(botId));
}

export async function archivePrivateBot(
  client: QueryClient,
  uid: string,
  spaceId: string,
  botId: string,
  save: () => Promise<unknown>,
  publish?: (nextId?: string) => void,
) {
  const key = JSON.stringify([access.sessionEpoch, uid, botId]);
  const filters = {
    predicate: ({ queryKey: [path, params] }: { queryKey: readonly unknown[] }) => {
      if (!Array.isArray(path) || path[0] !== "user:" + uid || path[1] !== "space:" + spaceId)
        return false;
      const input = params && typeof params === "object" && "input" in params ? params.input : null;
      return !!input && typeof input === "object" && "botId" in input && input.botId === botId;
    },
  };
  archiving.add(key);
  try {
    await client.cancelQueries(filters);
    if (!archiving.has(key)) return;
    await save();
    if (!archiving.has(key)) return;
    client.removeQueries(filters);
    const roster = ["torchling", "workbench", uid];
    const directory = ["torchling", "directory", uid];
    for (const queryKey of [directory, roster])
      void client.cancelQueries({ queryKey, exact: true });
    const fresh = client.setQueryData<Directory>(
      directory,
      (old) =>
        old && {
          ...old,
          bots: old.bots.filter((item) => item.id !== botId),
        },
    );
    client.setQueryData<Roster>(
      roster,
      (old) =>
        old && {
          ...old,
          personal: old.personal.filter((item) => item.botId !== botId || item.spaceId !== spaceId),
        },
    );
    const next = fresh?.bots.find((item) => item.isMain) ?? fresh?.bots[0];
    publish?.(next?.id);
    for (const queryKey of [
      directory,
      roster,
      ["org-studio", uid, spaceId, "roster"],
      [[`user:${uid}`, `space:${spaceId}`, "bots", "list"]],
    ])
      void client.invalidateQueries({ queryKey });
  } finally {
    archiving.delete(key);
  }
}

export const gatewayRejection = "请求被安全网关拦截，请检查内容格式后重试。";

export function isJsonResponse(response: Response) {
  return (
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json"
  );
}

// An object-level refusal does not invalidate the login. Only the session
// and directory probes can establish global access loss from a plain FORBIDDEN.
export async function revokedAccess(response: Response, path: string, method: string) {
  if (
    response.status !== 403 ||
    !isJsonResponse(response) ||
    [
      "/rpc/threads/send",
      "/rpc/threads/sendWithRoutines",
      "/rpc/links/favicon",
      "/rpc/links/preview",
    ].includes(path)
  )
    return false;
  let body: unknown;
  try {
    body = await response.clone().json();
  } catch {
    return false;
  }
  if (!body || typeof body !== "object") return false;
  const error = "json" in body ? body.json : body;
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : "error" in error ? error.error : null;
  if (code === "ACCOUNT_DEACTIVATED" || code === "SESSION_REVOKED" || code === "MEMBERSHIP_REVOKED")
    return true;
  const directory = method === "GET" && /^\/api\/(?:v1\/)?torchling\/workspaces$/.test(path);
  return (
    code === "FORBIDDEN" &&
    (directory ||
      ["/rpc/me", "/rpc/bootstrap", "/rpc/spaces/list", "/rpc/organizations/list"].includes(path))
  );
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
    if (response.status === 401) report(401, epoch);
    if (
      response.status === 403 &&
      (await revokedAccess(response, url.pathname, init?.method ?? request?.method ?? "GET"))
    ) {
      signal?.throwIfAborted();
      reportNavigationStatus(403, epoch);
    }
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
