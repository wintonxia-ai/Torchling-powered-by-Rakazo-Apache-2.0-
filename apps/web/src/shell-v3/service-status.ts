import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { OverviewSpace } from "../pages/auth/WorkspaceOverview";
import type { Directory } from "./directory";
import { client } from "./file-spaces/client";
import { navigationKey, verifyAccess } from "./navigation-cache";

type State = "active" | "retired" | "suspended" | "revoked";
export function historyReason(bot: {
  id: string;
  hasHistory?: boolean;
  readOnlyReason?: string;
}): Exclude<State, "active"> | undefined {
  const reason = bot.readOnlyReason;
  return bot.hasHistory === true &&
    (reason === "suspended" || reason === "revoked" || reason === "retired")
    ? reason
    : undefined;
}

// Posts are restricted to the applicant and eligible admins. For other members
// intersect the existing workspace overview with the caller's service directory.
// Neither source can add an otherwise inaccessible bot to the directory.
export function useServiceStatus(data: Directory, ids: string[]) {
  const posts = useMemo(() => {
    const states = new Map<string, State>();
    for (const post of data.posts ?? []) {
      if (post.inactive !== undefined) states.set(post.id, post.inactive ?? "active");
    }
    for (const b of data.publicBots ?? []) {
      const reason = historyReason(b);
      if (reason) states.set(b.id, reason);
    }
    return states;
  }, [data.posts, data.publicBots]);
  const overview = useQuery({
    queryKey: ["torchling", "service-status", data.uid, navigationKey(data.uid, null)],
    enabled: ids.some((id) => !posts.has(id)),
    ...verifyAccess,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const result = await client(
        signal,
        null,
      )<{ uid: string; spaces: OverviewSpace[] }>("overview");
      if (result.uid !== data.uid) throw Error("账号已变化");
      const states = new Map<string, State>();
      for (const space of result.spaces) {
        if (space.kind !== "shared" && space.kind !== "project") continue;
        for (const bot of space.bots) {
          // A project retirement suspends its principal. Only public services
          // have the more specific public_chat_state reason in this projection.
          const retired =
            bot.status === "已卸任" ||
            bot.status === "已撤销" ||
            (space.kind === "project" && bot.status === "已暂停");
          states.set(bot.id, retired ? "retired" : bot.status === "在岗" ? "active" : "suspended");
        }
      }
      return states;
    },
  });
  const states = useMemo(
    () =>
      new Map([
        ...(overview.isSuccess && overview.isFetchedAfterMount ? overview.data : []),
        ...posts,
      ]),
    [overview.data, overview.isSuccess, overview.isFetchedAfterMount, posts],
  );
  return { states, overview };
}

// Without a collaboration space there is no service-preview endpoint. Fetch
// only presence for inactive bots, never a transcript or a workbench header.
export function useAccountHistory(uid: string, bots: string[]) {
  return useQuery({
    queryKey: ["torchling", "retired-history", uid, bots, navigationKey(uid, null)],
    enabled: bots.length > 0,
    ...verifyAccess,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const history = new Set<string>();
      const check = async (bot: string) => {
        const response = await fetch(
          `/api/v1/torchling/company-bots/${encodeURIComponent(bot)}/private-chat?view=presence`,
          { signal, cache: "no-store" },
        );
        if (response.status === 403 || response.status === 404) return;
        if (!response.ok) throw Error("历史会话暂不可用");
        const result = await response.json();
        if (result.uid !== uid || result.bot !== bot) throw Error("会话范围已变更");
        if (historyReason(result)) history.add(bot);
      };
      for (let index = 0; index < bots.length; index += 4) {
        signal.throwIfAborted();
        await Promise.all(bots.slice(index, index + 4).map(check));
      }
      return history;
    },
  });
}
