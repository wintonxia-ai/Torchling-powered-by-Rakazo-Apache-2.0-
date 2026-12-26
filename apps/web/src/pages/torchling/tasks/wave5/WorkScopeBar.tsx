import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Skeleton, toast } from "@rakazo/ui-web";
import { Columns3, FolderOpen, List, MessagesSquare } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "../../../../components/ConfirmDialog";
import { Notice } from "../../../../components/Notice";
import { useQueryUserId, useSave } from "../../../../lib/query/query";
import type { Directory } from "../../../../shell-v3/directory";
import { useKeepAliveActive } from "../../../../shell-v3/KeepAliveHost";
import { WorkApiError } from "../api";
import { ConversationPickerModal } from "../ConversationPickerModal";
import { useWorkDecisions } from "../decisions/decisions-api";
import { UnifiedActionInbox } from "../decisions/UnifiedActionInbox";
import { WorkDecisionDrawer } from "../decisions/WorkDecisionDrawer";
import { OverviewRow } from "../TaskList";
import { TasksModuleShell, tasksModuleChip } from "../TasksModuleShell";
import type { Overview, OverviewItem, WorkState } from "../types";
import { businessLabels } from "./WorkDualStatusPill";
import { deleteQuickWork, useOverview } from "./work-overview-api";

type Mode = "list" | "board" | "spaces";
const views = [
  ["list", "列表", List],
  ["board", "看板", Columns3],
  ["spaces", "按空间分组", FolderOpen],
] as const;
const states = Object.keys(businessLabels) as WorkState[];
const chip = tasksModuleChip;

function RetryStatus({
  label,
  error,
  loading,
  retry,
}: {
  label: string;
  error?: string;
  loading: boolean;
  retry: () => void;
}) {
  const [retried, mark] = useState(false);
  useTimeout(() => mark(false), retried && !error && !loading ? 4000 : null);
  if (!error && !retried) return null;
  if (!error && !loading)
    return (
      <p role="status" className="text-body-sm text-muted-foreground">
        {label}已恢复
      </p>
    );
  return (
    <Notice tone="warning">
      <span role="status">
        {label}
        {loading ? "重试中…" : (retried ? "再次读取失败。" : "读取失败。") + error}
      </span>
      <Button
        variant="ghost"
        disabled={loading}
        onClick={() => {
          if (loading) return;
          mark(true);
          retry();
        }}
      >
        {loading ? "重试中…" : "重试"}
      </Button>
    </Notice>
  );
}

function decisionError(error: unknown) {
  if (!error) return;
  if (error instanceof WorkApiError) {
    if (error.status === 404) return error.message;
    if ([401, 403].includes(error.status)) return "无法访问，请重新选择空间或任务。";
  }
  return "请重试或联系管理员。";
}

export function WorkScopeBar({ directory }: { directory?: Directory }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const uid = useQueryUserId();
  const locked = params.get("spaceId") || params.get("space");
  const spaces = locked ? [locked] : params.getAll("scope");
  const mode: Mode = views.find(([v]) => v === params.get("view"))?.[0] ?? "list";
  const state = states.find((s) => s === params.get("state"));
  const q = params.get("q") ?? "";
  const source = params.get("externalSource");
  const mine = params.get("mine") === "1";
  const depth = Math.min(1000, Math.max(1, Number(params.get("page")) || 1));
  const anchor = params.get("focus") ?? undefined;
  const [picker, choose] = useState(false);
  const slotActive = useKeepAliveActive();
  const { pathname, state: locationState } = useLocation();
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!slotActive) choose(false);
  }, [slotActive]);
  const request = new URLSearchParams({ limit: "50" });
  for (const space of spaces) request.append("spaceId", space);
  if (state) request.set("state", state);
  if (q) request.set("q", q);
  if (source) request.set("externalSource", source);
  if (mine) request.set("mine", "true");
  const { data, error, reload, remaining, fetching } = useOverview(
    slotActive && pathname.startsWith("/w/tasks") ? request.toString() : "",
    depth,
    anchor,
  );
  const loading = fetching && !data?.items.length;
  const inbox = useWorkDecisions({ status: "open", mine: true, spaces }, !error);
  const count = inbox.error ? undefined : (data?.counts.myOpenDecisions ?? inbox.items.length);
  const [selected, select] = useState<string>();
  const [row, selectRow] = useState<OverviewItem>();
  const [deleting, setDeleting] = useState<OverviewItem>();
  const [deleteError, setDeleteError] = useState("");
  const removeQuick = useSave<OverviewItem, unknown>({
    save: (item) => deleteQuickWork(item.spaceId, item.workId),
    stale: [["torchling", "work-schedule"]],
    failed: "删除任务失败，请重试。",
    onSaved: () => {
      setDeleting(undefined);
      setDeleteError("");
      toast.success("任务已删除。");
      reload();
    },
    onFailed: (err) => {
      setDeleteError(err instanceof WorkApiError ? err.message : "删除任务失败，请重试。");
    },
  });
  const other = useWorkDecisions(
    { status: "open", mine: false, spaces: row ? [row.spaceId] : [], workItemId: row?.workId },
    !!row,
  );
  const decision = row
    ? (other.items.find((item) => item.decisionId === row.pendingDecision?.decisionId) ??
      other.items[0])
    : inbox.items.find((item) => item.decisionId === selected);
  function closeDecision() {
    select(undefined);
    selectRow(undefined);
  }
  function openDecision(item: OverviewItem) {
    const mine = inbox.items.find(
      (d) => d.spaceId === item.spaceId && d.workItemId === item.workId,
    );
    if (mine) select(mine.decisionId);
    else selectRow(item);
  }
  const filtered = !!(spaces.length || state || q || source || mine);
  function change(field: string, value?: string | string[]) {
    const next = new URLSearchParams(params);
    if (field !== "view") next.delete("page");
    next.delete("focus");
    next.delete(field);
    if (field === "scope") {
      next.delete("spaceId");
      next.delete("space");
    }
    if (value) for (const item of [value].flat()) next.append(field, item);
    setParams(next);
  }
  function open(item: OverviewItem) {
    if (item.quick) {
      navigate(
        { search: new URLSearchParams({ spaceId: item.spaceId, quick: item.workId }).toString() },
        { state: { returnTo: params.toString(), uid } },
      );
      return;
    }
    const back = new URLSearchParams(params);
    back.set("focus", item.workId);
    navigate(
      { search: new URLSearchParams({ spaceId: item.spaceId, workId: item.workId }).toString() },
      { state: { returnTo: back.toString(), uid } },
    );
  }
  const scopeLabel = locked
    ? (data?.visibleSpaces.find((s) => s.id === locked)?.name ?? "指定空间")
    : spaces.length
      ? `已选 ${spaces.length} 个空间`
      : "全部可见空间";
  const redirectHint = typeof locationState?.hint === "string" ? locationState.hint : "";
  return (
    <TasksModuleShell
      title="任务中心"
      scopeLabel={scopeLabel}
      count={data && !loading ? data.counts.total : undefined}
      unit="项任务"
      primary={
        <Button ref={trigger} onClick={() => choose(true)}>
          <MessagesSquare />
          前往对话交办 / 规划
        </Button>
      }
      statsLabel="任务状态概览"
      statsClassName="grid-cols-3 md:grid-cols-6"
      stats={(
        [
          ["", "全部"],
          ["open", "待处理"],
          ["pending_review", "待验收"],
          ["returned", "已退回"],
          ["approved", "已验收"],
          ["mine", "与我相关"],
        ] as const
      ).map(([key, label]) => ({
        id: key || "all",
        label,
        pressed: key === "mine" ? mine : key ? state === key : !state && !mine,
        value:
          data && !loading
            ? data.counts[key === "mine" ? "mineDeduplicated" : key || "total"]
            : "—",
        tone:
          key === "pending_review"
            ? "text-tone-gold"
            : key === "returned"
              ? "text-destructive"
              : "",
        extra:
          key === "mine" && count !== undefined && count > 0 ? (
            <span className="whitespace-nowrap rounded-md bg-action-fill/10 px-2 py-0.5 font-medium text-action-fill">
              需我决策 {count}
            </span>
          ) : undefined,
        onClick: () => {
          if (key === "mine") change("mine", mine ? undefined : "1");
          else if (!key) {
            const next = new URLSearchParams(params);
            for (const k of ["state", "mine", "page", "focus"]) next.delete(k);
            setParams(next);
          } else change("state", key === state ? undefined : key);
        },
      }))}
      spaces={data?.visibleSpaces ?? remaining ?? []}
      selectedSpaceIds={spaces}
      lockedSpaceLabel={locked ? "一键查看全部" : undefined}
      onSelectAllSpaces={() => change("scope")}
      onToggleSpace={(id) =>
        change(
          "scope",
          spaces.includes(id) ? spaces.filter((space) => space !== id) : [...spaces, id],
        )
      }
      searchLabel="搜索任务"
      searchPlaceholder="搜索任务名称或编号"
      searchValue={q}
      onSearch={(value) => change("q", value)}
      filters={(["Notion", "GitHub"] as const).map((label) => (
        <button
          className={chip}
          key={label}
          aria-pressed={source === label.toLowerCase()}
          type="button"
          onClick={() =>
            change(
              "externalSource",
              source === label.toLowerCase() ? undefined : label.toLowerCase(),
            )
          }
        >
          {label}
        </button>
      ))}
      filtered={filtered}
      onClear={() => setParams({})}
      views={views.map(([view, label, Icon]) => ({
        id: view,
        label,
        icon: <Icon size={16} />,
        pressed: mode === view,
        onClick: () => change("view", view),
      }))}
    >
      {picker && (
        <ConversationPickerModal
          directory={directory}
          close={() => choose(false)}
          subtitle="先和 Bot 讨论计划，确认后再交办任务。"
        />
      )}
      {redirectHint ? <Notice tone="warning">{redirectHint}</Notice> : null}
      {data && !error && !data.spaceRevoked && (
        <>
          {!!data.needsMe?.length && (
            <section className="grid gap-2 rounded-xl bg-card p-4" aria-label="需要我">
              <h3 className="font-semibold">需要我 · {data.needsMe.length}</h3>
              {data.needsMe.map((item) => (
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-3 rounded-lg py-2 text-start hover:bg-muted"
                  key={item.workId}
                  onClick={() => open(item)}
                >
                  <span className="shrink-0 text-action-fill">{item.nextAction}</span>
                  <span className="truncate">{item.title}</span>
                </button>
              ))}
            </section>
          )}
          <UnifiedActionInbox
            spaces={data.visibleSpaces.filter(
              (space) =>
                (!spaces.length || spaces.includes(space.id)) &&
                (space.kind === "private" ||
                  space.kind === "ai-organization" ||
                  directory?.spaces.some((s) => s.id === space.id && s.manager)),
            )}
            decisions={inbox.items}
            onOpen={(item) => select(item.decisionId)}
          />
        </>
      )}
      {data && (
        <RetryStatus
          key={JSON.stringify([uid, spaces])}
          label="决策"
          error={decisionError(inbox.error)}
          loading={inbox.fetching}
          retry={() => void inbox.reload({ cancelRefetch: false })}
        />
      )}
      {row && !error && (
        <RetryStatus
          key={row.workId}
          label="任务决策"
          error={decisionError(other.error)}
          loading={other.fetching}
          retry={() => void other.reload({ cancelRefetch: false })}
        />
      )}
      {!error && decision && (
        <WorkDecisionDrawer decision={decision} close={closeDecision} reload={reload} />
      )}
      {row && !decision && !other.loading && !other.error && !error && (
        <Notice tone="warning">
          当前决策已变化或不可用。
          <Button
            variant="ghost"
            onClick={() => {
              closeDecision();
              reload();
            }}
          >
            刷新
          </Button>
        </Notice>
      )}
      <RetryStatus
        key={JSON.stringify([uid, request.toString(), depth, anchor])}
        label="任务列表"
        error={error}
        loading={loading}
        retry={reload}
      />
      {error ? null : loading || !data ? (
        <div role="status" className="text-body-sm text-muted-foreground">
          正在加载任务…
          <Skeleton className="mt-2 h-32 rounded-xl" />
        </div>
      ) : (
        <div className={fetching ? "opacity-60 transition-opacity" : "transition-opacity"}>
          {!data.items.length ? (
            <div role="status" className="py-12 text-center text-body-sm text-muted-foreground">
              {filtered
                ? "没有匹配的任务，请清除筛选后重试。"
                : "暂无任务。可以先和 Bot 讨论计划。"}
            </div>
          ) : (
            <>
              {anchor && !data.items.some((row) => row.workId === anchor) && (
                <p role="status">原任务已不在当前结果中。</p>
              )}
              <OverviewRows
                data={data}
                mode={mode}
                anchor={anchor}
                open={open}
                decide={openDecision}
                onDelete={(item) => {
                  setDeleteError("");
                  setDeleting(item);
                }}
                onChanged={reload}
              />
              {deleting && (
                <ConfirmDialog
                  open={!!deleting}
                  title="删除任务？"
                  description={`删除后「${deleting.title}」将从任务列表中移除，且无法恢复。`}
                  confirmLabel={removeQuick.pending ? "删除中…" : "确认删除"}
                  busy={removeQuick.pending}
                  error={deleteError}
                  onCancel={() => {
                    setDeleting(undefined);
                    setDeleteError("");
                  }}
                  onConfirm={() => removeQuick.run(deleting)}
                />
              )}
              {data.nextCursor && (
                <Button
                  className="self-center"
                  variant="ghost"
                  onClick={() => change("page", String(depth + 1))}
                >
                  加载更多
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </TasksModuleShell>
  );
}
function OverviewRows({
  data,
  mode,
  anchor,
  open,
  decide,
  onDelete,
  onChanged,
}: {
  data: Overview;
  mode: Mode;
  anchor?: string;
  open: (item: OverviewItem) => void;
  decide: (item: OverviewItem) => void;
  onDelete: (item: OverviewItem) => void;
  onChanged: () => void;
}) {
  const row = (item: OverviewItem) => (
    <OverviewRow
      key={item.workId}
      item={item}
      board={mode === "board"}
      focus={anchor === item.workId}
      onOpen={() => open(item)}
      onDecide={() => decide(item)}
      onDelete={
        item.quick && item.allowedActions.includes("delete") ? () => onDelete(item) : undefined
      }
      onChanged={onChanged}
    />
  );
  if (mode === "board")
    return (
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        {states.map((state) => (
          <section key={state} className="min-w-0 space-y-3">
            <h3 className="text-body font-semibold">
              {businessLabels[state]}　{data.counts[state]}
            </h3>
            {data.items.filter((i) => i.businessState === state).map(row)}
          </section>
        ))}
      </div>
    );
  const list = (items: OverviewItem[]) => (
    <div className="divide-y divide-border/60">
      <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_7rem] gap-5 px-3 pb-3 text-label font-medium text-muted-foreground lg:grid">
        <span>任务目标</span>
        <span>空间与主 Bot</span>
        <span>执行与交付</span>
        <span>截止日期</span>
      </div>
      {items.map(row)}
    </div>
  );
  if (mode === "list") return list(data.items);
  return data.groups.map((group) => {
    const items = data.items.filter((i) => i.spaceId === group.spaceId);
    return items.length ? (
      <section className="space-y-4" key={group.spaceId}>
        <h3 className="font-semibold">
          {group.spaceName}　{group.count}
        </h3>
        {list(items)}
      </section>
    ) : null;
  });
}
