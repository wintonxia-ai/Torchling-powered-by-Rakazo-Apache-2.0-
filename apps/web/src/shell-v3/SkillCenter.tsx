import type { Bot } from "@rakazo/contracts";
import { refreshQueriesAfterSignal } from "@rakazo/core";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@rakazo/ui-web/components/ui/tabs";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { BotTrainingIndex } from "../components/integrations/native-skill-training";
import { OfficialSkills } from "../components/integrations/official-skills";
import { enterpriseUI } from "../lib/enterprise";
import { followStream } from "../lib/query/follow-stream";
import { useQueryUserId, useSpaceQueries } from "../lib/query/query";
import { selectedSpaceId } from "../lib/query/rpc";
import { useEventListener } from "../lib/use-event-listener";
import { AgentSkills } from "../pages/space/KnowledgeSection";
import { useEnterpriseAdmin } from "./enterprise-access";
import { OrgCreator } from "./workbench/OrgCreator";
import { usePersonalBotKind } from "./workspace-context";

export function SkillCenter({
  bots,
  activeBotId,
  openChat,
}: {
  bots: Bot[];
  activeBotId?: string;
  openChat: (bot: Bot) => void;
}) {
  const queries = useSpaceQueries();
  const user = useQueryUserId();
  const admin = useEnterpriseAdmin(user ?? null);
  const space = selectedSpaceId() ?? "";
  const main = bots.find((bot) => bot.id === activeBotId);
  const personal = usePersonalBotKind(main?.spaceId ?? "", main?.id ?? "") === "main";
  const client = useQueryClient();
  const refresh = useCallback(() => {
    for (const queryKey of [
      queries.agentSkills.key(),
      queries.capabilities.key(),
      ["torch-skills", user, space],
    ]) {
      void refreshQueriesAfterSignal(client, { queryKey });
    }
  }, [queries, client, user, space]);
  useEffect(
    () =>
      followStream(
        (signal) => queries.notifications.subscribe.call(undefined, { signal }),
        (frame) => {
          if (frame.type === "capabilities") refresh();
        },
      ),
    [queries, refresh],
  );
  useEventListener(window, "focus", refresh);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  return (
    <Tabs
      key={JSON.stringify([user, space, admin])}
      defaultValue="official"
      className="mx-auto w-full min-w-0 max-w-6xl gap-5 p-4 md:p-6"
    >
      <TabsList aria-label="技能来源">
        <TabsTrigger value="official">官方与内置</TabsTrigger>
        <TabsTrigger value="custom">自建技能</TabsTrigger>
        <TabsTrigger value="training">Bot 自训练</TabsTrigger>
      </TabsList>
      <TabsContent value="official">
        {personal && main && (
          <OrgCreator botId={main.id} openChat={() => openChat(main)} showCommand />
        )}
        <OfficialSkills defaultExpandBuiltins />
      </TabsContent>
      <TabsContent value="custom">
        <AgentSkills sourceFilter="user" canCreate={!enterpriseUI() || admin} />
      </TabsContent>
      <TabsContent value="training">
        <BotTrainingIndex bots={bots} activeBotId={activeBotId} openChat={openChat} />
      </TabsContent>
    </Tabs>
  );
}
