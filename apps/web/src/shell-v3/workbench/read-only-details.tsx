import type {
  Bot,
  ComputerMode,
  ComputerStatus,
  MemoryDocument,
  ThreadSnapshot,
  VoiceStatus,
} from "@rakazo/contracts";
import {
  Badge,
  BotAvatar,
  Button,
  SectionHeading,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, MessagesSquare, PanelRight, Settings } from "lucide-react";
import { lazy, memo, Suspense, useContext, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { DocumentHostModal } from "../../components/doc-host/DocumentReferencesDrawer";
import type { FileReference } from "../../components/doc-host/types";
import type { BotVoicePatch, BotVoiceRpc } from "../../components/voice/BotVoiceCard";
import { useReplyProfile } from "../../lib/models/reply-model";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useTeamDirectory } from "../../pages/role-workbench/ai-organizations";
import { historyAction } from "../../pages/torchling/history-jump";
import { ArchiveAiOrgDialog } from "../../pages/torchling/org/ArchiveAiOrgDialog";
import { WorkflowFocusSummary } from "../../pages/torchling/workflows/AiOrgInternalWorkflowPanel";
import { useKeepAliveActive } from "../KeepAliveHost";
import { reportNavigationStatus } from "../navigation-cache";
import { Slot } from "../Slot";
import { useWorkspace } from "../workspace-context";
import type { BotMemoryRpc } from "./BotMemoryListCard";
import type { BotRoutineListState, BotRoutinesRpc } from "./BotRoutineCard";
import { BotRoutineCard } from "./BotRoutineCard";
import { BotSettingsDialog } from "./bot-manage-dialog";
import type { WorkbenchComputerRpc } from "./ComputerCard";
import { WorkbenchComputerCard } from "./ComputerCard";
import { Divider, detailStyle } from "./columns";
import { useWorkbenchDocPane } from "./doc-pane-context";
import { ContextPanel, PeerPanel } from "./insight-panels";
import type { ReadStatus } from "./loaded-messages";
import { readNotice, sessionFiles } from "./loaded-messages";
import { ProfileIdentity } from "./private-profile";
import { DeskContext } from "./target";
import type { Focus } from "./use-insight";
import { useInsight } from "./use-insight";
import { WorkbenchBotTasksCard } from "./WorkbenchBotTasksCard";

const AiOrgRoundtableHost = lazy(() =>
  import("./AiOrgRoundtableDialog").then((mod) => ({ default: mod.AiOrgRoundtableHost })),
);

function WorkbenchLedgerCard({
  botId,
  spaceId,
  threadId,
  messages,
  focus,
  supervision,
  ready,
  onOpenFile,
}: {
  botId: string;
  spaceId: string;
  threadId: string;
  messages: ThreadSnapshot["messages"];
  focus: Focus;
  supervision: boolean;
  ready: boolean;
  onOpenFile: (file: FileReference) => void;
}) {
  const { activeSpaceId } = useWorkspace();
  const queries = useSpaceQueries();
  const insight = useInsight<{
    conversationId?: string;
    archivedMessageIds?: string[];
    topics?: { id: string; title: string }[];
    links?: { id: string; title: string }[];
  }>(focus, "context", undefined, ready && !supervision);
  const listing = useQuery(
    queries.artifacts.listSpace.queryOptions({
      input: { limit: 5, madeByBots: false },
      enabled: ready && !supervision && (!activeSpaceId || activeSpaceId === spaceId),
      retry: false,
    }),
  );
  const archivedIds = insight.data?.data?.archivedMessageIds;
  const filesReady =
    !insight.isPlaceholderData &&
    insight.data?.spaceId === spaceId &&
    insight.data?.data?.conversationId === threadId &&
    Array.isArray(archivedIds);
  const files = filesReady ? sessionFiles(messages, new Set(archivedIds)) : [];
  const spaceFiles = listing.data?.items?.slice(0, 5) ?? [];
  const topics = insight.data?.data?.topics?.slice(0, 3) ?? [];
  const links = insight.data?.data?.links?.slice(0, 2) ?? [];
  const empty = !files.length && !spaceFiles.length && !topics.length && !links.length;
  return (
    <section
      aria-label="资料库"
      data-testid="workbench-ledger-card"
      className="min-w-0 max-w-full space-y-3 overflow-x-hidden rounded-xl border bg-card/85 p-3.5 text-body-sm"
    >
      <p className="font-semibold text-foreground">资料与进展</p>
      {supervision ? (
        <p className="text-muted-foreground">督导附件请在授权会话中查看</p>
      ) : empty ? (
        <p className="text-label text-muted-foreground">对话中沉淀的文件与进展会自动汇总在这里</p>
      ) : (
        <>
          {files.length > 0 && (
            <div className="space-y-1">
              <p className="text-caption text-muted-foreground">会话文件</p>
              {files.map((file) => {
                const fileRef: FileReference = {
                  url: `/api/v1/torchling/artifacts/${encodeURIComponent(file.artifactId)}`,
                  name: file.name,
                  size: file.kind === "file" ? file.size : 0,
                  mime: file.mimeType,
                  space: spaceId || activeSpaceId || undefined,
                  botId,
                  conversationId: threadId,
                };
                return (
                  <button
                    type="button"
                    key={file.artifactId}
                    className="block w-full truncate text-left text-link"
                    onClick={() => onOpenFile(fileRef)}
                  >
                    {file.name}
                  </button>
                );
              })}
            </div>
          )}
          {spaceFiles.length > 0 && (
            <div className="space-y-1">
              <p className="text-caption text-muted-foreground">资料库</p>
              {spaceFiles.map((file) => {
                const fileRef: FileReference = {
                  url: `/api/v1/torchling/artifacts/${encodeURIComponent(file.id)}`,
                  name: file.name,
                  size: file.size ?? 0,
                  mime: file.mimeType ?? "application/octet-stream",
                  space: spaceId || activeSpaceId || undefined,
                  botId,
                  conversationId: threadId,
                };
                return (
                  <button
                    type="button"
                    key={file.id}
                    className="block w-full truncate text-left text-link"
                    onClick={() => onOpenFile(fileRef)}
                  >
                    {file.name}
                  </button>
                );
              })}
            </div>
          )}
          {(topics.length > 0 || links.length > 0) && (
            <div className="space-y-1">
              <p className="text-caption text-muted-foreground">近期活动</p>
              {topics.map((topic) => (
                <button
                  type="button"
                  key={topic.id}
                  className="block w-full truncate text-left text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    historyAction({
                      uid: focus.uid,
                      channel: "thread",
                      conversation: threadId,
                      bot: botId,
                      id: topic.id,
                    })
                  }
                >
                  {topic.title}
                </button>
              ))}
              {links.map((link) => (
                <p key={link.id} className="truncate text-muted-foreground">
                  {link.title}
                </p>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

type Target = { botId: string; spaceId: string; threadId: string };
export type DetailRead = Target & { status: ReadStatus };
// Supplied only by the authenticated supervisor conversation, never by service
// membership or a URL. The conversational identity includes its own thread.
export type Supervision = Target & {
  userId: string;
  kind: "public" | "project";
  channel: "supervision";
};
export const WorkbenchDetails = memo(function WorkbenchDetails({
  bot,
  activeThreadId,
  read,
  supervision,
  snapshot,
  computer,
  computerRpc,
  computerSetRpc,
  voiceStatus,
  voiceRpc,
  memoryRpc,
  initialMemoryDocuments,
  routineList,
  routinesRpc,
  onOpenComputer,
  peers,
  openPeer,
  onProfileSaved,
}: {
  bot: Bot;
  activeThreadId?: string;
  read?: DetailRead;
  supervision?: Supervision;
  snapshot?: ThreadSnapshot | null;
  computer?: ComputerStatus | null;
  computerRpc?: Partial<WorkbenchComputerRpc>;
  computerSetRpc?: (input: {
    botId: string;
    mode: ComputerMode;
    managedDesktop?: boolean;
  }) => Promise<unknown>;
  voiceStatus?: VoiceStatus | null;
  voiceRpc?: Partial<BotVoiceRpc>;
  memoryRpc?: Partial<BotMemoryRpc>;
  initialMemoryDocuments?: MemoryDocument[];
  routineList?: BotRoutineListState;
  routinesRpc?: Partial<BotRoutinesRpc>;
  onOpenComputer?: (botId?: string, takeControl?: boolean) => void;
  peers: Bot[];
  onProfileSaved?: (updated: Bot) => void;
  openPeer: (peer: { peerBotId: string; peerBotName: string }) => void;
}) {
  const { data, activeSpaceId } = useWorkspace();
  const desk = useContext(DeskContext);
  const queries = useSpaceQueries();
  const docPane = useWorkbenchDocPane();
  const [drawer, showDrawer] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileReference | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");
  const [roundtableHost, setRoundtableHost] = useState(false);
  const slotActive = useKeepAliveActive();
  useEffect(() => {
    if (!slotActive) {
      showDrawer(false);
      setSettingsOpen(false);
      setPreviewFile(null);
    }
  }, [slotActive]);
  useEffect(() => {
    setSettingsOpen(false);
    setPreviewFile(null);
  }, [bot.id, bot.spaceId]);
  const viewedThreadId = activeThreadId ?? bot.threadId;
  const matches = (t: Target) =>
    t.botId === bot.id && t.spaceId === bot.spaceId && t.threadId === viewedThreadId;
  const space = data.spaces.find((s) => s.id === bot.spaceId);
  const mine = space?.kind === "private" ? data.bots.find((b) => b.id === bot.id) : undefined;
  const roster = peers.filter((p) => p.spaceId === bot.spaceId);
  const team =
    space?.kind === "ai-organization" &&
    roster.some((p) => p.id === bot.id && p.threadId === bot.threadId);
  const supervised =
    supervision?.channel === "supervision" &&
    supervision.userId === data.uid &&
    matches(supervision);
  const authorized = supervision ? supervised : bot.spaceId === activeSpaceId && !!(mine || team);
  const status = !authorized
    ? "denied"
    : read
      ? matches(read)
        ? read.status
        : "loading"
      : "ready";
  const card = desk?.card;
  const bound =
    !desk ||
    (desk.uid === data.uid &&
      desk.spaceId === bot.spaceId &&
      card?.spaceId === bot.spaceId &&
      card.botId === bot.id &&
      !card.assignmentId);
  const personal =
    mine &&
    (!desk || card?.mode === "private") &&
    !data.publicBots?.some((item) => item.id === bot.id) &&
    !data.posts?.some((item) => item.id === bot.id);
  const edit =
    bound &&
    !supervision &&
    !bot.archivedAt &&
    status === "ready" &&
    (personal || (team && data.admin && card?.mode === "organization"))
      ? onProfileSaved
      : undefined;
  const saveVoice = useSave({
    save: (patch: BotVoicePatch, rpc) => rpc.bots.update({ botId: bot.id, ...patch }),
    stale: [queries.bots.list.key(), queries.bots.get.queryKey({ input: { botId: bot.id } })],
    failed: "对话声音保存失败，请稍后重试。",
    onSaved: (updated) => {
      edit?.(updated);
    },
  });
  const model = useReplyProfile(
    bot.id,
    supervision?.kind === "public" ? null : bot.spaceId,
    bot.modelId,
    status !== "denied",
  );
  const current =
    status === "ready" &&
    snapshot?.threadId === viewedThreadId &&
    !snapshot.groupId &&
    snapshot.botId === bot.id
      ? snapshot
      : null;
  const notice = readNotice(status);
  const focus = {
    uid: data.uid,
    bot: bot.id,
    thread: viewedThreadId,
    version: current?.messages.at(-1)?.id,
  };
  const others =
    current && !supervised
      ? roster.filter((p) => p.id !== bot.id && (team || data.bots.some((b) => b.id === p.id)))
      : [];
  const messages = current?.messages.filter((m) => m.threadId === viewedThreadId) ?? [];
  function openFile(fileRef: FileReference) {
    showDrawer(false);
    if (docPane?.openDoc(fileRef)) return;
    setPreviewFile(fileRef);
  }
  function renderFiles(archived: ReadonlySet<string>) {
    const files = sessionFiles(messages, archived);
    return (
      <>
        <SectionHeading variant="label">会话文件</SectionHeading>
        {supervised ? (
          <p className="text-muted-foreground">督导附件请在授权会话中查看</p>
        ) : files.length ? (
          files.map((file) => {
            const fileRef: FileReference = {
              url: `/api/v1/torchling/artifacts/${encodeURIComponent(file.artifactId)}`,
              name: file.name,
              size: file.kind === "file" ? file.size : 0,
              mime: file.mimeType,
              space: bot.spaceId || activeSpaceId || undefined,
              botId: bot.id,
              conversationId: viewedThreadId,
            };
            return (
              <Link
                className="block truncate text-link"
                key={file.artifactId}
                to={
                  "/app/artifacts/" +
                  encodeURIComponent(file.artifactId) +
                  "?spaceId=" +
                  encodeURIComponent(activeSpaceId ?? "")
                }
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  openFile(fileRef);
                }}
              >
                {file.name}
              </Link>
            );
          })
        ) : (
          <p className="text-muted-foreground">已加载的消息中暂无文件</p>
        )}
      </>
    );
  }
  const deskComputerRpc =
    desk?.rpc && typeof desk.rpc === "object" && "computer" in desk.rpc && desk.rpc.computer
      ? desk.rpc.computer
      : undefined;
  const deskSetComputer =
    desk?.rpc &&
    typeof desk.rpc === "object" &&
    "bots" in desk.rpc &&
    desk.rpc.bots &&
    typeof desk.rpc.bots === "object" &&
    "setComputer" in desk.rpc.bots
      ? desk.rpc.bots.setComputer
      : undefined;
  const resolvedSetComputer = computerSetRpc ?? computerRpc?.setComputer ?? deskSetComputer;
  const resolvedComputerRpc: Partial<WorkbenchComputerRpc> | undefined = useMemo(
    () =>
      computerRpc || deskComputerRpc || resolvedSetComputer
        ? {
            ...(deskComputerRpc ?? {}),
            ...(computerRpc ?? {}),
            ...(resolvedSetComputer ? { setComputer: resolvedSetComputer } : {}),
          }
        : undefined,
    [computerRpc, deskComputerRpc, resolvedSetComputer],
  );
  const resolvedVoiceRpc =
    voiceRpc ??
    (desk?.rpc && typeof desk.rpc === "object" && "voice" in desk.rpc && desk.rpc.voice
      ? (desk.rpc.voice as Partial<BotVoiceRpc>)
      : undefined);
  const resolvedMemoryRpc =
    memoryRpc ??
    (desk?.rpc && typeof desk.rpc === "object" && "memory" in desk.rpc && desk.rpc.memory
      ? (desk.rpc.memory as Partial<BotMemoryRpc>)
      : undefined);
  const resolvedRoutinesRpc =
    routinesRpc ??
    (desk?.rpc && typeof desk.rpc === "object" && "routines" in desk.rpc && desk.rpc.routines
      ? (desk.rpc.routines as Partial<BotRoutinesRpc>)
      : undefined);
  const isReadOnlySupervision = Boolean(supervision || supervised);
  const canEditPersonal = Boolean(personal && edit && !isReadOnlySupervision);
  const canOpenManage = Boolean(status === "ready" && authorized && !bot.archivedAt);
  const canManagePosition = Boolean(
    !isReadOnlySupervision &&
      status === "ready" &&
      !bot.archivedAt &&
      (canEditPersonal || (team && data.admin)),
  );
  const canEditVoiceAndRoutines = Boolean(edit && !isReadOnlySupervision);
  const effectiveComputer = computer ?? snapshot?.computer ?? null;
  const showComputerCard =
    Boolean(personal) &&
    !isReadOnlySupervision &&
    status === "ready" &&
    !bot.archivedAt &&
    Boolean(resolvedComputerRpc || effectiveComputer);
  const roleLabel = supervised
    ? supervision.kind === "project"
      ? "项目岗督导"
      : "公共岗督导"
    : mine?.isMain
      ? "私人主 Bot"
      : mine
        ? "私人 Bot"
        : "组织 Bot";
  const statusDot =
    effectiveComputer?.state === "running"
      ? { label: "运行中", dotClass: "bg-tone-jade" }
      : effectiveComputer?.state === "stopped" || effectiveComputer?.state === "suspended"
        ? { label: "休眠中", dotClass: "bg-muted-foreground/50" }
        : { label: "在线", dotClass: "bg-tone-jade" };
  const roleMeta = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="violet">{roleLabel}</Badge>
      <span
        data-testid="living-card-status"
        className="inline-flex items-center gap-1 text-caption text-muted-foreground"
      >
        <span aria-hidden className={`size-2 rounded-full ${statusDot.dotClass}`} />
        {statusDot.label}
      </span>
    </div>
  );
  const settingsButton = canOpenManage ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-testid="bot-settings-button"
      onClick={() => setSettingsOpen(true)}
      className="shrink-0 gap-1.5 rounded-full px-2.5 text-label font-medium whitespace-nowrap"
    >
      <Settings aria-hidden className="size-3.5" />
      管理
    </Button>
  ) : null;
  const tabs = (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 max-w-full">
      <TabsList variant="line" className="w-full min-w-0">
        <TabsTrigger value="profile">档案</TabsTrigger>
        <TabsTrigger value="context">上下文</TabsTrigger>
        <TabsTrigger value="peers">跨 Bot 对话</TabsTrigger>
      </TabsList>
      <TabsContent value="profile" className="mt-4 space-y-4">
        {status === "denied" ? (
          <p role="status">{notice}</p>
        ) : (
          <>
            {team &&
              !supervision &&
              desk?.card?.teamId &&
              desk.uid === data.uid &&
              desk.card.botId === bot.id &&
              desk.spaceId === bot.spaceId && (
                <WorkflowFocusSummary teamId={desk.card.teamId} spaceId={desk.spaceId} />
              )}
            <section
              aria-label="同事名片"
              data-testid="living-colleague-card"
              className="torch-card-elevated flex min-w-0 max-w-full flex-col gap-3 overflow-x-hidden rounded-2xl p-4"
            >
              {edit ? (
                <ProfileIdentity
                  key={bot.id}
                  bot={bot}
                  layout="inline"
                  meta={roleMeta}
                  actions={settingsButton}
                  onSaved={edit}
                />
              ) : (
                <div className="flex w-full min-w-0 items-start gap-3">
                  <div className="shrink-0">
                    <BotAvatar
                      size={56}
                      identity={bot.id}
                      color={bot.color}
                      avatarSet={bot.avatarSet}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5 text-left">
                    <div className="min-w-0">
                      <p
                        data-testid="living-card-bot-name"
                        className="max-w-full line-clamp-2 break-words text-heading3 font-semibold leading-snug"
                        title={bot.name}
                      >
                        {bot.name}
                      </p>
                    </div>
                    {(roleMeta || settingsButton) && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {roleMeta ? <div className="min-w-0">{roleMeta}</div> : null}
                        {settingsButton ? (
                          <div className="ms-auto shrink-0 whitespace-nowrap">{settingsButton}</div>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {bot.description && (
                <p
                  className="line-clamp-3 text-body-sm leading-relaxed text-muted-foreground"
                  title={bot.description}
                >
                  {bot.description}
                </p>
              )}
            </section>
            <BotRoutineCard
              key={`routines-${bot.id}`}
              botId={bot.id}
              editable={canEditVoiceAndRoutines}
              routineList={routineList}
              routinesRpc={resolvedRoutinesRpc}
              allowRemoteRead={!isReadOnlySupervision && Boolean(resolvedRoutinesRpc)}
            />
            <WorkbenchBotTasksCard
              key={`tasks-${bot.id}`}
              uid={data.uid}
              spaceId={bot.spaceId}
              botId={bot.id}
              ready={status === "ready"}
              supervision={isReadOnlySupervision}
            />
            {showComputerCard && (
              <WorkbenchComputerCard
                key={`computer-${bot.id}`}
                uid={data.uid}
                botId={bot.id}
                spaceId={bot.spaceId}
                active={activeTab === "profile"}
                supervision={isReadOnlySupervision}
                canManage={canEditPersonal}
                initialComputer={effectiveComputer}
                rpc={resolvedComputerRpc}
                onOpenComputer={onOpenComputer}
              />
            )}
            <WorkbenchLedgerCard
              botId={bot.id}
              spaceId={bot.spaceId}
              threadId={viewedThreadId}
              messages={messages}
              focus={focus}
              supervision={isReadOnlySupervision}
              ready={status === "ready"}
              onOpenFile={openFile}
            />
            {(status !== "ready" || !current) && <p className="text-muted-foreground">{notice}</p>}
            <dl className="min-w-0 max-w-full divide-y overflow-x-hidden rounded-xl border bg-card/80 px-4 text-body-sm">
              {[
                ["模型", model.label],
                ["创建日期", new Date(bot.createdAt).toLocaleDateString("zh-CN")],
                ["更新时间", bot.updatedAt && new Date(bot.updatedAt).toLocaleString("zh-CN")],
              ].map(
                ([label, value]) =>
                  value && (
                    <div key={label} className="flex justify-between gap-3 py-2.5">
                      <dt className="shrink-0 text-muted-foreground">{label}</dt>
                      <dd className="truncate" title={value}>
                        {value}
                      </dd>
                    </div>
                  ),
              )}
            </dl>
            {team &&
              bound &&
              !supervision &&
              card?.mode === "organization" &&
              card.teamId &&
              status === "ready" &&
              !bot.archivedAt && (
                <OrganizationActions
                  key={card.teamId}
                  uid={data.uid}
                  spaceId={bot.spaceId}
                  teamId={card.teamId}
                  onOpened={() => setRoundtableHost(true)}
                />
              )}
          </>
        )}
      </TabsContent>
      <TabsContent value="context" className="mt-4 space-y-4 text-body-sm">
        {current ? (
          <ContextPanel
            onJump={() => showDrawer(false)}
            focus={focus}
            files={{ spaceId: bot.spaceId, render: renderFiles }}
            userFacing
          />
        ) : (
          <p className="text-muted-foreground">{notice}</p>
        )}
      </TabsContent>
      <TabsContent value="peers" className="mt-4 space-y-2">
        {current && <PeerPanel focus={focus} />}
        {others.length ? (
          others.map((p) => (
            <Button
              key={p.id}
              variant="ghost"
              className="w-full justify-start"
              onClick={() => openPeer({ peerBotId: p.id, peerBotName: p.name })}
            >
              {p.name}
            </Button>
          ))
        ) : (
          <p className="text-body-sm text-muted-foreground">{current ? null : notice}</p>
        )}
      </TabsContent>
    </Tabs>
  );
  return (
    <Slot name="workbench.detail.tabs">
      <Divider side="right" />
      <aside aria-label="工作台详情" className={detailStyle}>
        {tabs}
      </aside>
      <Sheet open={drawer} onOpenChange={showDrawer}>
        <SheetTrigger
          render={
            <Button
              aria-label="打开工作台详情"
              title="工作台详情"
              variant="outline"
              size="icon"
              className="shrink-0 self-start rounded-full bg-dialog max-md:mt-2 md:absolute md:end-3 md:top-16 md:z-20 xl:hidden"
            />
          }
        >
          <PanelRight />
        </SheetTrigger>
        <SheetContent className="min-w-0 overflow-x-hidden overflow-y-auto p-4">
          <SheetTitle>工作台详情</SheetTitle>
          {drawer ? tabs : null}
        </SheetContent>
      </Sheet>
      {roundtableHost ? (
        <Suspense fallback={null}>
          <AiOrgRoundtableHost />
        </Suspense>
      ) : null}
      {canOpenManage && (
        <BotSettingsDialog
          key={`settings-${bot.id}`}
          bot={bot}
          open={settingsOpen}
          editable={canEditPersonal}
          focus={focus}
          isMain={Boolean(mine?.isMain)}
          canManagePosition={canManagePosition}
          onOpenChange={setSettingsOpen}
          onSaved={edit ?? (() => undefined)}
          voiceStatus={voiceStatus}
          voiceRpc={resolvedVoiceRpc}
          voiceEditable={canEditPersonal}
          voiceSaving={saveVoice.pending}
          onSaveVoice={canEditPersonal ? (patch) => saveVoice.run(patch) : undefined}
          memoryRpc={resolvedMemoryRpc}
          initialMemoryDocuments={initialMemoryDocuments}
          memoryAllowRemoteRead={!isReadOnlySupervision || Boolean(memoryRpc)}
          memoryLoadOnMount={
            !isReadOnlySupervision &&
            Boolean(resolvedMemoryRpc || initialMemoryDocuments !== undefined)
          }
          canArchive={Boolean(
            personal && mine?.isMain === false && card?.leader === false && !bot.parentBotId,
          )}
          threadId={snapshot?.threadId ?? viewedThreadId}
          teamId={card?.mode === "organization" ? card.teamId : undefined}
        />
      )}
      {previewFile ? (
        <DocumentHostModal file={previewFile} close={() => setPreviewFile(null)} />
      ) : null}
    </Slot>
  );
});

// The directory endpoint returns only internal organizations owned by this user.
function OrganizationActions({
  uid,
  spaceId,
  teamId,
  onOpened,
}: {
  uid: string;
  spaceId: string;
  teamId: string;
  onOpened: () => void;
}) {
  const { data, isError } = useTeamDirectory(uid, spaceId);
  const team = data?.items.find((item) => item.id === teamId && item.space === spaceId);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const history = useQuery({
    queryKey: ["torchling", "ai-org-history-check", uid, spaceId],
    enabled: !!team?.memberRevision,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const response = await fetch("/api/torchling/groups", {
        cache: "no-store",
        credentials: "include",
        headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
      });
      if (response.status === 401 || response.status === 403)
        reportNavigationStatus(response.status);
      if (!response.ok) return [];
      const page: {
        items?: { groupId: string; unread?: number; cursor?: { readSeq?: number } | null }[];
      } = await response.json();
      const kept: string[] = [];
      for (const item of page.items ?? []) {
        if ((item.unread ?? 0) > 0 || (item.cursor?.readSeq ?? 0) > 0) {
          kept.push(item.groupId);
          continue;
        }
        const messages = await fetch(
          `/api/torchling/groups/${encodeURIComponent(item.groupId)}/messages?limit=1`,
          {
            cache: "no-store",
            credentials: "include",
            headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
          },
        );
        if (messages.status === 401 || messages.status === 403)
          reportNavigationStatus(messages.status);
        if (!messages.ok) continue;
        const body: { items?: unknown[] } = await messages.json();
        if ((body.items ?? []).length) kept.push(item.groupId);
      }
      return kept;
    },
  });
  if (isError || !team?.memberRevision) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<Link to={`/w/org/ai-orgs?team=${encodeURIComponent(team.id)}`} />}
      >
        组织管理
        <ExternalLink aria-hidden className="size-3.5" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          void import("./AiOrgRoundtableDialog").then((mod) => {
            mod.openAiOrgRoundtable({ uid, teamId, spaceId, name: team.name });
            onOpened();
          });
        }}
      >
        <MessagesSquare aria-hidden className="size-3.5" />
        圆桌讨论
      </Button>
      {history.data?.length ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            void import("./AiOrgRoundtableDialog").then((mod) => {
              mod.openAiOrgHistory({ uid, teamId, spaceId, name: team.name });
              onOpened();
            });
          }}
        >
          历史群聊记录（只读）
        </Button>
      ) : null}
      <Button variant="destructive-secondary" size="sm" onClick={() => setOpen(true)}>
        解散 AI 组织
      </Button>
      {open && (
        <ArchiveAiOrgDialog
          team={{ ...team, memberRevision: team.memberRevision, edit: true }}
          onClose={() => setOpen(false)}
          onDissolved={() => navigate("/w/workbench", { replace: true })}
        />
      )}
    </div>
  );
}
