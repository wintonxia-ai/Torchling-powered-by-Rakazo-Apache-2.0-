import { useLayoutEffect, useState } from "react";
import { useMatch } from "react-router-dom";
import type { Directory } from "./directory";
import { workingSpaces } from "./directory";

type Selection = {
  module?: string;
  conversation?: { space: string; bot?: string; assignment?: string; threadId?: string };
};

function read(key: string): Selection {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    const chat = value?.conversation;
    return {
      module: typeof value?.module === "string" ? value.module : undefined,
      conversation:
        typeof chat?.space === "string" && (!chat.bot || typeof chat.bot === "string")
          ? {
              space: chat.space,
              bot: chat.bot || undefined,
              assignment: typeof chat.assignment === "string" ? chat.assignment : undefined,
              threadId: typeof chat.threadId === "string" ? chat.threadId : undefined,
            }
          : undefined,
    };
  } catch {
    return {};
  }
}

export function deniedAssignments(uid: string) {
  return {
    queryKey: ["torchling", "workbench-denied", uid],
    enabled: false,
    initialData: [] as string[],
    gcTime: Infinity,
    queryFn: async (): Promise<string[]> => [],
  };
}

export function isSpaceModule(route: string) {
  return /^(tasks(?:\/|$)|space\/(?:board|artifacts|knowledge|usage)$|capability\/workflows$)/.test(
    route,
  );
}

export function isAccountCapability(route: string) {
  return (route === "capability" || route.startsWith("capability/")) && !isSpaceModule(route);
}

// Save only navigation identities. Always resolve them against this login's current directory.
export function useSpaceSelection(
  uid: string,
  data: Directory | undefined,
  route: string,
  pathname: string,
  params: URLSearchParams,
  revoked: readonly string[] = [],
) {
  const key = `torchling:workspace-selection:${uid}`;
  // A revoked conversation restored on the bare route must show access loss
  // until navigation, without selecting a private Bot or persisting the ID.
  const [lostResume, setLostResume] = useState<string>();
  const [memory, save] = useState(() => ({ key, value: read(key) }));
  const previous = memory.key === key ? memory.value : read(key);
  const spaces = data?.uid === uid ? workingSpaces(data) : [];
  const home = spaces.find((s) => s.kind === "private")?.id;
  const appChat = useMatch("/app/:botId/chats/:threadId");
  const workbenchChat = useMatch("/w/workbench/:botId/chats/:threadId");
  const app = useMatch("/app/:botId")?.params.botId;
  const workbench = useMatch("/w/workbench/:botId")?.params.botId;
  const bot =
    workbenchChat?.params.botId ??
    appChat?.params.botId ??
    workbench ??
    app ??
    params.get("privateBot") ??
    undefined;
  const threadId = workbenchChat?.params.threadId ?? appChat?.params.threadId;
  const assignment = useMatch("/w/workbench/supervision/:assignmentId")?.params.assignmentId;
  const chat = previous.conversation;
  const account = isAccountCapability(route) || route.startsWith("settings/");
  const module = isSpaceModule(route) || pathname.startsWith("/app/artifacts");
  const resume = /^\/w\/workbench\/?$/.test(pathname) && !params.size && route === "workbench";
  const explicit = account
    ? null
    : (params.get("spaceId") ?? (route.startsWith("tasks") ? params.get("space") : null));
  const requested = explicit ?? (module ? previous.module : resume ? chat?.space : undefined);
  const active = spaces.find((s) => s.id === (requested ?? home));
  const eligible = (id: string, name?: string) =>
    spaces.some(
      (s) =>
        s.id === id &&
        (s.kind === "ai-organization" ||
          (s.kind === "private" && (!name || data?.bots.some((b) => b.id === name)))),
    );
  const rememberedAssignment = resume && chat && eligible(chat.space) ? chat.assignment : undefined;
  const rememberedBot = resume && chat && eligible(chat.space, chat.bot) ? chat.bot : undefined;

  useLayoutEffect(() => {
    if (account || !data || data.uid !== uid) return;
    const next: Selection = {
      module: module && explicit && active ? active.id : previous.module,
      conversation: chat && eligible(chat.space, chat.bot) ? chat : undefined,
    };
    // Drop a revoked id without quietly redirecting the next write to the private space.
    if (next.module && !spaces.some((s) => s.id === next.module)) next.module = "";
    if (assignment && home && route === "workbench") {
      next.conversation = { space: home, assignment };
    } else if (
      route === "workbench" &&
      !resume &&
      active &&
      !["bot", "publicBot", "projectBot", "project", "publicId", "projectId"].some((k) =>
        params.has(k),
      ) &&
      !data.publicBots.some((b) => b.id === bot) &&
      !params.has("privateBot") &&
      (workbenchChat || appChat || workbench || app || pathname === "/w/workbench") &&
      eligible(active.id, bot)
    )
      next.conversation = { space: active.id, bot, threadId };
    if (!resume && lostResume) setLostResume(undefined);
    if (next.conversation?.assignment && revoked.includes(next.conversation.assignment)) {
      next.conversation = undefined;
      if (resume) setLostResume(key);
    }
    const encoded = JSON.stringify(next);
    if (key === memory.key && encoded === JSON.stringify(previous)) return;
    save({ key, value: next });
    try {
      sessionStorage.setItem(key, encoded);
    } catch {
      // In storage-restricted tabs, keep the in-memory selection for this mount.
    }
  });

  return {
    requested,
    rememberedBot,
    rememberedAssignment,
    assignmentUnavailable: resume && lostResume === key,
    home,
  };
}
