import { Button, Empty, SectionHeading } from "@rakazo/ui-web";
import { Suspense, useMemo } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Notice } from "../components/Notice";
import { PageLoading } from "../components/PageLoading";
import { lazyComponent } from "../lib/platform/preload-recovery";
import { AppointmentsPage } from "../pages/auth/AppointmentsPage";
import { ProjectDecisionPage } from "../pages/auth/ProjectDecisionPage";
import { AiDirectory, ManageTeams } from "../pages/torchling/org/AiDirectory";
import { BotCenter } from "../pages/torchling/org/BotCenter";
import { IndustryChoice } from "../pages/torchling/org/IndustryChoice";
import { OrgNavigation } from "../pages/torchling/org/Navigation";
import { botPath, useRoster } from "../pages/torchling/org/studio";
import { TemplateLibraryShell } from "../pages/torchling/org/TemplateLibraryShell";
import { PermissionShortcut } from "../pages/torchling/permissions/GrokOrgPermissionsPanel";
import { EvolutionProposalInbox } from "../stage-a/evolution/EvolutionProposalInbox";
import { Embedded, ModuleTabs } from "./Embedded";
import { usePersonalEvolutionAccess } from "./enterprise-access";
import { Forbidden } from "./Forbidden";
import { pageMemory, usePageScroll } from "./navigation-cache";
import { auxiliary, orgTabs, templateTabs } from "./registry";
import { useWorkspace } from "./workspace-context";

const InternalWorkflowPage = lazyComponent(() =>
  import("../pages/torchling/workflows/internal-gov/InternalWorkflowPage").then(
    (m) => m.InternalWorkflowPage,
  ),
);
const Structure = lazyComponent(() =>
  import("./OrganizationStructure").then((m) => m.OrganizationStructure),
);
function WorkflowGuide({ unavailable = false }: { unavailable?: boolean }) {
  return (
    <Empty role="status">
      {unavailable
        ? "此工作流不可用，请重新选择 AI 组织。"
        : "暂无 AI 组织，可前往工作台或组织页创建。"}
      <div className="flex gap-4">
        <Link className="underline" to="/w/workbench">
          工作台
        </Link>
        <Link className="underline" to="/w/org/ai-orgs">
          AI 组织
        </Link>
      </div>
    </Empty>
  );
}

function FirstVisibleWorkflow() {
  const { data } = useWorkspace();
  const roster = useRoster();
  if (roster.isError)
    return (
      <Notice tone="error">
        暂时无法读取 AI 组织。
        <Button variant="ghost" onClick={() => void roster.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!roster.data) return <PageLoading />;
  const team = roster.data.teams.find((t) =>
    data.spaces.some((s) => s.kind === "ai-organization" && s.id === t.space),
  );
  if (!team) return <WorkflowGuide />;
  const params = new URLSearchParams({ spaceId: team.space, orgId: team.id });
  return <Navigate replace to={"/w/org/ai-workflow?" + params} />;
}

export function Organization({ tab }: { tab?: string }) {
  const { data, activeSpaceId } = useWorkspace();
  const location = useLocation(),
    navigate = useNavigate();
  const [params] = useSearchParams();
  const match = useMatch("/w/org/ai-orgs/bots/:botId");
  const memory = useMemo(
    () => pageMemory(data.uid, activeSpaceId, "org"),
    [data.uid, activeSpaceId],
  );
  const scroll = usePageScroll(data.uid, activeSpaceId, "org", !tab || tab === "structure");
  const personalEvolution = usePersonalEvolutionAccess(data.uid, activeSpaceId ?? undefined);
  if (tab === "ai-workflow") {
    const teamId = params.get("orgId"),
      spaceId = params.get("spaceId");
    if (params.get("scope") === "personal_home") {
      if (!personalEvolution) return <WorkflowGuide unavailable />;
      const { userId, leader, threadId } = location.state ?? {};
      if (
        teamId ||
        !spaceId ||
        activeSpaceId !== spaceId ||
        data.uid !== userId ||
        typeof leader !== "string" ||
        !leader ||
        typeof threadId !== "string" ||
        !threadId ||
        !data.spaces.some((s) => s.id === spaceId && s.kind === "private") ||
        !data.bots.some((bot) => bot.id === leader && bot.isMain)
      )
        return <WorkflowGuide unavailable />;
      return (
        <Embedded surface="embedded">
          <section className="mx-auto w-full max-w-6xl space-y-6 px-5 py-6 text-foreground sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionHeading variant="heading">治理提案与审计记录</SectionHeading>
              <Link
                className="text-body-sm text-muted-foreground hover:text-foreground"
                replace
                to={"/app/" + encodeURIComponent(leader) + "?" + new URLSearchParams({ spaceId })}
              >
                返回工作台
              </Link>
            </div>
            <EvolutionProposalInbox
              scopeKind="personal_home"
              view="history"
              user={data.uid}
              space={spaceId}
              leader={leader}
              threadId={threadId}
            />
          </section>
        </Embedded>
      );
    }
    if (!teamId && !spaceId && !params.has("scope"))
      return data.spaces.some((s) => s.kind === "ai-organization") ? (
        <FirstVisibleWorkflow />
      ) : (
        <WorkflowGuide />
      );
    if (
      !teamId ||
      !spaceId ||
      activeSpaceId !== spaceId ||
      !data.spaces.some((space) => space.id === spaceId && space.kind === "ai-organization")
    )
      return <WorkflowGuide unavailable />;
    return (
      <Embedded surface="embedded">
        <InternalWorkflowPage
          key={JSON.stringify([data.uid, teamId, spaceId])}
          teamId={teamId}
          spaceId={spaceId}
        />
      </Embedded>
    );
  }
  const admin = data.admin === true;
  const next = new URLSearchParams(params);
  if (tab === "admin" && !admin) return <Forbidden />;
  const legacy = tab === "roles" || tab === "my-bots" || tab === "private-teams";
  const profile =
    tab === "structure" || !tab
      ? params.get("publicBot")
      : legacy || tab === "ai-orgs"
        ? (params.get("profile") ?? params.get("member"))
        : null;
  const family = auxiliary.find(
    ([key]) =>
      key === tab ||
      (tab === "team-templates" && key === "ai-org-templates") ||
      (tab === "position-templates" && key === "role-templates"),
  )?.[0];
  const active =
    family ??
    (legacy || tab === "ai-orgs" || tab === "appointments" || tab === "project-trace"
      ? "ai-orgs"
      : "");
  if (tab === "private-teams") next.set("manage", "1");
  if (tab === "roles" && !next.has("panel")) next.set("panel", "positions");
  const target = match
    ? location.pathname
    : profile
      ? botPath(profile)
      : tab === "appointments" || tab === "project-trace"
        ? `/w/org/${tab}`
        : active
          ? `/w/org/${active}`
          : "/w/org";
  if (target !== location.pathname)
    return (
      <Navigate replace to={{ pathname: target, search: next.toString(), hash: location.hash }} />
    );
  const templates = family && family !== "norms";
  const detail = match?.params.botId;
  const selectNode = (id?: string) => {
    const search = new URLSearchParams(params);
    memory.save({ selection: id });
    if (id) search.set("node", id);
    else search.delete("node");
    navigate({ pathname: "/w/org", search: search.toString() });
  };
  return (
    <Embedded surface="embedded">
      <ModuleTabs
        label="组织资料"
        root="/w/org"
        items={orgTabs}
        active={templates ? templateTabs[0][0] : active}
      >
        {active === "ai-orgs" && activeSpaceId && (
          <Link
            className="text-body-sm underline"
            to={`/w/tasks/meetings?${new URLSearchParams({ spaceId: activeSpaceId })}`}
          >
            相关会议与决议
          </Link>
        )}
        {admin && <PermissionShortcut />}
      </ModuleTabs>
      {admin && activeSpaceId && (!tab || tab === "structure" || tab === "admin") && (
        <IndustryChoice uid={data.uid} space={activeSpaceId} />
      )}
      {templates && (
        <nav
          aria-label="模板分类"
          className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2 sm:px-5"
        >
          {templateTabs.map(([id, label]) => (
            <Link
              key={id}
              to={`/w/org/${id}`}
              aria-current={active === id ? "page" : undefined}
              className="rounded-lg px-2 py-2 text-body-sm text-muted-foreground hover:bg-accent focus-visible:outline-focus-accent aria-[current=page]:bg-secondary aria-[current=page]:font-medium aria-[current=page]:text-foreground sm:px-3"
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
      <div
        ref={scroll}
        data-org-page={active || "structure"}
        key={[data.uid, admin, activeSpaceId, active, detail].join("/")}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto"
      >
        <ErrorBoundary
          fallback={
            <p role="alert" className="p-5">
              暂时无法读取组织资料，请刷新后重试。
            </p>
          }
        >
          <Suspense fallback={<PageLoading />}>
            {detail ? (
              <BotCenter id={detail} />
            ) : family ? (
              <TemplateLibraryShell family={family} />
            ) : tab === "appointments" ? (
              <section className="overflow-auto p-5">
                <AppointmentsPage embedded />
              </section>
            ) : tab === "project-trace" ? (
              <ProjectDecisionPage />
            ) : tab === "ai-orgs" ? (
              admin && params.get("manage") === "1" ? (
                <ManageTeams />
              ) : (
                <AiDirectory />
              )
            ) : (
              <OrgNavigation.Provider
                value={{
                  tab: "enterprise",
                  node: params.get("node") ?? memory.read()?.selection,
                  selectNode,
                  openBot: (id) => navigate(botPath(id)),
                }}
              >
                <Structure design={admin} />
              </OrgNavigation.Provider>
            )}
          </Suspense>
        </ErrorBoundary>
      </div>
    </Embedded>
  );
}
