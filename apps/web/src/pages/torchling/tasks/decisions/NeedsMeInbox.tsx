import { useNow } from "@rakazo/chat-ui/hooks";
import { BotAvatar } from "@rakazo/ui-web";
import { ChevronRight, CircleHelp } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkDecisionRecord } from "./types";

function elapsed(iso: string, now: number) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时`;
  return `${Math.floor(minutes / 1440)} 天`;
}

export function NeedsMeInbox({
  items,
  onOpen,
  extra,
}: {
  extra?: ReactNode;
  items: WorkDecisionRecord[];
  onOpen: (item: WorkDecisionRecord) => void;
}) {
  const now = useNow(items.length ? 60_000 : null);
  if (!items.length && !extra) return null;
  return (
    <section
      aria-label="需要我决策"
      className="min-w-0 rounded-xl bg-card p-2 shadow-(--torch-shadow)"
    >
      <h3 className="px-3 pt-2 pb-1 text-body-lg font-semibold">等你拍板</h3>
      <div className="max-h-72 overflow-y-auto">
        {items.map((item) => {
          const bot = item.requesterBot;
          return (
            <button
              type="button"
              key={item.decisionId}
              onClick={() => onOpen(item)}
              className="group flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-3 text-start text-body-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:gap-4"
            >
              <span className="flex min-w-0 max-w-64 items-center gap-2 sm:w-[24%]">
                <BotAvatar
                  size={26}
                  color={bot.color}
                  identity={bot.id}
                  avatarSet={bot.avatarSet}
                />
                <span className="truncate max-sm:sr-only" title={`${item.spaceName} / ${bot.name}`}>
                  {item.spaceName}
                  <span className="text-muted-foreground"> / {bot.name}</span>
                </span>
              </span>
              <span className="shrink-0 text-label text-muted-foreground tabular-nums">
                {item.taskNo}
              </span>
              <span className="flex min-w-0 flex-1 items-center gap-2 font-medium">
                <CircleHelp size={16} className="shrink-0 text-action-fill" />
                <span className="truncate" title={item.question}>
                  {item.question}
                </span>
              </span>
              <time
                className="shrink-0 text-label text-muted-foreground tabular-nums"
                dateTime={item.createdAt}
              >
                <span className="max-sm:sr-only">已等 </span>
                {elapsed(item.createdAt, now)}
              </time>
              <ChevronRight
                size={16}
                className="shrink-0 text-muted-foreground group-hover:text-foreground"
              />
            </button>
          );
        })}
        {extra}
      </div>
    </section>
  );
}
