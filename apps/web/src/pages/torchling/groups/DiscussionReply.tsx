import { Button } from "@rakazo/ui-web";
import { useSave } from "../../../lib/query/query";
import { regenerateReply } from "./api";
import type { BotReply } from "./types";

const reasons = new Map([
  ["verify", "暂时无法核对群聊权限"],
  ["model", "答复模型暂不可用"],
  ["generate", "回复生成失败"],
  ["seal", "回复加密失败"],
  ["persist", "回复未保存"],
]);

type RetryScope = readonly [uid: string, spaceId: string];

function Retry({
  scope,
  groupId,
  messageId,
  target,
}: {
  scope: RetryScope;
  groupId: string;
  messageId: string;
  target: NonNullable<BotReply["retry"]>;
}) {
  const retry = useSave<NonNullable<BotReply["retry"]>>({
    save: ({ participantId, generation }) =>
      regenerateReply(groupId, messageId, participantId, generation),
    stale: [
      ["torchling", "group-messages", ...scope, groupId],
      ["torchling", "group-source", ...scope, groupId],
    ],
    failed: "无法重新生成，请刷新群聊后重试",
  });

  return (
    <Button variant="outline" size="sm" disabled={retry.pending} onClick={() => retry.run(target)}>
      重新生成
    </Button>
  );
}

export function DiscussionReply({
  reply,
  groupId,
  messageId,
  retryScope,
}: {
  reply: BotReply;
  groupId: string;
  messageId: string;
  retryScope?: RetryScope;
}) {
  return (
    <div className="space-y-1 rounded-xl bg-muted p-3 text-body-sm">
      <p className="font-medium">{reply.name} · Bot</p>
      <p className="whitespace-pre-wrap break-words">
        {reply.state === "failed"
          ? (reasons.get(reply.failureCode ?? "") ?? "回复未完成")
          : (reply.body ?? "生成中…")}
      </p>

      {retryScope && reply.state === "failed" && reply.retry && (
        <Retry scope={retryScope} groupId={groupId} messageId={messageId} target={reply.retry} />
      )}
    </div>
  );
}
