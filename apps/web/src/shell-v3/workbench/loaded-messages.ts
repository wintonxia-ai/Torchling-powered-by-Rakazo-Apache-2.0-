import type { ThreadSnapshot } from "@rakazo/contracts";

export type ReadStatus = "loading" | "ready" | "failed" | "denied";

export function sessionFiles(messages: ThreadSnapshot["messages"], archived: ReadonlySet<string>) {
  const attachments = messages
    .filter((m) => !archived.has(m.id))
    .flatMap((m) =>
      m.blocks.flatMap((block) => (block.kind === "file" || block.kind === "image" ? [block] : [])),
    );
  return [...new Map(attachments.map((item) => [item.artifactId, item])).values()].slice(-3);
}

export function readNotice(status: ReadStatus) {
  if (status === "denied") return "无权查看";
  if (status === "failed") return "加载失败";
  return "加载中";
}

type Assignment = { botId: string; spaceId: string; assignmentId: string | null };
type Turn = { id: string; answer: string | null };

// Supervision is an assignment-scoped conversation, separate from bot DMs.
// Count the user's prompt and only replies that have actually arrived.
export function supervisionMessageCount(
  uid: string,
  card: Assignment & { mode: string },
  status: ReadStatus,
  data?: Assignment & { uid: string; turns: readonly Turn[] },
) {
  if (!uid || card.mode !== "supervision" || !card.assignmentId) return readNotice("denied");
  if (status !== "ready") return readNotice(status);
  if (!data) return readNotice("loading");
  if (
    data.uid !== uid ||
    data.spaceId !== card.spaceId ||
    data.botId !== card.botId ||
    data.assignmentId !== card.assignmentId
  )
    return readNotice("denied");
  const messages = new Map<string, number>();
  for (const turn of data.turns) messages.set(turn.id, turn.answer === null ? 1 : 2);
  let count = 0;
  for (const size of messages.values()) count += size;
  return String(count);
}
