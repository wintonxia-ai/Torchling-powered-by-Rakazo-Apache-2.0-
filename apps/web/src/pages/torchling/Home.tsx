import { Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { Forbidden } from "../../shell-v3/Forbidden";
import { botConversation, retiredSpaceTarget } from "../../shell-v3/registry";
import { settingsPage } from "../../shell-v3/settings-registry";
import { useWorkspace } from "../../shell-v3/workspace-context";

export type { Person } from "../../shell-v3/workspace-context";

const Messages = lazyComponent(() => import("../../shell-v3/Messages").then((m) => m.Messages));
const Workbench = lazyComponent(() => import("../Shell").then((m) => m.ShellPage));
const Organization = lazyComponent(() =>
  import("../../shell-v3/Organization").then((m) => m.Organization),
);
const ManageConsole = lazyComponent(() =>
  import("../../shell-v3/ManageConsole").then((m) => m.ManageConsole),
);
const SpaceModules = lazyComponent(() => import("./SpaceModules").then((m) => m.SpaceModules));
const SpaceMatrix = lazyComponent(() =>
  import("../../shell-v3/SpaceMatrix").then((m) => m.SpaceMatrix),
);
const Services = lazyComponent(() => import("../../shell-v3/Services").then((m) => m.Services));
const Connected = lazyComponent(() => import("../../shell-v3/Connected").then((m) => m.Connected));
const SettingsRoute = lazyComponent(() =>
  import("./account/SettingsDialog").then((m) => m.SettingsRoute),
);

export function TorchlingHome() {
  const { route, data, activeSpaceId, debugView } = useWorkspace();
  const { pathname, search } = useLocation();
  const { botId, groupId, publicId, projectId, assignmentId } = useParams();
  const [params] = useSearchParams();
  const [section, tab] = route.split("/");
  const retired = retiredSpaceTarget(pathname);
  if (retired) return <Navigate replace to={retired} />;
  if (pathname.startsWith("/torchling/") || pathname === "/w")
    return <Navigate replace to={`/w/${route}${search}`} />;
  switch (section) {
    case "settings": {
      const page = tab === "members" ? tab : settingsPage(tab ?? null);
      return page ? (
        <SettingsRoute page={page} uid={data.uid} />
      ) : (
        <Navigate replace to="/w/settings/general" />
      );
    }
    case "messages":
      return publicId ? <Navigate replace to={botConversation(publicId)} /> : <Messages />;
    case "workbench": {
      if (assignmentId) return <Workbench embedded />;
      const space = data.spaces.find((s) => s.id === activeSpaceId);
      const selected = params.get("privateBot");
      const target = botId ?? selected;
      if (
        projectId ||
        space?.kind === "project" ||
        ["bot", "publicBot", "projectBot", "project", "publicId", "projectId"].some((key) =>
          params.has(key),
        ) ||
        params.getAll("privateBot").length > 1 ||
        (botId && selected && selected !== botId) ||
        (target && data.publicBots.some((b) => b.id === target)) ||
        (space?.kind === "private" &&
          target &&
          target !== "main" &&
          !data.bots.some((b) => b.id === target))
      )
        return (
          <p role="status" className="m-auto p-6 text-body-sm">
            当前工作台无法打开该会话。公共和项目 Bot 请在消息中选择。
          </p>
        );
      if (groupId)
        return pathname.startsWith("/w/") ? (
          <Navigate replace to={`/app/g/${encodeURIComponent(groupId)}${search}`} />
        ) : (
          <Workbench embedded />
        );
      return <Workbench embedded />;
    }
    case "org":
      return <Organization tab={tab} />;
    case "tasks":
    case "capability":
      return <Services section={section} tab={tab} />;
    case "space":
      if (tab && ["board", "artifacts", "knowledge", "usage"].includes(tab))
        return <SpaceModules tab={tab} />;
      return <SpaceMatrix scope={tab ?? "all"} />;
    case "mail":
    case "calendar":
      return <Connected key={section} section={section} />;
    case "manage":
      if (route === "manage/debug")
        return debugView ? <ManageConsole tab="debug" /> : <Forbidden />;
      return data.admin === true ? <ManageConsole tab={tab} /> : <Forbidden />;
    default:
      return <Navigate replace to="/w/messages" />;
  }
}
