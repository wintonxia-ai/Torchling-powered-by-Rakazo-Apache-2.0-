import { Button } from "@rakazo/ui-web";
import type { UseQueryResult } from "@tanstack/react-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode, RefObject } from "react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useMatch, useSearchParams } from "react-router-dom";
import { Notice } from "../components/Notice";
import { PageLoading } from "../components/PageLoading";
import {
  applyAccountCapabilities,
  discardPrimedBootstrap,
  primeSpaceBootstrap,
} from "../lib/bootstrap";
import { followStream } from "../lib/query/follow-stream";
import { refreshActive } from "../lib/query/refresh-active";
import {
  createSpaceRpc,
  recheckSessionOnUnauthorized,
  selectedSpaceId,
  selectSpace,
} from "../lib/query/rpc";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { useEventListener } from "../lib/use-event-listener";
import type { Catalog } from "../pages/torchling/permissions/client";
import { StageWorkspace } from "../stage-a/composition/Workspace";
import { watch } from "../stage-a/live/transport";
import { debugSignal, useDebugAccess } from "../stage-a/schedule/debug-session";
import { retryDirectory, sameSession, verificationTimeout } from "./access-retry";
import { createArtifactActivity } from "./artifact-activity";
import type { Directory } from "./directory";
import { overviewSpaces, workingSpaces } from "./directory";
import { EnterpriseAccess } from "./enterprise-access";
import { botLabels } from "./file-spaces/labels";
import {
  isArchiving,
  isDissolvingBot,
  isDissolvingSpace,
  navigationAccess,
  onNavigationReset,
  reportNavigationStatus,
  revokedAccess,
  verifyAccess,
} from "./navigation-cache";
import { skillsRedirect, workspaceRoute } from "./registry";
import { deniedAssignments, useSpaceSelection } from "./space-selection";

export type { Person, PublicBot } from "./directory";
export { allMemberBots, workingSpaces } from "./directory";

type VerifiedSpace = { directory: Directory; spaceId: string };
type Workspace = {
  verified: RefObject<VerifiedSpace | null>;
  debugView: boolean;
  denied: boolean;
  activity: ReturnType<typeof createArtifactActivity>;
  data: Directory;
  directory: UseQueryResult<Directory>;
  route: string;
  activeSpaceId: string | null;
  messageSpaces?: Directory["spaces"];
  sharedGroup?: boolean;
  legacyAiOrgGroup?: boolean;
  lastMessages: string;
  rememberedBot?: string;
  rememberedAssignment?: string;
  assignmentUnavailable?: boolean;
  refreshDirectory: () => Promise<void>;
};
const WorkspaceContext = createContext<Workspace | null>(null);
// An absent provider is the standalone account dialog. An unverified home inside
// the workspace must never fall back to a different active organization.
export function usePersonalBotKind(spaceId: string, botId: string) {
  const data = useContext(WorkspaceContext)?.data;
  if (!data?.spaces.some((s) => s.kind === "private" && s.id === spaceId)) return null;
  const bot = data.bots.find((b) => b.id === botId);
  return bot?.isMain === true ? "main" : bot?.isMain === false ? "secondary" : null;
}
export function useOrganizationBot(spaceId: string) {
  return (
    useContext(WorkspaceContext)?.data.spaces.some(
      (s) => s.id === spaceId && s.kind === "ai-organization",
    ) ?? false
  );
}

export function useBotOptions(
  bots: readonly { id: string; name: string; spaceId?: string }[],
  scope?: string,
) {
  const workspace = useContext(WorkspaceContext);
  const spaces = new Map(workspace?.data.spaces.map((s) => [s.id, s.name]));
  const entries = bots.map((b) => ({ ...b, spaceName: spaces.get(b.spaceId ?? scope ?? "") }));
  const labels = botLabels(entries);
  return entries.map((b) => ({
    value: b.id,
    label: workspace ? `${b.name}　${labels.get(b.id)}` : b.name,
  }));
}

export function usePrivateSpaceLabel() {
  const data = useContext(WorkspaceContext)?.data;
  return data?.spaces.find((s) => s.kind === "private");
}

export function useWorkspaceHome() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) return undefined;
  return workspace.data.spaces.find((s) => s.kind === "private")?.id ?? null;
}

export function useArtifactActivity() {
  return useContext(WorkspaceContext)?.activity;
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw Error("缺少工作空间上下文");
  return value;
}

export function useWorkspaceOptional() {
  return useContext(WorkspaceContext);
}

function lostAccess(previous: Directory, next: Directory) {
  const spaces = new Map(next.spaces.map((s) => [s.id, s]));
  const people = new Set(next.people.map((person) => person.id));
  const bots = new Set(next.bots.map((b) => b.id));
  const services = new Map(next.publicBots.map((b) => [b.id, b]));
  return (
    previous.uid !== next.uid ||
    (previous.admin && !next.admin) ||
    (previous.canReviewBots && !next.canReviewBots) ||
    previous.people.some((member) => !people.has(member.id)) ||
    previous.spaces.some((s) => {
      const fresh = spaces.get(s.id);
      if (!fresh && isDissolvingSpace(previous.uid, s.id)) return false;
      return (
        !fresh ||
        fresh.kind !== s.kind ||
        (s.manager && !fresh.manager) ||
        (s.nativeManager && !fresh.nativeManager)
      );
    }) ||
    previous.bots.some(
      (b) =>
        !bots.has(b.id) &&
        !isDissolvingBot(previous.uid, b.id) &&
        (b.isMain || !isArchiving(previous.uid, b.id)),
    ) ||
    previous.publicBots.some((b) => {
      const fresh = services.get(b.id);
      return (
        !fresh ||
        fresh.projectId !== b.projectId ||
        (b.allMembers && !fresh.allMembers) ||
        (b.audience === "all" && fresh.audience !== "all")
      );
    })
  );
}

function stillVerified(
  previous: VerifiedSpace | null,
  data: Directory | undefined,
  spaceId: string | null,
) {
  return (
    !!previous &&
    !!data &&
    previous.spaceId === spaceId &&
    (previous.directory === data ||
      (!lostAccess(previous.directory, data) && !lostAccess(data, previous.directory)))
  );
}

// The list already authorizes its cross-space read server-side. Do not block
// a fresh navigation on a remembered single-space bootstrap. Details and
// explicitly bound work links keep their existing identity checks.
function isTaskOverview(route: string, params: URLSearchParams) {
  return (
    route === "tasks/goals" ||
    route === "tasks/meetings" ||
    ((route === "tasks" || route === "tasks/list") &&
      !["work", "workId", "quick", "spaceId", "space"].some((key) => params.get(key)))
  );
}

export function WorkspaceContextProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const { pathname, search } = useLocation();
  const debugVersion = useDebugAccess();
  const [blocked, setBlocked] = useState<{ uid: string; spaces: ReadonlySet<string> }>();
  const [live, setLive] = useState<{ uid: string; id: string }>();
  const [approved, setApproved] = useState<{ uid: string; session: AbortSignal } | null>(null);
  const [params] = useSearchParams();
  const route = /^\/(app\/board|w\/tasks\/board)\/?$/.test(pathname)
    ? "space/board"
    : workspaceRoute(pathname, params);
  const [activity] = useState(() => createArtifactActivity(uid));
  const [lastMessages, remember] = useState("/w/messages");
  const client = useQueryClient();
  const verified = useRef<VerifiedSpace | null>(null);
  const key = ["torchling", "directory", uid];
  const epoch = navigationAccess().sessionEpoch;
  useLayoutEffect(
    () =>
      watch((event) => {
        if (event === "revoked" && navigationAccess().uid === uid)
          reportNavigationStatus(403, epoch);
      }),
    [uid, epoch],
  );
  useLayoutEffect(() => {
    // Directory writes from other screens must fence the old view just like a network response.
    let previous: Directory | undefined;
    return client.getQueryCache().subscribe((event) => {
      if (
        event.type !== "updated" ||
        event.action.type !== "success" ||
        event.query.queryKey[0] !== "torchling" ||
        event.query.queryKey[1] !== "directory" ||
        event.query.queryKey[2] !== uid
      )
        return;
      const next = event.query.state.data as Directory;
      if (previous && lostAccess(previous, next) && navigationAccess().uid === uid)
        reportNavigationStatus(403, epoch);
      previous = next;
    });
  }, [client, epoch, uid]);
  const directory = useQuery({
    queryKey: key,
    ...verifyAccess,
    refetchOnWindowFocus: false,
    retry: (failures, error) => retryDirectory(uid, epoch, failures, error),
    queryFn: async ({ signal: lifetime }): Promise<Directory> => {
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(verificationTimeout)]);
      const original = debugSignal();
      const r = await fetch("/api/v1/torchling/workspaces", { signal, cache: "no-store" });
      signal.throwIfAborted();
      if (r.status === 401) recheckSessionOnUnauthorized(401, epoch);
      if (r.status === 403 && (await revokedAccess(r, "/api/v1/torchling/workspaces", "GET"))) {
        signal.throwIfAborted();
        reportNavigationStatus(403, epoch);
      }
      if (!r.ok) throw Error("工作空间不可用");
      const data: Directory = await r.json();
      signal.throwIfAborted();
      if (data.uid !== uid) {
        reportNavigationStatus(401, epoch);
        throw Error("账号已变化");
      }
      data.spaces = data.spaces.map((s) =>
        s.kind === "private" ? { ...s, name: s.name.replace(/的工作台$/u, "的私人空间") } : s,
      );
      const subscription = r.headers.get("X-Torchling-Live");
      data.evolutionEnabled = !!subscription && data.evolutionEnabled === true;
      if (!signal.aborted) setLive(subscription ? { uid, id: subscription } : undefined);
      if (!original.aborted && !signal.aborted)
        setApproved(
          r.headers.get("X-Torchling-Debug-View") === "management"
            ? { uid, session: original }
            : null,
        );
      return data;
    },
  });
  // A cached role must not authorize the first render of a fresh tab.
  const fresh = directory.isFetchedAfterMount && directory.isSuccess;
  const data = fresh && directory.data.uid === uid ? directory.data : undefined;
  const debugView =
    debugVersion !== null &&
    (data?.admin === true || (approved?.uid === uid && !approved.session.aborted));
  const restricted = route === "manage" || route.startsWith("manage/") || route === "org/admin";
  const denied =
    Boolean(data) && (route === "manage/debug" ? !debugView : restricted && data?.admin !== true);
  const subscribe =
    Boolean(data) && !denied && route !== "workbench" && (!restricted || data?.admin === true);
  useEffect(() => {
    if (!subscribe) return;
    const rpc = createSpaceRpc(null);
    const stop = followStream(
      (signal) => rpc.notifications.subscribe(undefined, { signal }),
      (frame) => {
        if (frame.type === "roster" || frame.type === "artifacts") {
          void client.resetQueries({
            predicate: ({ queryKey: [path, name] }) =>
              Array.isArray(path)
                ? path[2] === "artifacts"
                : name === "bot-files" || name === "file-access",
          });
        }
        if (frame.type === "roster")
          refreshActive(client, ["torchling", "directory", uid], { exact: true });
        if (frame.type === "directMessage" || frame.type === "roster") {
          for (const name of frame.type === "roster"
            ? [
                "groups",
                "org-structure",
                "goals",
                "project-bots",
                "service-status",
                "retired-history",
              ]
            : ["recent", "messages"])
            void client.invalidateQueries({ queryKey: ["torchling", name, uid] });
        }
      },
    );
    const forget = onNavigationReset(stop);
    return () => {
      forget();
      stop();
    };
  }, [client, uid, subscribe]);
  useEventListener(window, "focus", () => void directory.refetch({ cancelRefetch: false }));
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) void directory.refetch({ cancelRefetch: false });
  });
  const { data: revoked } = useQuery(deniedAssignments(uid));
  const [section, , scope] = route.split("/");
  const messages = section === "messages" && !pathname.startsWith("/app/");
  // Only the group API may bind a directory-only shared space. Never promote it to
  // a general workspace selection or infer one from an unverified URL.
  const sharedGroup =
    /^\/w\/messages\/?$/.test(pathname) &&
    params.getAll("group").length === 1 &&
    params.getAll("spaceId").length === 1 &&
    !!params.get("spaceId") &&
    !["person", "bot", "review", "project", "settings"].some((key) => params.has(key)) &&
    !!data?.spaces.some(
      (s) => s.kind === "shared" && s.id === params.get("spaceId") && s.manager !== true,
    );
  // Historical work-order links may reopen a stock AI-org group. Keep that URL
  // space off messageSpaces so SpaceSwitcher and defaultSpace never list it.
  const legacyAiOrgGroup =
    messages &&
    /^\/w\/messages\/?$/.test(pathname) &&
    params.getAll("group").length === 1 &&
    params.getAll("spaceId").length === 1 &&
    /^tlg_/.test(params.get("group") ?? "") &&
    !!params.get("spaceId") &&
    !["person", "bot", "review", "project", "settings"].some((key) => params.has(key)) &&
    !!data?.spaces.some((s) => s.kind === "ai-organization" && s.id === params.get("spaceId"));
  const messageSpaces =
    data && messages
      ? data.spaces.filter(
          (s) =>
            (s.kind === "shared" &&
              (s.manager === true || (sharedGroup && s.id === params.get("spaceId")))) ||
            s.kind === "project",
        )
      : undefined;
  const aggregate = isTaskOverview(route, params);
  const choices = messageSpaces
    ? legacyAiOrgGroup
      ? [
          ...messageSpaces,
          ...data!.spaces.filter(
            (s) => s.kind === "ai-organization" && s.id === params.get("spaceId"),
          ),
        ]
      : messageSpaces
    : data
      ? aggregate
        ? overviewSpaces(data)
        : workingSpaces(data)
      : [];
  if (route === "mail" && data) {
    const shared = data.spaces.find((s) => s.kind === "shared" && s.id === params.get("spaceId"));
    if (shared) choices.push(shared);
  }
  const {
    requested: selected,
    home,
    rememberedBot,
    rememberedAssignment,
    assignmentUnavailable,
  } = useSpaceSelection(uid, data, route, pathname, params, revoked);
  const project = useMatch("/app/project/:projectId")?.params.projectId;
  const target =
    route.startsWith("space/project/") || route.startsWith("space/ai-org/") ? scope : project;
  // Only useSpaceSelection interprets spaceId. Account catalogs always resolve to verified home.
  const defaultSpace = messageSpaces
    ? (messageSpaces.find((s) => s.kind === "shared") ?? messageSpaces[0])?.id
    : home;
  const requested =
    aggregate && !choices.some((space) => space.id === selected)
      ? (choices.find((s) => s.kind === "private")?.id ?? choices[0]?.id)
      : (target ?? selected ?? defaultSpace);
  const activeSpaceId =
    choices.find(
      (s) =>
        s.id === requested &&
        ((!project && !route.startsWith("space/project/")) || s.kind === "project") &&
        (!route.startsWith("space/ai-org/") || s.kind === "ai-organization"),
    )?.id ?? null;
  useLayoutEffect(() => {
    if (messages) {
      const target = new URLSearchParams(search);
      target.delete("settings");
      remember(`/w/messages${target.size ? `?${target}` : ""}`);
    }
  }, [messages, search]);
  useLayoutEffect(() => {
    if (!stillVerified(verified.current, data, activeSpaceId)) verified.current = null;
  }, [data, activeSpaceId]);
  const redirect = skillsRedirect(pathname);
  if (redirect) return <Navigate replace to={{ pathname: redirect, search }} />;
  if (directory.isError || (fresh && !data))
    return (
      <Notice tone="error">
        {directory.error?.name === "TimeoutError"
          ? "工作空间加载超时，请检查网络后重试。"
          : "工作空间不可用。"}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            if (sameSession(uid, epoch)) void directory.refetch();
          }}
        >
          重试
        </Button>
      </Notice>
    );
  if (!data) return <PageLoading screen={route === "workbench" ? "workbench" : undefined} />;
  // Groups also read the URL. Replace only known private links, never
  // retarget a revoked project or a conversation in an unknown space.
  if (
    messageSpaces &&
    selected !== undefined &&
    data.spaces.some(
      (s) =>
        s.id === selected &&
        (s.kind === "private" || (s.kind === "ai-organization" && !legacyAiOrgGroup)),
    )
  ) {
    const next = new URLSearchParams(params);
    if (defaultSpace) next.set("spaceId", defaultSpace);
    else next.delete("spaceId");
    return <Navigate replace to={{ pathname, search: next.toString() }} />;
  }
  // Older Harness links carry only the work ID. Resolve their source before the panel unmounts
  // and the active policy query is discarded. The destination still checks the directory.
  if ((route === "tasks" || route === "tasks/list") && params.has("work")) {
    const next = new URLSearchParams(params);
    const workId = params.get("workId") || params.get("work");
    next.delete("work");
    if (workId) next.set("workId", workId);
    if (workId && !params.has("spaceId") && !params.has("space")) {
      const pending = client
        .getQueriesData<Catalog>({ queryKey: ["composer-v4", uid], type: "active" })
        .find(([, policy]) =>
          policy?.terminal?.pending.some((item) => item.workId === workId),
        )?.[1];
      if (pending?.spaceId) next.set("spaceId", pending.spaceId);
    }
    return <Navigate replace to={{ pathname: "/w/tasks/list", search: next.toString() }} />;
  }
  return (
    <WorkspaceContext.Provider
      value={{
        verified,
        debugView,
        denied,
        activity,
        data,
        directory,
        activeSpaceId,
        messageSpaces,
        sharedGroup,
        legacyAiOrgGroup,
        route,
        lastMessages,
        rememberedBot,
        rememberedAssignment,
        assignmentUnavailable,
        refreshDirectory: async () => {
          await directory.refetch();
        },
      }}
    >
      <EnterpriseAccess.Provider
        value={{
          uid: data.uid,
          admin: data.admin,
          evolutionEnabled: data.evolutionEnabled,
          blockedSpaces: blocked?.uid === uid ? blocked.spaces : undefined,
          blockEvolution: (space) =>
            setBlocked((current) => {
              if (current?.uid === uid && current.spaces.has(space)) return current;
              return {
                uid,
                spaces: new Set(current?.uid === uid ? current.spaces : []).add(space),
              };
            }),
        }}
      >
        {denied ? (
          children
        ) : (
          <StageWorkspace
            uid={uid}
            space={sharedGroup ? null : activeSpaceId}
            id={live?.uid === uid ? live.id : undefined}
          >
            {children}
          </StageWorkspace>
        )}
      </EnterpriseAccess.Provider>
    </WorkspaceContext.Provider>
  );
}

// A change never mounts a writer against the previous global RPC selection.
export function ActiveSpace({ children }: { children: ReactNode }) {
  const { activeSpaceId, data, route, debugView, messageSpaces, sharedGroup, verified } =
    useWorkspace();
  const [params] = useSearchParams();
  const narrow = route === "manage/debug" && debugView && !data.admin;
  const settings = route.startsWith("settings/");
  const local = settings || narrow || route === "workbench" || route === "tasks/workflows";
  const aggregate = isTaskOverview(route, params);
  const explicitScope = route === "capability/harness" || route === "mail" || aggregate;
  const [bound, bind] = useState<string | null>();
  const [retryState, setRetryState] = useState<{ spaceId: string | null; count: number }>({
    spaceId: null,
    count: 0,
  });
  const revision = retryState.spaceId === activeSpaceId ? retryState.count : 0;
  useLayoutEffect(() => {
    if (sharedGroup || local || explicitScope || !activeSpaceId) return;
    // This reference cannot outlive a directory mount or an identity change. Never
    // infer access from the persisted space selection or a cached role alone.
    if (
      !revision &&
      stillVerified(verified.current, data, activeSpaceId) &&
      selectedSpaceId() === activeSpaceId
    ) {
      bind(activeSpaceId);
      return;
    }
    verified.current = null;
    bind(undefined);
    let live = true;
    const prime = primeSpaceBootstrap(activeSpaceId);
    void prime.then(
      (result) => {
        if (!live) return;
        if (
          result.me.spaceId !== activeSpaceId ||
          result.me.userId !== data.uid ||
          !selectSpace(activeSpaceId)
        ) {
          if (result.me.userId !== data.uid) reportNavigationStatus(401);
          bind(null);
          return;
        }
        applyAccountCapabilities(result.me);
        verified.current = { directory: data, spaceId: activeSpaceId };
        bind(activeSpaceId);
      },
      () => {
        if (live) bind(null);
      },
    );
    return () => {
      live = false;
      discardPrimedBootstrap(prime);
    };
  }, [activeSpaceId, data, verified, revision, local, explicitScope, sharedGroup]);
  if (sharedGroup || (aggregate && !activeSpaceId))
    return <SpaceRpcProvider spaceId={null}>{children}</SpaceRpcProvider>;
  if (settings || (local && (narrow || activeSpaceId || route === "workbench" || data.admin)))
    return <SpaceRpcProvider spaceId={undefined}>{children}</SpaceRpcProvider>;
  // Private links have already been normalized. An explicit missing space
  // must still fail closed, even for a member with no other memberships.
  if (messageSpaces?.length === 0 && !params.has("spaceId"))
    return <SpaceRpcProvider spaceId={null}>{children}</SpaceRpcProvider>;
  if (!activeSpaceId)
    return (
      <Notice tone="error">
        当前空间不可用{" "}
        <Link to="/w/space/all" className="underline">
          重新选择空间
        </Link>
      </Notice>
    );
  // The account directory validates uid and home. Harness and shared mail requests carry their own explicit scope.
  if (explicitScope) return <SpaceRpcProvider spaceId={activeSpaceId}>{children}</SpaceRpcProvider>;
  if (bound === null)
    return (
      <Notice tone="error">
        无法核实空间身份{" "}
        <Button
          onClick={() =>
            setRetryState((previous) => ({
              spaceId: activeSpaceId,
              count: (previous.spaceId === activeSpaceId ? previous.count : 0) + 1,
            }))
          }
        >
          重试
        </Button>
      </Notice>
    );
  if (bound !== activeSpaceId || selectedSpaceId() !== activeSpaceId) return <PageLoading />;
  return <SpaceRpcProvider spaceId={bound}>{children}</SpaceRpcProvider>;
}
