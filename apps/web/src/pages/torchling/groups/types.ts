export type Id = string;
export type UUID = string;
export type ISO = string;

export interface Ref {
  id: Id;
  name: string;
}

export type Role = "owner" | "admin" | "member";
export type BotKind = "private" | "public" | "project";

export type Bot = Ref & { botKind: BotKind };

export type Member = Ref & { participantId: UUID } & (
    | { kind: "human"; role: Role }
    | { kind: "bot"; botKind: BotKind }
  );

export interface Cursor {
  readSeq: number;
  pinned: boolean;
  muted: boolean;
}

export interface GroupSummary {
  spaceId?: string;
  spaceName?: string;
  groupId: Id;
  threadId: Id;
  name: string;
  active: boolean;
  role: Role | null;
  cursor: Cursor | null;
  unread: number;
}

export type Group = GroupSummary;

export type InviteState = "pending" | "accepted" | "declined" | "withdrawn" | "expired";

export interface Invitation {
  spaceId?: string;
  spaceName?: string;
  inviteId: UUID;
  groupId: Id;
  groupName: string;
  kind: "human" | "bot";
  target: Ref;
  inviter: Ref;
  expiresAt: ISO;
  state: InviteState;
}

export interface Share {
  shareId: UUID;
  botId: Id;
  groupId: Id;
}

export interface List {
  me: Ref;
  space: Ref;
  items: Group[];
  invitations: Invitation[];
}

export type InboxList = Omit<List, "space">;

export interface Created {
  groupId: Id;
  threadId: Id;
  replayed: boolean;
}

export interface GroupPermissions {
  canPause?: boolean;
  canSend: boolean;
  canInviteHuman: boolean;
  canManage: boolean;
  canSetRole: boolean;
  canLeave: boolean;
}

export interface Detail {
  botsPaused?: boolean;
  botMentionLimit?: number;
  me: Ref;
  space: Ref;
  group: Group;
  members: Member[];
  pending: Invitation[];
  permissions: GroupPermissions;
}

export interface Options {
  spaceKind?: "ai-organization" | "project" | "shared";
  humans: Ref[];
  bots: Bot[];
  ownPrivateBots: Ref[];
  shares: Share[];
}

export interface Mention {
  participantId: UUID;
  intent: "mention" | "consult";
}

export interface Send {
  requestId: UUID;
  body: string;
  mentions?: Mention[];
}

export interface Sent {
  threadId: Id;
  messageId: Id;
  seq: number;
  replayed: boolean;
}

export interface BotReply {
  id: string;
  name: string;
  body: string | null;
  state: string;
  failureCode?: string | null;
  retry?: { participantId: string; generation: string };
}

import type { VisualCard } from "@rakazo/contracts/visual-studio";
export interface Message {
  visualCard?: VisualCard;
  replies?: BotReply[];
  file?: { size: number; mime: string };
  replyTo?: string;
  quote?: string | null;
  canRevoke?: boolean;
  threadId: Id;
  messageId: Id;
  seq: number;
  body: string;
  createdAt: ISO;
  author: Ref & { kind: "human" | "bot" };
  mine: boolean;
  mentions: Mention[];
}

export interface Page {
  items: Message[];
  nextBeforeSeq: number | null;
}

export interface Ok {
  ok: true;
}

export interface CreateGroupInput {
  invitees?: InviteInput[];
  requestId: UUID;
  name: string;
}

export interface InviteInput {
  kind: "human" | "bot";
  targetId: Id;
}

export interface SendMessageInput {
  replyTo?: string;
  requestId: UUID;
  body: string;
  mentions?: Mention[];
}

export interface SetCursorInput {
  readSeq?: number;
  pinned?: boolean;
  muted?: boolean;
}

export interface SetRoleInput {
  role: "admin" | "member";
}

export interface ShareBotInput {
  botId: Id;
}
