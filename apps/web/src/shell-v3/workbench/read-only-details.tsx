import type { Bot, ComputerStatus, ThreadSnapshot } from "@rakazo/contracts";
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
import { PanelRight } from "lucide-react";
import { useContext, useState } from "react";
import { Link } from "react-router-dom";
import { useReplyProfile } from "../../lib/models/reply-model";
import { messageCount } from "../../pages/shell/composer/thread-delivery";
import { WorkflowFocusSummary } from "../../pages/torchling/workflows/AiOrgInternalWorkflowPanel";
import { Slot } from "../Slot";
import { useWorkspace } from "../workspace-context";
import type { WorkbenchComputerRpc } from "./ComputerCard";
import { WorkbenchComputerCard } from "./ComputerCard";
import { Divider, detailStyle } from "./columns";
import { ContextPanel, PeerPanel } from "./insight-panels";
import type { ReadStatus } from "./loaded-messages";
import { readNotice, sessionFiles } from "./loaded-messages";
import { ArchivePrivateBot, PrivateProfile, ProfileIdentity } from "./private-profile";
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
export function WorkbenchDetails({
  bot,
  read,
  supervision,
  snapshot,
  computer,
  computerRpc,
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
  onOpenComputer?: (botId?: string, takeControl?: boolean) => void;
  peers: Bot[];
  onProfileSaved?: (updated: Bot) => void;
  openPeer: (peer: { peerBotId: string; peerBotName: string }) => void;
}) {
  const { data, activeSpaceId } = useWorkspace();
  const desk = useContext(DeskContext);
  const [drawer, showDrawer] = useState(false);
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
          files.map((file) => (
            <Link
              className="block truncate text-link"
              key={file.artifactId}
              to={
                "/app/artifacts/" +
                encodeURIComponent(file.artifactId) +
                "?spaceId=" +
                encodeURIComponent(activeSpaceId ?? "")
              }
            >
              {file.name}
            </Link>
          ))
        ) : (
          <p className="text-muted-foreground">已加载的消息中暂无文件</p>
        )}
      </>
    );
  }
  const resolvedComputerRpc =
    computerRpc ??
    (desk?.rpc && typeof desk.rpc === "object" && "computer" in desk.rpc && desk.rpc.computer
      ? desk.rpc.computer
      : undefined);
  const showComputerCard =
    !supervision &&
    !supervised &&
    status === "ready" &&
    !bot.archivedAt &&
    Boolean(resolvedComputerRpc || computer || snapshot?.computer);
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
            <div className="torch-card-elevated flex flex-col items-center gap-2 rounded-2xl px-4 py-6 text-center">
              {edit ? (
                <ProfileIdentity key={bot.id} bot={bot} onSaved={edit} />
              ) : (
                <>
                  <BotAvatar
                    size={56}
                    identity={bot.id}
                    color={bot.color}
                    avatarSet={bot.avatarSet}
                  />
                  <p className="max-w-full truncate text-heading3 font-semibold">{bot.name}</p>
                </>
              )}
              <Badge variant="violet">
                {supervised
                  ? supervision.kind === "project"
                    ? "项目岗督导"
                    : "公共岗督导"
                  : mine?.isMain
                    ? "私人主 Bot"
                    : mine
                      ? "私人 Bot"
                      : "组织 Bot"}
              </Badge>
              {bot.description && (
                <p className="line-clamp-4 text-body-sm text-muted-foreground">{bot.description}</p>
              )}
            </div>
            {personal && edit && <PrivateProfile key={bot.id} bot={bot} onSaved={edit} />}
            {showComputerCard && (
              <WorkbenchComputerCard
                key={`computer-${bot.id}`}
                uid={data.uid}
                botId={bot.id}
                spaceId={bot.spaceId}
                active={activeTab === "profile"}
                supervision={Boolean(supervision || supervised)}
                initialComputer={computer ?? snapshot?.computer ?? null}
                rpc={resolvedComputerRpc}
                onOpenComputer={onOpenComputer}
              />
            )}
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
          {tabs}
        </SheetContent>
      </Sheet>
    </Slot>
  );
}
