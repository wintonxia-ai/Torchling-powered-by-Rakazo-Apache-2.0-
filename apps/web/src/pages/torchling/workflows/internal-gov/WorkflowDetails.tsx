import { Badge, Button, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { GitBranch } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useQueryUserId } from "../../../../lib/query/query";
import { authorizedList, keepScopedData } from "../../../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import { states, time, workTitle } from "../client";
import type { Details, Workflow } from "./data";
import { duration, rate, request, stars } from "./data";

export function useDetails(teamId: string, flow: Workflow) {
  const uid = useQueryUserId();
  useLiveRefresh(() => query.isEnabled && query.refetch({ cancelRefetch: false }));
  const query = useQuery({
    queryKey: ["torchling", "internal-governance", uid, teamId, flow.workflowId],
    ...authorizedList,
    placeholderData: keepScopedData(uid, teamId, flow.workflowId),
    queryFn: ({ signal }) => request<Details>(teamId, "/" + flow.workflowId, signal),
  });
  return query;
}

export function WorkflowDetails({
  teamId,
  flow,
  node,
  close,
}: {
  teamId: string;
  flow: Workflow;
  node?: string;
  close: () => void;
}) {
  const query = useDetails(teamId, flow);
  const current = query.data?.workflow ?? flow;
  return (
    <TorchlingModal
      size="lg"
      title={current.name}
      badge={<Badge variant="outline">{current.enabled ? "运行中" : "未启用"}</Badge>}
      icon={<GitBranch />}
      subtitle={current.purpose}
      onClose={close}
      hint={
        <>
          累计 {current.usageCount} 次　在途 {current.inFlight} 件　{stars(current)}（
          {current.satisfaction.people} 位同事评分）
        </>
      }
      footer={
        <Button variant="outline" onClick={close}>
          关闭详情
        </Button>
      }
    >
      {query.isError ? (
        <Notice tone="error">
          {query.error.message}
          <Button variant="ghost" onClick={() => void query.refetch()}>
            重试
          </Button>
        </Notice>
      ) : query.data ? (
        <Content details={query.data} node={node} />
      ) : (
        <p role="status">正在读取运行细节…</p>
      )}
    </TorchlingModal>
  );
}

export function Content({ details, node }: { details: Details; node?: string }) {
  const [filter, select] = useState(node ?? "");
  const [tab, setTab] = useState("运行记录");
  const { members, workflow: w, tasks, revisions, feedback } = details;
  const { efficiency: e } = w;
  const names = new Map(
    revisions.flatMap((v) => v.nodes.map((n) => [n.nodeId, n.name] as const)).reverse(),
  );
  const [sample, pick] = useState<"done" | "pass" | "active" | "node" | "all">("all");
  const memberships = (t: Details["tasks"][number], id: string) =>
    t.history.some(
      (h, i) => (i === 0 || h.action === "advance" || h.action === "return") && h.nodeId === id,
    );
  const completed = tasks.filter((t) => t.status === "completed");
  const metrics = [
    [
      "done",
      "平均完成",
      duration(e.averageSeconds),
      completed.filter((t) => !!t.history[0]?.at).length,
    ],
    ["pass", "一次通过", rate(e.firstPassRate), completed.length],
    ["active", "当前平均停留", duration(e.currentDwellSeconds), w.inFlight],
    [
      "node",
      "瓶颈 " + (e.bottleneck?.label ?? ""),
      duration(e.bottleneck?.seconds ?? null),
      e.bottleneck?.visits ?? 0,
    ],
  ] as const;
  const [version, setVersion] = useState<number>();
  const visible = tasks
    .filter((t) => version === undefined || t.version === version)
    .filter((t) =>
      sample === "done"
        ? t.status === "completed" && !!t.history[0]?.at
        : sample === "pass"
          ? t.status === "completed"
          : sample === "active"
            ? t.status !== "completed"
            : sample === "node"
              ? memberships(t, filter)
              : true,
    )
    .filter((t) => !filter || t.node === filter || t.history.some((h) => h.nodeId === filter));
  return (
    <>
      <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-muted/60 px-4 py-3 text-body-sm">
        {metrics.map(([id, label, value, count]) => (
          <Button
            key={id}
            size="sm"
            variant="ghost"
            aria-pressed={sample === id}
            onClick={() => {
              setVersion(undefined);
              pick(id);
              select(id === "node" ? (e.bottleneck?.node ?? "") : "");
              setTab("运行记录");
            }}
          >
            {label} {value}　样本 {count} {id === "node" ? "次" : "项"}
          </Button>
        ))}
        <p className="basis-full text-caption">
          全部版本自首次运行至本次读取，耗时含等待。节点按进入次数计，同一记录可多次进入。
        </p>
        <details>
          <summary>流程版本与编号</summary>第 {w.version} 版　{w.workflowId}
        </details>
      </div>
      <div className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
        {w.nodes.map((n, i) => {
          const d = e.distribution.find((s) => s.node === n.nodeId);
          return (
            <button
              type="button"
              aria-pressed={filter === n.nodeId}
              key={n.nodeId}
              onClick={() => {
                setVersion(undefined);
                pick(filter === n.nodeId ? "all" : "node");
                select(filter === n.nodeId ? "" : n.nodeId);
                setTab("运行记录");
              }}
              className="flex flex-col min-w-0 gap-1 rounded-xl bg-muted/40 p-4 text-start text-body-sm hover:bg-accent aria-pressed:bg-tone-gold/10"
            >
              <strong>
                {i + 1}　{n.name}
              </strong>
              <span>
                {members?.[n.assigneeBotId] ?? "原成员"}　{n.duty}
              </span>
              <span className="text-muted-foreground">准入　{n.entry}</span>
              <span className="text-muted-foreground">交接　{n.handoff}</span>
              <span className="mt-auto pt-2 font-medium">
                {d
                  ? "平均停留（含等待）" + duration(d.seconds) + "　" + d.visits + " 次"
                  : "暂无耗时样本"}
              </span>
              {d && (
                <span className="text-caption text-muted-foreground">
                  {duration(d.shortest)} 至 {duration(d.longest)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b pb-2">
        {["运行记录", "版本与效率", "评分与响应"].map((label) => (
          <Button
            key={label}
            size="sm"
            variant={tab === label ? "secondary" : "ghost"}
            aria-pressed={tab === label}
            onClick={() => setTab(label)}
          >
            {label}
          </Button>
        ))}
        {tab === "运行记录" && (
          <div className="ms-auto">
            <OptionSelect
              aria-label="按节点筛选"
              value={filter ? "node/" + filter : "all"}
              options={[
                { value: "all", label: "全部节点" },
                ...Array.from(names, ([id, name]) => ({ value: "node/" + id, label: name })),
              ]}
              onValueChange={(v) => {
                setVersion(undefined);
                pick("all");
                select(v === "all" ? "" : v.slice(5));
              }}
            />
          </div>
        )}
      </div>
      {tab === "运行记录" && (
        <div className="divide-y text-body-sm">
          {version !== undefined && (
            <div className="flex items-center gap-2">
              <span>
                第 {version} 版　对应记录 {visible.length} 项
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setVersion(undefined);
                  select("");
                  pick("all");
                }}
              >
                查看全部记录
              </Button>
            </div>
          )}
          {visible.map((t) => (
            <details key={t.id} className="py-2.5">
              <summary className="cursor-pointer">
                <span className="ms-1 inline-flex w-[94%] flex-wrap items-center gap-2">
                  <Badge variant="outline">{states[t.status]}</Badge>
                  <strong className="max-w-[45%] truncate">{workTitle(t.title)}</strong>
                  <span className="text-muted-foreground">
                    {revisions
                      .find((v) => v.version === t.version)
                      ?.nodes.find((n) => n.nodeId === t.node)?.name ?? "原节点"}
                  </span>
                  <span className="ms-auto text-muted-foreground">{time(t.updatedAt)}</span>
                </span>
              </summary>
              <p>
                第 {t.version} 版　运行编号 {t.id}
              </p>
              <ol className="ms-5 mt-2 space-y-1 border-s ps-3 text-muted-foreground">
                {t.history.map((h, i) => (
                  <li key={h.at + String(i)}>
                    {time(h.at)}　{h.name}　{states[h.status]}　{h.summary}
                  </li>
                ))}
              </ol>
            </details>
          ))}
          {!visible.length && <p>此节点暂无运行记录</p>}
        </div>
      )}
      {tab === "版本与效率" && (
        <div className="space-y-3 text-body-sm">
          {revisions.map((v) => {
            const rows = tasks.filter((t) => t.version === v.version),
              done = rows.filter((t) => t.status === "completed");
            const e = v.metrics.efficiency;
            function metric(
              label: string,
              value: string,
              count: number,
              kind: typeof sample,
              node = "",
            ) {
              return (
                <Button
                  size="sm"
                  variant="ghost"
                  key={label + node}
                  aria-label={`第${v.version}版 ${label} 样本${count}${node ? "次" : "项"}`}
                  onClick={() => {
                    setVersion(v.version);
                    pick(kind);
                    select(node);
                    setTab("运行记录");
                  }}
                >
                  {label}　{value}　样本 {count} {node ? "次" : "项"}
                </Button>
              );
            }
            return (
              <section className="rounded-xl bg-muted/40 p-3" key={v.version}>
                <strong>
                  第 {v.version} 版　{v.reason}
                </strong>
                <p>
                  {members?.[v.author] ?? "原主 Bot"}　{time(v.at)}{" "}
                  至本次读取，耗时含等待。节点停留按进入次数计。
                </p>
                <div className="flex flex-wrap gap-1">
                  {metric("运行次数", v.metrics.usageCount + " 次", rows.length, "all")}
                  {metric(
                    "平均完成",
                    duration(e.averageSeconds),
                    done.filter((t) => !!t.history[0]?.at).length,
                    "done",
                  )}
                  {metric("一次通过", rate(e.firstPassRate), done.length, "pass")}
                  {metric(
                    "当前平均停留",
                    duration(e.currentDwellSeconds),
                    rows.length - done.length,
                    "active",
                  )}
                  {e.distribution.map((d) =>
                    metric(d.label + " 平均停留", duration(d.seconds), d.visits, "node", d.node),
                  )}
                </div>
                {v.nodes.map((n) => (
                  <p key={n.nodeId} className="mt-2">
                    {n.name}　{n.duty}　准入 {n.entry}　交接 {n.handoff}
                  </p>
                ))}
              </section>
            );
          })}
        </div>
      )}
      {tab === "评分与响应" && (
        <div className="space-y-3 text-body-sm">
          {feedback.map((f) => (
            <article key={f.id} className="space-y-2 rounded-xl bg-muted/40 p-3">
              <div className="flex flex-wrap gap-2">
                <strong>
                  ★ {f.score}　v{f.version}
                </strong>
                <span className="text-muted-foreground">{time(f.at)}</span>
                <Badge variant="outline">
                  {
                    {
                      pending: "等待主 Bot 优化",
                      notified: "已通知主 Bot",
                      released: "已发布 v" + f.releasedVersion,
                    }[f.state]
                  }
                </Badge>
              </div>
              <p className="whitespace-pre-wrap break-words">{f.comment || "仅评分"}</p>
              {f.metrics.efficiency.bottleneck && (
                <p className="text-muted-foreground">
                  评分时瓶颈　{f.metrics.efficiency.bottleneck.label}　
                  {duration(f.metrics.efficiency.bottleneck.seconds)}
                </p>
              )}
              {f.response && (
                <p>
                  主 Bot　{f.respondedAt && time(f.respondedAt)}　{f.response}
                </p>
              )}
            </article>
          ))}
          {!feedback.length && <p>暂无评分</p>}
        </div>
      )}
    </>
  );
}
