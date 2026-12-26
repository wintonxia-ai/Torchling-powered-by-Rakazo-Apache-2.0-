import { i18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import type { MessageReaction, ThreadMessage } from "@rakazo/contracts";
import { canReactToThreadMessage, MESSAGE_REACTIONS } from "@rakazo/contracts";
import { canMarkMessageUnread, copyableMessageText, formatTimeSeparator } from "@rakazo/core";
import {
  CopyTextFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldError,
  Popover,
  PopoverContent,
  PopoverTrigger,
  useCopyText,
} from "@rakazo/ui-web";
import {
  Check,
  Copy,
  MessageSquareDot,
  MoreHorizontal,
  Reply,
  Share,
  Smile,
  Square,
  Volume2,
} from "lucide-react";
import { useRef, useState } from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import { MessageHoverMetadata } from "../../../components/messages/MessageHoverMetadata";
import { useSpaNavigate } from "../../../components/SpaLink";
import { isPendingSendMessage } from "../../../lib/composer/pending-send";
import { selectedSpaceId } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { LinkedRecall } from "../../../stage-a/live/Origins";
import { LiveSlot } from "../../../stage-a/live/slots";
import type { DebugSelection } from "../../../stage-a/schedule/DebugAction";
import { DebugMenuContext, DebugSnapshot } from "../../../stage-a/schedule/DebugAction";

export function MessageHoverActions({
  message,
  side,
  speakerName,
  onReply,
  onMarkUnread,
  markedUnread = false,
  onReact,
  speech,
  shareItems = [],
}: {
  message: ThreadMessage;
  side: "start" | "end";
  /** Names whose message this is, when the chat names speakers. */
  speakerName?: string;
  onReply: (message: ThreadMessage) => void;
  onMarkUnread: (message: ThreadMessage) => void;
  markedUnread?: boolean;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
  shareItems?: readonly { id: string; title: string; open: () => Promise<void> }[];
  speech?: { speaking: boolean; disabled: boolean; onSpeak: () => void };
}) {
  const { t } = useLingui();
  const navigate = useSpaNavigate();
  const boundSpace = useBoundSpaceId();
  const spaceId = boundSpace === undefined ? selectedSpaceId() : boundSpace;
  const { pathname, search } = window.location;
  const query = new URLSearchParams(search);
  const collaboration =
    /^\/app\/g\/[^/]+\/?$/.test(pathname) ||
    (/^\/w\/messages\/?$/.test(pathname) &&
      !!query.get("group") &&
      !query.has("bot") &&
      !query.has("person"));

  const [copiedNow, copy, copyFailed, resetCopy, copyFailedText] = useCopyText();
  // The text the last successful copy put on the clipboard: a message that changes during the
  // confirmation no longer shows as copied.
  const [copiedText, setCopiedText] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const pendingDebug = useRef<DebugSelection | null>(null);
  const [snapshot, showSnapshot] = useState<DebugSelection | null>(null);
  const [reactionsOpen, setReactionsOpen] = useState(false);

  // Streaming progress bubbles keep hover free for selection / stop clicks.
  if (message.id.startsWith("progress:")) return null;
  // A send the server has not confirmed has no stored message to act on yet.
  if (isPendingSendMessage(message)) return null;

  const when = formatTimeSeparator(message.createdAt, i18n.locale || "en", {
    today: t`Today`,
    yesterday: t`Yesterday`,
  });
  let groupLabel = t`Message actions`;
  if (speakerName && when) groupLabel = t`Message actions, ${speakerName}, ${when}`;
  else if (speakerName) groupLabel = t`Message actions, ${speakerName}`;
  else if (when) groupLabel = t`Message actions, ${when}`;
  const copied = copiedNow && copiedText === copyableMessageText(message);

  function copyMessage() {
    const text = copyableMessageText(message);
    if (!text) return;
    void copy(text).then((ok) => {
      if (ok) setCopiedText(text);
    });
  }

  const iconButtonClass =
    "grid h-11 w-11 place-items-center text-muted-foreground rounded-full transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent [@media(hover:hover)_and_(pointer:fine)]:h-7 [@media(hover:hover)_and_(pointer:fine)]:w-7";

  const rail = (
    <MessageHoverMetadata
      pinned={
        shareError || sharing || moreOpen || reactionsOpen || copied || Boolean(speech?.speaking)
      }
      side={side}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset brings form styling the rail does not want */}
      <div
        data-testid="message-hover-actions"
        role="group"
        aria-label={groupLabel}
        className="flex max-w-full flex-wrap items-center gap-0.5"
      >
        {canReactToThreadMessage(message) ? (
          <Popover open={reactionsOpen} onOpenChange={setReactionsOpen}>
            <IconTooltip side="bottom" label={t`React`}>
              <PopoverTrigger aria-label={t`React`} className={iconButtonClass}>
                <Smile size={15} strokeWidth={1.7} />
              </PopoverTrigger>
            </IconTooltip>
            <PopoverContent
              align={side === "end" ? "start" : "end"}
              className="w-auto flex-row gap-0 rounded-2xl p-1.5"
              aria-label={t`Reactions`}
            >
              {MESSAGE_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  className="grid h-11 w-11 place-items-center rounded-xl text-heading1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => {
                    setReactionsOpen(false);
                    void onReact(message, emoji);
                  }}
                >
                  {emoji}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : null}
        {speech?.speaking ? (
          <IconTooltip side="bottom" label={t`Stop reading aloud`}>
            <button
              type="button"
              aria-label={t`Stop reading aloud`}
              onClick={speech.onSpeak}
              className={iconButtonClass}
            >
              <Square size={13} strokeWidth={1.7} />
            </button>
          </IconTooltip>
        ) : null}
        <IconTooltip side="bottom" label={t`Reply`}>
          <button
            type="button"
            aria-label={t`Reply`}
            onClick={() => onReply(message)}
            className={iconButtonClass}
          >
            <Reply size={15} strokeWidth={1.7} />
          </button>
        </IconTooltip>
        <DropdownMenu
          open={moreOpen}
          onOpenChange={setMoreOpen}
          onOpenChangeComplete={(open) => {
            if (open || !pendingDebug.current) return;
            // Wait until the menu has released its focus trap before opening a second portal.
            moreButton.current?.focus({ preventScroll: true });
            showSnapshot(pendingDebug.current);
            pendingDebug.current = null;
          }}
        >
          <IconTooltip side="bottom" label={t`More`}>
            <DropdownMenuTrigger ref={moreButton} aria-label={t`More`} className={iconButtonClass}>
              {copied ? (
                <Check size={15} strokeWidth={1.7} />
              ) : (
                <MoreHorizontal size={15} strokeWidth={1.7} />
              )}
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align={side === "end" ? "start" : "end"} className="w-auto">
            {import.meta.env.VITE_TORCHLING_V3 === "1" &&
              collaboration &&
              spaceId &&
              (!query.has("spaceId") || query.get("spaceId") === spaceId) &&
              message.threadId.trim() &&
              message.id.trim() &&
              (message.role === "user" || message.role === "bot") && (
                <DropdownMenuItem
                  onClick={() => {
                    const params = new URLSearchParams({
                      mode: "create",
                      spaceId,
                      threadId: message.threadId,
                      messageId: message.id,
                    });
                    navigate(`/w/tasks/list?${params}`);
                  }}
                >
                  转为任务
                </DropdownMenuItem>
              )}
            <DropdownMenuItem
              onClick={() => {
                setMoreOpen(false);
                onReply(message);
              }}
            >
              <Reply size={14} strokeWidth={1.7} />
              <Trans>Reply</Trans>
            </DropdownMenuItem>
            {canMarkMessageUnread(message) && !markedUnread ? (
              <DropdownMenuItem
                onClick={() => {
                  setMoreOpen(false);
                  onMarkUnread(message);
                }}
              >
                <MessageSquareDot size={14} strokeWidth={1.7} />
                <Trans>Mark as unread</Trans>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={copyMessage}>
              <Copy size={14} strokeWidth={1.7} />
              <Trans>Copy</Trans>
            </DropdownMenuItem>
            {message.role === "user" && side === "end" && (
              <LinkedRecall message={message.id} thread={message.threadId} />
            )}
            {message.role === "bot" && (
              <DebugMenuContext.Provider
                value={(selection) => {
                  pendingDebug.current = selection;
                  setMoreOpen(false);
                }}
              >
                <LiveSlot
                  name="DebugAction"
                  inMenu
                  objectId={message.id}
                  runId={message.runId}
                  spaceId={boundSpace ?? undefined}
                />
              </DebugMenuContext.Provider>
            )}
            {shareItems.map((item) => (
              <DropdownMenuItem
                key={item.id}
                disabled={sharing}
                onClick={async () => {
                  setSharing(true);
                  setShareError(false);
                  try {
                    await item.open();
                  } catch {
                    setShareError(true);
                  } finally {
                    setSharing(false);
                  }
                }}
              >
                <Share size={14} strokeWidth={1.7} />
                {shareItems.length === 1 ? (
                  "共享页面"
                ) : (
                  <>
                    共享页面<span className="ms-2 text-muted-foreground">{item.title}</span>
                  </>
                )}
              </DropdownMenuItem>
            ))}
            {speech && !speech.speaking ? (
              <DropdownMenuItem
                disabled={speech.disabled}
                onClick={() => {
                  setMoreOpen(false);
                  speech.onSpeak();
                }}
              >
                <Volume2 size={14} strokeWidth={1.7} />
                <Trans>Read aloud</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {shareError && <FieldError>未能打开共享页面，请重试</FieldError>}
        <span role="status" className="sr-only">
          {copied ? t`Copied` : null}
        </span>
      </div>
      <CopyTextFallback
        open={copyFailed}
        onOpenChange={resetCopy}
        text={copyFailedText}
        label={t`Copy`}
      />
    </MessageHoverMetadata>
  );
  return (
    <>
      <div className="contents @max-lg/message:[&>div]:static @max-lg/message:[&>div]:mt-1 @max-lg/message:[&>div]:mx-0 @max-lg/message:[&>div]:translate-y-0 @max-lg/message:[&>div]:max-w-full">
        {rail}
      </div>
      {snapshot && (
        <DebugSnapshot
          selection={snapshot}
          onClose={() => {
            showSnapshot(null);
            moreButton.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
