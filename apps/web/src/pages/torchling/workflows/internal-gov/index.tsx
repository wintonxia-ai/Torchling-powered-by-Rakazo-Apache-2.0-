import { Badge, Button, FieldGroup, FieldLabel, SectionHeading, Textarea } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { GitBranch, Star } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../../../lib/query/query";
import { authorizedList, keepScopedData } from "../../../../shell-v3/navigation-cache";
import { useWorkspaceOptional } from "../../../../shell-v3/workspace-context";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import type { Summary, Workflow } from "./data";
import { duration, rate, request, stars } from "./data";
import { WorkflowDetails } from "./WorkflowDetails";

type Show = { flow: Workflow; mode: "score" | "detail"; node?: string };
const key = (uid: string | null, teamId: string) => [
  "torchling",
  "internal-governance",
  uid,
  teamId,
];

export function displayInternalWorkflowName(name: string, spaceName?: string | null) {
  if (spaceName === "我的 AI 进化组织" && name === "需求研发交付流") return "自我进化评审流";
  return name;
}

type StripProps = { workflows: Workflow[]; teamId: string; spaceId: string; children: ReactNode };
export function WorkflowStrip({ workflows, teamId, spaceId, children }: StripProps) {
  const [expanded, setExpanded] = useState(false);
  const flow = primaryFlow(workflows);
  const spaceName = useWorkspaceOptional()?.data.spaces.find((space) => space.id === spaceId)?.name;
  const flowName = flow ? displayInternalWorkflowName(flow.name, spaceName) : "";
  const { pathname, search, hash } = useLocation();
  const to = "/w/org/ai-workflow?" + new URLSearchParams({ spaceId, orgId: teamId });
  return (
    <section
      aria-label="内部工作流"
      className="@container min-w-0 shrink-0 bg-muted/20 text-body-sm text-foreground"
      data-testid="workflow-strip"
    >
      <div className="flex h-10 min-w-0 items-center gap-2 whitespace-nowrap px-4 @max-[520px]:gap-1 @max-[520px]:px-2">
        <GitBranch className="size-4 shrink-0 text-tone-gold @max-[380px]:hidden" aria-hidden />
        <strong className="shrink-0 @max-[520px]:hidden">内部工作流</strong>
        {flow ? (
          <>
            <span className="text-muted-foreground @max-[520px]:hidden">·</span>
            <span data-flow-name className="min-w-0 truncate font-medium" title={flowName}>
              {flowName}
            </span>
            <span data-flow-version className="shrink-0 text-muted-foreground tabular-nums">
              v{flow.version}
              {!flow.enabled && " 已停用"}
            </span>
            {flow.inFlight > 0 && (
              <span className="shrink-0 text-tone-gold tabular-nums @max-[390px]:hidden">
                · {flow.inFlight} 项在途
              </span>
            )}
          </>
        ) : (
          <span className="truncate text-muted-foreground">暂无流程</span>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ms-auto px-2 @max-[420px]:px-1"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起" : "展开流程"} <span aria-hidden>{expanded ? "▴" : "▾"}</span>
        </Button>
        <Link
          className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-medium hover:bg-accent focus-visible:outline-ring @max-[420px]:px-1"
          to={to}
          state={{ workbench: pathname + search + hash }}
        >
          查看详情 <span aria-hidden>↗</span>
        </Link>
      </div>
      {expanded && children}
    </section>
  );
}

export function primaryFlow(workflows: Workflow[]) {
  return workflows.find((item) => item.enabled) ?? workflows[0];
}

export function useSummary(teamId: string) {
  const uid = useQueryUserId();
  useLiveRefresh(() => query.isEnabled && query.refetch({ cancelRefetch: false }));
  const query = useQuery({
    queryKey: key(uid, teamId),
    ...authorizedList,
    placeholderData: keepScopedData(uid, teamId),
    queryFn: ({ signal }) => request<Summary>(teamId, "", signal),
  });
  return query;
}

export function InternalGovernance({
  teamId,
  strip,
}: {
  teamId: string;
  strip?: { spaceId: string; topology: ReactNode };
}) {
  const [show, open] = useState<Show>();
  const query = useSummary(teamId);
  if (query.isError)
    return (
      <Notice tone="error">
        {query.error.message}{" "}
        <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!query.data || query.data.teamId !== teamId) return <p role="status">正在读取工作流…</p>;
  const { workflows, leader } = query.data,
    close = () => open(undefined);
  if (strip)
    return (
      <WorkflowStrip teamId={teamId} spaceId={strip.spaceId} workflows={workflows}>
        {strip.topology}
      </WorkflowStrip>
    );
  return (
    <>
      <section aria-label="内部工作流治理" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <GitBranch className="size-4 text-muted-foreground" />
          <SectionHeading variant="title">内部工作流治理</SectionHeading>
          <span className="text-body-sm text-muted-foreground">共 {workflows.length} 条</span>
          <span className="text-body-sm text-muted-foreground">由主 Bot {leader} 建立与优化</span>
        </div>
        <div className="flex snap-x gap-3 overflow-x-auto pb-1">
          {workflows.map((flow) => (
            <WorkflowCard key={flow.workflowId} flow={flow} open={open} />
          ))}
          {!workflows.length && (
            <p className="text-body-sm text-muted-foreground">等待主 Bot 建立首条工作流</p>
          )}
        </div>
      </section>
      {show?.mode === "score" && (
        <Score teamId={teamId} flow={show.flow} leader={leader} close={close} />
      )}
      {show?.mode === "detail" && (
        <WorkflowDetails teamId={teamId} flow={show.flow} node={show.node} close={close} />
      )}
    </>
  );
}
export function WorkflowCard({ flow, open }: { flow: Workflow; open: (s: Show) => void }) {
  const { efficiency } = flow;
  return (
    <article className="min-w-[min(100%,22rem)] flex-1 snap-start space-y-2 rounded-2xl border bg-dialog p-3">
      <div className="flex items-center gap-2">
        <strong className="truncate text-body" title={flow.purpose}>
          {flow.name}
        </strong>
        <Badge variant="outline">v{flow.version}</Badge>
        {!flow.enabled && <Badge variant="outline">已停用</Badge>}
      </div>
      <p className="line-clamp-2 text-body-sm text-muted-foreground">{flow.purpose}</p>
      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-muted/60 px-3 py-2 text-body-sm tabular-nums">
        {[
          ["使用次数", flow.usageCount + " 次"],
          [
            "平均耗时 / 一次通过率",
            duration(efficiency.averageSeconds) + " / " + rate(efficiency.firstPassRate),
          ],
          ["满意度", stars(flow)],
          ["在途", flow.inFlight + " 件"],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-caption text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={() => open({ flow, mode: "detail" })}>
          查看节点与运行记录
        </Button>
        <Button size="sm" variant="outline" onClick={() => open({ flow, mode: "score" })}>
          <Star />
          满意度打分 / 优化建议
        </Button>
      </div>
    </article>
  );
}
export function Score({
  teamId,
  flow,
  leader,
  close,
}: {
  teamId: string;
  flow: Workflow;
  leader: string;
  close: () => void;
}) {
  const uid = useQueryUserId();
  const [score, setScore] = useState(0),
    [comment, setComment] = useState("");
  const save = useSave({
    save: () =>
      request(teamId, "/" + flow.workflowId + "/feedback", undefined, {
        score,
        comment: comment.trim(),
        version: flow.version,
        requestLeadBotOptimization: true,
      }),
    failed: "未能提交评分",
    stale: [key(uid, teamId)],
    onSaved: close,
    closesScreen: true,
  });
  return (
    <TorchlingModal
      size="sm"
      icon={<Star />}
      title="满意度打分"
      subtitle={flow.name + "　v" + flow.version}
      busy={save.pending}
      onClose={close}
      hint={"主 Bot　" + leader}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={save.pending}>
            取消
          </Button>
          <Button disabled={!score || save.pending} onClick={() => save.run()}>
            {save.pending ? "正在提交…" : "提交并请主 Bot 优化"}
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            type="button"
            key={n}
            size="icon-lg"
            variant="ghost"
            aria-label={n + " 星"}
            aria-pressed={score === n}
            onClick={() => setScore(n)}
            disabled={save.pending}
          >
            <Star
              className={n <= score ? "fill-current text-tone-gold" : "text-muted-foreground"}
            />
          </Button>
        ))}
        <span className="ms-auto text-body-sm text-muted-foreground">
          {["请选择星级", "很不满意", "不满意", "一般", "满意", "非常满意"][score]}
        </span>
      </div>
      <FieldGroup>
        <FieldLabel htmlFor="workflow-suggestion">优化建议</FieldLabel>
        <Textarea
          id="workflow-suggestion"
          rows={4}
          value={comment}
          disabled={save.pending}
          maxLength={1000}
          placeholder="哪些环节可以更快、更顺畅？"
          onChange={(e) => setComment(e.target.value)}
        />
      </FieldGroup>
      {save.error && <Notice tone="error">{save.error.message}</Notice>}
    </TorchlingModal>
  );
}
