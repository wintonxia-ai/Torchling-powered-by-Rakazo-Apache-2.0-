import { Button, Input, OptionSelect, toast } from "@rakazo/ui-web";
import { ChevronRight, MessagesSquare } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ConfirmIdentityDialog } from "../../../components/account/ConfirmIdentityDialog";
import {
  HistoryLiveMeetingsTab,
  MeetingSourceBadge,
} from "../live-meetings/HistoryLiveMeetingsTab";
import { listWorkDecisions } from "../tasks/decisions/decisions-api";
import type { WorkDecisionRecord } from "../tasks/decisions/types";
import { WorkDecisionDrawer } from "../tasks/decisions/WorkDecisionDrawer";
import { QuickForm } from "../tasks/QuickForm";
import { AiMeetingRoom } from "./AiMeetingRoom";
import type { Decision, Detail, Listing, Meeting, Scope } from "./client";
import { center, status, titles, useMeetings } from "./client";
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
  const [convert, setConvert] = useState<Decision>();
  const [selected, select] = useState<WorkDecisionRecord>();
  const [verify, confirm] = useState<string>();
  async function show(id: string) {
    try {
      const records = await listWorkDecisions(
        {
          status: "open",
          mine: true,
          spaces: [scope.space],
          workItemId: meeting.linked_work_id ?? undefined,
        },
        new AbortController().signal,
        scope.space,
      );
      const record = records.find((d) => d.decisionId === id && d.canAnswer);
      if (record) select(record);
      else refresh();
    } catch {
      toast.error("无法打开此决策，请刷新后重试");
    }
  }
  if (!decisions.length) return null;
  return (
    <div className="space-y-3 border-t pt-4">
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
              <Button variant="outline" onClick={() => setConvert(d)}>
                决议转任务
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
      {convert && (
        <QuickForm
          spaceId={scope.space}
          decision={convert}
          close={() => setConvert(undefined)}
          onCreated={() => {
            setConvert(undefined);
            toast.success("任务已创建");
          }}
        />
      )}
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
const views = [
  ["all", "全部会议"],
  ["mine", "我参与的"],
  ["running", "进行中"],
  ["pending_me", "待我参与"],
  ["closed", "已结束"],
].map(([value, label]) => ({ value: value ?? "", label: label ?? "" }));
export function AiMeetingCenter(scope: Scope) {
  const loc = useLocation(),
    [params, set] = useSearchParams();
  const id = loc.pathname.split("/")[4],
    query = `?${params.toString()}`;
  const scroll = useRef<HTMLDivElement>(null),
    offset = useRef(0);
  const tab = params.get("tab") ?? "review";
  const ledger = tab === "decisions";
  const liveHistory = tab === "live";
  const filters = new URLSearchParams(params);
  for (const key of [...filters.keys()])
    if (!["q", "spaceId", "templateKind", "cursor", "view"].includes(key)) filters.delete(key);
  filters.set("spaceId", scope.space);
  const q = useMeetings<Listing>(scope, `?${filters}`);
  useLayoutEffect(() => {
    if (!id && scroll.current) scroll.current.scrollTop = offset.current;
  }, [id]);
  if (id) return <Room key={id} id={id} scope={scope} back={center + query} />;
  function change(name: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("cursor");
    if (value) next.set(name, value);
    else next.delete(name);
    offset.current = 0;
    set(next, { replace: true });
  }
  const counts = q.data?.counts,
    items = q.data?.items.filter((m) => !ledger || m.decisions.length);
  return (
    <main
      className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background text-body-sm text-foreground wrap-anywhere"
      ref={scroll}
    >
      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-heading2 font-semibold">决议与评审</h1>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => void q.refetch()}>
              刷新
            </Button>
            <MeetingPreFlightCard
              scope={scope}
              anchor={{ kind: "workbench", thread: "meeting-center", message: "agenda" }}
            />
          </div>
        </header>
        {counts && !q.isError && (
          <div className="grid grid-cols-3 divide-x rounded-xl border bg-card py-4">
            {[
              ["进行中", counts.runningMeetings, "场"],
              ["待我参与", counts.pendingMeMeetings, "场"],
              ["待我决策", counts.pendingMyDecisions, "条"],
            ].map(([label, n, unit]) => (
              <div key={label} className="min-w-0 space-y-1 px-3 sm:px-5">
                <p className="text-muted-foreground">{label}</p>
                <div>
                  <strong className="text-heading1 tabular-nums">{n}</strong> {unit}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["decisions", "决议台账"],
              ["review", "AI 评审会"],
              ["live", "历史在线会议"],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              aria-pressed={tab === id}
              variant={tab === id ? "secondary" : "ghost"}
              onClick={() => change("tab", id === "review" ? "" : id)}
            >
              {label}
            </Button>
          ))}
          <div className="min-w-0 sm:ms-auto">
            <OptionSelect
              aria-label="会议状态"
              value={params.get("view") ?? "all"}
              onValueChange={(v) => change("view", v)}
              options={views}
            />
          </div>
          <Input
            className="min-w-0 sm:max-w-60"
            aria-label="搜索会议和决议"
            placeholder="搜索会议和决议"
            value={params.get("q") ?? ""}
            onChange={(e) => change("q", e.target.value)}
          />
        </div>
        {liveHistory ? (
          <HistoryLiveMeetingsTab spaceId={scope.space} />
        ) : q.isError ? (
          <p role="alert">会议暂不可用，请核对当前空间或刷新。</p>
        ) : q.isPending ? (
          <p>正在读取会议…</p>
        ) : !items?.length ? (
          <div className="space-y-3 rounded-xl border px-6 py-12 text-center">
            <MessagesSquare className="mx-auto size-6 text-muted-foreground" />
            <h2>{ledger ? "本页暂无决议" : "暂无匹配的会议"}</h2>
            <p className="text-muted-foreground">
              暂无匹配的会议，可在工作台对话中发起或等待会议同步
            </p>
          </div>
        ) : (
          <div className="divide-y rounded-xl border bg-card">
            {items.map((m) => (
              <article key={m.meeting_id} className="space-y-3 px-4 py-4 sm:px-5">
                <Link
                  to={`${center}/${m.meeting_id}${query}`}
                  onClick={() => {
                    offset.current = scroll.current?.scrollTop ?? 0;
                  }}
                  className="flex items-center gap-3 hover:underline"
                >
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold">{m.title}</h2>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                      <MeetingSourceBadge source="review" />
                      AI 评审会 · 书面圆桌 · {titles[m.template_kind]} · 第 {m.current_round}/
                      {m.max_rounds} 轮{m.version_stale ? " · 文档已更新" : ""}
                    </p>
                  </div>
                  <span>{status[m.status]}</span>
                  <ChevronRight className="size-4 shrink-0" />
                </Link>
                {ledger && (
                  <Ledger
                    scope={scope}
                    meeting={m}
                    decisions={m.decisions}
                    refresh={() => void q.refetch()}
                  />
                )}
              </article>
            ))}
          </div>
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
      </div>
    </main>
  );
}
