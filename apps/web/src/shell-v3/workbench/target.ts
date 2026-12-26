import type { BotAvatarSet } from "@rakazo/contracts";
import { createContext } from "react";
import type { RpcClient } from "../../lib/query/rpc";
import type { PublicBot } from "../directory";

export const PUBLIC_BOTS_GROUP_ID = "public-bots";

export type Card = {
  workspace?: string;
  business?: string;
  canInspect?: boolean;
  mode: "private" | "supervision" | "organization" | "public" | "project";
  botId: string;
  name: string;
  spaceId: string;
  serviceSpaceId: string | null;
  assignmentId: string | null;
  teamId: string | null;
  label: string;
  leader: boolean;
  color: string;
  avatarSet: BotAvatarSet;
  shape: number | null;
  avatarUrl: string | null;
  lastVisibleActivityAt: string | null;
  preview: string;
  unread: number;
};
export type Roster = {
  uid: string;
  personal: Card[];
  supervision: Card[];
  publicBots?: Card[];
  projectBots?: Card[];
  organizations: { teamId: string; name: string; spaceId: string; bots: Card[] }[];
};
export const DeskContext = createContext<{
  visualStudioOrg?: string;
  visualStudioHybrid?: boolean;
  card?: Card;
  spaceId: string;
  uid: string;
  rpc: RpcClient;
  open: () => void;
  openCreatedBot?: (id: string) => void;
} | null>(null);
export function publicBotDestination(botId: string) {
  return `/w/workbench?${new URLSearchParams({ publicBot: botId })}`;
}
export function projectBotDestination(botId: string, spaceId: string) {
  return `/w/workbench?${new URLSearchParams({ projectBot: botId, spaceId })}`;
}
export function publicBotCard(bot: PublicBot): Card {
  return {
    workspace: "企业公共 Bot",
    mode: "public",
    botId: bot.id,
    name: bot.name,
    spaceId: "",
    serviceSpaceId: null,
    assignmentId: null,
    teamId: null,
    label: "公共 Bot",
    leader: false,
    color: "teal",
    avatarSet: "rakazo",
    shape: null,
    avatarUrl: bot.image ?? null,
    lastVisibleActivityAt: bot.createdAt ?? null,
    preview: bot.summary ?? "",
    unread: bot.unread ?? 0,
  };
}
export function destination(c: Card) {
  if (c.assignmentId) return `/w/workbench/supervision/${encodeURIComponent(c.assignmentId)}`;
  if (c.mode === "public") return publicBotDestination(c.botId);
  if (c.mode === "project") return projectBotDestination(c.botId, c.spaceId);
  return `/app/${encodeURIComponent(c.botId)}?${new URLSearchParams({ spaceId: c.spaceId })}`;
}
export function visibleOrganizations(
  list: Roster,
  spaces: readonly { id: string; kind: string }[],
) {
  const visible = new Set(spaces.filter((s) => s.kind === "ai-organization").map((s) => s.id));
  return list.organizations.flatMap((team) => {
    const bots = team.bots.filter(
      (bot) =>
        bot.assignmentId ||
        (bot.mode === "organization" &&
          bot.teamId === team.teamId &&
          bot.spaceId === team.spaceId &&
          visible.has(team.spaceId)),
    );
    return bots.length ? [{ ...team, bots }] : [];
  });
}
export function selectCard(
  list: Roster,
  space: string | null,
  bot?: string,
  assignment?: string,
  publicBot?: string,
  projectBot?: string,
) {
  if (assignment)
    return [...list.supervision, ...list.organizations.flatMap((t) => t.bots)].find(
      (c) => c.assignmentId === assignment,
    );
  if (projectBot) return list.projectBots?.find((c) => c.botId === projectBot);
  if (publicBot) {
    const matchedPublic = list.publicBots?.find((c) => c.botId === publicBot);
    if (matchedPublic) return matchedPublic;
  }
  const choices = [...list.personal, ...list.organizations.flatMap((t) => t.bots)].filter(
    (c) => c.spaceId === space && !c.assignmentId,
  );
  return !bot || bot === "main"
    ? (choices.find((c) => c.leader) ?? choices[0])
    : choices.find((c) => c.botId === bot);
}
export function withoutRevoked(list: Roster, ids: readonly string[]): Roster {
  if (!ids.length) return list;
  const allowed = (card: Card) => !card.assignmentId || !ids.includes(card.assignmentId);
  return {
    ...list,
    supervision: list.supervision.filter(allowed),
    organizations: list.organizations.flatMap((team) => {
      const bots = team.bots.filter(allowed);
      return !bots.length && team.bots.length ? [] : [{ ...team, bots }];
    }),
  };
}

export class AccessLost extends Error {}
export async function readWorkbench<T extends { uid: string }>(
  uid: string,
  path: string,
  signal?: AbortSignal,
  body?: unknown,
) {
  const response = await fetch(`/api/v1/torchling/workbench${path}`, {
    cache: "no-store",
    signal,
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if ([401, 403].includes(response.status)) throw new AccessLost();
  if (!response.ok) throw Error("请求失败");
  const data: T = await response.json();
  if (data.uid !== uid) throw new AccessLost();
  return data;
}
