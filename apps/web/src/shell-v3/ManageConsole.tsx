import {
  ChartNoAxesColumn,
  ListChecks,
  RadioTower,
  ScanSearch,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { lazyComponent } from "../lib/platform/preload-recovery";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { AdminDefaultsPage } from "../pages/auth/AdminDefaultsPage";
import { CompanyUsageTable } from "../pages/auth/CompanyUsageTable";
import { CompanyWorkspacesPage } from "../pages/auth/CompanyWorkspacesPage";
import { TorchlingRouterSettings } from "../pages/model-settings/torchling-router-settings";
import { DebugWindow } from "../pages/settings/DebugWindow";
import { MembersPanel } from "../pages/torchling/account/SettingsPanel";
import { ProjectAdmin } from "../pages/torchling/ProjectAdmin";
import { GrokOrgPermissionsPanel as OrganizationPermissions } from "../pages/torchling/permissions/GrokOrgPermissionsPanel";
import { Embedded } from "./Embedded";
import { Forbidden } from "./Forbidden";
import { visibleManagement } from "./registry";
import { revealActive } from "./reveal-active";
import { useWorkspace } from "./workspace-context";

const ExternalServiceConsole = lazyComponent(() =>
  import("../pages/torchling/org/ExternalServiceConsole").then((m) => m.ExternalServiceConsole),
);

function Collaboration() {
  const { data } = useWorkspace();
  const [params, set] = useSearchParams();
  const { pathname } = useLocation();
  const tabs = [
    ["approvals", "工作空间审批"],
    ["grants", "授权项目管理员"],
  ] as const;
  const selected =
    params.get("review") ??
    (pathname === "/admin/torchling" || pathname.endsWith("/project-admins")
      ? "grants"
      : "approvals");
  const active = tabs.find(([id]) => id === selected)?.[0] ?? "approvals";
  return (
    <>
      <nav aria-label="协作审批分类" className="flex flex-wrap gap-2 border-b pb-3">
        {tabs.map(([id, title]) => (
          <Link
            key={id}
            aria-current={active === id ? "page" : undefined}
            className="rounded-lg px-3 py-2 text-body-sm hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-primary"
            to={`?review=${id}`}
          >
            {title}
          </Link>
        ))}
      </nav>
      <div className="pt-4">
        {active === "grants" ? (
          <ProjectAdmin uid={data.uid} people={data.people} />
        ) : (
          <CompanyWorkspacesPage
            key={active}
            embedded
            section={active}
            onSection={(id) => set({ review: id })}
          />
        )}
      </div>
    </>
  );
}
const sections = {
  members: [Users, "邀请和管理企业成员"],
  permissions: [ShieldCheck, "配置成员可使用的模型与默认权限"],
  usage: [ChartNoAxesColumn, "查看模型用量与使用情况"],
  debug: [ScanSearch, "检查对话上下文与调试信息"],
  "external-services": [RadioTower, "管理对外服务与灰度发布"],
  collaboration: [ListChecks, "审批空间申请与管理项目负责人"],
} as const;
export function ManageConsole({ tab }: { tab?: string }) {
  const { data, debugView, activeSpaceId } = useWorkspace();
  const [params] = useSearchParams();
  const management = visibleManagement(data.admin === true, debugView).filter(
    ([id]) => id !== "external-services" || !!activeSpaceId,
  );
  if (tab === "external-services" && (!activeSpaceId || data.admin !== true)) return <Forbidden />;
  if (tab === "debug" ? !debugView : data.admin !== true) return <Forbidden />;
  const home = data.spaces.find((s) => s.kind === "private");
  const review = params.get("review");
  if ((!tab || tab === "collaboration") && (review === "project" || review === "bot"))
    return <Navigate replace to={`/w/space/workspaces?section=${review}`} />;
  const active = management.find(([id]) => id === tab)?.[0] ?? "permissions";
  return (
    <div className="flex min-w-0 flex-1 flex-col md:flex-row">
      <nav
        aria-label="管理分类"
        className="flex min-w-0 shrink-0 gap-1 overflow-x-auto scroll-smooth whitespace-nowrap border-e bg-dialog px-3 py-2 md:w-[200px] md:flex-col md:py-5"
      >
        {management.map(([key, title]) => {
          const [Icon] = sections[key];
          return (
            <Link
              key={key}
              className="flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-body-sm hover:bg-muted aria-[current=page]:bg-tone-jade/15 aria-[current=page]:text-tone-jade"
              to={`/w/manage/${key}`}
              ref={active === key ? revealActive : undefined}
              aria-current={active === key ? "page" : undefined}
            >
              <Icon className="size-4" />
              {title}
            </Link>
          );
        })}
      </nav>
      <Embedded surface="embedded">
        {active === "permissions" ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="mx-auto w-full max-w-5xl px-4 pt-5 sm:px-6">
              {data.admin === true && (
                <SpaceRpcProvider spaceId={home?.id ?? activeSpaceId}>
                  <AdminDefaultsPage key={data.uid} surface="embedded" userId={data.uid} />
                </SpaceRpcProvider>
              )}
              {home ? (
                <TorchlingRouterSettings
                  key={JSON.stringify([data.uid, home.id])}
                  userId={data.uid}
                  spaceId={home.id}
                />
              ) : (
                <p role="status">暂未找到私人空间，无法加载智能路由。</p>
              )}
            </div>
            <OrganizationPermissions />
          </div>
        ) : (
          <div className="mx-auto w-full max-w-6xl px-2 py-4 md:p-6">
            {active === "external-services" && activeSpaceId && data.admin === true && (
              <ExternalServiceConsole
                key={JSON.stringify([data.uid, activeSpaceId])}
                spaceId={activeSpaceId}
                fallbackBots={data.publicBots}
                people={data.people}
              />
            )}
            {active === "members" && home && (
              <SpaceRpcProvider spaceId={home.id}>
                <MembersPanel
                  key={JSON.stringify([data.uid, home.id])}
                  lifecycleSpace={home.id}
                  onBack={() => window.history.back()}
                />
              </SpaceRpcProvider>
            )}
            {active === "members" && !home && <Forbidden />}
            {active === "usage" && data.admin === true && (
              <CompanyUsageTable key={data.uid} enterpriseOnly />
            )}
            {active === "debug" && (
              <DebugWindow surface="embedded" access={data.admin ? "admin" : "approved"} />
            )}
            {active === "collaboration" && <Collaboration />}
          </div>
        )}
      </Embedded>
    </div>
  );
}
