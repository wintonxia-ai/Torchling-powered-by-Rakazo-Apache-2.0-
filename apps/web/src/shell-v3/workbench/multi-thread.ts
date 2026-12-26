import type { BotThreadSummary } from "@rakazo/contracts";

const CHATS = "chats";

export function parseRouteThread(pathname: string): { botId?: string; threadId?: string } {
  const parts = pathname.replace(/\/+$/, "").split("/");
  if (parts[1] === "app" && parts[2] && parts[3] === CHATS && parts[4])
    return { botId: parts[2], threadId: parts[4] };
  if (parts[1] === "w" && parts[2] === "workbench" && parts[3] && parts[4] === CHATS && parts[5])
    return { botId: parts[3], threadId: parts[5] };
  return {};
}

export function botThreadTarget(botId: string, threadId?: string) {
  return threadId ? { botId, threadId } : { botId };
}

export function workbenchChatPath(botId: string, threadId?: string, homeThreadId?: string) {
  const bot = encodeURIComponent(botId);
  if (threadId && threadId !== homeThreadId)
    return `/app/${bot}/chats/${encodeURIComponent(threadId)}`;
  return `/app/${bot}`;
}

// Tab navigation emits canonical /app paths. Keep the workbench's verified space across tabs.
export function scopedChatPath(path: string, spaceId?: string) {
  if (!spaceId || !path.startsWith("/app/")) return path;
  return `/w/workbench/${path.slice("/app/".length)}?${new URLSearchParams({ spaceId })}`;
}

export function topicDraftThreadId(routeThreadId: string | undefined, homeThreadId?: string) {
  if (!routeThreadId || routeThreadId === homeThreadId) return undefined;
  return routeThreadId;
}

export function writableNativeSingleChat(input: {
  embedded: boolean;
  inGroup: boolean;
  groupId?: string;
  assignmentId?: string | null;
  mode?: string;
  sharedOrPublic?: boolean;
}) {
  if (!input.embedded || input.inGroup || input.groupId || input.assignmentId) return false;
  if (input.sharedOrPublic) return false;
  if (input.mode === "public" || input.mode === "supervision") return false;
  if (!input.mode) return true;
  return input.mode === "private" || input.mode === "organization" || input.mode === "project";
}

export function threadTabLabel(item: Pick<BotThreadSummary, "isHome" | "title">) {
  if (item.isHome) return "主聊天";
  return item.title?.trim() || "新会话";
}

export function threadStatusKind(item: Pick<BotThreadSummary, "status" | "unread">) {
  if (item.status === "waiting_input" || item.status === "waiting_takeover") return "waiting";
  if (item.status === "running" || item.status === "queued" || item.status === "leased")
    return "running";
  if (item.unread) return "unread";
  return "idle";
}

const SELECTION_PREFIX = "torchling:workspace-selection:";

export function readRememberedThreadId(uid: string, botId: string | undefined) {
  if (!uid || !botId) return undefined;
  try {
    const value = JSON.parse(sessionStorage.getItem(`${SELECTION_PREFIX}${uid}`) ?? "null");
    const chat = value?.conversation;
    if (chat?.bot === botId && typeof chat.threadId === "string" && chat.threadId)
      return chat.threadId as string;
  } catch {
    return undefined;
  }
  return undefined;
}

export function clearRememberedThreadId(uid: string) {
  try {
    const key = `${SELECTION_PREFIX}${uid}`;
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (!value?.conversation || typeof value.conversation !== "object") return;
    delete value.conversation.threadId;
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable; the unavailable card still stays on the workbench.
  }
}
