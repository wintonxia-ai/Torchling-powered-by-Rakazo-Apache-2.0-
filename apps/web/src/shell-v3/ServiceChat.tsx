import type { ComponentProps } from "react";
import { useState } from "react";
import { CompanyPrivateChat } from "../pages/shell/chat/CompanyPrivateChat";
import type { ServiceTopic } from "../pages/shell/chat/private-chat/history";
import { sanitizePublicBotText } from "./workbench/public-bot-details";
import { ThreadTabBar } from "./workbench/ThreadTabBar";

export function ServiceChat({
  params,
  change,
  ...chat
}: ComponentProps<typeof CompanyPrivateChat> & {
  params: URLSearchParams;
  change: (next: URLSearchParams) => void;
}) {
  const threadId = params.get("threadId") || "home";
  const [empty, setEmpty] = useState<ServiceTopic[]>([]);
  function select(id?: string) {
    const next = new URLSearchParams(params);
    next.set("bot", chat.bot);
    if (id) next.set("threadId", id);
    else next.delete("threadId");
    change(next);
  }
  function create() {
    const id = crypto.randomUUID().slice(0, 13);
    setEmpty((current) => [
      { id, title: "新会话", updatedAt: new Date().toISOString() },
      ...current,
    ]);
    select(id);
  }
  // The service API owns access, turn IDs and live delivery. Only an unsent
  // tab has no persisted turn yet. Never issue a native threads RPC for it.
  return (
    <CompanyPrivateChat
      {...chat}
      threadId={threadId}
      threadTabs={(saved) => {
        const items = new Map([...empty, ...saved].map((topic) => [topic.id, topic]));
        if (threadId !== "home" && !items.has(threadId))
          items.set(threadId, { id: threadId, title: "新会话", updatedAt: "" });
        const topics = [...items.values()].map((topic) => ({
          ...topic,
          title: sanitizePublicBotText(topic.title) || "新会话",
          isHome: false,
          archivedAt: null,
          status: "idle",
          unread: false,
        }));
        return (
          <ThreadTabBar
            botId={chat.bot}
            homeThreadId="home"
            routeThreadId={threadId}
            service={{ topics, select, create }}
          />
        );
      }}
    />
  );
}
