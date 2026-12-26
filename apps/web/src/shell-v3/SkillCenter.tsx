import type { Bot } from "@rakazo/contracts";
import { refreshQueriesAfterSignal } from "@rakazo/core";
import { Button, toast } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useInRouterContext, useNavigate, useSearchParams } from "react-router-dom";
import { enterpriseUI } from "../lib/enterprise";
import { followStream } from "../lib/query/follow-stream";
import { useQueryUserId, useSpaceQueries } from "../lib/query/query";
import { selectedSpaceId } from "../lib/query/rpc";
import { useSpaceRpc } from "../lib/query/space-rpc";
import { useEventListener } from "../lib/use-event-listener";
import { useEnterpriseAdmin } from "./enterprise-access";
import { SkillCenterInspector } from "./skills/SkillCenterInspector";
import { SkillCenterList } from "./skills/SkillCenterList";
import { SkillCenterToolbar } from "./skills/SkillCenterToolbar";
import { SkillCreateForm } from "./skills/SkillCreateForm";
import {
  fetchSkillCatalog,
  fetchSkillDetail,
  fetchTrainedSkills,
  requestSkillCenter,
} from "./skills/skill-center-api";
import type {
  SkillCenterItem,
  SkillPolicyFilter,
  SkillRowDensity,
  SkillSourceFilter,
} from "./skills/skill-center-model";
import {
  collectSkillCenterItems,
  countBySource,
  filterSkillCenterItems,
  skillPrimaryAction,
} from "./skills/skill-center-model";
import { usePersonalBotKind } from "./workspace-context";

type SkillCenterProps = {
  bots: Bot[];
  activeBotId?: string;
  openChat: (bot: Bot) => void;
  embedded?: boolean;
};

function sourceFromTab(value: string | null): SkillSourceFilter {
  if (value === "official" || value === "enterprise" || value === "custom") return value;
  if (value === "training" || value === "trained") return "trained";
  return "all";
}

function SkillCenterView({
  bots,
  activeBotId,
  openChat,
  embedded = false,
  source,
  creating,
  onSource,
  onCreating,
  navigateTo,
}: SkillCenterProps & {
  source: SkillSourceFilter;
  creating: boolean;
  onSource: (source: SkillSourceFilter) => void;
  onCreating: (creating: boolean) => void;
  navigateTo?: (path: string) => void;
}) {
  const queries = useSpaceQueries();
  const rpc = useSpaceRpc();
  const user = useQueryUserId();
  const admin = useEnterpriseAdmin(user ?? null);
  const space = selectedSpaceId() ?? "";
  const main = bots.find((bot) => bot.id === activeBotId) ?? bots[0];
  const personal = usePersonalBotKind(main?.spaceId ?? "", main?.id ?? "") === "main";
  const client = useQueryClient();
  const [policy, setPolicy] = useState<SkillPolicyFilter>("all");
  const [query, setQuery] = useState("");
  const [density, setDensity] = useState<SkillRowDensity>("comfortable");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const media = useMemo(
    () => (typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)") : null),
    [],
  );
  const [narrow, setNarrow] = useState(() => media?.matches ?? false);
  useEventListener(media, "change", () => setNarrow(Boolean(media?.matches)));

  const refresh = useCallback(() => {
    for (const queryKey of [
      queries.agentSkills.key(),
      queries.capabilities.key(),
      ["torch-skills", user, space],
      ["native-training", user, space],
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

  const catalog = useQuery({
    queryKey: ["torch-skills", user, space, "list"],
    queryFn: ({ signal }) => fetchSkillCatalog(space, signal),
    retry: false,
    gcTime: 0,
  });
  const agents = useQuery({
    queryKey: queries.agentSkills.key(),
    queryFn: async () => {
      const rows = await rpc.agentSkills.list();
      return Array.isArray(rows) ? rows : [];
    },
    retry: false,
  });
  const trained = useQuery({
    queryKey: ["native-training", user, space],
    queryFn: ({ signal }) => fetchTrainedSkills(space, signal),
    retry: false,
  });

  const allItems = useMemo(
    () =>
      collectSkillCenterItems({
        catalog: catalog.data,
        agents: agents.data ?? [],
        trained: trained.data ?? [],
      }),
    [catalog.data, agents.data, trained.data],
  );
  const counts = countBySource(allItems);
  const items = filterSkillCenterItems(allItems, source, policy, query);
  const selected = items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
    if (!selected) setSelectedId(null);
  }, [selected, selectedId]);

  const detail = useQuery({
    queryKey: ["torch-skills", user, space, "details", selected?.id, selected?.version],
    enabled: Boolean(selected?.catalog && selected.version),
    queryFn: ({ signal }) => fetchSkillDetail(space, selected!.id, selected!.version!, signal),
    retry: false,
    gcTime: 0,
  });
  const agentDoc = useQuery({
    queryKey: ["agent-skill-content", user, space, selected?.id],
    enabled: Boolean(selected?.agent && !selected.catalog),
    queryFn: () => rpc.agentSkills.get({ skillId: selected!.id }),
    retry: false,
  });
  const inspectorItem = selected
    ? {
        ...selected,
        agent: selected.agent
          ? { ...selected.agent, content: agentDoc.data?.content ?? selected.agent.content }
          : selected.agent,
      }
    : null;

  const move = useCallback(
    (delta: number) => {
      if (items.length === 0) return;
      const index = Math.max(
        0,
        items.findIndex((item) => item.id === (selected?.id ?? items[0]?.id)),
      );
      const next = items[Math.min(items.length - 1, Math.max(0, index + delta))];
      if (next) setSelectedId(next.id);
    },
    [items, selected],
  );
  useEventListener(window, "keydown", (event) => {
    if (creating) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable ||
        Boolean(
          target.closest('[role="combobox"][aria-expanded="true"],[role="menu"],[role="dialog"]'),
        ))
    )
      return;
    if (
      document.querySelector(
        '[role="combobox"][aria-expanded="true"], [role="menu"], [role="dialog"]',
      )
    )
      return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else {
      event.preventDefault();
      move(-1);
    }
  });

  function go(path: string) {
    if (navigateTo) navigateTo(path);
    else window.location.assign(path);
  }

  async function runPrimary(item: SkillCenterItem) {
    const action = skillPrimaryAction(item, detail.data);
    if (action.kind === "experience") {
      if (main) openChat(main);
      else go("/w/workbench");
      return;
    }
    if (action.kind === "org") {
      go("/w/org/ai-orgs");
      return;
    }
    if (action.kind === "role") {
      go("/w/manage/permissions");
      return;
    }
    if (action.kind === "review") {
      if (item.catalog && detail.data?.canReview) {
        try {
          await requestSkillCenter(space, "", undefined, {
            id: item.catalog.id,
            version: item.catalog.version,
            digest: item.catalog.digest,
            revision: detail.data.revision,
            action: detail.data.activeVersion === item.catalog.version ? "installed" : "activated",
            note: "技能中心审核并启用",
          });
          refresh();
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "审核并启用失败，请重试");
        }
        return;
      }
      go("/w/manage/permissions");
      return;
    }
    if (
      (action.kind === "mount" || action.kind === "remove") &&
      item.catalog &&
      detail.data?.privateSpace &&
      detail.data.activeVersion === item.catalog.version
    ) {
      try {
        await requestSkillCenter(space, "", undefined, {
          id: item.catalog.id,
          version: item.catalog.version,
          digest: item.catalog.digest,
          revision: detail.data.revision,
          action: action.kind === "remove" ? "removed" : "installed",
        });
        refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "更新装配状态失败，请重试");
      }
      return;
    }
    if (main) go(`/w/workbench/${encodeURIComponent(main.id)}`);
    else go("/w/workbench");
  }

  const canCreate = !enterpriseUI() || admin;
  const showList = !narrow || !mobileDetail;
  const showDetail = !narrow || mobileDetail;

  if (creating)
    return (
      <SkillCreateForm
        canCreate={canCreate}
        onClose={() => onCreating(false)}
        onCreated={refresh}
      />
    );

  return (
    <div
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
      data-testid="skill-center-v2"
      data-personal={personal ? "true" : "false"}
    >
      {!embedded && (
        <div className="flex h-11 shrink-0 items-center justify-end border-b px-3 md:px-4">
          <Button type="button" variant="outline" size="sm" onClick={() => onCreating(true)}>
            + 新建技能
          </Button>
        </div>
      )}
      <SkillCenterToolbar
        source={source}
        policy={policy}
        query={query}
        density={density}
        counts={counts}
        onSource={onSource}
        onPolicy={setPolicy}
        onQuery={setQuery}
        onDensity={setDensity}
      />
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row"
        data-testid="skill-center-split"
      >
        {showList && (
          <section
            className={`flex min-h-0 min-w-0 flex-col md:w-[43%] md:border-e ${narrow ? "w-full" : ""}`}
            data-testid="skill-center-master"
          >
            <SkillCenterList
              items={items}
              selectedId={selected?.id ?? null}
              density={density}
              loading={catalog.isPending}
              onSelect={(id) => {
                setSelectedId(id);
                if (narrow) setMobileDetail(true);
              }}
            />
          </section>
        )}
        {showDetail && (
          <section
            className={`flex min-h-0 min-w-0 flex-1 flex-col ${narrow ? "w-full" : "md:w-[57%]"}`}
            data-testid="skill-center-detail"
          >
            {narrow && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="m-2 self-start"
                onClick={() => setMobileDetail(false)}
              >
                返回列表
              </Button>
            )}
            <SkillCenterInspector
              item={inspectorItem}
              detail={detail.data}
              detailLoading={detail.isPending && Boolean(selected?.catalog)}
              detailError={detail.error}
              onPrimary={() => selected && void runPrimary(selected)}
              onRetry={() => void detail.refetch()}
            />
          </section>
        )}
      </div>
    </div>
  );
}

function RoutedSkillCenter(props: SkillCenterProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const source = sourceFromTab(searchParams.get("tab"));
  const creating = searchParams.get("create") === "1";
  const onSource = useCallback(
    (next: SkillSourceFilter) => {
      const params = new URLSearchParams(searchParams);
      if (next === "all") params.delete("tab");
      else params.set("tab", next === "trained" ? "training" : next);
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  const onCreating = useCallback(
    (next: boolean) => {
      const params = new URLSearchParams(searchParams);
      if (next) params.set("create", "1");
      else params.delete("create");
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  return (
    <SkillCenterView
      {...props}
      source={source}
      creating={creating}
      onSource={onSource}
      onCreating={onCreating}
      navigateTo={(path) => navigate(path)}
    />
  );
}

function StandaloneSkillCenter(props: SkillCenterProps) {
  const [source, setSource] = useState<SkillSourceFilter>(() =>
    sourceFromTab(
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : null,
    ),
  );
  const [creating, setCreating] = useState(false);
  return (
    <SkillCenterView
      {...props}
      source={source}
      creating={creating}
      onSource={setSource}
      onCreating={setCreating}
    />
  );
}

export function SkillCenter(props: SkillCenterProps) {
  const inRouter = useInRouterContext();
  return inRouter ? <RoutedSkillCenter {...props} /> : <StandaloneSkillCenter {...props} />;
}
