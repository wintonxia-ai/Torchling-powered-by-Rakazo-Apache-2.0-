import { useLingui } from "@lingui/react/macro";
import { SectionHeading } from "@rakazo/ui-web";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { BellRing, ChevronRight, Newspaper } from "lucide-react";
import { Link } from "react-router-dom";
import { spaceQueries, useQueryUserId } from "../../../../lib/query/query";
import type { RpcClient } from "../../../../lib/query/rpc";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import type { Overview } from "../types";
import { NeedsMeInbox } from "./NeedsMeInbox";
import type { WorkDecisionRecord } from "./types";

type Groups = Awaited<ReturnType<RpcClient["threads"]["actionInbox"]>>;
type Action = Groups["decide"][number];

export function inboxTarget(item: Action) {
  const params = new URLSearchParams({ spaceId: item.spaceId });
  if (item.kind === "decision") return null; // Handled in the existing decision drawer.
  if (item.kind === "routine" && item.botId) {
    params.set("routine", item.id);
    params.set("routineBot", item.botId);
  } else if (item.kind !== "routine") {
    params.set("m", item.id);
    if (item.groupId) return `/app/g/${encodeURIComponent(item.groupId)}?${params}`;
  }
  return item.botId ? `/app/${encodeURIComponent(item.botId)}?${params}` : null;
}

const labels = {
  approval: "待确认",
  routine: "定时任务异常",
  proposal: "变更提案",
  unread: "Bot 未读提示",
  decision: "待决策",
};

export function ActionRows({ items }: { items: Action[] }) {
  return items.map((item) => {
    const to = inboxTarget(item);
    return to ? (
      <Link
        key={JSON.stringify([item.spaceId, item.kind, item.id])}
        to={to}
        className="flex min-w-0 items-center gap-3 rounded-lg px-3 py-3 text-body-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span className="shrink-0 text-label text-muted-foreground">{labels[item.kind]}</span>
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {item.title}
        </span>
        <ChevronRight aria-hidden size={16} className="shrink-0 text-muted-foreground" />
      </Link>
    ) : null;
  });
}

export function UnifiedActionInbox({
  spaces,
  decisions,
  onOpen,
}: {
  spaces: Overview["visibleSpaces"];
  decisions: WorkDecisionRecord[];
  onOpen: (item: WorkDecisionRecord) => void;
}) {
  const { t } = useLingui();
  const uid = useQueryUserId();
  const cache = useQueryClient();
  const queries = spaces.map(({ id }) => ({
    ...spaceQueries(uid, id).threads.actionInbox.queryOptions(),
    enabled: Boolean(uid),
    retry: false,
    gcTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  }));
  const responses = useQueries({ queries });
  useLiveRefresh(
    () =>
      Promise.all(
        queries.map(({ queryKey }) => cache.invalidateQueries({ queryKey, exact: true })),
      ).then(() => {}),
    () => {
      for (const { queryKey } of queries) {
        void cache.cancelQueries({ queryKey, exact: true });
        cache.setQueryData(queryKey, { decide: [], fix: [], suggest: [] });
      }
    },
    "execution",
  );
  const collect = (group: keyof Groups) =>
    responses.flatMap((response, index) =>
      response.isError || !uid
        ? []
        : (response.data?.[group] ?? []).filter(
            (item) => item.spaceId === spaces[index]?.id && item.kind !== "decision",
          ),
    );
  const approvals = collect("decide");
  const fixes = collect("fix");
  const suggestions = collect("suggest");
  // The native "fix" queue contains paused, failed or stuck routines, not routine digests.
  const urgent = decisions.length + approvals.length + fixes.length;
  if (!urgent && !suggestions.length) return null;
  return (
    <section aria-label="待处理收件箱" className="grid min-w-0 gap-3">
      {urgent > 0 && (
        <section
          aria-label={t`L2 紧急拍板`}
          className="grid min-w-0 gap-2 border-s-2 border-action-fill ps-2"
        >
          <SectionHeading as="h2" className="flex items-center gap-2 text-action-fill">
            <BellRing aria-hidden size={16} />
            {t`L2 紧急拍板`}
          </SectionHeading>
          <NeedsMeInbox
            items={decisions}
            onOpen={onOpen}
            extra={approvals.length ? <ActionRows items={approvals} /> : null}
          />
          {fixes.length > 0 && (
            <section aria-label={t`需要修复`} className="min-w-0 rounded-xl bg-card p-2">
              <SectionHeading className="px-3 pt-2 pb-1">{t`需要修复`}</SectionHeading>
              <div className="max-h-72 overflow-y-auto">
                <ActionRows items={fixes} />
              </div>
            </section>
          )}
        </section>
      )}
      {suggestions.length > 0 && (
        <section aria-label={t`L1 早晚报汇总`} className="min-w-0 rounded-xl bg-muted/50 p-2">
          <SectionHeading
            as="h2"
            variant="label"
            className="flex items-center gap-2 px-3 pt-2 pb-1"
          >
            <Newspaper aria-hidden size={16} />
            {t`L1 早晚报汇总`}
          </SectionHeading>
          <div className="max-h-72 overflow-y-auto">
            <ActionRows items={suggestions} />
          </div>
        </section>
      )}
    </section>
  );
}
