import { Button, Empty, EmptyDescription, EmptyTitle, Textarea, toast } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { CornerDownLeft, Send } from "lucide-react";
import type { ReactNode } from "react";
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FileButton, ResumableUploadBar } from "../../components/doc-host/ResumableUploadBar";
import { Notice } from "../../components/Notice";
import { RichEmojiPicker } from "../../components/rich-preview/RichEmojiPicker";
import { useSave } from "../../lib/query/query";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import type { Person } from "../../shell-v3/workspace-context";
import { MemberAvatar } from "../settings/MemberAvatar";
import type { ReplyTarget } from "../shell/chat/MessageTools";
import { Dictate, MessageTools, ReplyPreview } from "../shell/chat/MessageTools";
import { useMessageScroll } from "../shell/chat/private-chat/use-message-scroll";
import { bubble, Timestamp } from "./ConversationPanel";
import type { Message } from "./dialogue-files";
import {
  Attachment,
  dialogueErrorMessage,
  dialoguePage,
  dialogueUrl,
  InsertArtifactLink,
  MessageFiles,
  useDialogueMessages,
} from "./dialogue-files";
import { cancelHighlight, highlightMessage, useHistoryAction } from "./history-jump";

type WindowProps = {
  messages: ReturnType<typeof useDialogueMessages>["data"];
  scroll: ReturnType<typeof useMessageScroll>;
  children: ReactNode;
};
type Snapshot = Map<string, number> | null;

// React takes this snapshot before mutating the keyed rows. A scroll event or the
// start of a fetch can be too early when the reader moves during the request.
class DialogueWindow extends Component<WindowProps, unknown, Snapshot> {
  override getSnapshotBeforeUpdate(previous: WindowProps): Snapshot {
    const { scroll, messages } = this.props;
    if (!scroll.paused || !messages?.length || previous.messages === messages) return null;
    const el = scroll.viewport.current;
    const list = scroll.content.current;
    if (!el?.clientHeight || !list) return null;

    const { top, bottom } = el.getBoundingClientRect();
    const visible = new Map<string, number>();
    for (const row of list.querySelectorAll<HTMLElement>(":scope > [data-message-id]")) {
      const rect = row.getBoundingClientRect();
      if (rect.top >= bottom) break;
      if (rect.bottom > top) visible.set(row.dataset.messageId!, rect.top - top);
    }
    return visible.size ? visible : null;
  }

  override componentDidUpdate(_prev: WindowProps, _state: unknown, visible?: Snapshot) {
    const { scroll } = this.props;
    const el = scroll.viewport.current;
    const list = scroll.content.current;
    if (!list || !el) return;
    if (!scroll.paused) {
      list.style.translate = "";
      return;
    }
    if (!visible || !el.clientHeight) return;

    list.style.translate = "";
    for (const row of list.querySelectorAll<HTMLElement>(":scope > [data-message-id]")) {
      const offset = visible.get(row.dataset.messageId!);
      if (offset === undefined) continue;
      const target =
        el.scrollTop + row.getBoundingClientRect().top - el.getBoundingClientRect().top - offset;
      scroll.restoreReading(target);
      // scrollTop can round to a device pixel while text layout uses fractional pixels.
      const remainder = el.scrollTop - target;
      if (remainder && Math.abs(remainder) < 1) list.style.translate = `0 ${remainder}px`;
      return;
    }
    // All visible messages aged out. Stay at the oldest available message.
    scroll.restoreReading(0);
  }

  override render() {
    return (
      <div ref={this.props.scroll.content} className="flow-root">
        {this.props.children}
      </div>
    );
  }
}

export function Dialogue({
  renderMeeting,
  peer,
  uid,
  other,
  self,
}: {
  renderMeeting?: (body: string) => ReactNode;
  peer: string;
  uid: string;
  other?: Person;
  self?: Person;
}) {
  const client = useQueryClient();
  const space = useBoundSpaceId();
  const url = dialogueUrl(peer);
  const [body, setBody] = useState("");
  const [reply, setReply] = useState<ReplyTarget>();
  const [older, setOlder] = useState<Message[]>([]);
  const pending = useRef<{ requestId: string; body: string; replyTo?: string } | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const { data: recent, refetch, isError, isPending, error } = useDialogueMessages(uid, peer);
  const [windowPage, setWindowPage] = useState<Message[]>();
  const [target, setTarget] = useState<{ id: string; signal: AbortSignal }>();
  const live = windowPage ?? recent;
  const data = useMemo(
    () =>
      isError
        ? undefined
        : !older.length
          ? live
          : Array.from(new Map([...older, ...(live ?? [])].map((m) => [m.id, m])).values()),
    [live, older, isError],
  );
  const before = data?.[0]?.before;
  const generation = useRef(0);
  const earlier = useSave<{ cursor: string; epoch: number }, Message[]>({
    save: ({ cursor }) => dialoguePage(uid, peer, undefined, cursor),
    onSaved: (page, { epoch }) => {
      if (epoch !== generation.current) return;
      if (page.length) setOlder([...page, ...(data ?? [])]);
      else setOlder((data ?? []).map((m) => ({ ...m, before: null })));
    },
    onFailed: (_, { epoch }) => {
      if (epoch !== generation.current) return;
      setOlder([]);
      void refetch();
    },
    failed: "无法读取更早消息",
  });
  useEffect(() => {
    if (isError) {
      setOlder([]);
      setReply(undefined);
    }
  }, [isError]);
  const scroll = useMessageScroll(data);
  const { viewport, onScroll, paused } = scroll;
  const cancel = useHistoryAction(uid, "human", peer, undefined, (action, signal) => {
    generation.current++;
    cancelHighlight(viewport.current);
    setTarget(undefined);
    if (action.denied) {
      setWindowPage(undefined);
      setOlder([]);
      setReply(undefined);
      return;
    }
    const id = action.id;
    // Recheck membership on every click, even for an already mounted bubble.
    void dialoguePage(uid, peer, signal, undefined, { around: id })
      .then((rows) => {
        if (signal.aborted) return;
        if (!rows.some((m) => m.id === id)) throw Error("消息不可用");
        if (!data?.some((m) => m.id === id)) {
          setWindowPage(rows);
          setOlder([]);
        }
        setTarget({ id, signal });
      })
      .catch(() => {
        if (!signal.aborted) toast.error("无法定位消息，请重新查找");
      });
  });
  function latest() {
    cancel();
    generation.current++;
    setTarget(undefined);
    cancelHighlight(viewport.current);
    if (windowPage) {
      setOlder([]);
      setWindowPage(undefined);
    }
    scroll.latest();
  }
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !target || target.signal.aborted || isError) return;
    const row = Array.from(el.querySelectorAll("[data-message-id]")).find(
      (node) => node.getAttribute("data-message-id") === target.id,
    );
    if (!row) return;
    scroll.center(row.querySelector("[data-history-bubble]") ?? row);
    highlightMessage(el, row);
    setTarget(undefined);
  }, [target, scroll, viewport, isError]);
  const send = useSave<void, void>({
    save: async () => {
      const text = body.trim();
      if (!text) return;
      if (pending.current?.body !== text || pending.current.replyTo !== reply?.id)
        pending.current = { requestId: crypto.randomUUID(), body: text, replyTo: reply?.id };
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending.current),
      });
      if (!r.ok) {
        throw Error(r.status === 404 ? "会话已不可用" : "消息未发送，请重试");
      }
    },
    onSaved: () => {
      pending.current = null;
      setBody("");
      setReply(undefined);
      void client.invalidateQueries({ queryKey: ["torchling", "search", uid] });
      void client.invalidateQueries({ queryKey: ["torchling", "recent", uid] });
      latest();
      void refetch();
    },
    failed: "发送失败，请重试",
  });
  const busy = send.pending;
  // Both endpoints publish the message. Never send the receipt as a second message.
  function published(replyTo?: string) {
    setReply((current) => (current?.id === replyTo ? undefined : current));
    latest();
    void refetch();
    void client.invalidateQueries({ queryKey: ["torchling", "recent", uid] });
    void client.invalidateQueries({ queryKey: ["torchling", "search", uid] });
  }
  return (
    <ResumableUploadBar
      label={other?.name ?? "同事"}
      target={{ ownerKind: "direct_dialogue", ownerObjectId: peer, space, actor: uid }}
      reply={reply?.id}
      enabled={!isError && !isPending}
      publishSmall={async (file, signal, id, replyTo) => {
        const response = await fetch(`${url}?upload=1`, {
          method: "POST",
          signal,
          credentials: "same-origin",
          redirect: "error",
          headers: {
            "content-type": "application/octet-stream",
            "x-file-name": encodeURIComponent(file.name),
            "x-request-id": id,
            ...(replyTo ? { "x-reply-to": replyTo } : {}),
          },
          body: file,
        });
        signal.throwIfAborted();
        if ([401, 403].includes(response.status)) return false;
        if (!response.ok) throw Error("文件未发送");
        published(replyTo);
        return true;
      }}
      onUploaded={(_receipt, _file, replyTo) => published(replyTo)}
    >
      <div
        ref={viewport}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-auto p-5 [overflow-anchor:none]"
        role="log"
        aria-label="近期消息"
      >
        <DialogueWindow messages={data} scroll={scroll}>
          {before && !isError && (
            <div className="mb-2 text-center">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={earlier.pending}
                onClick={() => earlier.run({ cursor: before, epoch: generation.current })}
              >
                {earlier.pending ? "正在读取…" : "加载更早消息"}
              </Button>
            </div>
          )}
          {isError ? (
            <Notice tone="error">
              {dialogueErrorMessage(error)}{" "}
              <Link className="underline" to="/w/messages">
                返回消息列表
              </Link>
            </Notice>
          ) : isPending ? (
            <p>正在读取消息…</p>
          ) : data?.length ? (
            data.map((m) => (
              <div
                key={m.id}
                data-message-id={m.id}
                className={`group/tools mb-5 flex gap-3 [&>span]:size-8 ${m.mine ? "flex-row-reverse" : ""}`}
              >
                <MemberAvatar
                  name={(m.mine ? self : other)?.name ?? "我"}
                  image={(m.mine ? self : other)?.image ?? null}
                />
                <div
                  className={
                    "flex min-w-0 max-w-4/5 flex-col gap-1 lg:max-w-[68%] " +
                    (m.mine ? "items-end" : "items-start")
                  }
                >
                  <span className="text-label font-medium text-muted-foreground">
                    {m.mine ? "我" : other?.name}
                  </span>
                  {m.replyTo && <ReplyPreview body={m.quote} />}
                  {m.mime ? (
                    <Attachment uid={uid} peer={peer} message={m} />
                  ) : (
                    (("system" in m && m.system === true ? renderMeeting?.(m.body) : null) ?? (
                      <>
                        <p data-history-bubble="" className={bubble(m.mine)}>
                          {m.body}
                        </p>
                        <MessageFiles body={m.body} />
                      </>
                    ))
                  )}
                  <div className="flex flex-wrap items-center gap-1">
                    <Timestamp date={m.createdAt} />
                    <MessageTools
                      target={m}
                      reply={(target) => {
                        setReply(target);
                        composer.current?.focus();
                      }}
                    />
                  </div>
                </div>
              </div>
            ))
          ) : (
            <Empty className="torch-card-elevated mx-auto my-6 max-w-md border-solid bg-card/80 sm:my-12">
              <MemberAvatar name={other?.name ?? "同事"} image={other?.image ?? null} />
              <EmptyTitle className="wrap-anywhere">和{other?.name ?? "同事"}开始对话</EmptyTitle>
              <EmptyDescription>还没有消息。可以先打个招呼，或分享一份空间文件。</EmptyDescription>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => composer.current?.focus()}
              >
                写第一条消息
              </Button>
            </Empty>
          )}
        </DialogueWindow>
      </div>
      {(paused || windowPage) && !isError && (
        <Button type="button" size="sm" variant="outline" className="mx-auto mb-2" onClick={latest}>
          回到最新
        </Button>
      )}
      <form
        className="torch-card-elevated mx-3 mb-4 rounded-2xl p-3 md:mx-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) send.run();
        }}
      >
        {reply && (
          <ReplyPreview body={reply.body.slice(0, 120)} cancel={() => setReply(undefined)} />
        )}
        <div className="mb-2 flex flex-wrap items-center gap-1">
          <FileButton />
          <Dictate
            disabled={busy || isError || isPending}
            insert={(text) => setBody((d) => (d + text).slice(0, 8000))}
          />
          <RichEmojiPicker
            input={composer}
            value={body}
            change={setBody}
            disabled={busy || isError || isPending}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="换行"
            onClick={() => setBody((value) => `${value}\n`)}
          >
            <CornerDownLeft />
          </Button>
          <InsertArtifactLink
            disabled={busy || isError || isPending || body.length > 7500}
            insert={(link) => setBody((text) => `${(text ? `${text}\n` : "") + link}\n`)}
          />
        </div>
        <div className="flex items-end gap-2">
          <Textarea
            ref={composer}
            className="min-h-16 flex-1 resize-none border-0 bg-transparent shadow-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (body.trim() && !busy) e.currentTarget.form?.requestSubmit();
              }
            }}
            aria-label="消息内容"
            placeholder="输入消息"
            disabled={busy || isError || isPending}
            maxLength={8000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button
            className="rounded-full"
            type="submit"
            disabled={!body.trim() || busy || isError || isPending}
          >
            <Send />
            发送
          </Button>
        </div>
      </form>
    </ResumableUploadBar>
  );
}
