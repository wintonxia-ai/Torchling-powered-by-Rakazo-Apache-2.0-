import type {
  Created,
  CreateGroupInput,
  Detail,
  InboxList,
  Invitation,
  InviteInput,
  List,
  Message,
  Ok,
  Options,
  Page,
  SendMessageInput,
  Sent,
  SetCursorInput,
  SetRoleInput,
  Share,
  ShareBotInput,
} from "./types";

const base = "/api/torchling/groups";

export class GroupApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "GroupApiError";
  }
}

export class GroupConflictError extends GroupApiError {
  constructor(message = "数据已被其他人修改，请刷新后重试。") {
    super(message, 409, "CONFLICT");
    this.name = "GroupConflictError";
  }
}

let activeSpaceId: string | null = null;

// Only the active Messages slot supplies these authorized cross-space targets.
const inboxSpaces = new Map<string, string>();
let refreshInbox: (() => void) | undefined;
export function setActiveSpaceId(id: string | null, inbox?: InboxList, refresh?: () => void) {
  activeSpaceId = id;
  refreshInbox = refresh;
  inboxSpaces.clear();
  for (const group of inbox?.items ?? [])
    if (group.spaceId) inboxSpaces.set(group.groupId, group.spaceId);
  for (const invite of inbox?.invitations ?? [])
    if (invite.spaceId) inboxSpaces.set(invite.inviteId, invite.spaceId);
}

function buildHeaders(explicit?: string | null): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const spaceId =
    explicit === undefined
      ? (activeSpaceId ?? new URLSearchParams(window.location.search).get("spaceId"))
      : explicit;
  if (spaceId) h["x-rakazo-space-id"] = spaceId;
  return h;
}

async function request<T>(path: string, init?: RequestInit, scope?: string | null): Promise<T> {
  // Keep retries in the original space even when the user switches conversations.
  const headers = buildHeaders(scope);
  const refresh = init?.method === "POST" && path ? refreshInbox : undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(base + path, {
        credentials: "include",
        cache: "no-store",
        headers,
        ...init,
        // The server parses every JSON POST, including decisions with no fields.
        body: init?.method === "POST" ? (init.body ?? "{}") : init?.body,
      });
      if (r.ok) {
        refresh?.();
        return r.json() as Promise<T>;
      }
      let message = "操作失败，请稍后重试。";
      let code: string | undefined;
      try {
        const body = await r.json();
        if (body?.error) message = String(body.error);
        if (body?.code) code = String(body.code);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      if (r.status === 409) throw new GroupConflictError(message);
      if (r.status === 403)
        throw new GroupApiError(message || "当前账号无权执行此操作。", 403, code);
      if (r.status === 404) throw new GroupApiError(message || "未找到该对象。", 404, code);
      if (r.status === 401) throw new GroupApiError("登录已过期，请重新登录。", 401, code);
      throw new GroupApiError(message, r.status, code);
    } catch (e) {
      if (e instanceof GroupApiError || init?.signal?.aborted) throw e;
    }
  }
  throw new GroupApiError("网络连接失败，请检查网络后重试。", 0, "NETWORK_ERROR");
}

function enc(s: string): string {
  return encodeURIComponent(s);
}

// ── 群列表与创建 ──────────────────────────────────────────────

export function listGroups(): Promise<List> {
  return request<List>("");
}

export function listInboxGroups(signal?: AbortSignal): Promise<InboxList> {
  return request<InboxList>("/inbox", { signal }, null);
}

export function candidates(spaceId: string) {
  return request<
    Pick<Options, "humans" | "bots"> & { spaceKind: "shared" | "project"; mainBotId?: string }
  >("/candidates", undefined, spaceId);
}
export function setBotsPaused(id: string, paused: boolean) {
  return request<{ paused: boolean }>(`/${enc(id)}/pause`, {
    method: "POST",
    body: JSON.stringify({ paused }),
  });
}
export function inviteBatch(id: string, invitees: InviteInput[]) {
  return request<Ok>(`/${enc(id)}/invite-batch`, {
    method: "POST",
    body: JSON.stringify({ invitees }),
  });
}
export function createGroup(input: CreateGroupInput & { createSpaceId: string }): Promise<Created> {
  return request<Created>(
    "",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    input.createSpaceId,
  );
}

// ── 群详情与选项 ──────────────────────────────────────────────

export function getGroup(groupId: string): Promise<LifecycleDetail> {
  return request<LifecycleDetail>(`/${enc(groupId)}`);
}

export function getOptions(groupId: string): Promise<Options> {
  return request<Options>(`/${enc(groupId)}/options`);
}

// ── 消息 ─────────────────────────────────────────────────────

export function getMessages(
  groupId: string,
  params?: { beforeSeq?: number; afterSeq?: number; limit?: number },
  signal?: AbortSignal,
): Promise<Page> {
  const q = new URLSearchParams();
  if (params?.beforeSeq !== undefined) q.set("beforeSeq", String(params.beforeSeq));
  if (params?.afterSeq !== undefined) q.set("afterSeq", String(params.afterSeq));
  if (params?.limit !== undefined) q.set("limit", String(params.limit));
  const s = q.toString();
  return request<Page>(`/${enc(groupId)}/messages${s ? `?${s}` : ""}`, { signal });
}

export function searchGroup(
  groupId: string,
  term: string,
  before: number | null,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({ q: term, limit: "100" });
  if (before !== null) params.set("beforeSeq", String(before));
  return request<{
    items: Pick<Message, "body" | "messageId" | "createdAt">[];
    nextBeforeSeq: number | null;
  }>(`/${enc(groupId)}/messages?${params}`, { signal }, inboxSpaces.get(groupId));
}
export function getMessage(groupId: string, messageId: string): Promise<Message> {
  return request<Message>(`/${enc(groupId)}/messages/${enc(messageId)}`);
}

export function sendMessage(groupId: string, input: SendMessageInput): Promise<Sent> {
  return request<Sent>(`/${enc(groupId)}/messages`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function regenerateReply(
  groupId: string,
  messageId: string,
  participantId: string,
  generation: string,
): Promise<Ok> {
  return request<Ok>(
    `/${enc(groupId)}/messages/${enc(messageId)}/replies/${enc(participantId)}/regenerate`,
    {
      method: "POST",
      body: JSON.stringify({ generation }),
    },
  );
}

export function revokeMessage(groupId: string, messageId: string): Promise<Ok> {
  return request<Ok>(`/${enc(groupId)}/messages/${enc(messageId)}/revoke`, {
    method: "POST",
  });
}

// ── 游标 ─────────────────────────────────────────────────────

export function setCursor(
  groupId: string,
  input: SetCursorInput,
): Promise<import("./types").Cursor> {
  return request(`/${enc(groupId)}/cursor`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// ── 邀请 ─────────────────────────────────────────────────────

export function inviteToGroup(groupId: string, input: InviteInput): Promise<Invitation> {
  return request<Invitation>(`/${enc(groupId)}/invites`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

function decideInvite(inviteId: string, decision: "accept" | "decline") {
  const scope = inboxSpaces.get(inviteId);
  return request<Invitation>(`/invites/${enc(inviteId)}/${decision}`, { method: "POST" }, scope);
}
export function acceptInvite(inviteId: string) {
  return decideInvite(inviteId, "accept");
}

export function declineInvite(inviteId: string) {
  return decideInvite(inviteId, "decline");
}

export function withdrawInvite(inviteId: string): Promise<Invitation> {
  return request<Invitation>(`/invites/${enc(inviteId)}/withdraw`, {
    method: "POST",
  });
}

// ── 私人 Bot 分享 ────────────────────────────────────────────

export function shareBot(groupId: string, input: ShareBotInput): Promise<Share> {
  return request<Share>(`/${enc(groupId)}/shares`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function revokeShare(groupId: string, shareId: string): Promise<Ok> {
  return request<Ok>(`/${enc(groupId)}/shares/${enc(shareId)}/revoke`, {
    method: "POST",
  });
}

// ── 成员管理 ─────────────────────────────────────────────────

export function setRole(groupId: string, participantId: string, input: SetRoleInput): Promise<Ok> {
  return request<Ok>(`/${enc(groupId)}/members/${enc(participantId)}/role`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function removeMember(groupId: string, participantId: string): Promise<Ok> {
  return request<Ok>(`/${enc(groupId)}/members/${enc(participantId)}/remove`, { method: "POST" });
}

export function revokeMember(groupId: string, participantId: string): Promise<Ok> {
  return request<Ok>(`/${enc(groupId)}/members/${enc(participantId)}/revoke`, { method: "POST" });
}

export function leaveGroup(groupId: string): Promise<Ok> {
  return request<Ok>(`/${enc(groupId)}/leave`, { method: "POST" });
}

export type LifecycleDetail = Detail & {
  group: { version: number; myPeriod?: string; dissolved: boolean };
};
export function changeGroup(
  id: string,
  space: string,
  input: {
    action: "rename" | "transfer" | "dissolve";
    expectedVersion: number;
    requestId: string;
    period: string;
    title?: string;
    target?: string;
    confirmation?: string;
    confirmed: true;
  },
) {
  return request<{ version: number }>(
    `/${enc(id)}/lifecycle`,
    { method: "POST", body: JSON.stringify(input) },
    space,
  );
}
