import type { Bot } from "@rakazo/contracts";
import { BotAvatar, Button, Card, Empty, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import {
  ArrowUpRight,
  BookOpen,
  BriefcaseBusiness,
  ContactRound,
  KeyRound,
  Monitor,
  NotebookPen,
  Waypoints,
  Workflow,
} from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryUserId } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useBotOptions } from "../../shell-v3/workspace-context";
import { LiveSlot } from "../../stage-a/live/slots";
import { BotEnterpriseStandard } from "../settings/EnterpriseStandardsSettings";
import { InstructionSettings } from "../shell/bots/instruction-settings";
import { searchString, withShellOverlay } from "../shell/shell-overlay-url";
import { KnowledgeSection } from "../space/KnowledgeSection";
import { Bindings } from "../torchling/devices/DevicesPage";
import type { Instance } from "../torchling/org/studio";
import { PassportSlot } from "../torchling/torchlink/slots";
import { BotPositions } from "./bot-positions";
import { BotApps, BotSkills, BotWorkflows, TeamApps } from "./capability-details";
import { InstanceCard } from "./instance-card";
import { PersonalPositionManager } from "./PersonalPositionManager";
import { RoleEditor, usePosition } from "./private-roles";

export function Positions({
  bot,
  team = false,
  positionKind,
  admin = false,
}: {
  bot: Bot;
  team?: boolean;
  positionKind?: Instance["kind"];
  admin?: boolean;
}) {
  const [params] = useSearchParams();
  const state = usePosition(bot);
  if (state.isError)
    return (
      <p role="alert">
        {state.error.message}{" "}
        <Button variant="ghost" onClick={() => void state.refetch()}>
          重试
        </Button>
      </p>
    );
  if (!state.data) return <p>正在读取任职…</p>;
  return (
    <>
      {!team && (!positionKind || positionKind === "private") && state.data.kind === "private" ? (
        <>
          <PersonalPositionManager
            key={bot.id}
            botId={bot.id}
            space={bot.spaceId}
            onChanged={() => void state.refetch()}
          />
          <details className="my-3">
            <summary className="cursor-pointer rounded-xl bg-muted px-4 py-3 font-medium">
              增减任职岗位
            </summary>
            <RoleEditor bot={bot} data={state.data} />
          </details>
        </>
      ) : (
        <BotPositions bot={bot} kind={positionKind ?? (team ? "team" : undefined)} />
      )}
      {team && (
        <p className="text-body-sm text-muted-foreground">
          调整任职请在 AI组织成员列表提议，由负责人确认后生效。
        </p>
      )}
      <BotEnterpriseStandard spaceId={bot.spaceId} />
      {admin && (
        <Link
          className="mt-5 inline-flex rounded-lg border px-3 py-2 text-body-sm hover:bg-accent"
          to={{
            pathname: "/w/org/role-templates",
            search: searchString(
              withShellOverlay(params, {
                kind: "role-library",
                botId: bot.id,
                createTemplate: true,
              }),
            ),
          }}
        >
          新增岗位模板
        </Link>
      )}
    </>
  );
}
export const tabs = [
  { id: "persona", title: "基础人设", icon: NotebookPen },
  { id: "positions", title: "岗位与规范", icon: BriefcaseBusiness },
  { id: "skills", title: "技能与能力", icon: Waypoints },
  { id: "workflow", title: "工作流", icon: Workflow },
  { id: "apps", title: "应用权限", icon: KeyRound },
  { id: "memory", title: "Bot 记忆", icon: BookOpen },
  { id: "card", title: "协作名片", icon: ContactRound },
  { id: "computer", title: "电脑/Harness 绑定", icon: Monitor },
] as const;
export function RoleWorkbenchPanel({
  bots,
  botId,
  onSelectBot,
  projectProfile,
  team = false,
  positionKind,
  admin = false,
  refresh,
  canEditPassport = false,
  initial = "positions",
}: {
  bots: Bot[];
  botId?: string;
  onSelectBot: (id: string) => void;
  team?: boolean;
  positionKind?: Instance["kind"];
  admin?: boolean;
  refresh?: () => Promise<void>;
  projectProfile?: Instance["projectProfile"];
  canEditPassport?: boolean;
  initial?: (typeof tabs)[number]["id"];
}) {
  const user = useQueryUserId();
  const botOptions = useBotOptions(bots);
  const bot = bots.find((b) => b.id === botId) ?? (!botId ? bots[0] : undefined),
    [tab, setTab] = useState<(typeof tabs)[number]["id"]>(initial);
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row"
      data-testid="role-workbench-panel"
    >
      <aside className="flex min-h-0 min-w-0 shrink-0 flex-col gap-3 overflow-auto border-b bg-dialog p-3 md:w-[216px] md:border-e md:border-b-0 md:p-4">
        <span className="text-caption text-muted-foreground">Bot 实例</span>
        <div className="flex min-w-0 items-center gap-2">
          {bot && (
            <BotAvatar identity={bot.id} color={bot.color} avatarSet={bot.avatarSet} size={30} />
          )}
          {bots.length === 1 && bot ? (
            <span className="truncate text-body-sm" title={bot.name}>
              {bot.name}
            </span>
          ) : (
            <OptionSelect
              id="capability-bot"
              aria-label="当前 Bot"
              value={bot?.id ?? null}
              placeholder="选择 Bot"
              options={botOptions}
              onValueChange={onSelectBot}
              disabled={!bots.length}
              className="min-w-0 flex-1"
            />
          )}
        </div>
        <nav
          aria-label="岗位工作台导航"
          className="flex shrink-0 gap-1 overflow-x-auto scroll-smooth md:flex-1 md:flex-col"
        >
          {tabs.map(({ id, title, icon: Icon }) => (
            <Button
              key={id}
              variant={tab === id ? "secondary" : "ghost"}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className="shrink-0 justify-start rounded-xl aria-pressed:bg-accent aria-pressed:text-tone-jade aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-tone-jade/20"
            >
              <Icon />
              {title}
            </Button>
          ))}
          <Link
            to={
              bot
                ? `/w/org/appointments?space=${encodeURIComponent(bot.spaceId)}`
                : "/w/org/appointments"
            }
            className="mt-auto inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-body-sm hover:bg-accent"
          >
            <ArrowUpRight className="size-4" />
            公共 AI 岗位申请
          </Link>
        </nav>
      </aside>
      <section className="rk-scroll min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">
        <SectionHeading as="h2" variant="heading" className="mb-4">
          {tabs.find((item) => item.id === tab)?.title}
        </SectionHeading>
        {bot ? (
          <SpaceRpcProvider key={bot.id} spaceId={bot.spaceId}>
            <Card className="min-w-0 gap-4 p-4 sm:p-5 [&_textarea]:bg-background">
              {tab === "persona" && (
                <>
                  <LiveSlot name="ModeEditor" objectId={bot.id} spaceId={bot.spaceId} />
                  <InstructionSettings bot={bot} profile />
                </>
              )}
              {tab === "positions" && (
                <Positions bot={bot} team={team} admin={admin} positionKind={positionKind} />
              )}
              {tab === "skills" &&
                (projectProfile ? (
                  <>
                    <p>此项目实例已配置 {projectProfile.skills.length} 条技能记录。</p>
                    {projectProfile.skills.map((s) => (
                      <p key={s.id + s.version}>
                        {s.id}
                        <span className="mx-2 text-muted-foreground">{s.version}</span>
                        <span>{s.state}</span>
                      </p>
                    ))}
                    <p>技能变更须按项目岗位授权办理。</p>
                  </>
                ) : (
                  <BotSkills bot={bot} />
                ))}
              {tab === "workflow" &&
                (projectProfile ? (
                  <>
                    <p>
                      项目实例已启用 {projectProfile.routines} 条定时工作流，关联{" "}
                      {projectProfile.workflows.length} 个发布版本。
                    </p>
                    {projectProfile.workflows.map((w) => (
                      <p key={w.id}>
                        {w.id}
                        <span className="ms-2 text-muted-foreground">v{w.revision}</span>
                      </p>
                    ))}
                    <p>流程关联按项目授权管理。</p>
                  </>
                ) : (
                  <BotWorkflows bot={bot} />
                ))}
              {tab === "memory" && <KnowledgeSection botId={bot.id} profile />}
              {tab === "apps" && (team ? <TeamApps bot={bot} /> : <BotApps bot={bot} />)}
              {tab === "card" && (
                <>
                  <InstanceCard bot={bot} refresh={refresh} />
                  {user && (
                    <PassportSlot
                      uid={user}
                      spaceId={bot.spaceId}
                      botId={bot.id}
                      canEdit={canEditPassport}
                    />
                  )}
                </>
              )}
              {tab === "computer" &&
                user &&
                (projectProfile ? (
                  <p>
                    {projectProfile.bound ? "已绑定电脑" : "尚未绑定电脑"}
                    。项目实例只展示绑定状态，个人设备由实例所有人管理。
                  </p>
                ) : (
                  <Bindings key={bot.id} uid={user} spaceId={bot.spaceId} botId={bot.id} />
                ))}
            </Card>
          </SpaceRpcProvider>
        ) : (
          <Empty role="status">
            {bots.length ? "请选择要查看的 Bot。" : "当前空间没有可查看的 Bot。"}
          </Empty>
        )}
      </section>
    </div>
  );
}
