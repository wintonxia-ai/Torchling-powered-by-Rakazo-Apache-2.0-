import { Badge } from "@rakazo/ui-web";
import { BellOff, Pin, Users } from "lucide-react";
import { MemberAvatar } from "../pages/settings/MemberAvatar";
import { EntryListItem } from "../pages/torchling/bot-entries";
import type { Contact } from "./Messages";
import { previewText } from "./workbench/service-previews";

function clock(createdAt?: string) {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}
export function ConversationRow({
  item,
  hit,
  active,
  open,
}: {
  item: Contact;
  hit?: { summary: string; createdAt: string };
  active: boolean;
  open: () => void;
}) {
  const preview =
    (hit ? "消息　" + previewText(hit.summary) : "") ||
    (item.summary ? previewText(item.summary) : "") ||
    (item.kind === "group"
      ? "群聊"
      : item.kind === "bot"
        ? item.projectId
          ? "项目 Bot"
          : "公共 Bot"
        : "发起私聊");
  const unread = item.muted ? (
    <BellOff aria-label="已静音" className="size-4 shrink-0 text-muted-foreground" />
  ) : item.unread ? (
    <span
      role="img"
      className="rounded-full bg-primary px-1.5 text-caption text-primary-foreground"
      aria-label={`${item.unread} 条未读`}
    >
      {item.unread}
    </span>
  ) : null;
  if (item.kind === "bot")
    return (
      <div
        className={
          item.retired
            ? `rounded-xl py-1 text-muted-foreground saturate-25${active ? " bg-muted" : ""}`
            : active
              ? "rounded-xl bg-tone-jade/15 py-2 ring-1 ring-inset ring-tone-jade/25"
              : "py-2"
        }
      >
        <EntryListItem
          retired={item.retired}
          entry={{
            conversationId: item.id,
            name: item.name,
            audience: "bot",
            botScope: item.projectId ? "project" : "public",
            hasHistory: item.hasHistory || Boolean(item.summary),
            pinned: !item.retired && Boolean(item.pinned),
            preview,
            time: clock(hit?.createdAt ?? item.createdAt),
            origin: "messages",
            botId: item.id,
            color: item.color ?? "teal",
            avatarSet: item.avatarSet ?? "rakazo",
            image: item.image ?? null,
          }}
          preview={
            item.readOnlyReason === "suspended" || item.readOnlyReason === "revoked"
              ? (item.readOnlyReason === "suspended" ? "已暂停" : "已撤权") +
                " · 仅可查看历史" +
                (hit ? " · " + preview : "")
              : preview
          }
          trailing={item.retired ? null : unread}
          onOpen={open}
        />
      </div>
    );
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={open}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start motion-safe:transition-colors hover:bg-muted aria-pressed:bg-tone-jade/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-tone-jade/25"
    >
      {item.kind === "group" ? (
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tone-jade/15 text-tone-jade">
          <Users className="size-5" />
        </span>
      ) : (
        <span className="flex shrink-0 [&>span]:size-10">
          <MemberAvatar name={item.name} image={item.image ?? null} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          {item.pinned && <Pin aria-label="已置顶" className="size-3 text-primary" />}
          <span className="truncate font-medium">{item.name}</span>
          <Badge variant={item.kind === "group" ? "jade" : "sky"}>
            {item.kind === "group" ? "群" : "同事"}
          </Badge>
          <time className="ms-auto shrink-0 text-caption text-muted-foreground">
            {clock(hit?.createdAt ?? item.createdAt)}
          </time>
        </span>
        <span className="mt-1 flex gap-1.5">
          <span className="flex-1 truncate text-body-sm text-muted-foreground">{preview}</span>
          {unread}
        </span>
      </span>
    </button>
  );
}
