import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Input, SectionHeading, Skeleton, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Columns3, FolderOpen, List, MessagesSquare, Plus, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "../../../../components/ConfirmDialog";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../../../lib/query/query";
import type { Directory } from "../../../../shell-v3/directory";
import { useKeepAliveActive } from "../../../../shell-v3/KeepAliveHost";
import type { Roster } from "../../../../shell-v3/workbench/target";
import { destination, readWorkbench } from "../../../../shell-v3/workbench/target";
import { WorkApiError } from "../api";
import { useWorkDecisions } from "../decisions/decisions-api";
import { UnifiedActionInbox } from "../decisions/UnifiedActionInbox";
import { WorkDecisionDrawer } from "../decisions/WorkDecisionDrawer";
import { OverviewRow } from "../TaskList";
import type { Overview, OverviewItem, WorkState } from "../types";
import { businessLabels } from "./WorkDualStatusPill";
import { focusConversation } from "./WorkSupplementDrawer";
import { deleteQuickWork, useOverview } from "./work-overview-api";

type Mode = "list" | "board" | "spaces";
const views = [
  ["list", "列表", List],
  ["board", "看板", Columns3],
  ["spaces", "按空间分组", FolderOpen],
] as const;
const states = Object.keys(businessLabels) as WorkState[];
const chip =
  "rounded-lg px-3 py-2 text-body-sm text-muted-foreground hover:bg-muted aria-pressed:bg-accent aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-sm:min-h-9";

function ConversationPicker({ directory, close }: { directory: Directory; close: () => void }) {
  const uid = directory.uid;
  const roster = useQuery({
    queryKey: ["torchling", "planning", uid],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => readWorkbench<Roster>(uid, "", signal),
  });
  const cards = roster.isError ? undefined : roster.data;
  return (
    <TorchlingModal
      title="选择对话"
      subtitle="先和 Bot 讨论计划，确认后再建任务。"
      size="sm"
      onClose={close}
    >
      <div className="space-y-5 text-body-sm">
        <section>
          <h3 className="mb-2 font-semibold">工作台</h3>
          {cards ? (
            [
              ...cards.personal,
              ...cards.organizations.flatMap((t) => t.bots),
              ...cards.supervision,
            ].map((c) => (
              <Link
                key={JSON.stringify([c.spaceId, c.botId, c.assignmentId])}
                className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-muted"
                to={destination(c)}
                onClick={() => focusConversation(destination(c), "workbench")}
              >
                <span className="wrap-anywhere">{c.name}</span>
                <span className="text-muted-foreground">{c.workspace ?? c.label}</span>
              </Link>
            ))
          ) : (
            <p>{roster.isError ? "无法读取工作台，请重试。" : "正在读取…"}</p>
          )}
        </section>
        <section>
          <h3 className="mb-2 font-semibold">消息</h3>
          {directory.publicBots.map((bot) => {
            const target =
              "/w/messages?" +
              new URLSearchParams({
                bot: bot.id,
                ...(bot.projectId ? { spaceId: bot.projectId } : {}),
              });
            return (
              <Link
                className="block rounded-lg p-3 hover:bg-muted"
                key={bot.id}
                to={target}
                onClick={() => focusConversation(target, "service_message")}
              >
                {bot.name}
              </Link>
            );
          })}
          {!directory.publicBots.length && (
            <p className="text-muted-foreground">暂无可对话的服务 Bot</p>
          )}
        </section>
      </div>
    </TorchlingModal>
  );
}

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
  const [picker, choose] = useState<"plan" | "create">();
  const slotActive = useKeepAliveActive();
  const { pathname } = useLocation();
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!slotActive) choose(undefined);
  }, [slotActive]);
  const request = new URLSearchParams({ limit: "50" });
  for (const space of spaces) request.append("spaceId", space);
  if (state) request.set("state", state);
  if (q) request.set("q", q);
  if (source) request.set("externalSource", source);
  if (mine) request.set("mine", "true");
  const hintId = useId();
  const { data, error, reload, remaining, denied, fetching } = useOverview(
    slotActive && pathname.startsWith("/w/tasks") ? request.toString() : "",
    depth,
    anchor,
  );
  const loading = fetching && !data?.items.length;
  const inbox = useWorkDecisions({ status: "open", mine: true, spaces }, !error);
  const count = inbox.error ? undefined : (data?.counts.myOpenDecisions ?? inbox.items.length);
  const eligible = (data?.visibleSpaces ?? remaining ?? []).filter(
    (s) => !spaces.length || spaces.includes(s.id),
  );
  const createHint = eligible.length
    ? ""
    : remaining
      ? "当前筛选无匹配空间"
      : denied
        ? "请重新选择有权限的空间"
        : error
          ? "服务暂不可用"
          : !data
            ? "读取中"
            : !data.visibleSpaces.length
              ? "暂无可用空间"
              : "当前筛选无匹配空间";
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
  function create(spaceId: string) {
    navigate(
      { search: new URLSearchParams({ mode: "create", spaceId }).toString() },
      { state: { returnTo: params.toString(), uid } },
    );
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
  const clear = (
    <Button variant="ghost" onClick={() => setParams({})}>
      清除筛选
    </Button>
  );
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1520px] flex-col gap-4 px-3 py-4 md:gap-6 md:px-9 md:py-8 [overflow-wrap:anywhere] max-sm:[&_button]:min-h-9">
      <header className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
        <div className="hidden md:block">
          <SectionHeading as="h2" variant="heading">
            任务中心
          </SectionHeading>
          <p className="mt-1 text-body-sm text-muted-foreground">
            {locked
              ? (data?.visibleSpaces.find((s) => s.id === locked)?.name ?? "指定空间")
              : spaces.length
                ? `已选 ${spaces.length} 个空间`
                : "全部可见空间"}
            {data && !loading && `　·　${data.counts.total} 项任务`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={trigger}
            disabled={!eligible.length}
            aria-describedby={createHint ? hintId : undefined}
            onClick={() => {
              if (!eligible.length) return;
              if (spaces.length === 1 && eligible[0]) create(eligible[0].id);
              else choose("create");
            }}
          >
            <Plus />
            创建任务
          </Button>
          {createHint && (
            <span id={hintId} role="status" className="text-label text-muted-foreground">
              {createHint}
            </span>
          )}
          <Button variant="outline" onClick={() => choose("plan")}>
            <MessagesSquare />
            前往对话让 AI 规划
          </Button>
        </div>
      </header>
      {picker === "plan" && directory && (
        <ConversationPicker directory={directory} close={() => choose(undefined)} />
      )}
      {picker === "plan" && !directory && (
        <TorchlingModal title="选择对话" size="sm" onClose={() => choose(undefined)}>
          <p className="text-body-sm text-muted-foreground">
            当前没有可选择的对话。关闭后可直接创建任务，或先打开一个具备成员的会话再发起。
          </p>
        </TorchlingModal>
      )}
      {picker === "create" && eligible.length > 0 && (
        <TorchlingModal
          title="选择任务所属空间"
          returnFocus={trigger}
          size="sm"
          onClose={() => choose(undefined)}
        >
          <div className="grid gap-1">
            {eligible.map((s) => (
              <Button
                variant="ghost"
                key={s.id}
                className="justify-start"
                onClick={() => create(s.id)}
              >
                {s.name}
              </Button>
            ))}
          </div>
        </TorchlingModal>
      )}
      <section
        aria-label="任务状态概览"
        className="grid grid-cols-3 gap-2 rounded-xl bg-muted/50 p-2 md:grid-cols-6"
      >
        {(
          [
            ["", "全部"],
            ...states.map((s) => [s, businessLabels[s]] as const),
            ["mine", "与我相关"],
          ] as const
        ).map(([s, label]) => (
          <button
            type="button"
            key={s}
            aria-pressed={s === "mine" ? mine : s ? state === s : !state && !mine}
            className="rounded-lg px-3 py-3 text-start hover:bg-card/50 aria-pressed:bg-card aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-ring md:px-5"
            onClick={() => {
              if (s === "mine") change("mine", mine ? undefined : "1");
              else if (!s) {
                const next = new URLSearchParams(params);
                for (const k of ["state", "mine", "page", "focus"]) next.delete(k);
                setParams(next);
              } else change("state", s === state ? undefined : s);
            }}
          >
            <span className="flex flex-wrap items-center justify-between gap-1 text-label text-muted-foreground">
              {label}
              {s === "mine" && count !== undefined && count > 0 && (
                <span className="whitespace-nowrap rounded-md bg-action-fill/10 px-2 py-0.5 font-medium text-action-fill">
                  需我决策 {count}
                </span>
              )}
            </span>
            <strong
              className={
                "mt-1 block text-heading2 font-semibold tabular-nums " +
                (s === "pending_review"
                  ? "text-tone-gold"
                  : s === "returned"
                    ? "text-destructive"
                    : "")
              }
            >
              {data && !loading
                ? data.counts[s === "mine" ? "mineDeduplicated" : s || "total"]
                : "—"}
            </strong>
          </button>
        ))}
      </section>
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
      <div className="space-y-3">
        <fieldset
          className="flex items-center gap-1 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible"
          aria-label="空间筛选"
        >
          <button
            className={chip}
            type="button"
            aria-pressed={!spaces.length}
            onClick={() => change("scope")}
          >
            {locked ? "一键查看全部" : "全部可见空间"}
          </button>
          {data?.visibleSpaces.map((s) => (
            <button
              className={chip}
              key={s.id}
              type="button"
              aria-pressed={spaces.includes(s.id)}
              onClick={() =>
                change(
                  "scope",
                  spaces.includes(s.id) ? spaces.filter((x) => x !== s.id) : [...spaces, s.id],
                )
              }
            >
              {s.name}
            </button>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex w-full items-center gap-1 sm:w-80"
            onSubmit={(event) => {
              event.preventDefault();
              change("q", String(new FormData(event.currentTarget).get("q") ?? "").trim());
            }}
          >
            <Input
              key={q}
              aria-label="搜索任务"
              name="q"
              defaultValue={q}
              placeholder="搜索任务名称或编号"
              maxLength={160}
            />
            <Button type="submit" variant="ghost" aria-label="搜索">
              <Search />
            </Button>
          </form>
          {(["Notion", "GitHub"] as const).map((label) => (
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
          {filtered && clear}
          <div className="flex flex-wrap items-center gap-1 sm:ms-auto">
            {views.map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                className={`${chip} inline-flex items-center gap-2`}
                aria-pressed={mode === v}
                onClick={() => change("view", v)}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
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
    </main>
  );
}
function OverviewRows({
  data,
  mode,
  anchor,
  open,
  decide,
  onDelete,
}: {
  data: Overview;
  mode: Mode;
  anchor?: string;
  open: (item: OverviewItem) => void;
  decide: (item: OverviewItem) => void;
  onDelete: (item: OverviewItem) => void;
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
