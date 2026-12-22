import type { BotAvatarSet } from "@rakazo/contracts";
import { createContext } from "react";
import type { RpcClient } from "../../lib/query/rpc";

export type Card = {
  workspace?: string;
  business?: string;
  canInspect?: boolean;
  mode: "private" | "supervision" | "organization";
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
  organizations: { teamId: string; name: string; spaceId: string; bots: Card[] }[];
};
export const DeskContext = createContext<{
  card?: Card;
  spaceId: string;
  uid: string;
  rpc: RpcClient;
  open: () => void;
  openCreatedBot?: (id: string) => void;
} | null>(null);
export function destination(c: Card) {
  return c.assignmentId
    ? `/w/workbench/supervision/${encodeURIComponent(c.assignmentId)}`
    : `/app/${encodeURIComponent(c.botId)}?${new URLSearchParams({ spaceId: c.spaceId })}`;
}
export function selectCard(list: Roster, space: string | null, bot?: string, assignment?: string) {
  if (assignment)
    return [...list.supervision, ...list.organizations.flatMap((t) => t.bots)].find(
      (c) => c.assignmentId === assignment,
    );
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
