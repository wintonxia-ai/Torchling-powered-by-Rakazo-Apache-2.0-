import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { Button } from "@rakazo/ui-web";
import { useQueryUserId } from "../../lib/query/query";
import type { ReplyTarget } from "../../pages/shell/chat/MessageTools";
import { MessageTools, ReplyPreview } from "../../pages/shell/chat/MessageTools";
import type { Turn } from "../../pages/shell/chat/private-chat/history";
import type { WorkCardRef } from "../../pages/torchling/tasks/types";
import {
  anchorKey,
  DynamicWorkCard,
  useAuthorizedAnchors,
} from "../../pages/torchling/tasks/wave5/DynamicWorkCard";
import type { PersistedRecall } from "./RecallAction";
import { RecallAction } from "./RecallAction";
import { LiveSlot } from "./slots";
export function delayed(turn: Turn) {
  return (
    turn.state === "pending" &&
    !!turn.createdAt &&
    Date.now() - Date.parse(turn.createdAt) >= 60_000
  );
}

const reasons = {
  timeout: "回复超时",
  busy: "系统繁忙，请点击重新生成",
  unavailable: "模型服务暂时不可用，请稍后重试",
  quota: "可用额度不足",
  policy: "请求未通过策略检查",
  denied: "本轮授权已失效",
  failed: "本次回复未完成",
};
export function Messages({
  regenerate,
  turns,
  reply,
  inactive,
  live,
}: {
  regenerate?: (t: Turn) => void;
  turns: (Turn & { disposition?: PersistedRecall; workCard?: WorkCardRef })[];
  reply?: (target: ReplyTarget) => void;
  inactive?: boolean;
  live?: {
    conversation: string;
    stream?: string;
    partial: string;
    edit: (id: string) => Promise<void>;
  };
}) {
  const uid = useQueryUserId();
  const cards = useAuthorizedAnchors(
    { threadId: inactive ? "" : (live?.conversation ?? "") },
    turns.map((t) => t.id),
  );
  return (
    <ol
      data-work-uid={uid ?? undefined}
      data-work-conversation={live?.conversation}
      className="space-y-4"
    >
      {turns.map((t) => (
        <li key={t.id} data-turn-id={t.id} className="space-y-2">
          <div className="group/tools flex flex-col items-end gap-1">
            {t.replyTo && <ReplyPreview body={t.quote} />}
            <p
              data-history-bubble=""
              data-quote-message-id={reply ? `${t.id}:user` : undefined}
              className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-chat-user px-4 py-2.5 text-body text-chat-user-foreground"
            >
              {t.text}
            </p>
            {reply && <MessageTools target={{ id: t.id, body: t.text }} reply={reply} />}
            {live && (t.disposition || (!inactive && t.state === "pending")) && (
              <RecallAction
                key={t.disposition?.requestId ?? t.id}
                persisted={t.disposition}
                origin={{
                  conversationId: live.conversation,
                  messageId: t.id,
                  turnId: live.conversation + ":" + t.id,
                  expectedRevision: t.disposition?.expectedRevision ?? "1",
                }}
                edit={() => live.edit(t.id)}
              />
            )}
          </div>
          {cards
            .filter((c) => c.messageId === t.id)
            .map((c) => (
              <DynamicWorkCard key={anchorKey(c)} card={c} />
            ))}
          {t.state === "done" ? (
            <div className="group/tools space-y-1">
              <div
                data-quote-message-id={reply && t.answer ? `${t.id}:answer` : undefined}
                className="w-fit min-w-0 max-w-full wrap-anywhere rounded-2xl rounded-tl-sm bg-card px-4 py-2.5 text-body leading-6"
              >
                <ChatMarkdown>{t.answer ?? ""}</ChatMarkdown>
              </div>
              {live && <LiveSlot name="DebugAction" objectId={live.conversation + ":" + t.id} />}
              {reply && t.answer && (
                <MessageTools target={{ id: t.id, body: t.answer, answer: true }} reply={reply} />
              )}
            </div>
          ) : t.state === "failed" ? (
            <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
              <span role="status">
                生成失败 · {reasons[t.failureCode ?? "failed"] ?? reasons.failed}
              </span>
              {!inactive && regenerate && !t.disposition && (
                <Button size="sm" variant="outline" onClick={() => regenerate(t)}>
                  重新生成
                </Button>
              )}
            </div>
          ) : (
            <p role="status" className="text-body-sm text-muted-foreground">
              {live?.stream === t.id && live.partial
                ? live.partial
                : inactive
                  ? "本次回复未完成"
                  : delayed(t)
                    ? "已提交，超过一分钟仍未收到回复。可刷新查看进度，无需重复发送。"
                    : "生成中…"}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
