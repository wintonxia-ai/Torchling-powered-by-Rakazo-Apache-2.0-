import type { Bot } from "@rakazo/contracts";
import { BotAvatar, Button, OptionSelect } from "@rakazo/ui-web";
import {
  ArrowUpRight,
  BookOpen,
  BriefcaseBusiness,
  KeyRound,
  NotebookPen,
  Workflow,
  Waypoints,
} from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { withShellOverlay, searchString } from "../shell/shell-overlay-url";
import { BotApps, BotSkills, BotWorkflows } from "./capability-details";
import { KnowledgeSection } from "../space/KnowledgeSection";
import { InstructionSettings } from "../shell/bots/instruction-settings";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { BotPositions } from "./bot-positions";
import { RoleEditor, usePosition } from "./private-roles";

function Positions({ bot }: { bot: Bot }) {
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
      {state.data.kind === "private" ? (
        <RoleEditor bot={bot} data={state.data} />
      ) : (
        <BotPositions bot={bot} />
      )}
      <Link className="mt-5 inline-flex rounded-lg border px-3 py-2 text-body-sm hover:bg-accent" to={{search:searchString(withShellOverlay(params,{kind:"role-library",botId:bot.id,createTemplate:true}))}}>新增岗位模板</Link>
    </>
  );
}
const tabs = [
  { id: "persona", title: "基础人设", icon: NotebookPen },
  { id: "positions", title: "岗位任职", icon: BriefcaseBusiness },
  { id: "skills", title: "技能与能力", icon: Waypoints },
  { id: "workflow", title: "工作流", icon: Workflow },
  { id: "memory", title: "Bot 记忆", icon: BookOpen },
  { id: "apps", title: "应用权限", icon: KeyRound },
] as const;
export function RoleWorkbenchPanel({
  bots,
  botId,
  onSelectBot,
}: {
  bots: Bot[];
  botId?: string;
  onSelectBot: (id: string) => void;
}) {
  const bot = bots.find((b) => b.id === botId) ?? (!botId ? bots[0] : undefined),
    [tab, setTab] = useState<(typeof tabs)[number]["id"]>("positions");
  return (
    <div className="flex min-h-0 flex-1 flex-col sm:flex-row" data-testid="role-workbench-panel">
      <aside className="flex shrink-0 flex-col gap-3 border-b p-3 sm:w-56 sm:border-b-0 sm:border-e sm:bg-sidebar sm:p-4">
        <label className="text-caption text-muted-foreground" htmlFor="capability-bot">
          当前 Bot
        </label>
        <div className="flex min-w-0 items-center gap-2">
          {bot && (
            <BotAvatar identity={bot.id} color={bot.color} avatarSet={bot.avatarSet} size={30} />
          )}
          <OptionSelect
            id="capability-bot"
            aria-label="当前 Bot"
            value={bot?.id ?? null}
            placeholder="选择 Bot"
            options={bots.map((b) => ({ value: b.id, label: b.name }))}
            onValueChange={onSelectBot}
            disabled={!bots.length}
            className="min-w-0 flex-1"
          />
        </div>
        <nav
          aria-label="岗位工作台导航"
          className="flex flex-wrap gap-1 sm:flex-col sm:flex-1 sm:flex-nowrap"
        >
          {tabs.map(({ id, title, icon: Icon }) => (
            <Button
              key={id}
              variant={tab === id ? "secondary" : "ghost"}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className="justify-start"
            >
              <Icon />
              {title}
            </Button>
          ))}
          <Link
            to={
              bot
                ? "/governance/appointments?space=" + encodeURIComponent(bot.spaceId)
                : "/governance/appointments"
            }
            className="mt-auto inline-flex items-center gap-2 rounded-lg px-3 py-2 text-body-sm hover:bg-accent"
          >
            <ArrowUpRight className="size-4" />
            公共 AI 岗位申请
          </Link>
        </nav>
      </aside>
      <section className="rk-scroll min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-7">
        <h2 className="mb-5 text-heading3 font-semibold">
          {tabs.find((item) => item.id === tab)?.title}
        </h2>
        {bot ? (
          <SpaceRpcProvider key={bot.id} spaceId={bot.spaceId}>
            {tab === "persona" && <InstructionSettings bot={bot} profile />}
            {tab === "positions" && <Positions bot={bot} />}
            {tab === "skills" && <BotSkills bot={bot} />}
            {tab === "workflow" && <BotWorkflows bot={bot} />}
            {tab === "memory" && <KnowledgeSection botId={bot.id} profile />}
            {tab === "apps" && <BotApps bot={bot} />}
          </SpaceRpcProvider>
        ) : (
          <p>请选择要查看的 Bot。</p>
        )}
      </section>
    </div>
  );
}
