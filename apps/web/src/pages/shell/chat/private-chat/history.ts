import { withSpaceHeaders } from "../../../../lib/query/rpc";
import type { PublicGuide } from "../PublicBotGuide";

export type Turn = {
  failureCode?:
    | "busy"
    | "timeout"
    | "denied"
    | "quota"
    | "policy"
    | "unavailable"
    | "failed"
    | null;
  createdAt?: string;
  replyTo?: string | null;
  quote?: string | null;
  id: string;
  text: string;
  answer: string | null;
  state: "pending" | "done" | "failed";
};
export class AccessDenied extends Error {
  constructor(readonly reviewer = false) {
    super("当前无法访问此私聊");
  }
}
// A missing route or an unconfirmed grant stops private reads and writes,
// but leaves the conversation frame available for a fresh check.
export class ChatUnavailable extends Error {}
export class RoleChanged extends Error {}
export class ConsentCancelled extends Error {}
export type HistoryPage = {
  conversationId?: string;
  turns: Turn[];
  reviewer: boolean;
  guide: (PublicGuide & { canManageReaders?: boolean }) | null;
  representative: boolean;
  canSend?: boolean;
  canUpload?: boolean;
  readOnly?: boolean;
  readOnlyReason?: "retired" | "suspended" | "revoked";
};
export async function history(url: string, signal: AbortSignal, projectId?: string) {
  const page = await request<HistoryPage>(url, undefined, signal, "chat", projectId);
  // Older servers can still include turns when permission has been withdrawn.
  if (
    page.canSend === false &&
    page.readOnly === true &&
    (page.readOnlyReason === "retired" ||
      page.readOnlyReason === "suspended" ||
      page.readOnlyReason === "revoked")
  )
    return page;
  if (page.canSend !== true) throw new ChatUnavailable("暂时无法确认会话权限，已暂停读取和发送。");
  return page;
}
export async function request<T>(
  url: string,
  body?: object,
  signal?: AbortSignal,
  source: "chat" | "auxiliary" = "auxiliary",
  projectId?: string,
): Promise<T> {
  signal?.throwIfAborted();
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: withSpaceHeaders(
      body ? { "Content-Type": "application/json" } : undefined,
      projectId ?? null,
    ),
    body: body ? JSON.stringify(body) : undefined,
  });
  signal?.throwIfAborted();
  if (source === "chat" && response.status === 403) {
    // Only a hint for the read-only entry. Both audit calls recheck the reviewer.
    const hint = await response.json().catch(() => {
      throw new AccessDenied();
    });
    throw new AccessDenied(hint?.reviewer === true);
  }
  if (source === "chat" && response.status === 401) throw new AccessDenied();
  if ([401, 403, 404].includes(response.status))
    throw new ChatUnavailable("私聊暂不可用，请重试。");
  if (response.status === 409 && (source === "chat" || url.endsWith("/consent"))) {
    const failure = await response.json();
    if (failure.readOnlyReason) throw new RoleChanged();
  }
  if (!response.ok) throw new Error("请求未完成，请重试");
  return response.json();
}
