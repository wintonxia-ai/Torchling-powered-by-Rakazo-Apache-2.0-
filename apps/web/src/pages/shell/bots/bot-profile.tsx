import type { Bot } from "@rakazo/contracts";
import profileGuide from "@rakazo/contracts/bot-profile.zh-CN.json";
import { Button, SectionHeading } from "@rakazo/ui-web";
import type { LucideIcon } from "lucide-react";
import {
  BookOpen,
  BriefcaseBusiness,
  ChevronRight,
  CircleHelp,
  ContactRound,
  KeyRound,
  NotebookPen,
  Waypoints,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { SpaLink } from "../../../components/SpaLink";
import { LiveSlot } from "../../../stage-a/live/slots";
import { BotPositions } from "../../role-workbench/bot-positions";
import { BotApps, BotSkills, BotWorkflows } from "../../role-workbench/capability-details";
import { searchString, withShellOverlay } from "../shell-overlay-url";

function ProfileRow({
  topic,
  summary,
  showGuide,
  icon: Icon,
  children,
}: {
  topic: (typeof profileGuide)[keyof typeof profileGuide];
  summary?: string;
  showGuide: boolean;
  icon: LucideIcon;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <details className="group/profile">
      <summary
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-accent focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span id={`${id}-title`} className="block text-body font-medium">
            {topic.title}
          </span>
          <span
            id={`${id}-description`}
            className={
              showGuide
                ? "mt-1 block text-body-sm leading-relaxed text-muted-foreground"
                : "block truncate text-caption text-muted-foreground"
            }
          >
            {showGuide ? topic.usage : summary || topic.summary}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground group-open/profile:rotate-90"
        />
      </summary>
      <div className="px-3 pb-4 pt-1">{children}</div>
    </details>
  );
}

export function BotProfile({
  bot,
  instructions,
  memory,
  card,
  cardSummary,
}: {
  bot: Bot;
  instructions: ReactNode;
  memory: ReactNode;
  card: ReactNode;
  cardSummary: string;
}) {
  const [params] = useSearchParams();
  const [showGuide, setShowGuide] = useState(false);
  const rowsId = useId();
  return (
    <section aria-label="Bot 档案" className="mb-6" data-testid="bot-profile">
      <LiveSlot name="ModeEditor" objectId={bot.id} spaceId={bot.spaceId} />
      <LiveSlot name="NativeBindingSlot" objectId={bot.id} />
      <SpaLink className="text-link text-body-sm" to="/w/space/workspaces?section=bot&from=profile">
        推荐我的 Bot 上公共岗
      </SpaLink>
      <div className="mb-1 flex items-center justify-between gap-2">
        <SectionHeading variant="label">Bot 档案</SectionHeading>
        <Button
          type="button"
          variant={showGuide ? "secondary" : "ghost"}
          size="xs"
          aria-pressed={showGuide}
          aria-controls={rowsId}
          onClick={() => setShowGuide((open) => !open)}
        >
          <CircleHelp aria-hidden="true" />
          使用说明
        </Button>
      </div>
      <div id={rowsId} className="divide-y divide-border rounded-xl bg-muted/50">
        <ProfileRow topic={profileGuide.persona} showGuide={showGuide} icon={NotebookPen}>
          {instructions}
        </ProfileRow>
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3"
          data-testid="profile-positions"
        >
          <BriefcaseBusiness aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <SectionHeading>{profileGuide.governance.title}</SectionHeading>
            <BotPositions bot={bot} compact />
          </div>
          <Link
            replace
            preventScrollReset
            to={{
              search: searchString(
                withShellOverlay(params, { kind: "role-workbench", botId: bot.id }),
              ),
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-body-sm font-medium hover:bg-accent focus-visible:outline-ring"
          >
            打开岗位工作台
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
        {(
          [
            ["技能与能力", Waypoints, BotSkills],
            ["工作流", Workflow, BotWorkflows],
            ["应用权限", KeyRound, BotApps],
          ] as const
        ).map(([title, Icon, Detail]) => (
          <CapabilityRow key={title} title={title} icon={Icon}>
            <Detail bot={bot} />
          </CapabilityRow>
        ))}
        <ProfileRow topic={profileGuide.memory} showGuide={showGuide} icon={BookOpen}>
          {memory}
        </ProfileRow>
        <ProfileRow
          topic={profileGuide.card}
          summary={cardSummary.trim()}
          showGuide={showGuide}
          icon={ContactRound}
        >
          {card}
        </ProfileRow>
      </div>
    </section>
  );
}

function CapabilityRow({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="group/cap">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-3 py-3 hover:bg-accent">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        <span className="flex-1 font-medium">{title}</span>
        <ChevronRight
          aria-hidden
          className="size-4 text-muted-foreground group-open/cap:rotate-90"
        />
      </summary>
      {open && <div className="px-3 pb-4">{children}</div>}
    </details>
  );
}
