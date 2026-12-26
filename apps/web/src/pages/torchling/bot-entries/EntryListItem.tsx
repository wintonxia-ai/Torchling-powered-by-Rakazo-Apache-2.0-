import { useLingui } from "@lingui/react/macro";
import { BotAvatar, Button } from "@rakazo/ui-web";
import { Badge } from "@rakazo/ui-web/components/ui/badge";
import { Pin } from "lucide-react";
import type { ReactNode } from "react";
import { entryPreview, timeLabel } from "./model";
import type { ConversationEntry } from "./types";

const row = "flex w-full items-center gap-3 rounded-xl px-3 text-body-sm hover:bg-muted";

function botAvatarColor(entry: ConversationEntry) {
  if (entry.color?.trim()) return entry.color;
  if (entry.image?.startsWith("data:image/")) return entry.image;
  return "";
}

export function EntryListItem({
  entry,
  retired,
  preview,
  trailing,
  onOpen,
}: {
  entry: ConversationEntry;
  retired?: boolean;
  preview?: string;
  trailing?: ReactNode;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const color = botAvatarColor(entry);
  const showBotAvatar = entry.audience === "bot";
  return (
    <Button variant="ghost" size="xl" type="button" className={row} onClick={onOpen}>
      {showBotAvatar ? (
        <span data-bot-avatar="" className="flex shrink-0">
          <BotAvatar
            size={36}
            identity={entry.botId ?? entry.conversationId}
            color={color || "teal"}
            avatarSet={entry.avatarSet}
            className="shrink-0 overflow-hidden rounded-full"
          />
        </span>
      ) : (
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-tone-violet/20 bg-tone-violet/15 text-tone-violet">
          {Array.from(entry.name)[0]}
        </span>
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5">
          {entry.pinned ? (
            <span className="flex shrink-0" title={t`已置顶`}>
              <Pin aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate font-medium" title={entry.name}>
            {entry.name}
          </span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
          {retired ? (
            <Badge variant="secondary" className="shrink-0 text-muted-foreground">
              已卸任
            </Badge>
          ) : (
            entry.audience === "bot" && (
              <Badge variant="violet" className="shrink-0">
                {entry.botScope === "project" ? "项目" : "Bot"}
              </Badge>
            )
          )}
          <span className="min-w-0 flex-1 truncate text-label text-muted-foreground">
            {preview ?? entryPreview(entry)}
          </span>
          <span className="shrink-0 text-caption text-muted-foreground">
            {timeLabel(entry.time)}
          </span>
        </span>
      </span>
      {trailing}
    </Button>
  );
}
