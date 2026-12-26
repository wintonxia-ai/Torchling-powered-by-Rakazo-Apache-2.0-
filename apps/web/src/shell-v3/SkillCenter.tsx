import type { Bot } from "@rakazo/contracts";
import { refreshQueriesAfterSignal } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@rakazo/ui-web/components/ui/tabs";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useInRouterContext, useSearchParams } from "react-router-dom";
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

type SkillCenterTab = "official" | "enterprise" | "custom" | "training";

type SkillCenterProps = {
  bots: Bot[];
  activeBotId?: string;
  openChat: (bot: Bot) => void;
};

function parseSkillCenterTab(value: string | null): SkillCenterTab {
  return value === "official" ||
    value === "enterprise" ||
    value === "custom" ||
    value === "training"
    ? value
    : "official";
}

function SkillCenterView({
  bots,
  activeBotId,
  openChat,
  activeTab,
  onTabChange,
}: SkillCenterProps & {
  activeTab: SkillCenterTab;
  onTabChange: (tab: SkillCenterTab) => void;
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
      value={activeTab}
      onValueChange={(value) =>
        onTabChange(parseSkillCenterTab(typeof value === "string" ? value : null))
      }
      className="mx-auto w-full min-w-0 max-w-6xl gap-5 p-4 md:p-6"
    >
      <TabsList aria-label="技能来源">
        <TabsTrigger value="official">官方技能</TabsTrigger>
        <TabsTrigger value="enterprise">企业技能</TabsTrigger>
        <TabsTrigger value="custom">自建技能</TabsTrigger>
        <TabsTrigger value="training">Bot 自训练</TabsTrigger>
      </TabsList>
      <TabsContent value="official">
        {personal && main && (
          <OrgCreator botId={main.id} openChat={() => openChat(main)} showCommand />
        )}
        <OfficialSkills lane="official" />
      </TabsContent>
      <TabsContent value="enterprise">
        <OfficialSkills lane="enterprise" />
      </TabsContent>
      <TabsContent value="custom" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3.5 py-2 text-body-sm text-muted-foreground">
          <span>在对话中通过「教它做任务」保存的个人技能统一收纳在「Bot 自训练」中。</span>
          <Button type="button" variant="outline" size="sm" onClick={() => onTabChange("training")}>
            去「Bot 自训练」管理与删除
          </Button>
        </div>
        <AgentSkills displayLane="custom" canCreate={!enterpriseUI() || admin} />
      </TabsContent>
      <TabsContent value="training">
        <BotTrainingIndex bots={bots} activeBotId={activeBotId} openChat={openChat} />
      </TabsContent>
    </Tabs>
  );
}

function RoutedSkillCenter(props: SkillCenterProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseSkillCenterTab(searchParams.get("tab"));
  const handleTabChange = useCallback(
    (nextTab: SkillCenterTab) => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "official") next.delete("tab");
      else next.set("tab", nextTab);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  return <SkillCenterView {...props} activeTab={activeTab} onTabChange={handleTabChange} />;
}

function StandaloneSkillCenter(props: SkillCenterProps) {
  const [activeTab, setActiveTab] = useState<SkillCenterTab>(() =>
    parseSkillCenterTab(
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : null,
    ),
  );
  return <SkillCenterView {...props} activeTab={activeTab} onTabChange={setActiveTab} />;
}

export function SkillCenter(props: SkillCenterProps) {
  const inRouter = useInRouterContext();
  return inRouter ? <RoutedSkillCenter {...props} /> : <StandaloneSkillCenter {...props} />;
}
