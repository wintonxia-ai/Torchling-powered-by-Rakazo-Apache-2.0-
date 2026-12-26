import type { ReactNode } from "react";
import { createContext, Suspense, useContext, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { ErrorBoundary, SectionLoadFailed } from "../components/ErrorBoundary";
import { lazyComponent } from "../lib/platform/preload-recovery";
import { onNavigationReset, useNavigationAccess } from "./navigation-cache";
import { retiredSpaceTarget } from "./registry";
import { sectionLoaders } from "./section-loaders";
import { useWorkspace } from "./workspace-context";

export type KeepAliveSlotId = "workbench" | "messages" | "space";

export type KeepAliveRouteSnapshot = {
  pathname: string;
  search: string;
  params: URLSearchParams;
  pathParams: Readonly<Record<string, string | undefined>>;
  route: string;
  activeSpaceId: string | null;
};

type SlotMemory = {
  host: boolean;
  active: boolean;
  snapshot: KeepAliveRouteSnapshot | null;
};

const SPACE_MODULE_TABS = new Set(["board", "artifacts", "knowledge", "usage"]);
const TakeoverContext = createContext(false);
const SlotContext = createContext<SlotMemory>({ host: false, active: true, snapshot: null });

const LazyMessages = lazyComponent(sectionLoaders.messages);
const LazyWorkbench = lazyComponent(sectionLoaders.workbench);
const LazySpaceMatrix = lazyComponent(sectionLoaders.space);

export function useKeepAliveActive() {
  return useContext(SlotContext).active;
}

export function useKeepAliveTakeover() {
  return useContext(TakeoverContext);
}

function liveSnapshot(
  pathname: string,
  search: string,
  params: URLSearchParams,
  pathParams: Readonly<Record<string, string | undefined>>,
  route: string,
  activeSpaceId: string | null,
): KeepAliveRouteSnapshot {
  return {
    pathname,
    search,
    params: new URLSearchParams(params),
    pathParams: { ...pathParams },
    route,
    activeSpaceId,
  };
}

export function useKeepAliveRouteSnapshot(): KeepAliveRouteSnapshot {
  const memory = useContext(SlotContext);
  const location = useLocation();
  const [params] = useSearchParams();
  const pathParams = useParams();
  const { route, activeSpaceId } = useWorkspace();
  if (!memory.host || memory.active || !memory.snapshot) {
    return liveSnapshot(
      location.pathname,
      location.search,
      params,
      pathParams,
      route,
      activeSpaceId,
    );
  }
  return memory.snapshot;
}

export function keepAliveSlotId(route: string): KeepAliveSlotId | null {
  const [section, tab] = route.split("/");
  if (section === "messages" || section === "workbench") return section;
  if (section === "space" && !SPACE_MODULE_TABS.has(tab ?? "")) return "space";
  return null;
}

export function workbenchKeepAliveReady(input: {
  data: {
    spaces: readonly { id: string; kind: string }[];
    bots: readonly { id: string }[];
    publicBots: readonly { id: string }[];
  };
  activeSpaceId: string | null;
  params: URLSearchParams;
  botId?: string;
  groupId?: string;
  projectId?: string;
  assignmentId?: string;
  pathname: string;
}) {
  if (input.assignmentId) return true;
  const space = input.data.spaces.find((item) => item.id === input.activeSpaceId);
  const selected = input.params.get("privateBot");
  const selectedPublic = input.params.get("publicBot");
  const target = input.botId ?? selected;
  if (
    input.projectId ||
    space?.kind === "project" ||
    ["bot", "projectBot", "project", "publicId", "projectId"].some((key) =>
      input.params.has(key),
    ) ||
    input.params.getAll("privateBot").length > 1 ||
    input.params.getAll("publicBot").length > 1 ||
    (selectedPublic !== null && Boolean(input.botId || selected || input.groupId)) ||
    (input.botId && selected && selected !== input.botId) ||
    (target && input.data.publicBots.some((bot) => bot.id === target)) ||
    (space?.kind === "private" &&
      target &&
      target !== "main" &&
      !input.data.bots.some((bot) => bot.id === target))
  )
    return false;
  if (input.groupId) return !input.pathname.startsWith("/w/");
  return true;
}

function currentSlot(input: {
  route: string;
  publicId?: string;
  data: {
    spaces: readonly { id: string; kind: string }[];
    bots: readonly { id: string }[];
    publicBots: readonly { id: string }[];
  };
  activeSpaceId: string | null;
  params: URLSearchParams;
  botId?: string;
  groupId?: string;
  projectId?: string;
  assignmentId?: string;
  pathname: string;
}): KeepAliveSlotId | null {
  if (
    retiredSpaceTarget(input.pathname) ||
    input.pathname.startsWith("/torchling/") ||
    input.pathname === "/w"
  )
    return null;
  const slot = keepAliveSlotId(input.route);
  if (slot === "messages" && input.publicId) return null;
  if (slot === "workbench" && !workbenchKeepAliveReady(input)) return null;
  return slot;
}

function SlotPane({
  id,
  active,
  snapshot,
  children,
}: {
  id: KeepAliveSlotId;
  active: boolean;
  snapshot: KeepAliveRouteSnapshot;
  children: ReactNode;
}) {
  const paneRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const focused = document.activeElement;
    if (!active && focused instanceof HTMLElement && pane.contains(focused)) focused.blur();
  }, [active]);
  return (
    <div
      ref={paneRef}
      hidden={!active}
      inert={!active}
      aria-hidden={!active ? "true" : undefined}
      data-keep-alive-slot={id}
      data-keep-alive-active={active ? "true" : "false"}
      className={active ? "flex min-h-0 min-w-0 flex-1 flex-col" : undefined}
    >
      <SlotContext.Provider value={{ host: true, active, snapshot }}>
        <ErrorBoundary
          resetKey={`${id}:${snapshot.pathname}${snapshot.search}`}
          fallback={<SectionLoadFailed />}
        >
          <Suspense fallback={<p role="status">正在打开…</p>}>{children}</Suspense>
        </ErrorBoundary>
      </SlotContext.Provider>
    </div>
  );
}

function MessagesPane() {
  const Messages = sectionLoaders.messages.ready() ?? LazyMessages;
  return <Messages />;
}

function WorkbenchPane() {
  const Workbench = sectionLoaders.workbench.ready() ?? LazyWorkbench;
  return <Workbench embedded />;
}

function SpacePane({ active }: { active: boolean }) {
  const SpaceMatrix = sectionLoaders.space.ready() ?? LazySpaceMatrix;
  const snapshot = useKeepAliveRouteSnapshot();
  const { route } = useWorkspace();
  const source = active ? route : snapshot.route;
  const tab = source.split("/")[1];
  return <SpaceMatrix scope={tab ?? "all"} />;
}

export function KeepAliveHost({ children }: { children: ReactNode }) {
  const { data, denied, route, activeSpaceId } = useWorkspace();
  const access = useNavigationAccess();
  const loc = useLocation();
  const [params] = useSearchParams();
  const pathParams = useParams();
  const { botId, groupId, publicId, projectId, assignmentId, threadId } = pathParams;
  void threadId;
  const scopeKey = `${data.uid}:${access.org ?? globalThis.location.origin}:${access.sessionEpoch}:${access.permissionEpoch}`;
  const allowed = !denied && !access.blocked && (!access.uid || access.uid === data.uid);
  const slot = allowed
    ? currentSlot({
        route,
        publicId,
        data,
        activeSpaceId,
        params,
        botId,
        groupId,
        projectId,
        assignmentId,
        pathname: loc.pathname,
      })
    : null;
  const [heldScope, setHeldScope] = useState(scopeKey);
  const [visited, setVisited] = useState<readonly KeepAliveSlotId[]>([]);
  const [resetGen, setResetGen] = useState(0);
  if (heldScope !== scopeKey) {
    setHeldScope(scopeKey);
    setVisited(slot ? [slot] : []);
  } else if (!allowed && visited.length) {
    setVisited([]);
  } else if (allowed && slot && !visited.includes(slot)) {
    setVisited([...visited, slot]);
  }
  const snapshots = useRef<Partial<Record<KeepAliveSlotId, KeepAliveRouteSnapshot>>>({});
  const live = liveSnapshot(loc.pathname, loc.search, params, pathParams, route, activeSpaceId);
  if (allowed && slot) snapshots.current[slot] = live;
  useLayoutEffect(
    () =>
      onNavigationReset(() => {
        snapshots.current = {};
        setVisited([]);
        setResetGen((value) => value + 1);
      }),
    [],
  );
  const pinned = allowed && heldScope === scopeKey ? visited : [];
  return (
    <TakeoverContext.Provider value={Boolean(slot)}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {allowed && (
          <div key={`${scopeKey}:${resetGen}`} className="contents">
            {pinned.includes("messages") && (
              <SlotPane
                id="messages"
                active={slot === "messages"}
                snapshot={snapshots.current.messages ?? live}
              >
                <MessagesPane />
              </SlotPane>
            )}
            {pinned.includes("workbench") && (
              <SlotPane
                id="workbench"
                active={slot === "workbench"}
                snapshot={snapshots.current.workbench ?? live}
              >
                <WorkbenchPane />
              </SlotPane>
            )}
            {pinned.includes("space") && (
              <SlotPane
                id="space"
                active={slot === "space"}
                snapshot={snapshots.current.space ?? live}
              >
                <SpacePane active={slot === "space"} />
              </SlotPane>
            )}
          </div>
        )}
        <div className={slot ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col"}>{children}</div>
      </div>
    </TakeoverContext.Provider>
  );
}
