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
import { ExternalLink, PanelRight, Settings } from "lucide-react";
import { memo, useContext, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { DocumentHostModal } from "../../components/doc-host/DocumentReferencesDrawer";
import type { FileReference } from "../../components/doc-host/types";
import type { BotVoicePatch, BotVoiceRpc } from "../../components/voice/BotVoiceCard";
import { BotVoiceCard } from "../../components/voice/BotVoiceCard";
import { useReplyProfile } from "../../lib/models/reply-model";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useTeamDirectory } from "../../pages/role-workbench/ai-organizations";
import { messageCount } from "../../pages/shell/composer/thread-delivery";
import { ArchiveAiOrgDialog } from "../../pages/torchling/org/ArchiveAiOrgDialog";
import { WorkflowFocusSummary } from "../../pages/torchling/workflows/AiOrgInternalWorkflowPanel";
import { useKeepAliveActive } from "../KeepAliveHost";
import { Slot } from "../Slot";
import { useWorkspace } from "../workspace-context";
import type { BotMemoryRpc } from "./BotMemoryListCard";
import { BotMemoryListCard } from "./BotMemoryListCard";
import type { BotRoutineListState, BotRoutinesRpc } from "./BotRoutineCard";
import { BotRoutineCard } from "./BotRoutineCard";
import type { WorkbenchComputerRpc } from "./ComputerCard";
import { WorkbenchComputerCard } from "./ComputerCard";
import { Divider, detailStyle } from "./columns";
import { useWorkbenchDocPane } from "./doc-pane-context";
import { ContextPanel, PeerPanel } from "./insight-panels";
import type { ReadStatus } from "./loaded-messages";
import { readNotice, sessionFiles } from "./loaded-messages";
import { PersonalGovernanceEntry } from "./personal-governance";
import {
  ArchivePrivateBot,
  BotPersonaCard,
  BotSettingsDialog,
  ProfileIdentity,
} from "./private-profile";
import { DeskContext } from "./target";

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
  const slotActive = useKeepAliveActive();
  useEffect(() => {
    if (!slotActive) showDrawer(false);
  }, [slotActive]);
  const [previewFile, setPreviewFile] = useState<FileReference | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");
  const matches = (t: Target) =>
    t.botId === bot.id && t.spaceId === bot.spaceId && t.threadId === bot.threadId;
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
    snapshot?.threadId === bot.threadId &&
    !snapshot.groupId &&
    snapshot.botId === bot.id
      ? snapshot
      : null;
  const notice = readNotice(status);
  const focus = {
    uid: data.uid,
    bot: bot.id,
    thread: bot.threadId,
    version: current?.messages.at(-1)?.id,
  };
  const others =
    current && !supervised
      ? roster.filter((p) => p.id !== bot.id && (team || data.bots.some((b) => b.id === p.id)))
      : [];
  const messages = current?.messages.filter((m) => m.threadId === bot.threadId) ?? [];
  const countLabel = messageCount(messages);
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
              conversationId: bot.threadId,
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
                  showDrawer(false);
                  if (docPane?.openDoc(fileRef)) return;
                  setPreviewFile(fileRef);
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
  const settingsButton = canEditPersonal ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-testid="bot-settings-button"
      onClick={() => setSettingsOpen(true)}
      className="shrink-0 gap-1.5 rounded-full px-2.5 text-label font-medium whitespace-nowrap"
    >
      <Settings aria-hidden className="size-3.5" />
      设置
    </Button>
  ) : null;
  const tabs = (
    <Tabs value={activeTab} onValueChange={setActiveTab}>
      <TabsList variant="line" className="w-full">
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
              className="torch-card-elevated flex flex-col gap-3 rounded-2xl p-4"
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
                <div className="flex w-full items-start gap-3">
                  <div className="shrink-0">
                    <BotAvatar
                      size={56}
                      identity={bot.id}
                      color={bot.color}
                      avatarSet={bot.avatarSet}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5 text-left">
                    <p
                      data-testid="living-card-bot-name"
                      className="max-w-full line-clamp-2 break-words text-heading3 font-semibold leading-snug"
                      title={bot.name}
                    >
                      {bot.name}
                    </p>
                    {roleMeta}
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
            {canEditPersonal && edit && (
              <BotSettingsDialog
                key={`settings-${bot.id}`}
                bot={bot}
                open={settingsOpen}
                editable={canEditPersonal}
                focus={focus}
                isMain={Boolean(mine?.isMain)}
                canManagePosition={canManagePosition}
                onOpenChange={setSettingsOpen}
                onSaved={edit}
              />
            )}
            <BotRoutineCard
              key={`routines-${bot.id}`}
              botId={bot.id}
              editable={canEditVoiceAndRoutines}
              routineList={routineList}
              routinesRpc={resolvedRoutinesRpc}
              allowRemoteRead={!isReadOnlySupervision && Boolean(resolvedRoutinesRpc)}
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
            <BotVoiceCard
              key={`voice-${bot.id}`}
              botId={bot.id}
              spaceId={bot.spaceId}
              voiceId={bot.voiceId}
              autoSpeak={bot.autoSpeak}
              editable={canEditVoiceAndRoutines}
              compact
              voiceStatus={voiceStatus}
              loadStatus={Boolean(voiceStatus !== undefined || resolvedVoiceRpc)}
              voiceRpc={resolvedVoiceRpc}
              saving={saveVoice.pending}
              onSave={canEditVoiceAndRoutines ? (patch) => saveVoice.run(patch) : undefined}
            />
            <div className="space-y-3">
              <BotPersonaCard
                bot={bot}
                editable={canEditPersonal}
                onOpenSettings={canEditPersonal ? () => setSettingsOpen(true) : undefined}
              />
              <BotMemoryListCard
                key={`memory-${bot.id}`}
                botId={bot.id}
                botName={bot.name}
                editable={canEditPersonal}
                allowRemoteRead={!isReadOnlySupervision || Boolean(memoryRpc)}
                loadOnMount={
                  !isReadOnlySupervision &&
                  Boolean(resolvedMemoryRpc || initialMemoryDocuments !== undefined)
                }
                initialDocuments={initialMemoryDocuments}
                memoryRpc={resolvedMemoryRpc}
              />
            </div>
            <dl className="divide-y rounded-xl border bg-card/80 px-4 text-body-sm">
              {[
                ["所在空间", space?.name],
                ["模型", model.label],
                ["创建日期", new Date(bot.createdAt).toLocaleDateString("zh-CN")],
                ["最近更新", bot.updatedAt && new Date(bot.updatedAt).toLocaleString("zh-CN")],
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
            <div className="grid grid-cols-2 gap-2 text-center text-label text-muted-foreground">
              {[
                ["已载消息", current ? countLabel : notice],
                ["可见空间", String(data.spaces.length)],
              ].map(([label, count]) => (
                <div className="rounded-xl border bg-card p-2" key={label}>
                  <strong className="mb-1 block text-body-lg tabular-nums text-tone-gold">
                    {count}
                  </strong>
                  {label}
                </div>
              ))}
            </div>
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
                />
              )}
            {personal && !supervision && (snapshot?.threadId ?? bot.threadId) && (
              <PersonalGovernanceEntry
                userId={data.uid}
                spaceId={bot.spaceId}
                leader={bot.id}
                threadId={snapshot?.threadId ?? bot.threadId}
              />
            )}
            {personal &&
              edit &&
              mine?.isMain === false &&
              card?.leader === false &&
              !bot.parentBotId && <ArchivePrivateBot key={`archive-${bot.id}`} bot={bot} />}
          </>
        )}
      </TabsContent>
      <TabsContent value="context" className="mt-4 space-y-4 text-body-sm">
        {current ? (
          <ContextPanel
            onJump={() => showDrawer(false)}
            focus={focus}
            files={{ spaceId: bot.spaceId, render: renderFiles }}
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
        <SheetContent className="overflow-y-auto p-4">
          <SheetTitle>工作台详情</SheetTitle>
          {drawer ? tabs : null}
        </SheetContent>
      </Sheet>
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
}: {
  uid: string;
  spaceId: string;
  teamId: string;
}) {
  const { data, isError } = useTeamDirectory(uid, spaceId);
  const team = data?.items.find((item) => item.id === teamId && item.space === spaceId);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  if (isError || !team?.memberRevision) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<Link to={`/w/org/ai-orgs?team=${encodeURIComponent(team.id)}`} />}
      >
        组织设置
        <ExternalLink aria-hidden className="size-3.5" />
      </Button>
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
