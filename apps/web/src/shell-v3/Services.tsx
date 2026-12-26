import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { PluginsPanel } from "../pages/plugins/PluginsOverlay";
import { DevicesPage } from "../pages/torchling/devices/DevicesPage";
import { Goals } from "../pages/torchling/goals";
import { AiMeetingCenter } from "../pages/torchling/meetings/AiMeetingCenter";
import { TasksPage } from "../pages/torchling/tasks";
import { CrossOrganizationWorkflows } from "../pages/torchling/workflows";
import { WorkflowManager } from "../pages/workflows/workflow-manager";
import { Embedded, ModuleTabs, SpaceSwitcher, useWorkspaceBots } from "./Embedded";
import { navigationKey, usePageScroll } from "./navigation-cache";
import { capabilities, tasks } from "./registry";
import { SkillCenter } from "./SkillCenter";
import { Slot } from "./Slot";
import { useWorkspace } from "./workspace-context";

export function Services({ section, tab }: { section: "capability" | "tasks"; tab?: string }) {
  const { t } = useLingui();
  const { data, activeSpaceId } = useWorkspace();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const task = section === "tasks";
  const items = task ? tasks : capabilities;
  const workflows = tab === "workflows";
  const kind = data.spaces.find((s) => s.id === activeSpaceId)?.kind;
  const active =
    !task && workflows ? "apps" : (items.find(([id]) => id === tab)?.[0] ?? items[0][0]);
  const enterprise = task && workflows;
  const bots = useWorkspaceBots(active === "skills" || (!task && workflows));
  const bot = data.bots.find((b) => b.isMain)?.id;
  const root = `/w/${section}`;
  const list = task && active === "list";
  const scroll = usePageScroll(data.uid, activeSpaceId, section + "/" + active);
  const identity = JSON.stringify(navigationKey(data.uid, activeSpaceId));
  if (enterprise && (params.has("spaceId") || params.has("space")))
    return <Navigate replace to="/w/tasks/workflows" />;
  if (task && !enterprise && ((!list && !params.has("spaceId")) || (tab && active !== tab))) {
    const q = new URLSearchParams(params);
    if (!q.has("spaceId") && activeSpaceId) q.set("spaceId", activeSpaceId);
    if (tab && active !== tab) q.set("workId", tab);
    return (
      <Navigate
        replace
        to={{
          pathname: active === "meetings" ? location.pathname : `${root}/${active}`,
          search: q.toString(),
        }}
      />
    );
  }
  return (
    <Embedded key={identity} surface="embedded" scroll={scroll} lockScroll={active === "skills"}>
      <ModuleTabs
        label={task ? "任务分类" : "能力分类"}
        items={items}
        active={active}
        root={root}
        dense={active === "skills"}
      >
        {active === "skills" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate("/w/capability/skills?create=1")}
          >
            + 新建技能
          </Button>
        )}
        {!enterprise && !list && (task || workflows) && (
          <SpaceSwitcher
            workflows={workflows}
            to={(id) =>
              `${root}/${workflows ? "workflows" : active}?spaceId=${encodeURIComponent(id)}`
            }
          />
        )}
        {active === "apps" && (
          <div className="rounded-full bg-tone-jade/10 px-3 py-1.5 text-body-sm text-tone-jade hover:bg-tone-jade/15">
            <Link to={workflows ? "/w/capability/apps" : "/w/capability/workflows"}>
              {workflows ? "返回应用中心" : t`工作流`}
            </Link>
          </div>
        )}
      </ModuleTabs>
      {active === "list" && (
        <TasksPage
          directory={data}
          key={activeSpaceId}
          projectId={data.spaces.find((s) => s.id === activeSpaceId && s.kind === "project")?.id}
        />
      )}
      {active === "meetings" && activeSpaceId && (
        <AiMeetingCenter
          key={JSON.stringify([data.uid, activeSpaceId])}
          uid={data.uid}
          space={activeSpaceId}
        />
      )}
      {active === "goals" && <Goals key={activeSpaceId} />}

      {enterprise && <CrossOrganizationWorkflows />}
      {!task && workflows && (
        <WorkflowManager
          surface="embedded"
          draftOnly={kind !== "private" && kind !== "ai-organization"}
          bots={bots}
          draftId={params.get("workflow-draft") ?? undefined}
        />
      )}
      {active === "skills" && (
        <SkillCenter
          embedded
          bots={bots}
          activeBotId={bot}
          openChat={(b) => navigate(`/w/workbench/${encodeURIComponent(b.id)}`)}
        />
      )}
      {active === "apps" && !workflows && <PluginsPanel activeBotId={bot} />}
      {active === "harness" && (
        <>
          <div className="text-tone-sky [&>p]:bg-tone-sky/5">
            <Slot name="capability.harness.banner" />
          </div>
          <DevicesPage uid={data.uid} />
        </>
      )}
    </Embedded>
  );
}
