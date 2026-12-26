import type { LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import type { ReactElement } from "react";
import { createContext, useContext, useLayoutEffect } from "react";
import { Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { Forbidden } from "../../shell-v3/Forbidden";
import { useKeepAliveTakeover } from "../../shell-v3/KeepAliveHost";
import { botConversation, retiredSpaceTarget } from "../../shell-v3/registry";
import { sectionLoaders, spaceModules } from "../../shell-v3/section-loaders";
import { settingsPage } from "../../shell-v3/settings-registry";
import { useWorkspace } from "../../shell-v3/workspace-context";

export type { Person } from "../../shell-v3/workspace-context";

const LazyRoom = lazyComponent(sectionLoaders.liveMeetings);
type RoomSlot = {
  mount: (room: ReactElement) => void;
  report: (room: LiveMeetingSummary | null) => void;
};
export const MeetingSlot = createContext<RoomSlot | null>(null);

// Keep the media owner in the persistent shell when the routed page changes.
function RoomRoute({ spaceId }: { spaceId: string }) {
  const slot = useContext(MeetingSlot);
  const { meetingId } = useParams();
  const { state } = useLocation();
  useLayoutEffect(() => {
    if (slot && meetingId)
      slot.mount(
        <LazyRoom
          key={JSON.stringify([spaceId, meetingId])}
          pinned={{ spaceId, meetingId, join: state?.liveMeetingJoin }}
          onActive={slot.report}
        />,
      );
  }, [slot, meetingId, spaceId, state]);
  return slot ? null : <LazyRoom />;
}
const LazyMessages = lazyComponent(sectionLoaders.messages);
const LazyWorkbench = lazyComponent(sectionLoaders.workbench);
const LazyOrganization = lazyComponent(sectionLoaders.org);
const LazyManageConsole = lazyComponent(sectionLoaders.manage);
const LazySpaceModules = lazyComponent(spaceModules);
const LazySpaceMatrix = lazyComponent(sectionLoaders.space);
const LazyServices = lazyComponent(sectionLoaders.tasks);
const LazyConnected = lazyComponent(sectionLoaders.mail);
const SettingsRoute = lazyComponent(() =>
  import("./account/SettingsDialog").then((m) => m.SettingsRoute),
);

export function TorchlingHome() {
  const takeover = useKeepAliveTakeover();
  const { route, data, activeSpaceId, debugView } = useWorkspace();
  const { pathname, search } = useLocation();
  const { botId, groupId, publicId, projectId, assignmentId, threadId } = useParams();
  void threadId;
  const [params] = useSearchParams();
  const [section, tab] = route.split("/");
  // React.lazy may commit a fallback even for an already resolved import.
  const Messages = sectionLoaders.messages.ready() ?? LazyMessages;
  const Workbench = sectionLoaders.workbench.ready() ?? LazyWorkbench;
  const Organization = sectionLoaders.org.ready() ?? LazyOrganization;
  const ManageConsole = sectionLoaders.manage.ready() ?? LazyManageConsole;
  const SpaceModules = spaceModules.ready() ?? LazySpaceModules;
  const SpaceMatrix = sectionLoaders.space.ready() ?? LazySpaceMatrix;
  const Services = sectionLoaders.tasks.ready() ?? LazyServices;
  const Connected = sectionLoaders.mail.ready() ?? LazyConnected;
  const retired = retiredSpaceTarget(pathname);
  if (retired) return <Navigate replace to={retired} />;
  if (pathname.startsWith("/torchling/") || pathname === "/w")
    return <Navigate replace to={`/w/${route}${search}`} />;
  switch (section) {
    case "live-meetings":
      return <RoomRoute spaceId={params.get("spaceId") || activeSpaceId || ""} />;
    case "settings": {
      const page = tab === "members" ? tab : settingsPage(tab ?? null);
      return page ? (
        <SettingsRoute page={page} uid={data.uid} />
      ) : (
        <Navigate replace to="/w/settings/general" />
      );
    }
    case "messages":
      return publicId ? (
        <Navigate replace to={botConversation(publicId)} />
      ) : takeover ? null : (
        <Messages />
      );
    case "workbench": {
      if (assignmentId) return takeover ? null : <Workbench embedded />;
      const space = data.spaces.find((s) => s.id === activeSpaceId);
      const selected = params.get("privateBot");
      const selectedPublic = params.get("publicBot");
      const selectedProject = params.get("projectBot");
      const legalProjectBot =
        selectedProject !== null &&
        params.getAll("projectBot").length === 1 &&
        Boolean(selectedProject.trim()) &&
        selectedPublic === null &&
        selected === null &&
        !botId &&
        !groupId &&
        !projectId &&
        !["bot", "project", "publicId", "projectId"].some((key) => params.has(key));
      const target = botId ?? selected;
      if (
        !legalProjectBot &&
        (projectId ||
          space?.kind === "project" ||
          ["bot", "projectBot", "project", "publicId", "projectId"].some((key) =>
            params.has(key),
          ) ||
          params.getAll("privateBot").length > 1 ||
          params.getAll("publicBot").length > 1 ||
          (selectedPublic !== null && Boolean(botId || selected || groupId)) ||
          (botId && selected && selected !== botId) ||
          (target && data.publicBots.some((b) => b.id === target)) ||
          (space?.kind === "private" &&
            target &&
            target !== "main" &&
            !data.bots.some((b) => b.id === target)))
      )
        return (
          <p role="status" className="m-auto p-6 text-body-sm">
            当前工作台无法打开该会话。公共和项目 Bot 请在消息中选择。
          </p>
        );
      if (groupId)
        return pathname.startsWith("/w/") ? (
          <Navigate replace to={`/app/g/${encodeURIComponent(groupId)}${search}`} />
        ) : takeover ? null : (
          <Workbench embedded />
        );
      return takeover ? null : <Workbench embedded />;
    }
    case "org":
      return <Organization tab={tab} />;
    case "tasks":
    case "capability":
      return <Services section={section} tab={tab} />;
    case "space":
      if (tab && ["board", "artifacts", "knowledge", "usage"].includes(tab))
        return <SpaceModules tab={tab} />;
      return takeover ? null : <SpaceMatrix scope={tab ?? "all"} />;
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
