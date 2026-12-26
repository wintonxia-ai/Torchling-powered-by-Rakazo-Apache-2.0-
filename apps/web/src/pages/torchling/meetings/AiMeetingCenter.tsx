import { Button, SectionHeading, toast } from "@rakazo/ui-web";
import { ChevronRight, FolderOpen, List, MessagesSquare } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ConfirmIdentityDialog } from "../../../components/account/ConfirmIdentityDialog";
import { overviewSpaces } from "../../../shell-v3/directory";
import { useWorkspaceOptional } from "../../../shell-v3/workspace-context";
import {
  HistoryLiveMeetingsTab,
  MeetingSourceBadge,
} from "../live-meetings/HistoryLiveMeetingsTab";
import { listWorkDecisions } from "../tasks/decisions/decisions-api";
import type { WorkDecisionRecord } from "../tasks/decisions/types";
import { WorkDecisionDrawer } from "../tasks/decisions/WorkDecisionDrawer";
import { TasksModuleShell, tasksModuleChip } from "../tasks/TasksModuleShell";
import { convertDecisionToQuickWork } from "../tasks/wave5/work-overview-api";
import { AiMeetingRoom } from "./AiMeetingRoom";
import type { Decision, Detail, Listing, Meeting, Scope } from "./client";
import { center, status, titles, useMeetingListing, useMeetings } from "./client";
import { MeetingPreFlightCard } from "./MeetingPreFlightCard";

function Ledger({
  compact = false,
  meeting,
  decisions,
  scope,
  refresh,
}: {
  compact?: boolean;
  meeting: Meeting;
  decisions: Decision[];
  scope: Scope;
  refresh: () => void;
}) {
  const [converting, setConverting] = useState<string>();
  const convertingRef = useRef<string | null>(null);
  const [selected, select] = useState<WorkDecisionRecord>();
  const [verify, confirm] = useState<string>();
  async function show(id: string) {
    const targetSpace = meeting.space_id || scope.space;
    try {
      const records = await listWorkDecisions(
        {
          status: "open",
          mine: true,
          spaces: [targetSpace],
          workItemId: meeting.linked_work_id ?? undefined,
        },
        new AbortController().signal,
        targetSpace,
      );
      const record = records.find((d) => d.decisionId === id && d.canAnswer);
      if (record) select(record);
      else refresh();
    } catch {
      toast.error("无法打开此决策，请刷新后重试");
    }
  }
  async function convert(decision: Decision) {
    if (convertingRef.current) return;
    convertingRef.current = decision.meeting_decision_id;
    setConverting(decision.meeting_decision_id);
    try {
      await convertDecisionToQuickWork(meeting.space_id || scope.space, {
        requestId: crypto.randomUUID(),
        title: decision.summary,
        assigneeId: scope.uid,
        decisionId: decision.meeting_decision_id,
      });
      toast.success("已生成任务，可前往任务中心或对话中细化");
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "决议转任务失败，请重试。");
    } finally {
      convertingRef.current = null;
      setConverting(undefined);
    }
  }
  if (!decisions.length) return null;
  return (
    <div className="space-y-3 border-t border-border/60 pt-4">
      {decisions.map((d) => (
        <article key={d.meeting_decision_id} className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-muted px-2 py-1 text-caption">{status[d.status]}</span>
            {d.doc_version_locked && <span className="text-caption">V{d.doc_version_locked}</span>}
            {d.supersedes_decision_id && <span>复议</span>}
          </div>
          {(!compact || d.summary !== meeting.minutes_jsonb?.summary) && (
            <p className="line-clamp-3">{d.summary}</p>
          )}
          {!meeting.version_stale &&
            meeting.status === "closed" &&
            ["approved", "advisory_delivered"].includes(d.status) &&
            [meeting.host_user_id, meeting.decision_owner_user_id].includes(scope.uid) && (
              <Button
                variant="outline"
                disabled={converting === d.meeting_decision_id}
                onClick={() => void convert(d)}
              >
                {converting === d.meeting_decision_id ? "生成中…" : "决议转任务"}
              </Button>
            )}
          {!meeting.version_stale &&
            d.status === "pending_approval" &&
            d.work_decision_id &&
            scope.uid === meeting.decision_owner_user_id && (
              <Button onClick={() => confirm(d.work_decision_id ?? undefined)}>需要我决策</Button>
            )}
        </article>
      ))}
      {verify && (
        <ConfirmIdentityDialog
          open
          onDone={(ok) => {
            confirm(undefined);
            if (ok) void show(verify);
          }}
        />
      )}
      {selected && (
        <WorkDecisionDrawer decision={selected} close={() => select(undefined)} reload={refresh} />
      )}
    </div>
  );
}
function Room({ id, scope, back }: { id: string; scope: Scope; back: string }) {
  const q = useMeetings<Detail>(scope, `/${encodeURIComponent(id)}`);
  if (q.isError)
    return (
      <p className="p-6">
        会议不可用或权限已变更。
        <Link to={back} className="underline">
          返回会议列表
        </Link>
      </p>
    );
  if (!q.data) return <p className="p-6">正在打开会议…</p>;
  const { meeting, decisions } = q.data;
  return (
    <AiMeetingRoom
      data={q.data}
      back={back}
      scope={scope}
      refresh={() => void q.refetch()}
      ledger={
        <Ledger
          compact
          scope={scope}
          meeting={meeting}
          decisions={decisions}
          refresh={() => void q.refetch()}
        />
      }
    />
  );
}

function LaunchRoundtable({ scope }: { scope: Scope }) {
  const host = useRef<HTMLDivElement>(null);
  return (
    <>
      <Button onClick={() => host.current?.querySelector("button")?.click()}>
        发起圆桌 / 评审
      </Button>
      <div ref={host} className="hidden">
        <MeetingPreFlightCard
          scope={scope}
          anchor={{ kind: "workbench", thread: "meeting-center", message: "agenda" }}
        />
      </div>
    </>
  );
}

export function AiMeetingCenter(scope: Scope) {
  const loc = useLocation(),
    [params, set] = useSearchParams();
  const workspace = useWorkspaceOptional();
  const id = loc.pathname.split("/")[4],
    query = `?${params.toString()}`;
  const scroll = useRef<HTMLDivElement>(null),
    offset = useRef(0);
  const tab = params.get("tab") ?? "review";
  const ledger = tab === "decisions";
  const liveHistory = tab === "live";
  const directory = workspace
    ? overviewSpaces(workspace.data)
    : [{ id: scope.space, name: "当前空间" }];
  const selection = params
    .getAll("scope")
    .filter((id) => directory.some((space) => space.id === id));
  const view = params.get("layout") === "spaces" ? "spaces" : "list";
  const stat = params.get("stat") ?? "all";
  const filters = new URLSearchParams(params);
  for (const key of [...filters.keys()])
    if (!["q", "templateKind", "cursor", "view"].includes(key)) filters.delete(key);
  if (workspace) {
    for (const id of selection) filters.append("spaceId", id);
  } else filters.set("spaceId", scope.space);
  const q = useMeetingListing<Listing & { visibleSpaces?: { id: string }[] }>(
    scope,
    filters,
    workspace ? directory.map((space) => space.id) : undefined,
    !id && !liveHistory && !!directory.length,
  );
  const listing = q.isError ? undefined : q.data;
  const spaces = directory.filter(
    (space) => !listing?.visibleSpaces || listing.visibleSpaces.some((s) => s.id === space.id),
  );
  const selectedSpaces = selection.filter((id) => spaces.some((space) => space.id === id));
  useLayoutEffect(() => {
    if (!id && scroll.current) scroll.current.scrollTop = offset.current;
  }, [id]);
  if (id) {
    const roomSpace = params.get("spaceId") || scope.space;
    if (!directory.some((space) => space.id === roomSpace))
      return <Link to={center}>返回会议列表</Link>;
    return (
      <Room key={id} id={id} scope={{ uid: scope.uid, space: roomSpace }} back={center + query} />
    );
  }
  function change(name: string, value: string | string[]) {
    const next = new URLSearchParams(params);
    next.delete("cursor");
    next.delete(name);
    for (const item of [value].flat()) if (item) next.append(name, item);
    offset.current = 0;
    set(next, { replace: true });
  }
  const counts = listing?.counts;
  const sourceItems = (listing?.items ?? []).map((item) => ({
    ...item,
    spaceName: spaces.find((space) => space.id === item.space_id)?.name,
  }));
  const items = sourceItems.filter((meeting) => {
    if (ledger && !meeting.decisions.length) return false;
    if (stat === "running") return meeting.status === "running";
    if (stat === "pending_me")
      return meeting.status === "running" || meeting.status === "scheduled";
    if (stat === "pending_decision")
      return meeting.decisions.some((decision) => decision.status === "pending_approval");
    return true;
  });
  const loading = !liveHistory && q.isPending && !!directory.length;
  const failed = q.isError || !directory.length;
  const launchSpace =
    selectedSpaces.length === 1
      ? selectedSpaces[0]
      : (spaces.find((s) => s.id === scope.space)?.id ?? spaces[0]?.id);
  const historySpaceIds = selectedSpaces.length ? selectedSpaces : spaces.map((space) => space.id);
  return (
    <main
      className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background text-body-sm text-foreground wrap-anywhere"
      ref={scroll}
    >
      <TasksModuleShell
        title="决议与评审"
        scopeLabel={selectedSpaces.length ? `已选 ${selectedSpaces.length} 个空间` : "全部可见空间"}
        count={loading ? undefined : items.length}
        unit="项"
        primary={
          launchSpace ? <LaunchRoundtable scope={{ uid: scope.uid, space: launchSpace }} /> : null
        }
        statsLabel="决议状态概览"
        stats={[
          {
            id: "all",
            label: "全部",
            value: loading ? "—" : (sourceItems.length ?? 0),
            pressed: stat === "all",
            onClick: () => change("stat", ""),
          },
          {
            id: "running",
            label: "进行中",
            value: loading ? "—" : (counts?.runningMeetings ?? 0),
            pressed: stat === "running",
            onClick: () => change("stat", "running"),
          },
          {
            id: "pending_me",
            label: "待我参与",
            value: loading ? "—" : (counts?.pendingMeMeetings ?? 0),
            pressed: stat === "pending_me",
            onClick: () => change("stat", "pending_me"),
          },
          {
            id: "pending_decision",
            label: "待我决策",
            value: loading ? "—" : (counts?.pendingMyDecisions ?? 0),
            pressed: stat === "pending_decision",
            onClick: () => change("stat", "pending_decision"),
          },
        ]}
        spaces={spaces}
        selectedSpaceIds={selectedSpaces}
        onSelectAllSpaces={() => change("scope", "")}
        onToggleSpace={(spaceId) =>
          change(
            "scope",
            selectedSpaces.includes(spaceId)
              ? selectedSpaces.filter((item) => item !== spaceId)
              : [...selectedSpaces, spaceId],
          )
        }
        searchLabel="搜索会议和决议"
        searchPlaceholder="搜索会议和决议"
        searchValue={params.get("q") ?? ""}
        onSearch={(value) => change("q", value)}
        filters={(
          [
            ["decisions", "决议台账"],
            ["review", "AI 评审会"],
            ["live", "历史在线会议"],
          ] as const
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            className={tasksModuleChip}
            aria-pressed={tab === tabId}
            onClick={() => change("tab", tabId === "review" ? "" : tabId)}
          >
            {label}
          </button>
        ))}
        filtered={!!(params.get("q") || selectedSpaces.length || (stat && stat !== "all"))}
        onClear={() => set({})}
        views={[
          {
            id: "list",
            label: "列表",
            icon: <List size={16} />,
            pressed: view === "list",
            onClick: () => change("layout", "list"),
          },
          {
            id: "spaces",
            label: "按空间分组",
            icon: <FolderOpen size={16} />,
            pressed: view === "spaces",
            onClick: () => change("layout", "spaces"),
          },
        ]}
      >
        {liveHistory ? (
          <HistoryLiveMeetingsTab
            spaceId={selectedSpaces[0] ?? scope.space}
            spaceIds={historySpaceIds}
          />
        ) : failed ? (
          <p role="alert">会议暂不可用，请核对当前空间或刷新。</p>
        ) : loading ? (
          <p>正在读取会议…</p>
        ) : !items.length ? (
          <div className="space-y-3 px-6 py-12 text-center">
            <MessagesSquare className="mx-auto size-6 text-muted-foreground" />
            <h2>{ledger ? "本页暂无决议" : "暂无匹配的会议"}</h2>
            <p className="text-muted-foreground">
              暂无匹配的会议，可在工作台对话中发起或等待会议同步
            </p>
          </div>
        ) : view === "spaces" ? (
          spaces.map((space) => {
            const rows = items.filter((meeting) => meeting.space_id === space.id);
            return rows.length ? (
              <section key={space.id} className="space-y-2">
                <SectionHeading variant="title">{space.name}</SectionHeading>
                <MeetingRows
                  items={rows}
                  query={query}
                  ledger={ledger}
                  scope={scope}
                  refresh={() => {
                    void q.refetch();
                  }}
                  onOpen={() => {
                    offset.current = scroll.current?.scrollTop ?? 0;
                  }}
                />
              </section>
            ) : null;
          })
        ) : (
          <MeetingRows
            items={items}
            query={query}
            ledger={ledger}
            scope={scope}
            refresh={() => {
              void q.refetch();
            }}
            onOpen={() => {
              offset.current = scroll.current?.scrollTop ?? 0;
            }}
          />
        )}
        {params.has("cursor") && (
          <Button variant="ghost" onClick={() => change("cursor", "")}>
            回到首页
          </Button>
        )}
        {q.data?.nextCursor && (
          <Button variant="outline" onClick={() => change("cursor", q.data?.nextCursor ?? "")}>
            下一页
          </Button>
        )}
      </TasksModuleShell>
    </main>
  );
}

function MeetingRows({
  items,
  query,
  ledger,
  scope,
  refresh,
  onOpen,
}: {
  items: (Meeting & { decisions: Decision[]; spaceName?: string })[];
  query: string;
  ledger: boolean;
  scope: Scope;
  refresh: () => void;
  onOpen: () => void;
}) {
  return (
    <div className="divide-y divide-border/60">
      {items.map((meeting) => {
        const hrefParams = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
        if (meeting.space_id) hrefParams.set("spaceId", meeting.space_id);
        const href = `${center}/${meeting.meeting_id}?${hrefParams}`;
        const rowScope = {
          uid: scope.uid,
          space: meeting.space_id || scope.space,
        };
        return (
          <article key={meeting.meeting_id} className="space-y-3 py-4">
            <Link to={href} onClick={onOpen} className="flex items-center gap-3 hover:underline">
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold">{meeting.title}</h2>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                  <MeetingSourceBadge source="review" />
                  <span>AI 评审会</span>
                  <span>书面圆桌</span>
                  <span>{titles[meeting.template_kind]}</span>
                  <span>
                    第 {meeting.current_round}/{meeting.max_rounds} 轮
                  </span>
                  {meeting.version_stale ? <span>文档已更新</span> : null}
                  {meeting.spaceName ? <span>{meeting.spaceName}</span> : null}
                </p>
              </div>
              <span>{status[meeting.status]}</span>
              <ChevronRight className="size-4 shrink-0" />
            </Link>
            {ledger && (
              <Ledger
                scope={rowScope}
                meeting={meeting}
                decisions={meeting.decisions}
                refresh={refresh}
              />
            )}
          </article>
        );
      })}
    </div>
  );
}
