import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Clock,
  Cloud,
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
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { TorchlingModal } from "../components/TorchlingModal";
import { useEventListener } from "../lib/use-event-listener";
import { CompanyWorkspacesPage } from "../pages/auth/CompanyWorkspacesPage";
import { WorkspaceDisks } from "../pages/auth/WorkspaceOverview";
import { ArtifactsPage } from "../pages/space/Artifacts";
import { TeamFiles } from "../pages/torchling/ledger/ReadOnly";
import { DriveSetup } from "../stage-a/live/Experience";
import { Embedded } from "./Embedded";
import { BotDriveAccess, SpaceMembers } from "./file-spaces/BotDriveAccess";
import type {
  Directory,
  Folder as DirectoryNode,
  Drive,
  Page,
  RequestFiles,
  Space,
} from "./file-spaces/client";
import {
  ancestors,
  client,
  failure,
  fileParams,
  formatSize,
  spaceLink,
} from "./file-spaces/client";
import { FilePane, SpaceGuide } from "./file-spaces/FilePane";
import { useWorkspace } from "./workspace-context";

const groups = [
  ["company", "企业公共空间", Building2],
  ["project", "项目公共空间", Briefcase],
  ["private", "我的空间", UserRound],
  ["ai-org", "AI 组织空间", Network],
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
function readOpen(key: string) {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(list)) return new Set<string>(list.filter((v) => typeof v === "string"));
  } catch {
    return new Set<string>();
  }
  return new Set<string>(groups.map((g) => g[0]));
}
function Navigation({
  data,
  active,
  drive,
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
  drive: Drive;
  folders: DirectoryNode[];
  trail: DirectoryNode[];
  parent: string | null;
  view: string;
  q: string;
  create: () => void;
  request: RequestFiles;
}) {
  const { data: workspace } = useWorkspace();
  const unavailable = !data.org
    ? []
    : workspace.spaces.filter(
        (s) => s.kind === "project" && !data.spaces.some((d) => d.native === s.id),
      );
  const [mobile, toggleMobile] = useState(false);
  const key = "file-spaces/" + JSON.stringify([data.uid, data.org]);
  const [expanded, setOpen] = useState(() => readOpen(key));
  const [extra, setExtra] = useState<Record<string, DirectoryNode[]>>({});
  const [term, search] = useState(q);
  const navigate = useNavigate();
  const [error, fail] = useState("");
  const expand = useCallback(
    (value: Set<string>) => {
      setOpen(value);
      try {
        localStorage.setItem(key, JSON.stringify([...value]));
      } catch {
        fail("浏览器未允许保存展开状态");
      }
    },
    [key],
  );
  const [destination] = useSearchParams();
  const { pathname, search: locationSearch } = useLocation();
  const members = view === "workspaces";
  useEffect(() => {
    toggleMobile(false);
    search(q);
  }, [pathname, locationSearch, q]);
  const path = JSON.stringify(
    active ? [active.kind, active.id, ...trail.map((n) => active.id + "/" + n.id)] : [],
  );
  useEffect(() => {
    if (!active) return;
    const ancestors: string[] = JSON.parse(path);
    const value = readOpen(key);
    if (ancestors.length > 2 || destination.has("disk") || active.kind === "drive") {
      for (const id of ancestors) value.add(id);
      expand(value);
    }
  }, [key, path, active, expand, destination]);
  useEffect(() => {
    // Rehydrate only the disks explicitly expanded by this account.
    const persisted = readOpen(key);
    for (const disk of data.spaces) {
      if (disk.id === active?.id || !persisted.has(disk.id) || !persisted.has(disk.kind)) continue;
      void request<Page>("list", fileParams(disk), false)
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
      if (space && (space.id !== active?.id || space.kind === "drive")) {
        void request<Page>(
          "list",
          { ...fileParams(space), parent: node?.id },
          space.kind === "drive",
        )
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
    const available = space.kind === "drive" ? (extra[id] ?? nodes) : nodes;
    const children = available.filter((n) => n.parent === (parentNode?.id ?? null));
    const current = active?.id === space.id && (parentNode?.id ?? null) === parent && !view;
    return (
      <div key={id} className="ms-3">
        <div className="flex items-center">
          {children.length || !parentNode || space.kind === "drive" ? (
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
        {expanded.has(id) && children.map((n) => branch(space, n, available))}
      </div>
    );
  };
  const driveSpace: Space = {
    id: drive.version ?? "",
    kind: "drive",
    name: drive.label,
    native: null,
    authority: false,
    owner_access: false,
    permission: "manage",
    used: 0,
    quota: 0,
  };
  return (
    <>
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
        className={`${mobile ? "flex" : "hidden"} shrink-0 flex-col border-e bg-sidebar max-md:h-[52dvh] md:flex md:w-64`}
      >
        {active && (
          <form
            className="flex items-center gap-1 px-3 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (active)
                navigate(
                  spaceLink(active, active.kind === "drive" ? parent : null, view, term.trim()),
                );
            }}
          >
            <Input
              type="search"
              value={term}
              onChange={(e) => search(e.target.value)}
              aria-label="搜索文件"
              placeholder={active?.kind === "drive" ? "搜索当前目录" : "搜索当前空间"}
            />
            <Button type="submit" size="sm" variant="ghost" aria-label="搜索" disabled={!active}>
              <Search />
            </Button>
          </form>
        )}
        <div className="min-h-0 flex-1 overflow-auto p-3">
          <Link className={link} to="/w/space/board">
            <HardDrive className="size-4" />
            空间看板
          </Link>
          <Link
            className={link}
            to={
              active && active.kind !== "drive"
                ? spaceLink(active, null, "recent")
                : "/w/space/recent"
            }
            aria-current={view === "recent" ? "page" : undefined}
          >
            <Clock className="size-4" />
            最近查看
          </Link>
          {groups.map(([kind, title, Icon]) => {
            const list = data.spaces.filter((s) => s.kind === kind);
            return (
              <div key={kind} className="my-1">
                <div className="flex items-center">
                  {arrow(kind, title)}
                  <Link
                    className={link + " flex-1 font-medium"}
                    to={list[0] ? spaceLink(list[0]) : "/w/space/" + kind}
                  >
                    <Icon className="size-4" />
                    {title}
                  </Link>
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
              </div>
            );
          })}
          <div className="flex items-center">
            {drive.bound && arrow(driveSpace.id, drive.label, driveSpace)}
            <Link
              to="/w/space/drive"
              aria-current={active?.kind === "drive" ? "page" : undefined}
              className={link + " flex-1"}
            >
              <Cloud className="size-4" />
              {drive.label}
              <span className="ms-auto rounded-md bg-muted px-1.5 text-label text-muted-foreground">
                {drive.bound ? "已绑定" : "未绑定"}
              </span>
            </Link>
          </div>
          {drive.bound &&
            expanded.has(driveSpace.id) &&
            (extra[driveSpace.id] ?? (active?.kind === "drive" ? folders : []))
              .filter((n) => !n.parent)
              .map((n) => branch(driveSpace, n, extra[driveSpace.id] ?? folders))}
          <Link
            className={link}
            aria-current={view === "trash" ? "page" : undefined}
            to={
              active
                ? spaceLink(active, active.kind === "drive" ? parent : null, "trash")
                : "/w/space/trash"
            }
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
const offlineDrive: Drive = {
  label: "云盘",
  configured: false,
  bound: false,
  version: null,
  bots: [],
};

function Browser({ scope, uid }: { scope: string; uid: string }) {
  const { route, data: workspace } = useWorkspace();
  const [params] = useSearchParams();
  const disk = params.get("disk"),
    native = route.split("/")[2];
  const parent = params.get("folder");
  const q = params.get("q") ?? "";
  const members = scope === "workspaces";
  const view = scope === "recent" || scope === "trash" ? scope : "";
  const target = JSON.stringify([scope, disk, native, parent, q]);
  const abort = useRef(new AbortController());
  const request = useCallback<RequestFiles>(
    (op, values, external) => client(abort.current.signal)(op, values, external),
    [],
  );
  const [catalog, setCatalog] = useState<{ data: Directory; drive: Drive }>();
  const [state, set] = useState<{ target: string; active?: Space; page?: Page }>();
  const [error, fail] = useState("");
  const [modal, show] = useState("");
  const [name, rename] = useState("");
  const [version, bump] = useState(0);
  const refresh = useCallback(() => {
    show("");
    set(undefined);
    bump((i) => i + 1);
  }, []);
  const navigate = useNavigate();
  useEventListener(document, "visibilitychange", () => {
    if (!modal && document.visibilityState === "visible") refresh();
  });
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    const fetchPage = client(controller.signal);
    let directoryReady = false;
    const load = async () => {
      const [data, storage] = await Promise.all([
        fetchPage<Directory>("catalog"),
        fetchPage<Drive>("status", {}, true).catch((cause: unknown) => ({
          failure: failure(cause),
        })),
      ]);
      controller.signal.throwIfAborted();
      const drive = "failure" in storage ? offlineDrive : storage;
      if (data.uid !== uid) throw Error("账号已变化，请刷新");
      data.spaces = data.spaces
        .filter((s) => String(s.kind) !== "public-bot")
        .map((s) => ({
          ...s,
          name: workspace.spaces.find((w) => w.id === s.native)?.name ?? s.name,
        }));
      directoryReady = true;
      setCatalog({ data, drive });
      if (members) return;
      if ("failure" in storage && scope === "drive") throw Error(storage.failure);
      const remote = scope === "drive" || (view && disk === drive.version && !!disk);
      let active: Space | undefined = remote
        ? drive.bound && drive.version
          ? {
              id: drive.version,
              kind: "drive",
              name: drive.label,
              permission: "manage",
              authority: false,
              owner_access: false,
              native: null,
              used: 0,
              quota: 0,
            }
          : undefined
        : data.spaces.find((s) =>
            disk
              ? s.id === disk
              : native
                ? s.native === decodeURIComponent(native)
                : s.kind === (scope === "all" || view ? "private" : scope),
          );
      const page = active
        ? await fetchPage<Page>(
            "list",
            { ...fileParams(active), parent, q, view: view || "normal" },
            !!remote,
          )
        : undefined;
      if (active && remote && page)
        active = { ...active, used: page.used ?? 0, quota: page.quota ?? 0 };
      controller.signal.throwIfAborted();
      set({ target, active, page });
    };
    fail("");
    show("");
    set(undefined);
    void load().catch((e) => {
      if (!controller.signal.aborted) {
        if (!directoryReady || failure(e).includes("权限")) setCatalog(undefined);
        fail(failure(e));
      }
    });
    return () => controller.abort();
  }, [uid, scope, disk, parent, q, native, view, version, members, target, workspace.spaces]);
  const data = catalog?.data ?? { uid, org: "", spaces: [], createCompany: false };
  const unconfigured =
    scope === "project" &&
    native &&
    data.configuredProjects &&
    !data.configuredProjects.includes(decodeURIComponent(native));
  const drive = catalog?.drive ?? offlineDrive;
  const { active, page } = state?.target === target && !members ? state : {};
  const remote = scope === "drive" || active?.kind === "drive";
  const folders = page?.folders ?? [];
  const trail = ancestors(folders, parent);
  const driveAction = async (op: "authorize" | "unbind") => {
    try {
      const r = await request<{ url: string }>(op, {}, true);
      if (op === "authorize") window.location.assign(r.url);
      else {
        refresh();
        navigate("/w/space/drive", { replace: true });
      }
    } catch (e) {
      fail(failure(e));
    }
  };
  const create = async () => {
    try {
      const created = await request<{ id: string }>("create", { name });
      navigate("/w/space/company?disk=" + created.id);
    } catch (e) {
      fail(failure(e));
    }
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
      <Navigation
        key={JSON.stringify([uid, data.org])}
        data={data}
        active={active}
        drive={drive}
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
          <WorkspaceDisks.Provider value={{ catalog: catalog?.data, error, refresh }}>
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
            <div className="min-h-0 flex-1 overflow-auto px-4">
              <SpaceGuide
                icon={HardDrive}
                title={scope === "project" ? "项目微盘加载失败" : "空间读取失败"}
                action={
                  <>
                    <Button onClick={refresh}>重新加载</Button>
                    <Link to="/w/space/all" className={link}>
                      返回我的空间
                    </Link>
                  </>
                }
              >
                {error}
              </SpaceGuide>
            </div>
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
              <nav
                className="flex min-w-0 flex-1 items-center overflow-auto whitespace-nowrap max-md:order-last max-md:basis-full [&_a]:shrink-0 [&_span]:shrink-0"
                aria-label="文件路径"
              >
                {active ? (
                  <>
                    <Link className={link + " font-medium"} to={spaceLink(active)}>
                      {active.name}
                    </Link>
                    {trail.map((f) => (
                      <span className="flex items-center" key={f.id}>
                        {" "}
                        /{" "}
                        <Link className={link} to={spaceLink(active, f.id)}>
                          {f.name}
                        </Link>
                      </span>
                    ))}
                    {view && <span> / {view === "trash" ? "回收站" : "最近查看"}</span>}
                    {q && <span> / 搜索 “{q}”</span>}
                  </>
                ) : remote ? (
                  drive.label
                ) : (
                  groups.find((g) => g[0] === scope)?.[1]
                )}
              </nav>
              {active?.permission === "access" && (
                <span className="text-label text-muted-foreground">只读</span>
              )}
              {active?.authority && (
                <Button variant="outline" size="sm" onClick={() => show("空间权限")}>
                  <UsersRound />
                  空间权限
                </Button>
              )}
              {remote && drive.bound && (
                <>
                  <Button size="sm" variant="outline" onClick={() => show("Bot 访问授权")}>
                    Bot 访问授权
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => show("解绑云盘")}>
                    解绑
                  </Button>
                </>
              )}
              <Button variant="ghost" size="sm" aria-label="刷新" onClick={refresh}>
                <RefreshCw />
              </Button>
            </div>
            {error && !modal && <p role="alert">{error}</p>}
            {active?.kind === "ai-org" && (
              <nav className="flex flex-wrap gap-2 border-b px-4 py-2">
                <Link className={link + " bg-secondary"} to={spaceLink(active)}>
                  组织微盘
                </Link>
                {(
                  [
                    ["board", "看板"],
                    ["knowledge", "知识库"],
                    ["usage", "预算"],
                  ] as const
                ).map(([path, label]) => (
                  <Link
                    key={path}
                    className={link}
                    to={"/w/space/" + path + "?spaceId=" + encodeURIComponent(active.native ?? "")}
                  >
                    {label}
                  </Link>
                ))}
              </nav>
            )}
            {active && page ? (
              <FilePane
                searching={Boolean(q)}
                space={active}
                page={page}
                request={request}
                parent={parent}
                view={view}
                refresh={refresh}
                denied={refresh}
                open={(id) => navigate(spaceLink(active, id))}
              />
            ) : remote ? (
              <section className="m-auto max-w-lg space-y-4 rounded-xl border bg-card p-6">
                <Cloud />
                <SectionHeading variant="title">{drive.label}</SectionHeading>
                <DriveSetup {...drive} />
                {drive.configured && (
                  <Button onClick={() => void driveAction("authorize")}>绑定云盘</Button>
                )}
              </section>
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
          size={modal === "解绑云盘" ? "sm" : "md"}
          onClose={() => {
            show("");
            fail("");
          }}
          footer={
            modal === "解绑云盘" ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    show("");
                    fail("");
                  }}
                >
                  取消
                </Button>
                <Button onClick={() => void driveAction("unbind")}>确认解绑</Button>
              </>
            ) : null
          }
        >
          {modal === "空间权限" && active ? (
            <SpaceMembers space={active} request={request} />
          ) : modal === "Bot 访问授权" ? (
            <BotDriveAccess />
          ) : modal === "解绑云盘" ? (
            <>
              <p>解绑后，所有 Bot 的访问授权将立即撤销。</p>
            </>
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
  const { data } = useWorkspace();
  const { artifactId } = useParams();
  if (artifactId && scope === "all")
    return (
      <Embedded surface="embedded">
        <ArtifactsPage surface="embedded" />
      </Embedded>
    );
  if (
    ![
      "workspaces",
      "all",
      "company",
      "private",
      "project",
      "ai-org",
      "recent",
      "drive",
      "trash",
    ].includes(scope)
  )
    return (
      <div role="status" className="m-auto">
        当前空间暂不可用。<Link to="/w/space/all">返回我的空间</Link>
      </div>
    );
  return <Browser key={data.uid} uid={data.uid} scope={scope} />;
}
