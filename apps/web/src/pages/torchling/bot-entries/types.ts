import type { BotAvatarSet } from "@rakazo/contracts";

export interface ConversationEntry {
  conversationId: string;
  name: string;
  audience: "human" | "group" | "bot";
  botScope?: "public" | "project" | "private" | "private-assistant";
  hasHistory: boolean;
  pinned: boolean;
  preview: string;
  time: string | null;
  group?: string;
  origin: "messages" | "workbench";
  botId?: string;
  color?: string;
  avatarSet?: BotAvatarSet;
  image?: string | null;
}

export type MessageFilter = "all" | "human" | "bot" | "group";
