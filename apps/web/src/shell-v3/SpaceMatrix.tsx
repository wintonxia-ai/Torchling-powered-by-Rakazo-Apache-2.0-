import { Button, Input } from "@rakazo/ui-web";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Clock,
  ContactRound,
  Folder,
  HardDrive,
  Network,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { TorchlingModal } from "../components/TorchlingModal";
import { queryClient } from "../lib/query/query";
import { useEventListener } from "../lib/use-event-listener";
import { CompanyWorkspacesPage } from "../pages/auth/CompanyWorkspacesPage";
import { WorkspaceDisks } from "../pages/auth/WorkspaceOverview";
import { ArtifactsPage } from "../pages/space/Artifacts";
import { TeamFiles } from "../pages/torchling/ledger/ReadOnly";
import { Embedded } from "./Embedded";
import { SpaceMembers } from "./file-spaces/BotDriveAccess";
import type {
  Directory,
  Folder as DirectoryNode,
  Page,
  RequestFiles,
  Space,
} from "./file-spaces/client";
import {
  aiOrgDisks,
  ancestors,
  catalogHasLegacyFiles,
  catalogSpaceKinds,
  client,
  failure,
  fileParams,
  formatSize,
  legacyAiOrgHistoryLink,
  orgModuleLink,
  pageHasEntries,
  privateFileSpace,
  privateOrgTabs,
  sharedPrivateOrgFilesLink,
  spaceLink,
} from "./file-spaces/client";
import { DirectoryBreadcrumb } from "./file-spaces/DirectoryBreadcrumb";
import { FilePane, SpaceGuide } from "./file-spaces/FilePane";
import { MissingTarget } from "./file-spaces/MissingTarget";
import { useKeepAliveActive, useKeepAliveRouteSnapshot } from "./KeepAliveHost";
import {
  authorizedList,
  navigationAccess,
  navigationKey,
  pageMemory,
  reportNavigationStatus,
  usePageScroll,
} from "./navigation-cache";
import { useWorkspace } from "./workspace-context";

const groups = [
  ["company", "企业公共空间", Building2, "🔒 全员"],
  ["project", "项目公共空间", Briefcase, "🔒 项目成员"],
  ["private", "我的私人空间", UserRound, "🔒 仅本人"],
] as const;
const link =
  "flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-body-sm hover:bg-muted aria-[current=page]:bg-secondary";
function Workspaces() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("section");
  const section =
    requested === "project" || requested === "bot" || requested === "directory"
      ? requested
      : "workspaces";
  function select(id: string) {
    const next = new URLSearchParams(params);
    if (id === "workspaces") next.delete("section");
    else next.set("section", id);
    setParams(next);
  }
  return (
    <div className="mx-auto min-h-0 w-full min-w-0 max-w-5xl flex-1 overflow-auto p-4 sm:p-5">
      <nav className="mb-5 flex flex-wrap gap-2">
        {(
          [
            ["workspaces", "我的空间"],
            ["project", "项目空间申请"],
            ["bot", "推荐我的 Bot 上公共岗"],
            ["directory", "成员通讯录"],
          ] as const
        ).map(([id, title]) => (
          <Button
            key={id}
            variant={section === id ? "secondary" : "ghost"}
            onClick={() => select(id)}
          >
            {title}
          </Button>
        ))}
      </nav>
      <CompanyWorkspacesPage embedded section={section} onSection={select} />
    </div>
  );
}
function readOpen(memory: ReturnType<typeof pageMemory>) {
  return new Set<string>(memory.read()?.expanded ?? groups.map((g) => g[0]));
}
function Navigation({
  data,
  active,
  folders,
  trail,
  parent,
  view,
  q,
  create,
  request,
}: {
  data: Directory;
  active?: Space;
  folders: DirectoryNode[];
  trail: DirectoryNode[];
  parent: string | null;
  view: string;
  q: string;
  create: () => void;
  request: RequestFiles;
}) {
  const { data: workspace, activeSpaceId } = useWorkspace();
  const orgs = workspace.spaces.filter((space) => space.kind === "ai-organization");
  const privateDisk = privateFileSpace(data.spaces);
  const unavailable = !data.org
    ? []
    : workspace.spaces.filter(
        (s) => s.kind === "project" && !data.spaces.some((d) => d.native === s.id),
      );
  const [mobile, toggleMobile] = useState(false);
  const page = JSON.stringify(["space", data.org]);
  const key = useMemo(
    () => pageMemory(data.uid, activeSpaceId, page),
    [data.uid, activeSpaceId, page],
  );
  const scroll = usePageScroll(data.uid, activeSpaceId, page, !!data.org);
  const [expanded, setOpen] = useState(() => readOpen(key));
  const [extra, setExtra] = useState<Record<string, DirectoryNode[]>>({});
  const [term, search] = useState(q);
  const navigate = useNavigate();
  const [error, fail] = useState("");
  const expand = useCallback(
    (value: Set<string>) => {
      setOpen(value);
      key.save({ expanded: [...value] });
    },
    [key],
  );
  const [destination] = useSearchParams();
  const selectedOrg = destination.get("orgSpaceId");
  const { pathname, search: locationSearch } = useLocation();
  const members = view === "workspaces";
  useEffect(() => {
    toggleMobile(false);
    search(q);
  }, [pathname, locationSearch, q]);
  useEventListener(window, "popstate", () => toggleMobile(false));
  const path = JSON.stringify(
    active ? [active.kind, active.id, ...trail.map((n) => active.id + "/" + n.id)] : [],
  );
  useEffect(() => {
    if (!active) return;
    const ancestors: string[] = JSON.parse(path);
    const value = readOpen(key);
    if (ancestors.length > 2 || destination.has("disk")) {
      for (const id of ancestors) value.add(id);
      expand(value);
    }
  }, [key, path, active, expand, destination]);
  useEffect(() => {
    // Rehydrate only the disks explicitly expanded by this account.
    const persisted = readOpen(key);
    for (const disk of data.spaces) {
      if (disk.id === active?.id || !persisted.has(disk.id) || !persisted.has(disk.kind)) continue;
      void request<Page>("list", fileParams(disk))
        .then(({ folders }) => setExtra((old) => ({ ...old, [disk.id]: folders })))
        .catch((e) => {
          if (e instanceof Error && e.name !== "AbortError") fail(failure(e));
        });
    }
  }, [active?.id, data.spaces, key, request]);
  const toggle = (id: string, space?: Space, node?: DirectoryNode) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      if (space && !node && space.id !== active?.id) {
        void request<Page>("list", fileParams(space))
          .then((p) => setExtra((old) => ({ ...old, [id]: p.folders })))
          .catch((e) => fail(failure(e)));
      }
    }
    expand(next);
  };
  const arrow = (id: string, title: string, space?: Space, node?: DirectoryNode) => (
    <button
      type="button"
      className="w-6 shrink-0 rounded py-2 text-body text-muted-foreground hover:bg-muted"
      aria-label={title + " 子项"}
      aria-expanded={expanded.has(id)}
      onClick={() => toggle(id, space, node)}
    >
      {expanded.has(id) ? "▾" : "▸"}
    </button>
  );
  const branch = (
    space: Space,
    parentNode: DirectoryNode | null,
    nodes: DirectoryNode[],
  ): ReactNode => {
    const id = parentNode ? space.id + "/" + parentNode.id : space.id;
    const title = parentNode?.name ?? space.name;
    const Icon = parentNode ? Folder : HardDrive;
    const children = nodes.filter((n) => n.parent === (parentNode?.id ?? null));
    const current = active?.id === space.id && (parentNode?.id ?? null) === parent && !view;
    return (
      <div key={id} className="ms-3">
        <div className="flex items-center">
          {children.length || !parentNode ? (
            arrow(id, title, space, parentNode ?? undefined)
          ) : (
            <span className="w-6 shrink-0" />
          )}
          <Link
            className={link + " flex-1"}
            aria-current={current ? "page" : undefined}
            to={spaceLink(space, parentNode?.id)}
            title={title}
          >
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{title}</span>
          </Link>
        </div>
        {expanded.has(id) && children.map((n) => branch(space, n, nodes))}
      </div>
    );
  };
  return (
    <>
      {mobile && (
        <button
          type="button"
          aria-label="收起空间列表"
          className="absolute inset-0 z-20 bg-foreground/20 md:hidden"
          onClick={() => toggleMobile(false)}
        />
      )}
      <Button
        variant="outline"
        className="mx-3 my-2 shrink-0 md:hidden"
        aria-expanded={mobile}
        onClick={() => toggleMobile(!mobile)}
      >
        <span className="truncate">
          {mobile ? "收起空间列表" : "切换空间"} ·{" "}
          {members ? "空间与成员" : (active?.name ?? "空间微盘")}
        </span>
      </Button>
      <nav
        aria-label="空间范围"
        className={`${mobile ? "absolute inset-y-0 start-0 z-30 flex w-[min(100%-48px,20rem)]" : "hidden"} shrink-0 flex-col border-e bg-sidebar max-md:shadow-lg md:relative md:flex md:w-64`}
      >
        {active && (
          <form
            className="flex items-center gap-1 px-3 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (active) navigate(spaceLink(active, null, view, term.trim()));
            }}
          >
            <Input
              type="search"
              value={term}
              onChange={(e) => search(e.target.value)}
              aria-label="搜索文件"
              placeholder="搜索当前空间"
            />
            <Button type="submit" size="sm" variant="ghost" aria-label="搜索" disabled={!active}>
              <Search />
            </Button>
          </form>
        )}
        <div ref={scroll} className="min-h-0 flex-1 overflow-auto p-3">
          <Link className={link} to="/w/space/board">
            <HardDrive className="size-4" />
            空间看板
          </Link>
          <Link
            className={link}
            to={active ? spaceLink(active, null, "recent") : "/w/space/recent"}
            aria-current={view === "recent" ? "page" : undefined}
          >
            <Clock className="size-4" />
            最近查看
          </Link>
          {groups.map(([kind, title, Icon, badge]) => {
            const list = data.spaces.filter((s) => s.kind === kind);
            return (
              <div
                key={kind}
                className="my-1 rounded-lg border border-solid border-border/70 bg-muted/20 p-0.5"
              >
                <div className="flex items-center">
                  {arrow(kind, title)}
                  <Link
                    className={link + " flex-1 font-medium"}
                    to={list[0] ? spaceLink(list[0]) : "/w/space/" + kind}
                  >
                    <Icon className="size-4" />
                    {title}
                  </Link>
                  <span className="shrink-0 px-1 text-label text-muted-foreground">{badge}</span>
                  {kind === "company" && data.createCompany && (
                    <Button variant="ghost" size="sm" aria-label="新建企业共享盘" onClick={create}>
                      <Plus />
                    </Button>
                  )}
                </div>
                {kind === "project" &&
                  expanded.has(kind) &&
                  unavailable.map((s) => (
                    <Link
                      className={link + " ms-5 text-body font-medium text-foreground"}
                      key={s.id}
                      to={"/w/space/project/" + encodeURIComponent(s.id)}
                    >
                      {s.name}　
                      {data.configuredProjects?.includes(s.id) ? "微盘待授权" : "微盘未配置"}
                    </Link>
                  ))}
                {expanded.has(kind) &&
                  list.map((space) =>
                    branch(
                      space,
                      null,
                      space.id === active?.id ? folders : (extra[space.id] ?? []),
                    ),
                  )}
                {kind === "private" && expanded.has(kind) && privateDisk && (
                  <section
                    className="ms-2 mt-1 rounded-lg border border-dashed border-border/70 p-1"
                    aria-label="私人 AI 组织专区"
                  >
                    <div className="flex flex-wrap items-center gap-1 px-1 py-1 text-label text-muted-foreground">
                      <span>┈ 私人 AI 组织专区</span>
                      <span>🔗 共用私人盘</span>
                    </div>
                    {orgs.map((org) => (
                      <Link
                        key={org.id}
                        className={link + " ms-2"}
                        aria-current={selectedOrg === org.id ? "page" : undefined}
                        to={sharedPrivateOrgFilesLink(privateDisk.id, org.id)}
                      >
                        <Network className="size-4 shrink-0" />
                        <span className="truncate">{org.name}</span>
                      </Link>
                    ))}
                  </section>
                )}
              </div>
            );
          })}
          <Link
            className={link}
            aria-current={view === "trash" ? "page" : undefined}
            to={active ? spaceLink(active, null, "trash") : "/w/space/trash"}
          >
            <Trash2 className="size-4" />
            回收站
          </Link>
          {error && <p role="alert">{error}</p>}
        </div>
        <Link
          aria-current={members ? "page" : undefined}
          className={link + " mx-3 mb-1 shrink-0"}
          to="/w/space/workspaces"
        >
          <ContactRound className="size-4" />
          空间与成员
        </Link>
        {active && (
          <div className="shrink-0 border-t p-4 text-label text-muted-foreground">
            当前已用 {formatSize(active.used)} /{" "}
            {active.quota ? formatSize(active.quota) : "未提供配额"}
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary"
                style={{
                  width: active.quota
                    ? Math.min(100, (100 * active.used) / active.quota) + "%"
                    : "0%",
                }}
              />
            </div>
          </div>
        )}
      </nav>
    </>
  );
}
function Browser({ scope, uid }: { scope: string; uid: string }) {
  const slotActive = useKeepAliveActive();
  const snapshot = useKeepAliveRouteSnapshot();
  const liveWorkspace = useWorkspace();
  const route = slotActive ? liveWorkspace.route : snapshot.route;
  const workspace = liveWorkspace.data;
  const activeSpaceId = slotActive ? liveWorkspace.activeSpaceId : snapshot.activeSpaceId;
  const [liveParams] = useSearchParams();
  const params = slotActive ? liveParams : snapshot.params;
  const disk = params.get("disk"),
    native = route.split("/")[2];
  const parent = params.get("folder");
  const q = params.get("q") ?? "";
  const documentId = params.get("documentId");
  const orgSpaceId = params.get("orgSpaceId");
  const historyView = params.get("history") === "1";
  const members = scope === "workspaces";
  const view = scope === "recent" || scope === "trash" ? scope : "";
  const target = JSON.stringify([
    navigationKey(uid, activeSpaceId),
    scope,
    disk,
    native,
    parent,
    q,
    orgSpaceId,
    historyView,
  ]);
  const abort = useRef(new AbortController());
  const request = useCallback<RequestFiles>(
    (op, values) => client(abort.current.signal)(op, values),
    [],
  );
  const [catalog, setCatalog] = useState<Directory>();
  const [legacyDisks, setLegacyDisks] = useState<Space[]>([]);
  const [state, set] = useState<{ target: string; active?: Space; page?: Page }>();
  const [error, fail] = useState("");
  const [modal, show] = useState("");
  const [name, rename] = useState("");
  const [version, bump] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const prevTargetRef = useRef<string | null>(null);
  const refresh = useCallback(() => {
    show("");
    queryClient.removeQueries({ queryKey: ["torchling", "disk-list", uid] });
    queryClient.removeQueries({ queryKey: ["torchling", "legacy-ai-org-entries", uid] });
    bump((i) => i + 1);
  }, [uid]);
  const hardRefresh = useCallback(() => {
    show("");
    queryClient.removeQueries({ queryKey: ["torchling", "disk-list", uid] });
    queryClient.removeQueries({ queryKey: ["torchling", "legacy-ai-org-entries", uid] });
    prevTargetRef.current = null;
    set(undefined);
    bump((i) => i + 1);
  }, [uid]);
  const navigate = useNavigate();
  useEventListener(slotActive ? document : null, "visibilitychange", () => {
    if (!modal && document.visibilityState === "visible") refresh();
  });
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    const epoch = navigationAccess().sessionEpoch;
    const fetchPage = client(controller.signal);
    let directoryReady = false;
    const load = async () => {
      const data = await fetchPage<Directory>("catalog");
      controller.signal.throwIfAborted();
      const access = navigationAccess();
      if (access.sessionEpoch !== epoch || access.blocked) return;
      if (data.uid !== uid || !data.org || (access.org && access.org !== data.org)) {
        reportNavigationStatus(403, access.sessionEpoch);
        throw Error("账号已变化，请刷新");
      }
      data.spaces = data.spaces
        .filter((s) => catalogSpaceKinds.includes(s.kind as (typeof catalogSpaceKinds)[number]))
        .map((s) => ({
          ...s,
          name: workspace.spaces.find((w) => w.id === s.native)?.name ?? s.name,
        }));
      directoryReady = true;
      if (members) {
        setCatalog(data);
        setLegacyDisks([]);
        return;
      }
      const decodedNative = native ? decodeURIComponent(native) : "";
      const diskSpace = disk ? data.spaces.find((s) => s.id === disk) : undefined;
      const orgs = workspace.spaces.filter((s) => s.kind === "ai-organization");
      const resolvedOrg =
        orgs.find((s) => s.id === orgSpaceId) ??
        orgs.find((s) => s.id === decodedNative) ??
        (diskSpace?.kind === "ai-org" ? orgs.find((s) => s.id === diskSpace.native) : undefined) ??
        (scope === "ai-org" && !disk ? orgs[0] : undefined);
      const sharedDisk = privateFileSpace(data.spaces);
      const legacyDeepLink =
        diskSpace?.kind === "ai-org" && (historyView || Boolean(parent) || Boolean(documentId));
      const active =
        legacyDeepLink && diskSpace
          ? { ...diskSpace, permission: "access" as const }
          : resolvedOrg && sharedDisk && !view
            ? sharedDisk
            : data.spaces.find((s) =>
                disk && diskSpace?.kind !== "ai-org"
                  ? s.id === disk
                  : native && !resolvedOrg
                    ? s.native === decodedNative && s.kind !== "ai-org"
                    : s.kind ===
                      (scope === "all" || scope === "ai-org" || view ? "private" : scope),
              );
      if (view && disk !== null && (!disk || !active)) {
        if (slotActive) navigate("/w/space/board", { replace: true });
        return;
      }
      setCatalog(data);
      const probeOrgLegacy = async () => {
        if (!resolvedOrg) {
          setLegacyDisks([]);
          return;
        }
        const leftover = aiOrgDisks(data.spaces).find((item) => item.native === resolvedOrg.id);
        if (!leftover) {
          setLegacyDisks([]);
          return;
        }
        if (catalogHasLegacyFiles(leftover)) {
          setLegacyDisks([leftover]);
          return;
        }
        const cacheable = access.uid === uid && !access.blocked;
        const queryKey = [
          "torchling",
          "legacy-ai-org-entries",
          uid,
          leftover.id,
          data.org,
          navigationKey(uid, leftover.id),
        ];
        try {
          const listed = cacheable
            ? await queryClient.fetchQuery({
                ...authorizedList,
                queryKey,
                queryFn: ({ signal }) =>
                  client(signal)<Page>("list", { ...fileParams(leftover), view: "normal" }),
              })
            : await client(controller.signal)<Page>("list", {
                ...fileParams(leftover),
                view: "normal",
              });
          controller.signal.throwIfAborted();
          if (epoch !== navigationAccess().sessionEpoch) return;
          setLegacyDisks(pageHasEntries(listed) ? [leftover] : []);
        } catch {
          if (controller.signal.aborted) return;
          setLegacyDisks([]);
        }
      };
      if (!active) {
        set({ target });
        await probeOrgLegacy();
        return;
      }
      // Only an independently verified catalog can unlock cached rows. Include disk
      // rights in the key so a downgrade cannot reuse a manager's view.
      const queryKey = [
        "torchling",
        "disk-list",
        uid,
        navigationKey(uid, active.id),
        data.org,
        active.permission,
        active.authority,
        active.owner_access,
        target,
      ];
      const cacheable = access.uid === uid && !access.blocked;
      const cached = cacheable ? queryClient.getQueryData<Page>(queryKey) : undefined;
      if (cached) {
        set({ target, active, page: cached });
        setRefreshing(true);
      }
      const read = (signal: AbortSignal) =>
        client(signal)<Page>("list", {
          ...fileParams(active),
          parent,
          q,
          view: view || "normal",
        });
      const page = cacheable
        ? await queryClient.fetchQuery({
            ...authorizedList,
            queryKey,
            queryFn: ({ signal }) => read(signal),
          })
        : await read(controller.signal);
      controller.signal.throwIfAborted();
      if (epoch !== navigationAccess().sessionEpoch) return;
      setRefreshing(false);
      set({ target, active, page });
      await probeOrgLegacy();
    };
    fail("");
    show("");
    const sameTarget = prevTargetRef.current === target;
    prevTargetRef.current = target;
    if (sameTarget) {
      setRefreshing(true);
    } else {
      set(undefined);
      setRefreshing(false);
    }
    void load().catch((e) => {
      if (!controller.signal.aborted) {
        setRefreshing(false);
        if (!directoryReady || !(e instanceof TypeError)) {
          setCatalog(undefined);
          set(undefined);
          queryClient.removeQueries({ queryKey: ["torchling", "disk-list", uid] });
          queryClient.removeQueries({ queryKey: ["torchling", "legacy-ai-org-entries", uid] });
          setLegacyDisks([]);
        }
        fail(failure(e));
      }
    });
    return () => controller.abort();
  }, [
    uid,
    scope,
    disk,
    parent,
    q,
    native,
    view,
    version,
    members,
    target,
    workspace.spaces,
    navigate,
    slotActive,
    orgSpaceId,
    historyView,
  ]);
  const data = catalog ?? { uid, org: "", spaces: [], createCompany: false };
  const decodedNative = native ? decodeURIComponent(native) : "";
  const diskSpace = disk ? data.spaces.find((s) => s.id === disk) : undefined;
  const orgSpaces = workspace.spaces.filter((s) => s.kind === "ai-organization");
  const resolvedOrg =
    orgSpaces.find((s) => s.id === orgSpaceId) ??
    orgSpaces.find((s) => s.id === decodedNative) ??
    (diskSpace?.kind === "ai-org" ? orgSpaces.find((s) => s.id === diskSpace.native) : undefined) ??
    (scope === "ai-org" && !disk ? orgSpaces[0] : undefined);
  const sharedDisk = privateFileSpace(data.spaces);
  const orgLegacy = resolvedOrg ? legacyDisks.filter((item) => item.native === resolvedOrg.id) : [];
  const unconfigured =
    scope === "project" &&
    native &&
    data.configuredProjects &&
    !data.configuredProjects.includes(decodeURIComponent(native));
  const { active, page } = state?.target === target && !members ? state : {};
  const folders = page?.folders ?? [];
  const trail = ancestors(folders, parent);
  const create = async () => {
    try {
      const created = await request<{ id: string }>("create", { name });
      navigate("/w/space/company?disk=" + created.id);
    } catch (e) {
      fail(failure(e));
    }
  };
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
      <Navigation
        key={JSON.stringify([uid, data.org])}
        data={data}
        active={active}
        folders={folders}
        trail={trail}
        parent={parent}
        q={q}
        view={members ? "workspaces" : view}
        request={request}
        create={() => show("新建企业共享盘")}
      />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {members ? (
          <WorkspaceDisks.Provider value={{ catalog, error, refresh }}>
            {!catalog && error && (
              <div
                className="flex flex-wrap items-center justify-center gap-2 p-2 text-body-sm"
                role="alert"
              >
                微盘目录读取失败
                <Button size="sm" variant="outline" onClick={refresh}>
                  重新加载
                </Button>
              </div>
            )}
            <Workspaces />
          </WorkspaceDisks.Provider>
        ) : !state || state.target !== target ? (
          error && !modal ? (
            disk || documentId || parent ? (
              <MissingTarget detail={error} />
            ) : (
              <div className="min-h-0 flex-1 overflow-auto px-4">
                <SpaceGuide
                  icon={HardDrive}
                  title={scope === "project" ? "项目微盘加载失败" : "空间读取失败"}
                  action={
                    <>
                      <Button onClick={refresh}>重新加载</Button>
                      <Link to="/w/space/all" className={link}>
                        返回微盘
                      </Link>
                      <Link to="/w/workbench" className={link}>
                        返回工作台
                      </Link>
                    </>
                  }
                >
                  {error}
                </SpaceGuide>
              </div>
            )
          ) : (
            <p role="status" className="m-auto">
              正在打开空间…
            </p>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1 border-b px-3 py-3">
              <Button variant="ghost" size="sm" aria-label="后退" onClick={() => navigate(-1)}>
                <ArrowLeft />
              </Button>
              <Button variant="ghost" size="sm" aria-label="前进" onClick={() => navigate(1)}>
                <ArrowRight />
              </Button>
              <DirectoryBreadcrumb
                active={active}
                trail={trail}
                view={view}
                q={q}
                fallbackTitle={
                  groups.find((g) => g[0] === scope)?.[1] ??
                  (scope === "ai-org" ? "私人 AI 组织专区" : undefined)
                }
                sharedPrivate={
                  resolvedOrg && sharedDisk
                    ? {
                        fileSpace: sharedDisk,
                        orgName: resolvedOrg.name,
                        orgSpaceId: resolvedOrg.id,
                        history: historyView || active?.kind === "ai-org",
                      }
                    : undefined
                }
              />
              {active?.permission === "access" && (
                <span className="text-label text-muted-foreground">只读</span>
              )}
              {active?.authority && active.kind !== "ai-org" && (
                <Button variant="outline" size="sm" onClick={() => show("空间权限")}>
                  <UsersRound />
                  空间权限
                </Button>
              )}
              {refreshing && (
                <span role="status" className="text-label text-muted-foreground">
                  正在更新…
                </span>
              )}
              <Button variant="ghost" size="sm" aria-label="刷新" onClick={refresh}>
                <RefreshCw />
              </Button>
            </div>
            {error && !modal && <p role="alert">{error}</p>}
            {resolvedOrg && sharedDisk && (
              <nav
                aria-label="私人 AI 组织模块"
                className="flex flex-wrap gap-2 border-b px-4 py-2"
              >
                {privateOrgTabs.map(([id, label]) => {
                  const to =
                    id === "files"
                      ? sharedPrivateOrgFilesLink(sharedDisk.id, resolvedOrg.id)
                      : orgModuleLink(id, resolvedOrg.id);
                  return (
                    <Link
                      key={id}
                      className={link + (id === "files" && !historyView ? " bg-secondary" : "")}
                      to={to}
                      aria-current={id === "files" && !historyView ? "page" : undefined}
                      data-file-space-id={id === "files" ? sharedDisk.id : undefined}
                      data-org-space-id={id === "files" ? undefined : resolvedOrg.id}
                    >
                      {label}
                    </Link>
                  );
                })}
              </nav>
            )}
            {resolvedOrg && orgLegacy[0] && !historyView && (
              <p className="border-b px-4 py-2 text-body-sm text-muted-foreground">
                检测到历史组织盘文件（只读），新文件已统一存入我的私人空间。
                <Link
                  className="ms-2 underline"
                  to={legacyAiOrgHistoryLink(orgLegacy[0].id, resolvedOrg.id)}
                >
                  只读回查
                </Link>
              </p>
            )}
            {active &&
            page &&
            documentId &&
            !page.rows.some(
              (row) =>
                row.id === documentId ||
                ("docId" in row && (row as { docId?: string }).docId === documentId),
            ) ? (
              <MissingTarget />
            ) : active && page ? (
              <FilePane
                searching={Boolean(q)}
                space={active}
                page={page}
                request={request}
                parent={parent}
                view={view}
                refresh={refresh}
                denied={hardRefresh}
                open={(id) =>
                  navigate(
                    historyView && resolvedOrg
                      ? `${spaceLink(active, id)}&history=1&orgSpaceId=${encodeURIComponent(resolvedOrg.id)}`
                      : resolvedOrg && sharedDisk && active.kind === "private"
                        ? `${spaceLink(active, id)}&orgSpaceId=${encodeURIComponent(resolvedOrg.id)}`
                        : spaceLink(active, id),
                  )
                }
                clearSearch={() =>
                  navigate(
                    historyView && resolvedOrg
                      ? `${spaceLink(active, parent, view)}&history=1&orgSpaceId=${encodeURIComponent(resolvedOrg.id)}`
                      : resolvedOrg && sharedDisk && active.kind === "private"
                        ? `${spaceLink(active, parent, view)}&orgSpaceId=${encodeURIComponent(resolvedOrg.id)}`
                        : spaceLink(active, parent, view),
                  )
                }
                documentId={documentId}
              />
            ) : disk || documentId ? (
              <MissingTarget />
            ) : (
              <div className="min-h-0 flex-1 overflow-auto px-4">
                {scope === "company" && !disk && !native ? (
                  <SpaceGuide
                    icon={Building2}
                    title="暂无可访问的企业微盘"
                    action={
                      data.createCompany ? (
                        <Button onClick={() => show("新建企业共享盘")}>
                          <Plus />
                          新建企业共享盘
                        </Button>
                      ) : (
                        <Link className={link} to="/w/space/workspaces?section=directory">
                          查看成员通讯录
                        </Link>
                      )
                    }
                  >
                    {data.createCompany
                      ? "创建企业共享盘，再为协作成员分配访问权限。"
                      : "请联系管理员创建企业共享盘或为你开通访问权限。"}
                  </SpaceGuide>
                ) : scope === "project" &&
                  !disk &&
                  !native &&
                  !workspace.spaces.some((s) => s.kind === "project") ? (
                  <SpaceGuide
                    icon={Briefcase}
                    title="暂无已获批的项目空间"
                    action={
                      <Link
                        className={link + " bg-secondary"}
                        to="/w/space/workspaces?section=project"
                      >
                        申请项目空间
                      </Link>
                    }
                  >
                    项目获批后即可共享资料。加入已有项目，请联系负责人。
                  </SpaceGuide>
                ) : (
                  <SpaceGuide
                    icon={HardDrive}
                    title={
                      scope === "project"
                        ? unconfigured
                          ? "项目微盘未配置"
                          : "项目微盘待授权"
                        : "当前微盘暂不可访问"
                    }
                    action={
                      <Link className={link} to="/w/space/workspaces?section=directory">
                        查看成员通讯录
                      </Link>
                    }
                  >
                    {scope === "project" ? (
                      <span className="text-body font-medium text-foreground">
                        {unconfigured
                          ? "请联系企业管理员完成项目微盘初始化，然后刷新。"
                          : "请联系项目负责人核实项目成员身份并开通微盘权限，然后刷新。"}
                      </span>
                    ) : (
                      "请切换空间，或联系管理员核实访问权限。"
                    )}
                  </SpaceGuide>
                )}
              </div>
            )}
            {active?.kind === "ai-org" && active.native && !view && !q && (
              <TeamFiles key={active.id} native={active.native} focus={params.get("source")} />
            )}
          </>
        )}
      </main>
      {!!modal && (
        <TorchlingModal
          title={modal}
          size="md"
          onClose={() => {
            show("");
            fail("");
          }}
        >
          {modal === "空间权限" && active ? (
            <SpaceMembers space={active} request={request} />
          ) : (
            <>
              <Input
                value={name}
                aria-label="共享盘名称"
                placeholder="共享盘名称"
                onChange={(e) => rename(e.target.value)}
              />
              <Button onClick={() => void create()}>创建</Button>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </TorchlingModal>
      )}
    </div>
  );
}
export function SpaceMatrix({ scope }: { scope: string }) {
  const slotActive = useKeepAliveActive();
  const snapshot = useKeepAliveRouteSnapshot();
  const { data } = useWorkspace();
  const livePath = useParams();
  const artifactId = slotActive ? livePath.artifactId : snapshot.pathParams.artifactId;
  if (artifactId && scope === "all")
    return (
      <Embedded surface="embedded">
        <ArtifactsPage surface="embedded" />
      </Embedded>
    );
  if (
    !["workspaces", "all", "company", "private", "project", "ai-org", "recent", "trash"].includes(
      scope,
    )
  )
    return <MissingTarget />;
  return <Browser key={data.uid} uid={data.uid} scope={scope} />;
}
